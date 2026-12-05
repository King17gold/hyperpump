# Hyperpump backend (operator service + API)

Runs the game rounds against the on-chain program and serves the website.

What it does
- Opens a round on-chain. There is no secret seed: the crash slot comes from the chain's own slot hashes.
- Once the crash slot has passed, calls `reveal` (anyone could; the program reads the hashes itself).
- Settles every bet (winners are paid from the vault). If a reveal is missed, it refunds the bets.
- Serves `GET /api/state` (current round, recent results), `GET /api/verify/:id`, `/api/balance`, `/api/nonce`, `POST /api/verify` and the website.
- The result is only shown after the round is revealed.

Setup
1. Build and deploy the program (see `../onchain/README.md`). Copy `onchain/target/idl/hyperpump.json` over `idl/hyperpump.json` (it carries your real program address).
2. Create an operator wallet, fund it on devnet, and call `initialize` once from it.
3. `npm install`
4. Set environment variables, then `npm start`:
   - `OPERATOR_KEYPAIR` path to the operator wallet json (keep it out of git)
   - `SOLANA_RPC_URL` your RPC URL (default devnet)
   - `PORT`, `DATA_DIR`, `IDL_PATH` (optional)
   - `RUN_OPERATOR=0` serves the API only

Tests: `npm test`. They cover the crash maths against the Rust program, the round loop against a fake chain (open, reveal timing, settle, retry, restart, missed reveal), the API, and the IDL encodings.

Not tested here: a real validator or devnet (unavailable in the workspace that wrote this). Expect to fix small integration issues on first run.

Known limits
- Randomness is the slot hash. A block producer has slight influence over its own slot's hash; consider ORAO VRF before large stakes.
- Round accounts are not closed after settlement, so the operator pays a little rent per round. Add a close instruction later.
- One operator process only. Do not run two against the same data directory.

Devnet scripts (run from `backend/`, wallet defaults to `~/.config/solana/id.json`)
- `node scripts/devnet-setup.js` creates the game config (min bet 0.05 SOL, max bet 1 SOL, payout cap 10x, edge 10%). Pass a number to add SOL to the vault.
- `node scripts/devnet-test-rounds.js 3 0.05` plays 3 full rounds with a separate test player (the operator wallet cannot bet): open, bet, cash out at 1.5x, reveal, settle.
