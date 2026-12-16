// Pump.fun 6H paper sprint bot (paper money only, deterministic).
//
// Lesson from the previous entry: broad momentum chasing with large stakes
// lost most of the bankroll. Dev-window analysis for this kit showed the
// opposite profile works: the edge, if any, is in the first handful of
// trades of a fresh curve, right after a sizeable buy puts real SOL behind
// it, and it decays fast once a crowd has arrived. Later breakout / pullback
// / dip signals all had negative forward expectancy after fees.
//
// So this bot is deliberately small and fast:
//   * enter only fresh curves (age and trade-count caps) whose real SOL
//     reserve already clears the harness size cap for a >=0.01 SOL buy,
//     triggered by a large buy, with little sell pressure so far and the
//     price still near its peak (not already dumping);
//   * stake is the harness cap (1% of real reserve) capped at 0.06 SOL, so
//     a single coin can never hurt much and five open positions risk at
//     most ~0.3 SOL of the 10 SOL bankroll;
//   * exit on take-profit, a strict stop, trailing giveback, dead flow or
//     a time stop, recycling the five slots for the next fresh curve;
//   * stop opening new trades once enough round trips are banked and the
//     account is down, preserving cash instead of chasing losses.
// A looser late filler tier exists only to clear the 20-coin round-trip
// bar if the strict tier somehow finds too few coins in the window.
// No clock, no randomness: decisions come only from batch events/state.
import { LAMPORTS_PER_SOL, runBot, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);
const MIN_STAKE = 12_000_000n; // 0.012 SOL, above the 0.01 round-trip bar
const MAX_STAKE = 50_000_000n; // 0.05 SOL ceiling per coin
const MAX_BUYS = 90;
const TAKE_PROFIT = 1.45; // value/cost, fees already inside cost
const STOP_LOSS = 0.82;
const TRAIL_ARM = 1.35;
const TRAIL_GIVEBACK = 0.85;
const MAX_HOLD_SLOTS = 1500;
const STALE_SLOTS = 600;

interface Coin {
  createdSlot: number;
  firstPrice: number;
  lastPrice: number;
  peakPrice: number;
  trades: number;
  buySol: number;
  sellSol: number;
  lastBuySol: number;
  lastTradeSlot: number;
  decided: boolean;
}
interface Held {
  entrySlot: number;
  peakValue: number;
  selling: boolean;
}

const coins = new Map<string, Coin>();
const held = new Map<string, Held>();
const pendingBuy = new Set<string>();
let bought = 0;
let firstSlot = -1;

function priceOf(virtualQuote: bigint, virtualToken: bigint): number {
  return virtualToken === 0n ? 0 : Number(virtualQuote) / Number(virtualToken);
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
          held.set(f.mint, { entrySlot: batch.slot, peakValue: 1, selling: false });
        } else {
          // Slippage guard refused a chased fill: allow a fresh trigger to
          // re-decide this coin instead of writing it off.
          const c = coins.get(f.mint);
          if (c) c.decided = false;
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
        const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        coins.set(e.mint, {
          createdSlot: e.slot, firstPrice: p, lastPrice: p, peakPrice: p,
          trades: 0, buySol: 0, sellSol: 0, lastBuySol: 0,
          lastTradeSlot: e.slot, decided: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (!c) continue;
        const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        if (p > 0) {
          c.lastPrice = p;
          if (p > c.peakPrice) c.peakPrice = p;
        }
        const amt = Number(BigInt(e.quote_amount)) / SOL;
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        if (e.is_buy) {
          c.buySol += amt;
          c.lastBuySol = amt;
        } else {
          c.sellSol += amt;
          c.lastBuySol = 0;
        }
      }
    }

    // Exits first: recycle slots quickly, cut losers without debate.
    for (const [mint, h] of held) {
      const pos = state.positions.get(mint);
      const curve = state.curves.get(mint);
      if (!pos || !curve || h.selling || curve.complete) continue;
      const p = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (p <= 0 || pos.cost_lamports === 0n) continue;
      const value = (Number(pos.token_amount) * p) / Number(pos.cost_lamports);
      if (value > h.peakValue) h.peakValue = value;
      const age = batch.slot - h.entrySlot;
      const c = coins.get(mint);
      const flowFlip = c !== undefined && c.sellSol > c.buySol * 0.6 && value < 1.05;
      const exit =
        value >= TAKE_PROFIT ||
        value <= STOP_LOSS ||
        (h.peakValue >= TRAIL_ARM && value <= h.peakValue * TRAIL_GIVEBACK) ||
        age >= MAX_HOLD_SLOTS ||
        (age >= STALE_SLOTS && value < 1.02) ||
        flowFlip;
      if (exit && orders.length < orderCap) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 4000 });
        h.selling = true;
      }
    }

    // Capital preservation: once the round-trip bar is safely banked and
    // cash is meaningfully below the 10 SOL start, stop opening trades.
    const cashSol = Number(state.cash) / SOL;
    if (bought >= MAX_BUYS) return orders;
    if (bought >= 26 && cashSol < 9.8 && held.size === 0) return orders;

    let slots = state.hello.caps.max_open_positions - state.committedPositionCount();
    let free = state.freeCashLamports();
    const tx = state.txFeeLamports();
    const elapsed = batch.slot - firstSlot;
    const filler = bought < 24 && elapsed > 30_000;

    interface Cand { mint: string; score: number; cap: bigint }
    const ranked: Cand[] = [];
    for (const [mint, c] of coins) {
      if (c.decided || held.has(mint) || pendingBuy.has(mint)) continue;
      const age = batch.slot - c.createdSlot;
      const maxAge = filler ? 5_000 : 400;
      const maxTrades = filler ? 25 : 4;
      if (age > maxAge || c.trades > maxTrades) {
        if (!filler) c.decided = true;
        continue;
      }
      if (batch.slot - c.lastTradeSlot > 60) continue; // trigger must be fresh
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const cap = state.maxBuyLamports(mint);
      if (cap < MIN_STAKE) continue; // real reserve too thin; may grow
      const realSol = Number(curve.real_quote_reserves) / SOL;
      const runup = c.firstPrice > 0 ? c.lastPrice / c.firstPrice : 0;
      const nearPeak = c.peakPrice > 0 && c.lastPrice >= c.peakPrice * 0.92;
      const triggered = c.lastBuySol >= (filler ? 0.25 : 0.3);
      const cleanFlow = c.sellSol <= c.buySol * (filler ? 0.6 : 0.35);
      const ok =
        triggered && cleanFlow && nearPeak &&
        realSol >= (filler ? 1.05 : 1.2) && realSol <= 45 &&
        runup >= 1.0 && runup <= (filler ? 5 : 2.5) &&
        c.buySol >= 1.0;
      if (!ok) continue;
      // Prefer the biggest trigger relative to the reserve behind it.
      ranked.push({ mint, score: c.lastBuySol / Math.max(1, realSol) + c.lastBuySol * 0.1, cap });
    }
    ranked.sort((a, b) => b.score - a.score);
    for (const r of ranked) {
      if (slots <= 0 || orders.length >= orderCap) break;
      const c = coins.get(r.mint)!;
      c.decided = true;
      const amount = r.cap < MAX_STAKE ? r.cap : MAX_STAKE;
      if (amount < MIN_STAKE || free < amount + tx) continue;
      // Tight slippage: in the 2-slot latency a fresh curve can run far;
      // a refused fill costs nothing, a chased fill buys the top.
      orders.push({ side: 'buy', mint: r.mint, quote_lamports: amount, max_slippage_bps: 800 });
      pendingBuy.add(r.mint);
      bought += 1;
      free -= amount + tx;
      slots -= 1;
    }
    return orders;
  },
});
