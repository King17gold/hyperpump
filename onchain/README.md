# Hyperpump on-chain (Solana, Anchor 0.31)

Status: builds for SBF v3 and runs on Solana devnet (the earlier version was tested there). The randomness rewrite described below is NOT yet run on a validator. NOT audited.

## How the crash point is chosen
After a round starts, every slot is a coin flip decided by that slot's own blockhash (read from the recent-slot-hashes sysvar). Slot 0 crashes with probability = the house edge; slot k crashes with probability 1 - m(k-1)/m(k), so a player who exits at any multiplier has an expected return of exactly (1 - edge). Nobody, the operator included, can know a slot's outcome before it has happened. Anyone can call `reveal` once the crash slot has passed; there is no secret to withhold. If nobody reveals before the deadline, every stake is refunded.
Public settings (on-chain, visible to everyone): min bet, max bet, payout cap, house edge. The program refuses an edge above 10%. A bet is refused unless the vault can pay its maximum payout. The operator wallet cannot bet.
Known limits: a block producer has a little influence over the hash of its own slot (a dedicated VRF such as ORAO is stronger and should be added before large stakes). Players can only exit at slot granularity.

## What is tested here
cargo test -p hyperpump-core --release
- crash offsets are deterministic; undecided until the slots exist; forced end after 400 slots
- measured return to player matches the edge (0%, 3%, 10%) at 1.5x, 2x, 5x and 10x targets (150,000 rounds each)
- instant-crash rate equals the edge
- multiplier curve reaches 10x after about 78 slots (~31 s)
- settlement rules: paid the multiplier of the exit slot only if the round was still flying, earlier of auto/manual exit wins, payout capped
The on-chain `reveal` (slot-hash parsing, compute use) and `place_bet` operator ban still need a run on devnet.

## Build and deploy (on your machine, with Solana CLI + Anchor 0.31 installed)
cargo-build-sbf --arch v3 --manifest-path programs/hyperpump/Cargo.toml   # needs cargo-build-sbf 4.6+ (platform-tools v1.58)
solana program deploy target/deploy/hyperpump.so --program-id target/deploy/hyperpump-keypair.json
python3 scripts/gen-idl.py   # regenerates ../backend/idl/hyperpump.json
Start on devnet. Do not use mainnet funds until the checklist below is done.

## Before any real money
1. Randomness: slot-hash based now (see above). Consider a VRF (ORAO or Switchboard) before large stakes.
2. Independent security audit of the program.
3. Legal: gambling licence and country blocks for every place you serve.
4. Vault limits: keep max_bet and max_win_x100 small until the program has run a long time on devnet.
5. Integration tests on a local validator (not possible in the workspace that wrote this).
