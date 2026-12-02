//! Hyperpump round logic. Pure integer maths, no I/O, so it is the same on-chain and in tests.
//! Multipliers are "x100": 250 means 2.50x.
#![no_std]
use sha2::{Digest, Sha256};

pub const EDGE_BPS: u128 = 300; // 3% house edge
pub const MAX_CRASH_X100: u32 = 100_000; // 1000x ceiling
pub const SLOT_RATE_BPS: u128 = 300; // multiplier grows 3% per slot (~0.4s)
pub const MAX_SLOTS: u64 = 400;

pub fn commit_of(seed: &[u8; 32]) -> [u8; 32] {
    Sha256::digest(seed).into()
}

pub fn verify_commit(seed: &[u8; 32], commit: &[u8; 32]) -> bool {
    &commit_of(seed) == commit
}

/// Crash point (x100) for a revealed seed. P(crash >= x) = 0.97 / x for x >= 1.
pub fn crash_x100(seed: &[u8; 32], round_id: u64) -> u32 {
    let mut h = Sha256::new();
    h.update(seed);
    h.update(round_id.to_le_bytes());
    h.update(b":crash");
    let d: [u8; 32] = h.finalize().into();
    let mut e: u64 = 0;
    for b in &d[..7] { e = (e << 8) | *b as u64; }
    let e = (e >> 4) as u128; // 52 bits
    let two52: u128 = 1 << 52;
    let num = 100u128 * two52 * (10_000 - EDGE_BPS) / 10_000;
    let v = num / (two52 - e);
    v.clamp(100, MAX_CRASH_X100 as u128) as u32
}

/// Multiplier (x100) reached `slots` slots after the round starts.
pub fn multiplier_at(slots: u64) -> u32 {
    let mut m: u128 = 10_000; // x10000 internally
    let cap = (MAX_CRASH_X100 as u128) * 100;
    for _ in 0..slots.min(MAX_SLOTS) {
        m = m * (10_000 + SLOT_RATE_BPS) / 10_000;
        if m >= cap { return MAX_CRASH_X100; }
    }
    (m / 100) as u32
}

/// First slot offset at which the multiplier has reached `crash_x100`. The seed may not be revealed before it.
pub fn slots_until(crash_x100: u32) -> u64 {
    let mut m: u128 = 10_000;
    let cap = (MAX_CRASH_X100 as u128) * 100;
    for s in 0..=MAX_SLOTS {
        if m >= cap || (m / 100) as u32 >= crash_x100 { return s; }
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
/// `cashout_mult_x100`: multiplier at the slot of the player's cash-out transaction, 0 = none.
pub fn settle(amount: u64, target_x100: u32, cashout_mult_x100: u32, crash: u32, max_win_x100: u32) -> Outcome {
    let exit = match (target_x100, cashout_mult_x100) {
        (0, 0) => return Outcome::Lose,
        (t, 0) => t,
        (0, c) => c,
        (t, c) => t.min(c),
    }
    .min(max_win_x100);
    if exit < crash {
        Outcome::Win(((amount as u128) * (exit as u128) / 100) as u64)
    } else {
        Outcome::Lose
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    extern crate std;

    fn seed(i: u64) -> [u8; 32] { let mut s = [7u8; 32]; s[..8].copy_from_slice(&i.to_le_bytes()); s }

    #[test]
    fn commit_binds_the_seed() {
        let s = seed(1);
        assert!(verify_commit(&s, &commit_of(&s)));
        assert!(!verify_commit(&seed(2), &commit_of(&s)));
    }

    #[test]
    fn crash_is_deterministic_and_bounded() {
        for i in 0..5000 {
            let c = crash_x100(&seed(i), i);
            assert_eq!(c, crash_x100(&seed(i), i));
            assert!((100..=MAX_CRASH_X100).contains(&c));
        }
        let differs = (0..200).filter(|&i| crash_x100(&seed(i), 1) != crash_x100(&seed(i), 2)).count();
        assert!(differs > 150, "round id must change the result");
    }

    #[test]
    fn return_to_player_is_about_97_percent() {
        let n = 200_000u64;
        for &t in &[150u32, 200, 500, 1000] {
            let wins = (0..n).filter(|&i| crash_x100(&seed(i), i) > t).count() as f64;
            let rtp = wins / n as f64 * (t as f64 / 100.0);
            std::println!("target {}x RTP {:.4}", t as f64 / 100.0, rtp);
            assert!((rtp - 0.97).abs() < 0.03, "target {t} rtp {rtp}");
        }
    }

    #[test]
    fn near_instant_crash_rate_matches_edge() {
        // Results of 1.00x and 1.01x both land on 100 after rounding down, so P = 1 - 0.97/1.01.
        let n = 200_000u64;
        let inst = (0..n).filter(|&i| crash_x100(&seed(i), i) == 100).count() as f64 / n as f64;
        assert!((inst - 0.0396).abs() < 0.006, "{inst}");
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
    fn crash_slot_is_the_first_slot_at_or_above_the_crash() {
        assert_eq!(slots_until(100), 0);
        for c in [101u32, 150, 200, 777, 1000, 5000, 99_999, MAX_CRASH_X100] {
            let n = slots_until(c);
            assert!(multiplier_at(n) >= c, "{c}");
            assert!(n == 0 || multiplier_at(n - 1) < c, "{c}");
        }
        for i in 0..3000u64 { let c = crash_x100(&seed(i), i); assert!(multiplier_at(slots_until(c)) >= c); }
    }

    #[test]
    fn settlement_rules() {
        let a = 1_000_000_000;
        assert_eq!(settle(a, 200, 0, 350, 5000), Outcome::Win(2_000_000_000));
        assert_eq!(settle(a, 200, 0, 200, 5000), Outcome::Lose); // exit must beat the crash
        assert_eq!(settle(a, 0, 0, 900, 5000), Outcome::Lose); // never cashed out
        assert_eq!(settle(a, 0, 310, 400, 5000), Outcome::Win(3_100_000_000)); // manual exit
        assert_eq!(settle(a, 500, 310, 400, 5000), Outcome::Win(3_100_000_000)); // earlier of the two
        assert_eq!(settle(a, 0, 450, 400, 5000), Outcome::Lose); // pressed too late
        assert_eq!(settle(a, 100_000, 0, 100_000 - 1 + 2, 5000), Outcome::Win(a * 50)); // payout capped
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
        for i in [0u64, 1, 2, 3, 42, 1000, 99999] {
            let mut s = [7u8; 32]; s[..8].copy_from_slice(&i.to_le_bytes());
            let c = commit_of(&s);
            std::println!("VEC {} {} {}", i, s.iter().map(|b| std::format!("{:02x}", b)).collect::<std::string::String>(), crash_x100(&s, i + 1));
            let _ = c;
        }
        for n in [0u64, 1, 10, 50, 77, 78, 80, 150, 400, 500] { std::println!("MUL {} {}", n, multiplier_at(n)); }
    }
}
