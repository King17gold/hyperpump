//! Hyperpump round logic. Pure integer maths, no I/O, so it is the same on-chain and in tests.
//! Multipliers are "x100": 250 means 2.50x.
//!
//! How a round ends: after the round starts, every slot ("offset" 0, 1, 2, ...) is a coin flip decided by that
//! slot's own blockhash. Offset 0 crashes with probability `edge`. Offset k >= 1 crashes with probability
//! 1 - m(k-1)/m(k), so that P(still flying at offset k) = (1 - edge) / multiplier(k) and a player who exits at
//! any multiplier has an expected return of exactly (1 - edge). Nobody, including the operator, can know the
//! outcome of a slot before the slot has happened.
#![no_std]

pub const MAX_EDGE_BPS: u32 = 1_000; // the house edge can never be set above 10%
pub const MAX_CRASH_X100: u32 = 100_000; // 1000x ceiling
pub const SLOT_RATE_BPS: u64 = 300; // multiplier grows 3% per slot (~0.4s)
pub const MAX_SLOTS: u64 = 400;
const CAP: u64 = (MAX_CRASH_X100 as u64) * 100;

/// splitmix64: a cheap bijective mixer. Mixing in the round id keeps overlapping rounds independent.
pub fn mix(hash8: u64, round_id: u64) -> u64 {
    let mut z = hash8 ^ round_id.wrapping_mul(0x9E37_79B9_7F4A_7C15);
    z = z.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// Offset (slots after the round start) at which the round crashes.
/// `entries` are the (slot, first 8 bytes of blockhash) pairs of the recent-slot-hashes sysvar for slots >= `start_slot`,
/// in ASCENDING slot order. Slots that produced no block have no entry and cannot crash the round.
/// `now` is the current slot. Returns `None` while the outcome is still undecided.
pub fn crash_offset(start_slot: u64, round_id: u64, edge_bps: u32, now: u64, entries: impl Iterator<Item = (u64, u64)>) -> Option<u64> {
    let mut at: u64 = 0; // multiplier below is for offset `at`
    let mut m: u64 = 10_000;
    for (slot, h) in entries {
        let off = slot.checked_sub(start_slot)?;
        if off > MAX_SLOTS { break; }
        let u = mix(h, round_id) as u128;
        let crashed = if off == 0 {
            u * 10_000 >= (1u128 << 64) * (10_000 - edge_bps as u128)
        } else {
            while at + 1 < off { m = m * (10_000 + SLOT_RATE_BPS) / 10_000; at += 1; }
            let m_prev = m;
            let m_cur = m_prev * (10_000 + SLOT_RATE_BPS) / 10_000;
            m = m_cur; at = off;
            m_cur >= CAP || u * (m_cur as u128) >= (m_prev as u128) << 64
        };
        if crashed { return Some(off); }
    }
    if now > start_slot + MAX_SLOTS { Some(MAX_SLOTS) } else { None }
}

/// Multiplier (x100) reached `slots` slots after the round starts.
pub fn multiplier_at(slots: u64) -> u32 {
    let mut m: u64 = 10_000; // x10000 internally
    for _ in 0..slots.min(MAX_SLOTS) {
        m = m * (10_000 + SLOT_RATE_BPS) / 10_000;
        if m >= CAP { return MAX_CRASH_X100; }
    }
    (m / 100) as u32
}

/// First slot offset at which the multiplier has reached `crash_x100`. Used to turn an auto cash-out target into a slot offset.
pub fn slots_until(crash_x100: u32) -> u64 {
    let mut m: u64 = 10_000;
    for s in 0..=MAX_SLOTS {
        if m >= CAP || (m / 100) as u32 >= crash_x100 { return s; }
        m = m * (10_000 + SLOT_RATE_BPS) / 10_000;
    }
    MAX_SLOTS
}

/// Lamports held back for one bet so the vault can always pay it.
pub fn reserve_for(amount: u64, max_win_x100: u32) -> u64 {
    ((amount as u128) * (max_win_x100 as u128) / 100) as u64
}

#[derive(Debug, PartialEq, Eq)]
pub enum Outcome { Win(u64), Lose }

/// `target_x100`: auto cash-out chosen at bet time, 0 = none.
/// `cashout_offset`: slot offset (from the round start) of the player's cash-out transaction, if any.
/// The player is paid the multiplier of the slot they exit at (capped at `max_win_x100`), but only if the
/// round was still flying at that slot, i.e. `crash_offset > exit offset`.
pub fn settle(amount: u64, target_x100: u32, cashout_offset: Option<u64>, crash_offset: u64, max_win_x100: u32) -> Outcome {
    let target = if target_x100 == 0 { None } else { Some(slots_until(target_x100)) };
    let exit = match (target, cashout_offset) {
        (None, None) => return Outcome::Lose,
        (Some(t), None) => t,
        (None, Some(c)) => c,
        (Some(t), Some(c)) => t.min(c),
    };
    if exit >= crash_offset { return Outcome::Lose; }
    let mult = multiplier_at(exit).min(max_win_x100);
    Outcome::Win(((amount as u128) * (mult as u128) / 100) as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    extern crate std;
    use std::vec::Vec;

    /// Deterministic stand-in for a chain's slot hashes: every slot from `start` has a block.
    pub(crate) fn entries(start: u64, n: u64, salt: u64) -> Vec<(u64, u64)> {
        (0..n).map(|k| (start + k, mix(salt.wrapping_mul(1_000_003).wrapping_add(k), 0xABCD))).collect()
    }
    fn crash(salt: u64, edge: u32) -> u64 {
        crash_offset(1000, 5, edge, 1000 + MAX_SLOTS + 10, entries(1000, MAX_SLOTS + 5, salt).into_iter()).unwrap()
    }

    #[test]
    fn undecided_until_the_slots_exist() {
        // Only the first 10 slots exist and none crashed: not decided yet.
        let e: Vec<_> = (0..10).map(|k| (1000 + k, u64::MAX / 3 + k)).collect();
        let first_crash = crash_offset(1000, 5, 0, 1010, e.clone().into_iter());
        // With edge 0 and a small multiplier the early slots almost never crash; either way it must not decide at MAX_SLOTS.
        assert!(first_crash.map_or(true, |o| o < 10));
        assert_eq!(crash_offset(1000, 5, 1000, 1005, std::vec::Vec::new().into_iter()), None);
    }

    #[test]
    fn no_blocks_means_no_crash_until_the_end() {
        assert_eq!(crash_offset(1000, 5, 1000, 1000 + MAX_SLOTS + 1, core::iter::empty()), Some(MAX_SLOTS));
        assert_eq!(crash_offset(1000, 5, 1000, 1000 + MAX_SLOTS, core::iter::empty()), None);
    }

    #[test]
    fn crash_is_deterministic_and_bounded() {
        for s in 0..2000 { let c = crash(s, 1000); assert_eq!(c, crash(s, 1000)); assert!(c <= MAX_SLOTS); }
        let differs = (0..200).filter(|&s| crash_offset(1000, 1, 1000, 2000, entries(1000, 405, s).into_iter()) != crash_offset(1000, 2, 1000, 2000, entries(1000, 405, s).into_iter())).count();
        assert!(differs > 100, "round id must change the result");
    }

    #[test]
    fn return_to_player_matches_the_edge() {
        let n = 150_000u64;
        for &edge in &[0u32, 300, 1000] {
            for &t in &[150u32, 200, 500, 1000] {
                let mut ret = 0f64;
                for s in 0..n {
                    let c = crash_offset(1000, 5, edge, 2000, entries(1000, 405, s).into_iter()).unwrap();
                    if let Outcome::Win(p) = settle(1_000_000, t, None, c, 100_000) { ret += p as f64 / 1_000_000.0; }
                }
                let rtp = ret / n as f64;
                let want = 1.0 - edge as f64 / 10_000.0;
                std::println!("edge {} target {}x RTP {:.4} (want {:.2})", edge, t as f64 / 100.0, rtp, want);
                assert!((rtp - want).abs() < 0.04, "edge {edge} target {t} rtp {rtp}");
            }
        }
    }

    #[test]
    fn instant_crash_rate_matches_edge() {
        let n = 200_000u64;
        for &edge in &[300u32, 1000] {
            let inst = (0..n).filter(|&s| crash_offset(1000, 5, edge, 2000, entries(1000, 405, s).into_iter()) == Some(0)).count() as f64 / n as f64;
            assert!((inst - edge as f64 / 10_000.0).abs() < 0.005, "edge {edge}: {inst}");
        }
    }

    #[test]
    fn multiplier_curve() {
        assert_eq!(multiplier_at(0), 100);
        let mut last = 100;
        for s in 1..=MAX_SLOTS { let m = multiplier_at(s); assert!(m >= last); last = m; }
        assert!(multiplier_at(77) < 1000 && multiplier_at(80) >= 1000); // 10x lands at about 31 seconds
        assert_eq!(multiplier_at(MAX_SLOTS + 50), multiplier_at(MAX_SLOTS));
    }

    #[test]
    fn target_slot_is_the_first_slot_at_or_above_the_target() {
        assert_eq!(slots_until(100), 0);
        for c in [101u32, 150, 200, 777, 1000, 5000, 99_999, MAX_CRASH_X100] {
            let n = slots_until(c);
            assert!(multiplier_at(n) >= c, "{c}");
            assert!(n == 0 || multiplier_at(n - 1) < c, "{c}");
        }
    }

    #[test]
    fn settlement_rules() {
        let a = 1_000_000_000;
        let at = |x: u32| slots_until(x);
        // auto target: paid the multiplier of the slot where it triggers, if the round is still flying then
        assert_eq!(settle(a, 200, None, at(200) + 1, 5000), Outcome::Win(a / 100 * multiplier_at(at(200)) as u64));
        assert_eq!(settle(a, 200, None, at(200), 5000), Outcome::Lose); // crashed in that very slot
        assert_eq!(settle(a, 0, None, 50, 5000), Outcome::Lose); // never cashed out
        assert_eq!(settle(a, 0, Some(20), 21, 5000), Outcome::Win(a / 100 * multiplier_at(20) as u64)); // manual exit
        assert_eq!(settle(a, 0, Some(20), 20, 5000), Outcome::Lose); // pressed in the crash slot
        assert_eq!(settle(a, 500, Some(10), 30, 5000), Outcome::Win(a / 100 * multiplier_at(10) as u64)); // earlier of the two
        assert_eq!(settle(a, 0, Some(300), 400, 1500), Outcome::Win(a / 100 * 1500)); // payout capped
        assert_eq!(reserve_for(a, 5000), 50_000_000_000);
    }
}

#[cfg(test)]
mod vectors {
    use super::*;
    extern crate std;
    /// Prints vectors the JavaScript backend is checked against. Run with --nocapture.
    #[test]
    fn print_vectors() {
        for (i, (edge, salt)) in [(1000u32, 0u64), (1000, 1), (1000, 2), (300, 3), (300, 42), (1000, 999), (0, 7), (1000, 123456)].iter().enumerate() {
            let e = tests::entries(5000, 405, *salt);
            let c = crash_offset(5000, i as u64 + 1, *edge, 6000, e.into_iter());
            std::println!("VEC {} {} {} {}", edge, salt, i + 1, c.unwrap());
        }
        for n in [0u64, 1, 10, 50, 77, 78, 80, 150, 400, 500] { std::println!("MUL {} {}", n, multiplier_at(n)); }
    }
}
