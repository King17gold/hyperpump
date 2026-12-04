# Hyperpump backend (operator service + API)

Runs the game rounds against the on-chain program and serves the website.

What it does
- Opens a round on-chain with a hash (commit) of a secret seed. The seed is saved to disk (`data/rounds.json`, private file) before anything is published.
- Waits until the multiplier has passed the crash point, then reveals the seed. The program rejects an earlier reveal.
- Settles every bet (winners are paid from the vault). If a reveal is missed, it refunds the bets.
- Serves `GET /api/state` (current round, recent results), `GET /api/verify/:id`, `/api/balance`, `/api/nonce`, `POST /api/verify` and the website.
- The seed and crash point are never returned before the round is revealed.

Setup
1. Build and deploy the program (see `../onchain/README.md`). Copy `onchain/target/idl/hyperpump.json` over `idl/hyperpump.json` (it carries your real program address).
2. Create an operator wallet, fund it on devnet, and call `initialize` once from it.
3. `npm install`
4. Set environment variables, then `npm start`:
   - `OPERATOR_KEYPAIR` path to the operator wallet json (keep it out of git)
   - `SOLANA_RPC_URL` your RPC URL (default devnet)
   - `PORT`, `DATA_DIR`, `IDL_PATH` (optional)
   - `RUN_OPERATOR=0` serves the API only

Tests: `npm test` (12 tests). They cover the crash maths against the Rust program, the round loop against a fake chain (open, reveal timing, settle, retry, restart, missed reveal), seed secrecy in the API, and the IDL encodings.

Not tested here: a real validator or devnet (unavailable in the workspace that wrote this). Expect to fix small integration issues on first run.

Known limits
- The operator still knows each seed in advance. Before real money, add an on-chain random source (Switchboard or ORAO VRF) or a slot-hash mix, and block operator wallets from betting.
- Round accounts are not closed after settlement, so the operator pays a little rent per round. Add a close instruction later.
- One operator process only. Do not run two against the same data directory.

Devnet scripts (run from `backend/`, wallet defaults to `~/.config/solana/id.json`)
- `node scripts/devnet-setup.js 5` creates the game config (max bet 0.1 SOL, payout cap 20x) and puts 5 SOL in the vault.
- `node scripts/devnet-test-rounds.js 3 0.02` plays 3 full rounds on the real chain: open, bet, cash out at 1.5x, reveal, settle.
