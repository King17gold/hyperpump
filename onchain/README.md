# Hyperpump on-chain (Solana, Anchor 0.31)

Status: compiles natively and the round maths is unit-tested. NOT yet built to SBF, deployed or run on a validator. NOT audited.

## What is tested here
cargo test -p hyperpump-core --release
- commit/seed check, crash point is deterministic and between 1.00x and 1000x
- return to player about 96-97% at 1.5x, 2x, 5x and 10x targets (200,000 rounds each)
- multiplier curve reaches 10x after about 78 slots (~31 s)
- settlement rules: exit must be below the crash, earlier of auto/manual exit wins, payout capped

## Build and deploy (on your machine, with Solana CLI + Anchor 0.31 installed)
anchor keys sync && anchor build && anchor deploy --provider.cluster devnet
Start on devnet. Do not use mainnet funds until the checklist below is done.

## Before any real money
1. Randomness: the operator knows the seed from the start and can refuse to reveal. Add an on-chain randomness source (Switchboard or ORAO VRF), or mix in a slot hash taken after bets close, and bar the operator wallets from betting.
2. Independent security audit of the program.
3. Legal: gambling licence and country blocks for every place you serve.
4. Vault limits: keep max_bet and max_win_x100 small until the program has run a long time on devnet.
5. Integration tests on a local validator (not possible in the workspace that wrote this).
