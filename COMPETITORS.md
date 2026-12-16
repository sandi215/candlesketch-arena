# Competitor check — Solana Blitz v10 field (checked 14 Dec 2026)

Sources: official Luma page for v11 (names the v10 winners), MagicBlock
November recap via search results (102 apps in v10, biggest Blitz ever),
build.magicblock.app submit page. X winners thread not opened (X is
device-browser only for this builder).

## What won / shipped in v10

| Project | Mechanic | Our distance |
|---|---|---|
| PNL Royale (winner) | Trading battle royale — last trader standing | No elimination, no PvP pot; solo skill vs the path itself |
| Mid-Rip (winner) | Card packs you rip open | No packs, no loot randomness as the core loop |
| ripStokx (winner) | Packs of tokenized stocks | No tokenized-stock packs |
| BlowUp | Hot-potato style market game | No pass-the-bomb timing |
| CandleRoyale | 60s PvP micro-trading clicks | Same 60s clock, opposite input: draw a curve once, no click-trading |

v10 drew **102 apps in one week**; v11 prizes are 4 slots
($500/$250/$150/$100 Wizardio's Choice USDC). Base rate is harsh —
roughly top 4% — so the entry must be instantly understandable,
playable in under a minute with zero wallet friction, and mechanically
distinct from the pack/royale cluster that just won.

## Why CandleSketch is a different bet

1. **Input is drawing, not trading.** Nobody in the v10 winner set asks
   the player to express a full price *path*. A sketch captures shape
   conviction that up/down buttons cannot.
2. **Score is explainable.** MAE/RMSE in bps + endpoint + direction.
   Judges can verify fairness from the formula; it is unit-tested.
3. **VRF is load-bearing, not decorative.** The multiplier tile changes
   strategy (bold region vs safe flat line) and only the VRF callback
   can set it on-chain.
4. **ER is load-bearing.** 60 gasless tick updates + live score +
   commit-back badge is the canonical Ephemeral Rollup shape.
5. **Zero-friction demo.** Live SOL or offline sim, free chips, no
   deposit, no wallet needed to judge it. 15s Quick mode respects
   judge time; 60s Blitz is the real format.

## Known gaps vs the field (honest)

- Winners shipped on-chain; our Anchor program is written but not yet
  deployed (toolchain/wallet blocker — see SUBMIT.md). Closing this
  before 22 Dec is the single biggest score lever.
- Leaderboard is on-device with labelled simulated rivals; on-chain
  board comes with the ER deployment.
- No multiplayer yet; async "beat my sketch" sharing (copy-result text
  exists) is the cheap v1.1.
