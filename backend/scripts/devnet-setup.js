// One-time devnet setup: create the game config and put SOL in the vault.
// Usage: node scripts/devnet-setup.js [vaultSol]   (default 5)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chain, loadKeypair } from '../src/chain.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const LAMPORTS = 1_000_000_000;
const keyFile = process.env.OPERATOR_KEYPAIR || path.join(os.homedir(), '.config/solana/id.json');
const chain = new Chain({
  rpcUrl: process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com',
  keypair: loadKeypair(keyFile),
  idl: JSON.parse(fs.readFileSync(path.join(here, '../idl/hyperpump.json'), 'utf8')),
});
const vaultSol = Number(process.argv[2] ?? 5);

const cfg = await chain.config();
if (cfg) {
  console.log('Game already initialised. Max bet:', Number(cfg.maxBet) / LAMPORTS, 'SOL, next round', Number(cfg.nextRoundId));
} else {
  const sig = await chain.initialize({
    maxBet: 0.1 * LAMPORTS,   // bet limit: 0.1 SOL
    maxWinX100: 2000,         // payouts capped at 20x (keeps the vault small while testing)
    windowSlots: 30,          // ~12 s to place bets
    revealSlots: 300,         // ~2 min grace for the operator to reveal, otherwise everyone is refunded
  });
  console.log('Initialised. tx', sig);
}
if (vaultSol > 0) {
  console.log('Funding vault with', vaultSol, 'SOL ...');
  console.log('tx', await chain.fundVault(Math.round(vaultSol * LAMPORTS)));
}
const bal = await chain.connection.getBalance(chain.vaultPda);
console.log('Vault', chain.vaultPda.toBase58(), 'holds', bal / LAMPORTS, 'SOL');
