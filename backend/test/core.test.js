import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { crashOffset, multiplierAt, slotsUntil, mix, parseSlotHashes, MAX_SLOTS } from '../src/core.js';
const lines = fs.readFileSync(new URL('./vectors.txt', import.meta.url), 'utf8').trim().split('\n');
// Same stand-in the Rust test uses: every slot from `start` has a block whose hash is derived from the salt.
export const entries = (start, n, salt) => Array.from({ length: n }, (_, k) =>
  ({ slot: start + k, h: mix((BigInt(salt) * 1000003n + BigInt(k)) & ((1n << 64n) - 1n), 0xABCD) }));
test('JS crash offsets match the Rust program', () => {
  const vec = lines.filter(l => l.startsWith('VEC'));
  assert.ok(vec.length >= 8);
  for (const l of vec) {
    const [, edge, salt, round, crash] = l.split(' ');
    assert.equal(crashOffset({ startSlot: 5000, roundId: Number(round), edgeBps: Number(edge), now: 6000, entries: entries(5000, 405, Number(salt)) }), Number(crash), l);
  }
});
test('JS multiplier curve matches the Rust program', () => {
  const mul = lines.filter(l => l.startsWith('MUL'));
  assert.ok(mul.length >= 10);
  for (const l of mul) { const [, n, m] = l.split(' '); assert.equal(multiplierAt(Number(n)), Number(m), l); }
});
test('target slot is the first slot at or above the target', () => {
  for (const c of [100, 101, 150, 777, 5000, 100000]) { const n = slotsUntil(c); assert.ok(multiplierAt(n) >= c); assert.ok(n === 0 || multiplierAt(n - 1) < c); }
});
test('undecided until the slots exist; forced end after MAX_SLOTS', () => {
  assert.equal(crashOffset({ startSlot: 10, roundId: 1, edgeBps: 1000, now: 10 + MAX_SLOTS, entries: [] }), null);
  assert.equal(crashOffset({ startSlot: 10, roundId: 1, edgeBps: 1000, now: 11 + MAX_SLOTS, entries: [] }), MAX_SLOTS);
});
test('parses the slot-hashes sysvar layout (newest first) into ascending entries', () => {
  const rows = [[105, 7n], [104, 6n], [103, 5n], [99, 1n]], b = Buffer.alloc(8 + rows.length * 40);
  b.writeBigUInt64LE(BigInt(rows.length), 0);
  rows.forEach(([slot, h], i) => { b.writeBigUInt64LE(BigInt(slot), 8 + i * 40); b.writeBigUInt64LE(h, 16 + i * 40); });
  assert.deepEqual(parseSlotHashes(b, 103), [{ slot: 103, h: 5n }, { slot: 104, h: 6n }, { slot: 105, h: 7n }]);
});
