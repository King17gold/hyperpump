//! Hyperpump: escrowed crash game with commit-reveal rounds.
//!
//! Flow per round:
//!  1. operator `open_round` with commit = sha256(server_seed). Bets are open until `start_slot`.
//!  2. players `place_bet` (SOL goes to the vault). They may set an auto cash-out target.
//!  3. from `start_slot` the multiplier follows hyperpump_core::multiplier_at(slot - start_slot).
//!     A player's `cash_out` transaction records the slot it landed in.
//!  4. anyone holding the seed calls `reveal`, but not before the multiplier has reached the crash point.
//!     The program checks the seed against the commit and fixes the crash point.
//!  5. anyone calls `settle_bet`. Winners are paid from the vault. If nobody reveals before
//!     `reveal_deadline`, anyone can `refund_bet` and every stake is returned in full.
use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use hyperpump_core as core;

declare_id!("Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkg476zPFsLnS"); // placeholder: run `anchor keys sync`

pub const MIN_BET: u64 = 10_000_000; // 0.01 SOL
const OPEN: u8 = 0;
const REVEALED: u8 = 1;

#[program]
pub mod hyperpump {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, max_bet: u64, max_win_x100: u32, window_slots: u64, reveal_slots: u64) -> Result<()> {
        require!(max_bet >= MIN_BET, E::BadConfig);
        require!((200..=core::MAX_CRASH_X100).contains(&max_win_x100), E::BadConfig);
        require!(window_slots >= 15 && reveal_slots >= 150, E::BadConfig);
        let c = &mut ctx.accounts.config;
        c.authority = ctx.accounts.authority.key();
        c.next_round_id = 1;
        c.reserved = 0;
        c.max_bet = max_bet;
        c.max_win_x100 = max_win_x100;
        c.window_slots = window_slots;
        c.reveal_slots = reveal_slots;
        c.bump = ctx.bumps.config;
        c.vault_bump = ctx.bumps.vault;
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

    pub fn open_round(ctx: Context<OpenRound>, round_id: u64, commit: [u8; 32]) -> Result<()> {
        let c = &mut ctx.accounts.config;
        require!(round_id == c.next_round_id, E::WrongRoundId);
        c.next_round_id += 1;
        let now = Clock::get()?.slot;
        let r = &mut ctx.accounts.round;
        r.id = round_id;
        r.commit = commit;
        r.open_slot = now;
        r.start_slot = now + c.window_slots;
        r.reveal_deadline = r.start_slot + core::MAX_SLOTS + c.reveal_slots;
        r.status = OPEN;
        r.crash_x100 = 0;
        r.bump = ctx.bumps.round;
        Ok(())
    }

    pub fn place_bet(ctx: Context<PlaceBet>, amount: u64, target_x100: u32) -> Result<()> {
        let c = &mut ctx.accounts.config;
        let r = &ctx.accounts.round;
        require!(r.status == OPEN && Clock::get()?.slot < r.start_slot, E::BetsClosed);
        require!(amount >= MIN_BET && amount <= c.max_bet, E::BadAmount);
        require!(target_x100 == 0 || (target_x100 > 100 && target_x100 <= c.max_win_x100), E::BadTarget);
        let vault_after = ctx.accounts.vault.lamports().checked_add(amount).ok_or(E::Overflow)?;
        transfer(CpiContext::new(ctx.accounts.system_program.to_account_info(), Transfer {
            from: ctx.accounts.player.to_account_info(), to: ctx.accounts.vault.to_account_info() }), amount)?;
        c.reserved = c.reserved.checked_add(core::reserve_for(amount, c.max_win_x100)).ok_or(E::Overflow)?;
        // Vault must be able to pay every open bet at the maximum multiplier.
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

    /// Anyone with the seed may reveal. The program, not the operator, computes the crash point.
    pub fn reveal(ctx: Context<Reveal>, seed: [u8; 32]) -> Result<()> {
        let r = &mut ctx.accounts.round;
        let now = Clock::get()?.slot;
        require!(r.status == OPEN && now >= r.start_slot && now <= r.reveal_deadline, E::NotRevealable);
        require!(core::verify_commit(&seed, &r.commit), E::BadSeed);
        let crash = core::crash_x100(&seed, r.id);
        // Revealing ends cash-outs, so it is only allowed once the crash moment has passed.
        require!(now >= r.start_slot + core::slots_until(crash), E::TooEarly);
        r.crash_x100 = crash;
        r.status = REVEALED;
        emit!(Revealed { round_id: r.id, crash_x100: r.crash_x100 });
        Ok(())
    }

    pub fn settle_bet(ctx: Context<Settle>) -> Result<()> {
        let (r, b, c) = (&ctx.accounts.round, &ctx.accounts.bet, &mut ctx.accounts.config);
        require!(r.status == REVEALED, E::NotRevealed);
        let cash_mult = if b.cashout_slot == 0 { 0 } else { core::multiplier_at(b.cashout_slot.saturating_sub(r.start_slot)) };
        let outcome = core::settle(b.amount, b.target_x100, cash_mult, r.crash_x100, c.max_win_x100);
        c.reserved = c.reserved.saturating_sub(core::reserve_for(b.amount, c.max_win_x100));
        if let core::Outcome::Win(pay) = outcome {
            let seeds: &[&[u8]] = &[b"vault", &[c.vault_bump]];
            transfer(CpiContext::new_with_signer(ctx.accounts.system_program.to_account_info(), Transfer {
                from: ctx.accounts.vault.to_account_info(), to: ctx.accounts.player.to_account_info() }, &[seeds]), pay)?;
        }
        Ok(())
    }

    /// If the seed was never revealed in time, every stake comes back in full.
    pub fn refund_bet(ctx: Context<Settle>) -> Result<()> {
        let (r, b, c) = (&ctx.accounts.round, &ctx.accounts.bet, &mut ctx.accounts.config);
        require!(r.status == OPEN && Clock::get()?.slot > r.reveal_deadline, E::TooEarly);
        c.reserved = c.reserved.saturating_sub(core::reserve_for(b.amount, c.max_win_x100));
        let seeds: &[&[u8]] = &[b"vault", &[c.vault_bump]];
        transfer(CpiContext::new_with_signer(ctx.accounts.system_program.to_account_info(), Transfer {
            from: ctx.accounts.vault.to_account_info(), to: ctx.accounts.player.to_account_info() }, &[seeds]), b.amount)
    }
}

#[account]
#[derive(InitSpace)]
pub struct Config { pub authority: Pubkey, pub next_round_id: u64, pub reserved: u64, pub max_bet: u64, pub max_win_x100: u32,
    pub window_slots: u64, pub reveal_slots: u64, pub bump: u8, pub vault_bump: u8 }
#[account]
#[derive(InitSpace)]
pub struct Round { pub id: u64, pub commit: [u8; 32], pub open_slot: u64, pub start_slot: u64, pub reveal_deadline: u64,
    pub status: u8, pub crash_x100: u32, pub bump: u8 }
#[account]
#[derive(InitSpace)]
pub struct Bet { pub round_id: u64, pub player: Pubkey, pub amount: u64, pub target_x100: u32, pub cashout_slot: u64, pub bump: u8 }

#[event]
pub struct Revealed { pub round_id: u64, pub crash_x100: u32 }

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init, payer = authority, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [b"vault"], bump)]
    pub vault: SystemAccount<'info>,
    #[account(mut)] pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct Vault<'info> {
    #[account(seeds = [b"config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"vault"], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    #[account(mut)] pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct OpenRound<'info> {
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    #[account(init, payer = authority, space = 8 + Round::INIT_SPACE, seeds = [b"round".as_ref(), &round_id.to_le_bytes()], bump)]
    pub round: Account<'info, Round>,
    #[account(mut)] pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct PlaceBet<'info> {
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    pub round: Account<'info, Round>,
    #[account(init, payer = player, space = 8 + Bet::INIT_SPACE, seeds = [b"bet", round.key().as_ref(), player.key().as_ref()], bump)]
    pub bet: Account<'info, Bet>,
    #[account(mut, seeds = [b"vault"], bump = config.vault_bump)]
    pub vault: SystemAccount<'info>,
    #[account(mut)] pub player: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct CashOut<'info> {
    pub round: Account<'info, Round>,
    #[account(mut, seeds = [b"bet", round.key().as_ref(), player.key().as_ref()], bump = bet.bump, has_one = player)]
    pub bet: Account<'info, Bet>,
    pub player: Signer<'info>,
}
#[derive(Accounts)]
pub struct Reveal<'info> {
    #[account(mut)] pub round: Account<'info, Round>,
    pub caller: Signer<'info>,
}
#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    pub round: Account<'info, Round>,
    #[account(mut, close = player, seeds = [b"bet", round.key().as_ref(), player.key().as_ref()], bump = bet.bump, has_one = player)]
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
    NotRevealable, BadSeed, NotRevealed, TooEarly,
}
