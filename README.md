# CandleSketch Arena ✎

**Draw the next 60 seconds of SOL. Closest curve wins.**

Solana Blitz v11 entry (MagicBlock, theme: *Play the Market / Entertainment
Finance*). Instead of clicking buy/sell, opening packs, or surviving a
trading battle royale, you **sketch the price curve you believe in** —
shape, wiggles, endpoint — then watch the real SOL price draw itself
against your line for 60 seconds.

## Play

No build step, no wallet, no deposit:

```bash
cd candlesketch-arena
python3 -m http.server 8000
# open http://localhost:8000
```

Or open `index.html` directly. Mobile-friendly; draw with finger or mouse.

- **Live SOL mode** — start price + 1s ticks from public Binance spot
  (CoinGecko fallback). If the feed is unreachable it falls back to sim
  and says so on screen.
- **Practice sim** — seeded-feel random walk, works fully offline.
- **60s Blitz** (the real format) or **15s Quick** for a fast taste.
- Entry is **free chips only** (0/50/100/250). No real-money wagering,
  no deposits, ever. Balance, badges, history, best score persist on-device.

## Scoring (skill = curve closeness, not direction gambling)

| Component | Weight |
|---|---|
| Whole-curve closeness (RMSE vs real path) | 80% |
| Endpoint accuracy | 15% |
| Direction call | 5% |

500/1000 is a break-even read. A flat line in a flat market scores well —
calm is a valid read. The chart band is ±1.5% around the start price;
errors are reported in basis points so every round is explainable.

**Multiplier tile:** one of 9 chart regions (3 time × 3 price bands) is
chosen by randomness committed *before* you draw. If the real path passes
through it, chip payout multiplies ×1.5–×3 (corners pay most). In this
demo the tile uses a local SHA-256 commit–reveal (commitment shown before
drawing, seed revealed after). In production the tile is set only by a
**MagicBlock VRF callback** — see `anchor/`.

Badges: Market Scribble → Wobbly Line → Solid Read → Sharp Sketch →
Oracle Pencil, plus Tile Hunter. Leaderboard is on-device in the demo
(simulated rivals, labelled as such).

## Why MagicBlock

A round is 60 one-second state updates + live scoring + a random tile +
a collectible result. That is exactly Ephemeral Rollups territory:

1. `initialize_round` on Solana — sketch committed as 60 bps offsets.
2. Round account **delegated to an Ephemeral Rollup**; ticks recorded
   gaslessly each second (session key, no wallet popups while playing).
3. **VRF** (`request_multiplier` → `callback_multiplier`) sets the tile;
   neither player nor house can pick it.
4. `settle_round` scores on-chain with the *same math* as
   `js/scoring.js`, updates the player profile/badges, then
   **commits + undelegates** back to Solana.

The demo page also live-checks devnet ER + Solana devnet RPC health
(read-only `getHealth`) and offers optional Phantom connect (connect
only — it never signs or sends anything).

### Honest status

The Anchor program in `anchor/` is written against the public MagicBlock
docs/templates (Counter, Onchain Dice, VRF quickstart) but has **not**
been compiled or deployed yet: this workspace has no Anchor/Solana
toolchain and no funded devnet wallet, and no signing was authorized.
The playable game logic is complete and tested client-side; on-chain
activation steps are listed in `SUBMIT.md`. Nothing here claims a
deployment that did not happen.

## Tests

```bash
node test/scoring.test.mjs   # 8/8 scoring, resample, tile, payout tests
```

`js/scoring.js` is a dependency-free UMD module shared by browser + Node,
and mirrored by the Anchor program's integer scoring.

## Layout

```
index.html          game page
css/style.css       mobile-first UI
js/scoring.js       pure scoring core (tested)
js/app.js           game client: drawing, feeds, commit-reveal, HUD
test/               node tests
anchor/             Ephemeral Rollup + VRF program (see honest status)
SUBMIT.md           submission text + activation checklist
COMPETITORS.md      v10 field check — why this mechanic is different
```

Built solo by Sandi (Indonesia) for Solana Blitz v11. Entertainment only;
not financial advice.
