/* CandleSketch Arena — pure scoring core (browser + Node, no deps).
   A sketch is an array of prices, one per second of the round.
   Score rewards closeness of the whole curve, not just the endpoint,
   so drawing the shape matters more than guessing up/down. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CandleSketchScoring = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var BAND_PCT = 0.015; // chart shows +/-1.5% around the start price

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /* Resample freehand points [{t:0..1, price}] to one price per second.
     Linear interpolation; flat extrapolation at both ends. */
  function resample(points, seconds, startPrice) {
    var out = new Array(seconds);
    if (!points || points.length === 0) {
      for (var i = 0; i < seconds; i++) out[i] = startPrice;
      return out;
    }
    var pts = points.slice().sort(function (a, b) { return a.t - b.t; });
    for (var s = 0; s < seconds; s++) {
      var t = seconds === 1 ? 0 : s / (seconds - 1);
      if (t <= pts[0].t) { out[s] = pts[0].price; continue; }
      if (t >= pts[pts.length - 1].t) { out[s] = pts[pts.length - 1].price; continue; }
      for (var j = 1; j < pts.length; j++) {
        if (t <= pts[j].t) {
          var a = pts[j - 1], b = pts[j];
          var f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
          out[s] = a.price + (b.price - a.price) * f;
          break;
        }
      }
    }
    return out;
  }

  /* Score a finished (or partial) round.
     predicted/actual: arrays of prices, same length used = min length.
     Returns 0..1000 base score plus diagnostics in basis points. */
  function scoreRound(predicted, actual, startPrice) {
    var n = Math.min(predicted.length, actual.length);
    if (n === 0 || !(startPrice > 0)) {
      return { score: 0, maeBps: 0, rmseBps: 0, endpointBps: 0, directionHit: false, samples: 0 };
    }
    var absSum = 0, sqSum = 0;
    for (var i = 0; i < n; i++) {
      var errBps = Math.abs(predicted[i] - actual[i]) / startPrice * 10000;
      absSum += errBps;
      sqSum += errBps * errBps;
    }
    var maeBps = absSum / n;
    var rmseBps = Math.sqrt(sqSum / n);
    var endpointBps = Math.abs(predicted[n - 1] - actual[n - 1]) / startPrice * 10000;
    // 75 bps RMSE (half the visible band) -> 0. A flat line in a flat
    // market scores high; that is intended, calm is a valid read.
    var closeness = clamp(1 - rmseBps / 75, 0, 1);
    var endpoint = clamp(1 - endpointBps / 75, 0, 1);
    var predDir = Math.sign(predicted[n - 1] - startPrice);
    var actDir = Math.sign(actual[n - 1] - startPrice);
    var directionHit = predDir !== 0 && predDir === actDir;
    var score = Math.round(1000 * (0.8 * closeness + 0.15 * endpoint + (directionHit ? 0.05 : 0)));
    return {
      score: clamp(score, 0, 1000),
      maeBps: Math.round(maeBps * 10) / 10,
      rmseBps: Math.round(rmseBps * 10) / 10,
      endpointBps: Math.round(endpointBps * 10) / 10,
      directionHit: directionHit,
      samples: n
    };
  }

  /* Multiplier tile: 3 time columns x 3 price rows over the round.
     tileIndex 0..8 comes from VRF in production; locally from a
     commit-reveal seed. Bonus applies only if the REAL price path
     passes through the tile, so it rewards a bold correct region. */
  var TILE_MULTIPLIERS = [1.5, 2, 3, 2, 1.5, 2, 3, 2, 1.5]; // corners pay most
  function tileForIndex(idx) {
    var i = ((idx % 9) + 9) % 9;
    return { index: i, col: i % 3, row: Math.floor(i / 3), multiplier: TILE_MULTIPLIERS[i] };
  }
  function pathHitsTile(actual, startPrice, tile) {
    if (!actual.length || !(startPrice > 0)) return false;
    var n = actual.length;
    var lo = Math.floor(tile.col * n / 3), hi = Math.ceil((tile.col + 1) * n / 3);
    // row 0 = top band (+0.5%..+1.5%), row 1 = middle, row 2 = bottom
    var bands = [[0.005, BAND_PCT], [-0.005, 0.005], [-BAND_PCT, -0.005]];
    var band = bands[tile.row];
    for (var i = lo; i < Math.min(hi, n); i++) {
      var pct = (actual[i] - startPrice) / startPrice;
      if (pct >= band[0] && pct <= band[1]) return true;
    }
    return false;
  }

  /* Free-chip payout: entry returned scaled by score, tile bonus on top.
     Pure entertainment chips; never real money. */
  function payout(entry, score, tileHit, tile) {
    var base = Math.round(entry * (score / 500)); // 500 = break-even read
    if (tileHit && tile) base = Math.round(base * tile.multiplier);
    return base;
  }

  function grade(score) {
    if (score >= 850) return { label: 'Oracle Pencil', badge: 'oracle-pencil' };
    if (score >= 700) return { label: 'Sharp Sketch', badge: 'sharp-sketch' };
    if (score >= 500) return { label: 'Solid Read', badge: 'solid-read' };
    if (score >= 300) return { label: 'Wobbly Line', badge: 'wobbly-line' };
    return { label: 'Market Scribble', badge: 'market-scribble' };
  }

  return {
    BAND_PCT: BAND_PCT,
    resample: resample,
    scoreRound: scoreRound,
    tileForIndex: tileForIndex,
    pathHitsTile: pathHitsTile,
    payout: payout,
    grade: grade
  };
});
