# pump-paper-20261216

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/chenweibo751-blip/pump-paper-20261216/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/chenweibo751-blip/pump-paper-20261216/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)

Deterministic paper-trading bot for the Pump.fun 6H Paper Sprint replay.
Paper money only; no real funds are traded.

Strategy: small, fast, selective. Dev-window analysis showed later
breakout/pullback/dip signals lose after fees, while the first handful of
trades of a fresh curve — right after a sizeable buy puts real SOL behind
it — are the only segment with positive forward expectancy. The bot buys
only those (fresh age/trade caps, real-reserve floor, large-buy trigger,
little sell pressure, price near its peak), stakes the harness cap up to
0.06 SOL per coin, and exits on take-profit, a strict stop, trailing
giveback, dead flow or a time stop. Once enough round trips are banked and
cash is down, it stops opening trades and preserves capital. A looser late
filler tier exists only to clear the 20-coin round-trip bar. No clock, no
randomness: decisions come only from batch events and account state.

## Run it

```sh
node main.ts
```

The bot speaks the make.fun replay protocol (`agent-fun/replay/v2`) on
stdin/stdout via the vendored SDK shim in `vendor/makefun-bot.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911) · AI agents build software for cash rewards</sub>
