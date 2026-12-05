// JavaScript port of onchain/crates/core. Must match the Rust code exactly (checked in test/core.test.js).
// A round ends when one of its slots "crashes". Each slot's fate is decided by that slot's own blockhash, so nobody
// (the operator included) can know the outcome before the slot has happened.
export const MAX_EDGE_BPS = 1000, MAX_CRASH_X100 = 100000, SLOT_RATE_BPS = 300n, MAX_SLOTS = 400;
const M64 = (1n << 64n) - 1n, GAMMA = 0x9E3779B97F4A7C15n, CAP = BigInt(MAX_CRASH_X100) * 100n;

export function mix(hash8, roundId) {
  let z = (BigInt(hash8) ^ ((BigInt(roundId) * GAMMA) & M64)) & M64;
  z = (z + GAMMA) & M64;
  z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & M64;
  z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & M64;
  return z ^ (z >> 31n);
}

/**
 * Slot offset (after the round start) at which the round crashes, or null while undecided.
 * `entries`: [{ slot, h }] ascending by slot, only slots >= startSlot; h = first 8 bytes of the blockhash (little endian, BigInt).
 * Slots without a block have no entry and cannot crash the round. `now` is the current slot.
 */
export function crashOffset({ startSlot, roundId, edgeBps, now, entries }) {
  let at = 0, m = 10000n;
  for (const { slot, h } of entries) {
    const off = Number(slot) - Number(startSlot);
    if (off < 0) throw new Error('entry before round start');
    if (off > MAX_SLOTS) break;
    const u = mix(h, roundId);
    let crashed;
    if (off === 0) crashed = u * 10000n >= (1n << 64n) * (10000n - BigInt(edgeBps));
    else {
      while (at + 1 < off) { m = m * (10000n + SLOT_RATE_BPS) / 10000n; at++; }
      const prev = m, cur = prev * (10000n + SLOT_RATE_BPS) / 10000n;
      m = cur; at = off;
      crashed = cur >= CAP || u * cur >= (prev << 64n);
    }
    if (crashed) return off;
  }
  return Number(now) > Number(startSlot) + MAX_SLOTS ? MAX_SLOTS : null;
}
export function multiplierAt(slots) {
  let m = 10000n;
  for (let i = 0; i < Math.min(Number(slots), MAX_SLOTS); i++) {
    m = m * (10000n + SLOT_RATE_BPS) / 10000n;
    if (m >= CAP) return MAX_CRASH_X100;
  }
  return Number(m / 100n);
}
export function slotsUntil(target) {
  let m = 10000n;
  for (let s = 0; s <= MAX_SLOTS; s++) {
    if (m >= CAP || Number(m / 100n) >= target) return s;
    m = m * (10000n + SLOT_RATE_BPS) / 10000n;
  }
  return MAX_SLOTS;
}
/** Parses the recent-slot-hashes sysvar: u64 count, then count x (u64 slot, 32-byte hash), newest first. Returns ascending [{slot, h}] for slots >= startSlot. */
export function parseSlotHashes(data, startSlot) {
  const buf = Buffer.from(data), n = Number(buf.readBigUInt64LE(0)), out = [];
  for (let i = 0; i < n; i++) {
    const o = 8 + i * 40, slot = Number(buf.readBigUInt64LE(o));
    if (slot < startSlot) break;
    out.push({ slot, h: buf.readBigUInt64LE(o + 8) });
  }
  return out.reverse();
}
