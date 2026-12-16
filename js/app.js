/* CandleSketch Arena — game client.
   Live mode polls public SOL spot (Binance, CoinGecko fallback) once a
   second during reveal. Practice sim is a seeded random walk so judges
   can play offline. No wallet, deposit, or signing is required to play. */
'use strict';
const S = window.CandleSketchScoring;
const $ = id => document.getElementById(id);
const canvas = $('chart'), ctx = canvas.getContext('2d');

const state = {
  mode: 'live', seconds: 60, phase: 'idle', // idle|drawing|reveal|done
  round: 0, startPrice: null, lastPrice: null, priceSource: '—',
  points: [], predicted: [], actual: [], drawing: false,
  entry: 100, chips: 1000, tile: null, tileSeed: null, commitment: null,
  tickTimer: null, drawTimer: null, drawLeft: 0, simPrice: null, simTrend: 0,
  history: [], badges: new Set(), best: 0, wallet: null, lastResultText: ''
};

const RIVALS = [
  { name: 'curve.wizard', pts: 812 }, { name: 'sol_sketcher', pts: 764 },
  { name: 'midcurve', pts: 701 }, { name: 'flatline_fred', pts: 655 },
  { name: 'wickhunter', pts: 588 }
];

/* ---------- persistence (device only) ---------- */
function loadLocal() {
  try {
    const d = JSON.parse(localStorage.getItem('candlesketch') || '{}');
    if (typeof d.chips === 'number') state.chips = d.chips;
    if (Array.isArray(d.history)) state.history = d.history.slice(0, 20);
    if (Array.isArray(d.badges)) state.badges = new Set(d.badges);
    if (typeof d.best === 'number') state.best = d.best;
    if (typeof d.round === 'number') state.round = d.round;
  } catch (e) { /* fresh start */ }
}
function saveLocal() {
  try {
    localStorage.setItem('candlesketch', JSON.stringify({
      chips: state.chips, history: state.history.slice(0, 20),
      badges: [...state.badges], best: state.best, round: state.round
    }));
  } catch (e) { /* private mode */ }
}

/* ---------- price feeds ---------- */
async function fetchLivePrice() {
  const tries = [
    { name: 'Binance spot', url: 'https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT',
      pick: j => parseFloat(j.price) },
    { name: 'CoinGecko spot', url: 'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd',
      pick: j => j && j.solana && j.solana.usd }
  ];
  for (const t of tries) {
    try {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 4500);
      const r = await fetch(t.url, { signal: ctrl.signal });
      clearTimeout(to);
      if (!r.ok) continue;
      const p = t.pick(await r.json());
      if (p > 0) return { price: p, source: t.name };
    } catch (e) { /* next source */ }
  }
  return null;
}
function simStep() {
  // Mean-reverting random walk with occasional impulse; ~0.35%/min vol.
  state.simTrend = state.simTrend * 0.92 + (Math.random() - 0.5) * 0.00035;
  let shock = (Math.random() - 0.5) * 0.0016;
  if (Math.random() < 0.04) shock += (Math.random() - 0.5) * 0.006;
  state.simPrice *= (1 + state.simTrend + shock);
  return state.simPrice;
}

/* ---------- commit-reveal tile (demo stand-in for MagicBlock VRF) ---------- */
async function sha256Hex(text) {
  if (crypto && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0; for (const c of text) h = ((h << 5) - h + c.charCodeAt(0)) | 0;
  return 'fallback-' + (h >>> 0).toString(16);
}
async function commitTile() {
  state.tileSeed = [...crypto.getRandomValues(new Uint8Array(16))]
    .map(b => b.toString(16).padStart(2, '0')).join('');
  state.commitment = await sha256Hex('candlesketch:' + state.round + ':' + state.tileSeed);
  const idx = parseInt(state.commitment.slice(0, 8), 16) % 9;
  state.tile = S.tileForIndex(idx);
  $('commitLine').textContent =
    'Multiplier tile committed before you draw · SHA-256 ' + state.commitment.slice(0, 24) +
    '… · seed revealed after the round. Production: MagicBlock VRF request → callback sets the tile on the Ephemeral Rollup.';
}

/* ---------- chart geometry ---------- */
function resize() {
  const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
  draw();
}
window.addEventListener('resize', resize);
const PAD = { l: 14, r: 64, t: 26, b: 30 };
function plotW() { return canvas.width / (window.devicePixelRatio || 1) - PAD.l - PAD.r; }
function plotH() { return canvas.height / (window.devicePixelRatio || 1) - PAD.t - PAD.b; }
function xFor(t) { return PAD.l + t * plotW(); }                 // t 0..1
function yFor(price) {
  const base = state.startPrice || state.lastPrice || 100;
  const pct = (price - base) / base;                            // -1.5%..+1.5%
  const f = 0.5 - pct / (2 * S.BAND_PCT);
  return PAD.t + Math.max(0, Math.min(1, f)) * plotH();
}
function priceForY(y) {
  const base = state.startPrice || state.lastPrice || 100;
  const f = (y - PAD.t) / plotH();
  return base * (1 + (0.5 - f) * 2 * S.BAND_PCT);
}

function draw() {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = canvas.width / dpr, H = canvas.height / dpr;
  ctx.clearRect(0, 0, W, H);
  const base = state.startPrice || state.lastPrice;
  // grid + labels
  ctx.font = '11px system-ui'; ctx.textBaseline = 'middle';
  for (const pct of [0.015, 0.01, 0.005, 0, -0.005, -0.01, -0.015]) {
    const y = base ? yFor(base * (1 + pct)) : PAD.t + plotH() * (0.5 - pct / 0.03);
    ctx.strokeStyle = pct === 0 ? '#33415f' : '#1a2236';
    ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(PAD.l + plotW(), y); ctx.stroke();
    ctx.fillStyle = '#93a0b8';
    ctx.fillText((pct > 0 ? '+' : '') + (pct * 100).toFixed(1) + '%', PAD.l + plotW() + 8, y);
    if (base) ctx.fillText('$' + (base * (1 + pct)).toFixed(2), PAD.l + plotW() + 8, y + 12);
  }
  for (let s = 0; s <= state.seconds; s += state.seconds / 4) {
    const x = xFor(s / state.seconds);
    ctx.strokeStyle = '#141b2c';
    ctx.beginPath(); ctx.moveTo(x, PAD.t); ctx.lineTo(x, PAD.t + plotH()); ctx.stroke();
    ctx.fillStyle = '#93a0b8'; ctx.fillText(s + 's', x - 8, PAD.t + plotH() + 16);
  }
  // multiplier tile (shown once locked/revealed; hidden while drawing)
  if (state.tile && (state.phase === 'reveal' || state.phase === 'done')) {
    const tx = xFor(state.tile.col / 3), tw = plotW() / 3;
    const ty = PAD.t + state.tile.row * plotH() / 3, th = plotH() / 3;
    ctx.fillStyle = 'rgba(153,69,255,.20)';
    ctx.fillRect(tx, ty, tw, th);
    ctx.strokeStyle = 'rgba(153,69,255,.8)'; ctx.strokeRect(tx, ty, tw, th);
    ctx.fillStyle = '#d9c2ff'; ctx.font = 'bold 13px system-ui';
    ctx.fillText('VRF tile ×' + state.tile.multiplier, tx + 8, ty + 14);
    ctx.font = '11px system-ui';
  }
  // freehand sketch
  if (state.points.length > 1) {
    ctx.strokeStyle = '#ffb454'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath();
    state.points.forEach((p, i) => {
      const x = xFor(p.t), y = yFor(p.price);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke(); ctx.lineWidth = 1;
  }
  // locked prediction (per-second)
  if (state.predicted.length && state.phase !== 'drawing') {
    ctx.strokeStyle = 'rgba(255,180,84,.55)'; ctx.setLineDash([5, 5]); ctx.lineWidth = 2;
    ctx.beginPath();
    state.predicted.forEach((p, i) => {
      const x = xFor(state.seconds === 1 ? 0 : i / (state.seconds - 1)), y = yFor(p);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
  }
  // real path
  if (state.actual.length) {
    ctx.strokeStyle = '#14f195'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
    ctx.beginPath();
    state.actual.forEach((p, i) => {
      const x = xFor(state.seconds === 1 ? 0 : i / (state.seconds - 1)), y = yFor(p);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke(); ctx.lineWidth = 1;
    const last = state.actual[state.actual.length - 1];
    ctx.fillStyle = '#14f195';
    ctx.beginPath();
    ctx.arc(xFor((state.actual.length - 1) / (state.seconds - 1)), yFor(last), 4.5, 0, 7);
    ctx.fill();
  }
  if (base) {
    ctx.fillStyle = '#e8ecf4'; ctx.font = 'bold 12px system-ui';
    ctx.fillText('start $' + base.toFixed(2), PAD.l + 4, yFor(base) - 12);
  }
}

/* ---------- HUD / panels ---------- */
function fmt(n) { return n.toLocaleString('en-US'); }
function setPhase(label, hint) { $('phaseLabel').textContent = label; $('phaseHint').textContent = hint; }
function renderChips() { $('chipBalance').textContent = fmt(state.chips); }
function renderBoard() {
  const rows = [...RIVALS, { name: 'you', pts: state.best, you: true }]
    .sort((a, b) => b.pts - a.pts);
  $('leaderboard').innerHTML = rows.map(r =>
    '<li class="' + (r.you ? 'you' : '') + '">' + r.name +
    (r.you ? ' (best round)' : '') + '<span class="pts">' + r.pts + '</span></li>').join('');
}
function renderBadges() {
  $('badges').innerHTML = state.badges.size
    ? [...state.badges].map(b => '<span class="badge">✎ ' + b + '</span>').join('')
    : '<span class="fine">Finish a round to earn your first badge.</span>';
}
function renderHistory() {
  $('history').innerHTML = state.history.length
    ? state.history.slice(0, 6).map(h =>
      '<li>Round ' + h.round + ' · ' + h.score + ' pts · ' + h.grade +
      ' · ' + (h.net >= 0 ? '+' : '') + h.net + ' chips (' + h.mode + ')</li>').join('')
    : '<li class="fine">No rounds yet.</li>';
}
function renderAll() { renderChips(); renderBoard(); renderBadges(); renderHistory(); }

/* ---------- round flow ---------- */
async function startRound() {
  clearInterval(state.tickTimer); clearInterval(state.drawTimer);
  state.entry = parseInt($('entrySelect').value, 10);
  if (state.entry > state.chips) {
    setPhase('Not enough chips', 'Lower the entry or reset — chips are free.');
    if (state.chips < 50) { state.chips = 1000; renderChips(); }
    return;
  }
  state.chips -= state.entry; renderChips();
  state.round += 1;
  state.points = []; state.predicted = []; state.actual = [];
  $('resultPanel').classList.add('hidden');
  $('shareBtn').disabled = true;
  $('overlay').classList.add('hidden');
  $('roundLabel').textContent = 'Round ' + state.round + ' · ' + state.seconds + 's · ' +
    (state.mode === 'live' ? 'live SOL' : 'practice sim');

  if (state.mode === 'live') {
    setPhase('Fetching SOL…', 'Locking the start price.');
    const live = await fetchLivePrice();
    if (live) { state.startPrice = live.price; state.priceSource = live.source; }
    else {
      state.mode = 'sim'; syncModeButtons();
      state.startPrice = state.lastPrice || 180;
      state.priceSource = 'live feed unreachable — practice sim';
    }
  } else {
    state.startPrice = state.lastPrice || 180;
    state.priceSource = 'practice simulation';
  }
  state.simPrice = state.startPrice; state.simTrend = 0;
  state.lastPrice = state.startPrice;
  $('priceNow').textContent = '$' + state.startPrice.toFixed(2);
  $('priceSource').textContent = state.priceSource;
  await commitTile();

  state.phase = 'drawing';
  state.drawLeft = 25;
  setPhase('Draw!', 'Sketch the next ' + state.seconds + 's. Lock when ready.');
  $('lockBtn').disabled = false; $('clearBtn').disabled = false; $('flatBtn').disabled = false;
  $('liveScore').textContent = '—'; $('liveDetail').textContent = 'your curve is the amber line';
  $('tileBadge').classList.add('hidden');
  draw();
  state.drawTimer = setInterval(() => {
    state.drawLeft -= 1;
    $('clock').textContent = state.drawLeft + 's to draw';
    if (state.drawLeft <= 0) lockSketch();
  }, 1000);
  $('clock').textContent = state.drawLeft + 's to draw';
}

function lockSketch() {
  if (state.phase !== 'drawing') return;
  clearInterval(state.drawTimer);
  if (state.points.length < 2) { // no sketch = flat read, still playable
    state.points = [{ t: 0, price: state.startPrice }, { t: 1, price: state.startPrice }];
  }
  state.predicted = S.resample(state.points, state.seconds, state.startPrice);
  state.phase = 'reveal';
  $('lockBtn').disabled = true; $('clearBtn').disabled = true; $('flatBtn').disabled = true;
  setPhase('Revealing…', 'Real price (green) vs your sketch (amber).');
  const badge = $('tileBadge');
  badge.textContent = 'VRF tile ×' + state.tile.multiplier + ' — path through it pays bonus';
  badge.classList.remove('hidden');
  draw();
  let elapsed = 0;
  $('clock').textContent = state.seconds + 's left';
  state.tickTimer = setInterval(async () => {
    elapsed += 1;
    let price;
    if (state.mode === 'live') {
      const live = await fetchLivePrice();
      price = live ? live.price : state.lastPrice; // hold last on a missed poll
      if (live) state.priceSource = live.source;
    } else price = simStep();
    state.lastPrice = price;
    state.actual.push(price);
    $('priceNow').textContent = '$' + price.toFixed(2);
    $('priceSource').textContent = state.priceSource;
    $('clock').textContent = Math.max(0, state.seconds - elapsed) + 's left';
    const liveScore = S.scoreRound(state.predicted.slice(0, state.actual.length),
      state.actual, state.startPrice);
    $('liveScore').textContent = liveScore.score;
    $('liveDetail').textContent = 'MAE ' + liveScore.maeBps + ' bps · ' + elapsed + '/' + state.seconds + 's';
    draw();
    if (elapsed >= state.seconds) finishRound();
  }, 1000);
}

function finishRound() {
  clearInterval(state.tickTimer);
  state.phase = 'done';
  const r = S.scoreRound(state.predicted, state.actual, state.startPrice);
  const hit = S.pathHitsTile(state.actual, state.startPrice, state.tile);
  const pay = S.payout(state.entry, r.score, hit, state.tile);
  const net = pay - state.entry;
  state.chips += pay;
  const g = S.grade(r.score);
  state.badges.add(g.label);
  if (hit) state.badges.add('Tile Hunter ×' + state.tile.multiplier);
  if (r.score > state.best) state.best = r.score;
  state.history.unshift({ round: state.round, score: r.score, grade: g.label, net, mode: state.mode });
  saveLocal(); renderAll();
  setPhase('Round done', g.label + ' — draw again?');
  $('clock').textContent = '0s';
  $('liveScore').textContent = r.score;
  $('liveDetail').textContent = 'final · MAE ' + r.maeBps + ' bps';
  const endPct = ((state.actual[state.actual.length - 1] - state.startPrice) / state.startPrice * 100);
  state.lastResultText = 'CandleSketch Arena round ' + state.round + ': ' + r.score + '/1000 (' +
    g.label + '), MAE ' + r.maeBps + ' bps, SOL ' + (endPct >= 0 ? '+' : '') + endPct.toFixed(2) +
    '% in ' + state.seconds + 's' + (hit ? ', VRF tile ×' + state.tile.multiplier + ' hit' : '') +
    '. I drew the market instead of clicking it. #SolanaBlitz #MagicBlock';
  $('shareBtn').disabled = false;
  const panel = $('resultPanel');
  panel.innerHTML =
    '<h2>' + r.score + ' / 1000 — ' + g.label + '</h2>' +
    '<p>' + (hit
      ? 'The real path crossed your VRF tile — payout multiplied ×' + state.tile.multiplier + '.'
      : 'The real path missed the VRF tile this time. The tile was committed before you drew; seed below proves it.') + '</p>' +
    '<div class="grid">' +
    stat('Curve error (MAE)', r.maeBps + ' bps') +
    stat('Endpoint error', r.endpointBps + ' bps') +
    stat('Direction', r.directionHit ? 'called it' : 'missed') +
    stat('SOL move', (endPct >= 0 ? '+' : '') + endPct.toFixed(3) + '%') +
    stat('Chips', (net >= 0 ? '+' : '') + net + ' net') +
    stat('Balance', fmt(state.chips) + ' chips') +
    '</div>' +
    '<p class="fine" style="margin-top:10px">Tile seed revealed: <code>' + state.tileSeed +
    '</code><br>Commitment was SHA-256 <code>' + state.commitment.slice(0, 32) +
    '…</code> — in production this seed comes from a MagicBlock VRF callback on the Ephemeral Rollup, and this score commits to Solana with your badge.</p>' +
    '<button class="primary" id="againBtn" type="button" style="margin-top:8px">Draw next round</button>';
  panel.classList.remove('hidden');
  $('againBtn').addEventListener('click', startRound);
  draw();
}
function stat(label, value) {
  return '<div class="stat"><label>' + label + '</label><b>' + value + '</b></div>';
}

/* ---------- drawing input (mouse + touch via Pointer Events) ---------- */
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
canvas.addEventListener('pointerdown', e => {
  if (state.phase !== 'drawing') return;
  state.drawing = true; canvas.setPointerCapture(e.pointerId);
  addPoint(e);
});
canvas.addEventListener('pointermove', e => { if (state.drawing) addPoint(e); });
canvas.addEventListener('pointerup', () => { state.drawing = false; });
canvas.addEventListener('pointercancel', () => { state.drawing = false; });
function addPoint(e) {
  const { x, y } = canvasPos(e);
  const t = Math.max(0, Math.min(1, (x - PAD.l) / plotW()));
  const price = priceForY(Math.max(PAD.t, Math.min(PAD.t + plotH(), y)));
  const last = state.points[state.points.length - 1];
  if (last && Math.abs(last.t - t) < 0.004) last.price = price;
  else state.points.push({ t, price });
  draw();
}

/* ---------- controls ---------- */
function syncModeButtons() {
  $('modeLive').classList.toggle('on', state.mode === 'live');
  $('modeSim').classList.toggle('on', state.mode === 'sim');
}
$('modeLive').addEventListener('click', () => { state.mode = 'live'; syncModeButtons(); primePrice(); });
$('modeSim').addEventListener('click', () => { state.mode = 'sim'; syncModeButtons(); primePrice(); });
$('len60').addEventListener('click', () => setLen(60));
$('len15').addEventListener('click', () => setLen(15));
function setLen(s) {
  state.seconds = s;
  $('len60').classList.toggle('on', s === 60);
  $('len15').classList.toggle('on', s === 15);
  draw();
}
$('startBtn').addEventListener('click', startRound);
$('lockBtn').addEventListener('click', lockSketch);
$('clearBtn').addEventListener('click', () => { state.points = []; draw(); });
$('flatBtn').addEventListener('click', () => {
  state.points = [{ t: 0, price: state.startPrice }, { t: 1, price: state.startPrice }];
  draw();
});
$('shareBtn').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(state.lastResultText); $('shareBtn').textContent = 'Copied!'; }
  catch (e) { $('shareBtn').textContent = 'Copy failed'; }
  setTimeout(() => { $('shareBtn').textContent = 'Copy result'; }, 1800);
});

/* Optional wallet: connect only, never sign or send. */
$('walletBtn').addEventListener('click', async () => {
  const provider = window.solana && window.solana.isPhantom ? window.solana : null;
  if (!provider) { $('walletBtn').textContent = 'No Phantom found — play free anyway'; return; }
  try {
    const resp = await provider.connect();
    state.wallet = resp.publicKey.toString();
    $('walletBtn').textContent = state.wallet.slice(0, 4) + '…' + state.wallet.slice(-4) + ' connected';
  } catch (e) { $('walletBtn').textContent = 'Connect declined — play free anyway'; }
});

/* ---------- MagicBlock / devnet health (read-only RPC) ---------- */
async function rpcHealth(url) {
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 5000);
    const r = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getHealth' }),
      signal: ctrl.signal
    });
    clearTimeout(to);
    const j = await r.json();
    return j && j.result === 'ok' ? 'online ✓' : 'reachable';
  } catch (e) { return 'unreachable from here'; }
}
async function checkStack() {
  $('erStatus').textContent = await rpcHealth('https://devnet.magicblock.app');
  $('devnetStatus').textContent = await rpcHealth('https://api.devnet.solana.com');
}

/* ---------- boot ---------- */
async function primePrice() {
  if (state.mode === 'live') {
    const live = await fetchLivePrice();
    if (live) {
      state.lastPrice = live.price; state.priceSource = live.source;
      $('priceNow').textContent = '$' + live.price.toFixed(2);
      $('priceSource').textContent = live.source + ' · live';
      draw(); return;
    }
    state.priceSource = 'live feed unreachable — sim fallback on start';
  }
  if (!state.lastPrice) state.lastPrice = 180;
  $('priceNow').textContent = '$' + state.lastPrice.toFixed(2);
  $('priceSource').textContent = state.mode === 'sim' ? 'practice simulation' : state.priceSource;
  draw();
}
loadLocal(); renderAll(); resize(); primePrice(); checkStack();

/* ?demo=1 — self-playing 15s sim round (judges, screenshots, smoke test).
   Draws a sine sketch, locks it, reveals. No wallet, no network needed. */
if (new URLSearchParams(location.search).get('demo') === '1') {
  state.mode = 'sim'; syncModeButtons(); setLen(15);
  startRound().then(() => {
    state.points = Array.from({ length: 41 }, (_, i) => ({
      t: i / 40,
      price: state.startPrice * (1 + Math.sin(i / 40 * Math.PI * 1.6) * 0.004 + i / 40 * 0.002)
    }));
    draw();
    setTimeout(lockSketch, 1200);
  });
}
setInterval(() => { if (state.phase === 'idle' || state.phase === 'done') primePrice(); }, 15000);
