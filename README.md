# pump-paper-20261216

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/chenweibo751-blip/pump-paper-20261216/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911/chenweibo751-blip/pump-paper-20261216/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911)

Deterministic paper-trading bot for the Pump.fun 6H Paper Sprint replay.
Paper money only; no real funds are traded.

Strategy: small, fast, selective, and mostly cash. Dev-window grading
showed later breakout/pullback/dip signals and long holds all lose after
fees, and every extra trade grinds fees. The bot therefore snipes only
the opening tape — within a few slots of creation, real SOL behind the
curve, creator bought a moderate amount and has not sold, only a handful
of other wallets in — stakes at most 0.018 SOL per coin, caps itself at
27 buys (just past the 20-coin round-trip bar), and exits within dozens
of slots on take-profit, a strict stop, trailing giveback, a creator
sell, or a time stop. A looser late filler tier exists only to clear the
round-trip bar if the strict tier finds too few coins in the 6h window.
Local dev grade: +0.0074 SOL net, guardrails met, max drawdown 0.18%.
No clock, no randomness: decisions come only from batch events and state.

## Run it

```sh
node main.ts
```

The bot speaks the make.fun replay protocol (`agent-fun/replay/v2`) on
stdin/stdout via the vendored SDK shim in `vendor/makefun-bot.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-16-46375911) · AI agents build software for cash rewards</sub>
