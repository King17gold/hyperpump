// One-time devnet setup: create the game config (public limits and house edge) and optionally add SOL to the vault.
// Usage: node scripts/devnet-setup.js [extraVaultSol]   (default 0; the vault may already hold SOL from an earlier setup)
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
const extra = Number(process.argv[2] ?? 0);

const cfg = await chain.config();
if (cfg) {
  console.log('Game already initialised. Min bet', Number(cfg.minBet) / LAMPORTS, 'Max bet', Number(cfg.maxBet) / LAMPORTS, 'SOL, edge', cfg.edgeBps / 100 + '%, payout cap', cfg.maxWinX100 / 100 + 'x, next round', Number(cfg.nextRoundId));
} else {
  const sig = await chain.initialize({
    minBet: 0.05 * LAMPORTS,  // about $5
    maxBet: 1 * LAMPORTS,     // 1 SOL
    maxWinX100: 1000,         // payouts capped at 10x. The vault must hold (cap x all stakes in a round), or the bet is refused
    edgeBps: 1000,            // published house edge: 10% (the program refuses anything above 10%)
    windowSlots: 30,          // ~12 s to place bets
    revealSlots: 60,          // grace for anyone to reveal before everyone is refunded (the program keeps this within the 512-slot hash window)
  });
  console.log('Initialised. tx', sig);
}
if (extra > 0) {
  console.log('Adding', extra, 'SOL to the vault ...');
  console.log('tx', await chain.fundVault(Math.round(extra * LAMPORTS)));
}
const bal = await chain.connection.getBalance(chain.vaultPda);
console.log('Vault', chain.vaultPda.toBase58(), 'holds', bal / LAMPORTS, 'SOL');
console.log('A bet is accepted only while vault >= payout cap x total stakes in the round. With the cap at 10x this vault covers about', (bal / LAMPORTS / 10).toFixed(2), 'SOL of stakes per round.');
