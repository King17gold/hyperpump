// JavaScript port of onchain/crates/core. Must match the Rust code exactly (checked in test/core.test.js).
import { createHash, randomBytes } from 'node:crypto';
export const EDGE_BPS = 300n, MAX_CRASH_X100 = 100000, SLOT_RATE_BPS = 300n, MAX_SLOTS = 400;
const sha = (...parts) => { const h = createHash('sha256'); parts.forEach(p => h.update(p)); return h.digest(); };
const u64le = n => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export const newSeed = () => randomBytes(32);
export const commitOf = seed => sha(seed);
export const verifyCommit = (seed, commit) => commitOf(seed).equals(Buffer.from(commit));
export function crashX100(seed, roundId) {
  const d = sha(seed, u64le(roundId), Buffer.from(':crash'));
  let e = 0n; for (let i = 0; i < 7; i++) e = (e << 8n) | BigInt(d[i]);
  e >>= 4n;
  const two52 = 1n << 52n;
  const v = (100n * two52 * (10000n - EDGE_BPS) / 10000n) / (two52 - e);
  return Number(v < 100n ? 100n : v > BigInt(MAX_CRASH_X100) ? BigInt(MAX_CRASH_X100) : v);
}
export function multiplierAt(slots) {
  let m = 10000n; const cap = BigInt(MAX_CRASH_X100) * 100n;
  for (let i = 0; i < Math.min(Number(slots), MAX_SLOTS); i++) {
    m = m * (10000n + SLOT_RATE_BPS) / 10000n;
    if (m >= cap) return MAX_CRASH_X100;
  }
  return Number(m / 100n);
}
export function slotsUntil(crash) {
  let m = 10000n; const cap = BigInt(MAX_CRASH_X100) * 100n;
  for (let s = 0; s <= MAX_SLOTS; s++) {
    if (m >= cap || Number(m / 100n) >= crash) return s;
    m = m * (10000n + SLOT_RATE_BPS) / 10000n;
  }
  return MAX_SLOTS;
}
