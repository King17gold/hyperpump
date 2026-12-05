//! Hyperpump: escrowed crash game. SOL only.
//!
//! Flow per round:
//!  1. the operator calls `open_round`. There is no secret: nobody, including the operator, knows the outcome.
//!  2. players `place_bet` until `start_slot` (SOL goes to the vault). They may set an auto cash-out target.
//!     The operator wallet itself is not allowed to bet.
//!  3. from `start_slot` the multiplier follows hyperpump_core::multiplier_at(slot - start_slot). Every slot is a
//!     coin flip decided by that slot's own blockhash (see hyperpump_core::crash_offset), so the crash cannot be
//!     predicted before the slot happens. A player's `cash_out` records the slot it landed in.
//!  4. once the crash slot has passed, ANYONE calls `reveal`. The program reads the recent slot hashes and fixes
//!     the crash slot. The operator cannot delay or alter it, and there is nothing for the operator to withhold.
//!  5. anyone calls `settle_bet`. Winners are paid from the vault. If nobody reveals before `reveal_deadline`,
//!     anyone can `refund_bet` and every stake is returned in full.
use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use hyperpump_core as hp;

declare_id!("9vwzk8A358hgeLKZDgTzWni3M7M5QYtmSAMeTPkHngKy");

const OPEN: u8 = 0;
const REVEALED: u8 = 1;

#[program]
pub mod hyperpump {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, s: Settings, window_slots: u64, reveal_slots: u64) -> Result<()> {
        s.check()?;
        // The recent-slot-hashes sysvar keeps 512 slots, so a round must be revealable within that window.
        require!(window_slots >= 15 && (20..=100).contains(&reveal_slots), E::BadConfig);
        let c = &mut ctx.accounts.config;
        c.authority = ctx.accounts.authority.key();
        c.next_round_id = 1;
        c.reserved = 0;
        c.min_bet = s.min_bet;
        c.max_bet = s.max_bet;
        c.max_win_x100 = s.max_win_x100;
        c.edge_bps = s.edge_bps;
        c.window_slots = window_slots;
        c.reveal_slots = reveal_slots;
        c.bump = ctx.bumps.config;
        c.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    /// Limits and edge apply to rounds opened afterwards; rounds already open keep the values they started with.
    pub fn update_settings(ctx: Context<UpdateSettings>, s: Settings) -> Result<()> {
        s.check()?;
        let c = &mut ctx.accounts.config;
        c.min_bet = s.min_bet;
        c.max_bet = s.max_bet;
        c.max_win_x100 = s.max_win_x100;
        c.edge_bps = s.edge_bps;
        emit!(SettingsChanged { min_bet: s.min_bet, max_bet: s.max_bet, max_win_x100: s.max_win_x100, edge_bps: s.edge_bps });
        Ok(())
    }

    pub fn fund_vault(ctx: Context<Vault>, amount: u64) -> Result<()> {
        transfer(CpiContext::new(ctx.accounts.system_program.to_account_info(), Transfer {
            from: ctx.accounts.authority.to_account_info(), to: ctx.accounts.vault.to_account_info() }), amount)
    }

    /// Operator can only take out what is not needed for open bets.
    pub fn withdraw_vault(ctx: Context<Vault>, amount: u64) -> Result<()> {
        let rent = Rent::get()?.minimum_balance(0);
        let left = ctx.accounts.vault.lamports().checked_sub(amount).ok_or(E::Insolvent)?;
        require!(left >= rent + ctx.accounts.config.reserved, E::Insolvent);
        let seeds: &[&[u8]] = &[b"vault", &[ctx.accounts.config.vault_bump]];
        transfer(CpiContext::new_with_signer(ctx.accounts.system_program.to_account_info(), Transfer {
            from: ctx.accounts.vault.to_account_info(), to: ctx.accounts.authority.to_account_info() }, &[seeds]), amount)
    }

    pub fn open_round(ctx: Context<OpenRound>, round_id: u64) -> Result<()> {
        let c = &mut ctx.accounts.config;
        require!(round_id == c.next_round_id, E::WrongRoundId);
        c.next_round_id += 1;
        let now = Clock::get()?.slot;
        let r = &mut ctx.accounts.round;
        r.id = round_id;
        r.open_slot = now;
        r.start_slot = now + c.window_slots;
        r.reveal_deadline = r.start_slot + hp::MAX_SLOTS + c.reveal_slots;
        r.status = OPEN;
        r.crash_offset = 0;
        // Rules are frozen per round so every bet in it is judged by the settings it was placed under.
        r.edge_bps = c.edge_bps;
        r.max_win_x100 = c.max_win_x100;
        r.min_bet = c.min_bet;
        r.max_bet = c.max_bet;
        r.bump = ctx.bumps.round;
        Ok(())
    }

    pub fn place_bet(ctx: Context<PlaceBet>, amount: u64, target_x100: u32) -> Result<()> {
        let c = &mut ctx.accounts.config;
        let r = &ctx.accounts.round;
        require_keys_neq!(ctx.accounts.player.key(), c.authority, E::OperatorCannotBet);
        require!(r.status == OPEN && Clock::get()?.slot < r.start_slot, E::BetsClosed);
        require!(amount >= r.min_bet && amount <= r.max_bet, E::BadAmount);
        require!(target_x100 == 0 || (target_x100 > 100 && target_x100 <= r.max_win_x100), E::BadTarget);
        let vault_after = ctx.accounts.vault.lamports().checked_add(amount).ok_or(E::Overflow)?;
        transfer(CpiContext::new(ctx.accounts.system_program.to_account_info(), Transfer {
            from: ctx.accounts.player.to_account_info(), to: ctx.accounts.vault.to_account_info() }), amount)?;
        c.reserved = c.reserved.checked_add(hp::reserve_for(amount, r.max_win_x100)).ok_or(E::Overflow)?;
        // The vault must be able to pay every open bet at the maximum payout, otherwise the bet is refused.
        let rent = Rent::get()?.minimum_balance(0);
        require!(vault_after >= rent + c.reserved, E::Insolvent);
        let b = &mut ctx.accounts.bet;
        b.round_id = r.id;
        b.player = ctx.accounts.player.key();
        b.amount = amount;
        b.target_x100 = target_x100;
        b.cashout_slot = 0;
        b.bump = ctx.bumps.bet;
        Ok(())
    }

    pub fn cash_out(ctx: Context<CashOut>) -> Result<()> {
        let r = &ctx.accounts.round;
        let now = Clock::get()?.slot;
        require!(r.status == OPEN && now >= r.start_slot && now <= r.reveal_deadline, E::NotFlying);
        let b = &mut ctx.accounts.bet;
        require!(b.cashout_slot == 0, E::AlreadyCashed);
        b.cashout_slot = now;
        Ok(())
    }

    /// Anyone may call this. The program reads the chain's own slot hashes; nobody supplies the randomness.
    pub fn reveal(ctx: Context<Reveal>) -> Result<()> {
        let r = &mut ctx.accounts.round;
        let now = Clock::get()?.slot;
        require!(r.status == OPEN && now > r.start_slot && now <= r.reveal_deadline, E::NotRevealable);
        let data = ctx.accounts.slot_hashes.try_borrow_data()?;
        // Layout: u64 count, then `count` x (u64 slot, [u8; 32] hash), newest first.
        require!(data.len() >= 8, E::NoEntropy);
        let n = u64::from_le_bytes(data[..8].try_into().unwrap()) as usize;
        require!(data.len() >= 8 + n * 40, E::NoEntropy);
        let slot_at = |i: usize| u64::from_le_bytes(data[8 + i * 40..16 + i * 40].try_into().unwrap());
        let hash_at = |i: usize| u64::from_le_bytes(data[16 + i * 40..24 + i * 40].try_into().unwrap());
        let mut cnt = 0usize; // entries with slot >= start_slot are the first `cnt` (newest first)
        while cnt < n && slot_at(cnt) >= r.start_slot { cnt += 1; }
        let off = hp::crash_offset(r.start_slot, r.id, r.edge_bps, now, (0..cnt).rev().map(|i| (slot_at(i), hash_at(i))))
            .ok_or(E::TooEarly)?;
        r.crash_offset = off;
        r.status = REVEALED;
        emit!(Revealed { round_id: r.id, crash_offset: off, crash_x100: hp::multiplier_at(off) });
        Ok(())
    }

    pub fn settle_bet(ctx: Context<Settle>) -> Result<()> {
        let (r, b, c) = (&ctx.accounts.round, &ctx.accounts.bet, &mut ctx.accounts.config);
        require!(r.status == REVEALED, E::NotRevealed);
        let cash = if b.cashout_slot == 0 { None } else { Some(b.cashout_slot.saturating_sub(r.start_slot)) };
        let outcome = hp::settle(b.amount, b.target_x100, cash, r.crash_offset, r.max_win_x100);
        c.reserved = c.reserved.saturating_sub(hp::reserve_for(b.amount, r.max_win_x100));
        if let hp::Outcome::Win(pay) = outcome {
            let seeds: &[&[u8]] = &[b"vault", &[c.vault_bump]];
            transfer(CpiContext::new_with_signer(ctx.accounts.system_program.to_account_info(), Transfer {
                from: ctx.accounts.vault.to_account_info(), to: ctx.accounts.player.to_account_info() }, &[seeds]), pay)?;
        }
        Ok(())
    }

    /// If nobody revealed in time, every stake comes back in full.
    pub fn refund_bet(ctx: Context<Settle>) -> Result<()> {
        let (r, b, c) = (&ctx.accounts.round, &ctx.accounts.bet, &mut ctx.accounts.config);
        require!(r.status == OPEN && Clock::get()?.slot > r.reveal_deadline, E::TooEarly);
        c.reserved = c.reserved.saturating_sub(hp::reserve_for(b.amount, r.max_win_x100));
        let seeds: &[&[u8]] = &[b"vault", &[c.vault_bump]];
        transfer(CpiContext::new_with_signer(ctx.accounts.system_program.to_account_info(), Transfer {
            from: ctx.accounts.vault.to_account_info(), to: ctx.accounts.player.to_account_info() }, &[seeds]), b.amount)
    }
}

/// Public settings. `edge_bps` is the house edge in basis points (1000 = 10%), hard-capped by the program.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct Settings { pub min_bet: u64, pub max_bet: u64, pub max_win_x100: u32, pub edge_bps: u32 }
impl Settings {
    fn check(&self) -> Result<()> {
        require!(self.min_bet > 0 && self.max_bet >= self.min_bet, E::BadConfig);
        require!((200..=hp::MAX_CRASH_X100).contains(&self.max_win_x100), E::BadConfig);
        require!(self.edge_bps <= hp::MAX_EDGE_BPS, E::BadConfig);
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct Config { pub authority: Pubkey, pub next_round_id: u64, pub reserved: u64, pub min_bet: u64, pub max_bet: u64, pub max_win_x100: u32,
    pub edge_bps: u32, pub window_slots: u64, pub reveal_slots: u64, pub bump: u8, pub vault_bump: u8 }
#[account]
#[derive(InitSpace)]
pub struct Round { pub id: u64, pub open_slot: u64, pub start_slot: u64, pub reveal_deadline: u64, pub status: u8, pub crash_offset: u64,
    pub edge_bps: u32, pub max_win_x100: u32, pub min_bet: u64, pub max_bet: u64, pub bump: u8 }
#[account]
#[derive(InitSpace)]
pub struct Bet { pub round_id: u64, pub player: Pubkey, pub amount: u64, pub target_x100: u32, pub cashout_slot: u64, pub bump: u8 }

#[event]
pub struct Revealed { pub round_id: u64, pub crash_offset: u64, pub crash_x100: u32 }
#[event]
pub struct SettingsChanged { pub min_bet: u64, pub max_bet: u64, pub max_win_x100: u32, pub edge_bps: u32 }

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init, payer = authority, space = 8 + Config::INIT_SPACE, seeds = [b"config_v2"], bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [b"vault"], bump)]
    pub vault: SystemAccount<'info>,
    #[account(mut)] pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct Vault<'info> {
    #[account(seeds = [b"config_v2"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"vault"], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    #[account(mut)] pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct UpdateSettings<'info> {
    #[account(mut, seeds = [b"config_v2"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}
#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct OpenRound<'info> {
    #[account(mut, seeds = [b"config_v2"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    #[account(init, payer = authority, space = 8 + Round::INIT_SPACE, seeds = [b"round_v2".as_ref(), &round_id.to_le_bytes()], bump)]
    pub round: Account<'info, Round>,
    #[account(mut)] pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct PlaceBet<'info> {
    #[account(mut, seeds = [b"config_v2"], bump = config.bump)]
    pub config: Account<'info, Config>,
    pub round: Account<'info, Round>,
    #[account(init, payer = player, space = 8 + Bet::INIT_SPACE, seeds = [b"bet_v2", round.key().as_ref(), player.key().as_ref()], bump)]
    pub bet: Account<'info, Bet>,
    #[account(mut, seeds = [b"vault"], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    #[account(mut)] pub player: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct CashOut<'info> {
    pub round: Account<'info, Round>,
    #[account(mut, seeds = [b"bet_v2", round.key().as_ref(), player.key().as_ref()], bump = bet.bump, has_one = player)]
    pub bet: Account<'info, Bet>,
    pub player: Signer<'info>,
}
#[derive(Accounts)]
pub struct Reveal<'info> {
    #[account(mut)] pub round: Account<'info, Round>,
    /// CHECK: the recent-slot-hashes sysvar; the address is enforced.
    #[account(address = anchor_lang::solana_program::sysvar::slot_hashes::ID)]
    pub slot_hashes: UncheckedAccount<'info>,
    pub caller: Signer<'info>,
}
#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(mut, seeds = [b"config_v2"], bump = config.bump)]
    pub config: Account<'info, Config>,
    pub round: Account<'info, Round>,
    #[account(mut, close = player, seeds = [b"bet_v2", round.key().as_ref(), player.key().as_ref()], bump = bet.bump, has_one = player)]
    pub bet: Account<'info, Bet>,
    #[account(mut, seeds = [b"vault"], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    /// CHECK: receives the payout; tied to the bet by `has_one`.
    #[account(mut)] pub player: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[error_code]
pub enum E {
    BadConfig, WrongRoundId, BetsClosed, BadAmount, BadTarget, Insolvent, Overflow, NotFlying, AlreadyCashed,
    NotRevealable, NotRevealed, TooEarly, NoEntropy, OperatorCannotBet,
}
