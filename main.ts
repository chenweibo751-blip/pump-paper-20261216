// Pump.fun 6H paper sprint bot (paper money only, deterministic).
//
// What the dev window taught, in order:
//   1. The previous broad-momentum entry lost most of the bankroll.
//   2. Later breakout / pullback / dip signals lose after fees.
//   3. Even "early" entries held for hundreds of slots lose: a fresh
//      curve's pop, when it comes, is over in a few slots, and holding
//      through the decay gives it all back plus fees.
// So this bot snipes only the opening tape and leaves almost immediately:
//   * buy only within a few slots of creation, after real SOL is behind
//     the curve, when the creator has not sold, the creator's own buy was
//     not huge, and only a handful of other wallets are in (a launch
//     bundled by many wallets in slot one is usually a dump in waiting);
//   * stake is the harness cap (1% of real reserve) capped at 0.018 SOL,
//     so five open positions risk a small slice of the 10 SOL bankroll;
//   * exit fast: take-profit, strict stop, creator-sell, or a hard
//     max-hold of a few dozen slots, recycling slots for new launches;
//   * once enough round trips are banked and cash is down, stop opening
//     trades and preserve capital instead of chasing losses.
// A looser late filler tier exists only to clear the 20-coin round-trip
// bar if the strict tier somehow finds too few coins in the window.
// No clock, no randomness: decisions come only from batch events/state.
import { LAMPORTS_PER_SOL, runBot, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);
const MIN_STAKE = 12_000_000n; // 0.012 SOL, above the 0.01 round-trip bar
const MAX_STAKE = 18_000_000n; // 0.018 SOL ceiling per coin: fees grind
const MAX_BUYS = 27; // just past the 20-coin bar; extra trades only bleed
const TAKE_PROFIT = 1.45; // sellable value / cost, fees inside both
const STOP_LOSS = 0.89;
const TRAIL_ARM = 1.3;
const TRAIL_GIVEBACK = 0.84;
const MAX_HOLD_SLOTS = 50;
const STALE_SLOTS = 24;
const FEE_BPS = 125n; // protocol 95 + creator 30, fallback schedule

interface Coin {
  createdSlot: number;
  creator: string;
  creatorBuySol: number;
  creatorSold: boolean;
  buyers: Set<string>;
  trades: number;
  buySol: number;
  sellSol: number;
  lastTradeSlot: number;
  decided: boolean;
}
interface Held {
  entrySlot: number;
  peakRatio: number;
  selling: boolean;
}

const coins = new Map<string, Coin>();
const held = new Map<string, Held>();
const pendingBuy = new Set<string>();
let bought = 0;
let firstSlot = -1;

/** Lamports selling `tokens` into (vq, vt) would actually pay, after curve fees. */
function sellableValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * FEE_BPS) / 10_000n;
}

await runBot({
  onBatch(state, batch) {
    if (firstSlot < 0) firstSlot = batch.slot;
    const orders: OrderInput[] = [];
    const orderCap = state.hello.caps.max_orders_per_batch;

    for (const f of batch.fills) {
      if (f.side === 'buy') {
        pendingBuy.delete(f.mint);
        if (f.status === 'filled') {
          held.set(f.mint, { entrySlot: batch.slot, peakRatio: 1, selling: false });
        } else {
          bought -= 1;
        }
      } else if (f.status === 'filled') {
        held.delete(f.mint);
      } else {
        const h = held.get(f.mint);
        if (h) h.selling = false; // failed/rejected sell: retry next batch
      }
    }

    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          createdSlot: e.slot, creator: e.creator, creatorBuySol: 0,
          creatorSold: false, buyers: new Set(), trades: 0,
          buySol: 0, sellSol: 0, lastTradeSlot: e.slot, decided: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (!c) continue;
        const amt = Number(BigInt(e.quote_amount)) / SOL;
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        if (e.is_buy) {
          c.buySol += amt;
          if (e.user === c.creator) c.creatorBuySol += amt;
          else c.buyers.add(e.user);
        } else {
          c.sellSol += amt;
          if (e.user === c.creator) c.creatorSold = true;
        }
      }
    }

    // Exits first, and fast: the opening pop does not wait.
    for (const [mint, h] of held) {
      const pos = state.positions.get(mint);
      const curve = state.curves.get(mint);
      if (!pos || !curve || h.selling || curve.complete) continue;
      if (pos.cost_lamports === 0n) continue;
      const value = sellableValue(
        pos.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves,
      );
      const ratio = Number(value) / Number(pos.cost_lamports);
      if (ratio > h.peakRatio) h.peakRatio = ratio;
      const age = batch.slot - h.entrySlot;
      const c = coins.get(mint);
      const exit =
        ratio >= TAKE_PROFIT ||
        ratio <= STOP_LOSS ||
        (h.peakRatio >= TRAIL_ARM && ratio <= h.peakRatio * TRAIL_GIVEBACK) ||
        age >= MAX_HOLD_SLOTS ||
        (c !== undefined && c.creatorSold) ||
        (c !== undefined && batch.slot - c.lastTradeSlot >= STALE_SLOTS);
      if (exit && orders.length < orderCap) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 4000 });
        h.selling = true;
      }
    }

    // Capital preservation: bar banked and cash down -> stop opening.
    const cashSol = Number(state.cash) / SOL;
    if (bought >= MAX_BUYS) return orders;
    if (bought >= 30 && cashSol < 9.75 && held.size === 0) return orders;

    let slots = state.hello.caps.max_open_positions - state.committedPositionCount();
    let free = state.freeCashLamports();
    const tx = state.txFeeLamports();
    const elapsed = batch.slot - firstSlot;
    const filler = bought < 24 && elapsed > 20_000;

    interface Cand { mint: string; score: number; cap: bigint }
    const ranked: Cand[] = [];
    for (const [mint, c] of coins) {
      if (c.decided || held.has(mint) || pendingBuy.has(mint)) continue;
      const age = batch.slot - c.createdSlot;
      if (age > (filler ? 120 : 6)) {
        if (!filler) c.decided = true;
        continue;
      }
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const cap = state.maxBuyLamports(mint);
      if (cap < MIN_STAKE) continue; // real reserve too thin yet
      const realSol = Number(curve.real_quote_reserves) / SOL;
      const ok =
        !c.creatorSold &&
        c.creatorBuySol >= (filler ? 0 : 0.2) && c.creatorBuySol <= (filler ? 5 : 2.5) &&
        c.buyers.size <= (filler ? 10 : 3) &&
        c.sellSol <= c.buySol * 0.35 &&
        realSol >= 1.1 && realSol <= (filler ? 40 : 20);
      if (!ok) continue;
      ranked.push({ mint, score: realSol - c.buyers.size, cap });
    }
    ranked.sort((a, b) => b.score - a.score);
    for (const r of ranked) {
      if (slots <= 0 || orders.length >= orderCap) break;
      const c = coins.get(r.mint)!;
      c.decided = true;
      const amount = r.cap < MAX_STAKE ? r.cap : MAX_STAKE;
      if (amount < MIN_STAKE || free < amount + tx) continue;
      orders.push({ side: 'buy', mint: r.mint, quote_lamports: amount, max_slippage_bps: 3000 });
      pendingBuy.add(r.mint);
      bought += 1;
      free -= amount + tx;
      slots -= 1;
    }
    return orders;
  },
});
