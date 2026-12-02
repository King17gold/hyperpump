import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { crashX100, multiplierAt, slotsUntil, commitOf, verifyCommit } from '../src/core.js';
const lines = fs.readFileSync(new URL('./vectors.txt', import.meta.url), 'utf8').trim().split('\n');
test('JS crash points match the Rust program', () => {
  const vec = lines.filter(l => l.startsWith('VEC'));
  assert.ok(vec.length >= 7);
  for (const l of vec) { const [, i, hex, crash] = l.split(' '); assert.equal(crashX100(Buffer.from(hex, 'hex'), Number(i) + 1), Number(crash), l); }
});
test('JS multiplier curve matches the Rust program', () => {
  const mul = lines.filter(l => l.startsWith('MUL'));
  assert.ok(mul.length >= 10);
  for (const l of mul) { const [, n, m] = l.split(' '); assert.equal(multiplierAt(Number(n)), Number(m), l); }
});
test('crash slot is the first slot at or above the crash', () => {
  for (const c of [100, 101, 150, 777, 5000, 100000]) { const n = slotsUntil(c); assert.ok(multiplierAt(n) >= c); assert.ok(n === 0 || multiplierAt(n - 1) < c); }
});
test('commit binds the seed', () => {
  const s = Buffer.alloc(32, 1); assert.ok(verifyCommit(s, commitOf(s))); assert.ok(!verifyCommit(Buffer.alloc(32, 2), commitOf(s)));
});
