import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const S = createRequire(import.meta.url)('../js/scoring.js');

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok -', name); };

t('perfect sketch scores 1000', () => {
  const actual = Array.from({ length: 60 }, (_, i) => 100 + i * 0.01);
  const r = S.scoreRound(actual, actual, 100);
  assert.equal(r.score, 1000);
  assert.equal(r.maeBps, 0);
  assert.equal(r.directionHit, true);
});

t('flat line in flat market scores high, no direction bonus', () => {
  const flat = Array(60).fill(100);
  const r = S.scoreRound(flat, flat, 100);
  assert.equal(r.score, 950); // 0.8 + 0.15, direction flat = no bonus
});

t('wildly wrong sketch scores near 0', () => {
  const pred = Array(60).fill(101.5);
  const actual = Array(60).fill(98.5);
  assert.ok(S.scoreRound(pred, actual, 100).score <= 50);
});

t('shape matters: mirrored curve scores worse than flat', () => {
  const actual = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 9) * 0.8);
  const mirror = actual.map(p => 200 - p);
  const flat = Array(60).fill(100);
  assert.ok(S.scoreRound(mirror, actual, 100).score < S.scoreRound(flat, actual, 100).score);
});

t('resample interpolates and flat-extrapolates', () => {
  const out = S.resample([{ t: 0.25, price: 100 }, { t: 0.75, price: 102 }], 5, 100);
  assert.deepEqual(out, [100, 100, 101, 102, 102]);
  assert.deepEqual(S.resample([], 3, 42), [42, 42, 42]);
});

t('tile hit detection respects column and row band', () => {
  const rising = Array.from({ length: 60 }, (_, i) => 100 + i * 0.03); // ends +1.77%
  const topRight = S.tileForIndex(2); // col 2, row 0
  const bottomLeft = S.tileForIndex(6); // col 0, row 2
  assert.equal(S.pathHitsTile(rising, 100, topRight), true);
  assert.equal(S.pathHitsTile(rising, 100, bottomLeft), false);
  assert.equal(topRight.multiplier, 3);
});

t('payout: 500 breaks even, tile multiplies', () => {
  assert.equal(S.payout(100, 500, false, null), 100);
  assert.equal(S.payout(100, 1000, false, null), 200);
  assert.equal(S.payout(100, 500, true, S.tileForIndex(2)), 300);
  assert.equal(S.payout(100, 0, true, S.tileForIndex(2)), 0);
});

t('grades are ordered', () => {
  assert.equal(S.grade(900).label, 'Oracle Pencil');
  assert.equal(S.grade(100).label, 'Market Scribble');
});

console.log(`\n${passed}/8 scoring tests passed`);
