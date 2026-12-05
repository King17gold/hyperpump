// Plays full rounds on devnet: open -> bet -> cash out -> reveal -> settle.
// Usage: node scripts/devnet-test-rounds.js [rounds] [betSol]   (default 3 rounds, 0.05 SOL)
// The operator wallet is NOT allowed to bet (the program refuses it), so a separate test player is used.
// It is created once, saved next to your Solana key, and funded from the operator wallet.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { Chain, loadKeypair } from '../src/chain.js';
import { multiplierAt, slotsUntil } from '../src/core.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const LAMPORTS = 1_000_000_000;
const rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const idl = JSON.parse(fs.readFileSync(path.join(here, '../idl/hyperpump.json'), 'utf8'));
const opKey = loadKeypair(process.env.OPERATOR_KEYPAIR || path.join(os.homedir(), '.config/solana/id.json'));
const playerFile = path.join(os.homedir(), '.config/solana/hyperpump-test-player.json');
let player;
if (fs.existsSync(playerFile)) player = loadKeypair(playerFile);
else { player = Keypair.generate(); fs.writeFileSync(playerFile, JSON.stringify([...player.secretKey]), { mode: 0o600 }); }
const op = new Chain({ rpcUrl, keypair: opKey, idl });
const pl = new Chain({ rpcUrl, keypair: player, idl });
const rounds = Number(process.argv[2] ?? 3), betSol = Number(process.argv[3] ?? 0.05);
const CASHOUT_AT = 150; // try to cash out at 1.50x
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitSlot = async target => { for (;;) { const s = await op.slot(); if (s >= target) return s; await sleep(150); } };
if (!(await op.config())) { console.error('Run devnet-setup.js first.'); process.exit(1); }

const need = Math.round((betSol * rounds + 0.05) * LAMPORTS);
const have = await op.connection.getBalance(player.publicKey);
if (have < need) {
  console.log('Funding the test player', player.publicKey.toBase58(), 'with', ((need - have) / LAMPORTS).toFixed(3), 'SOL from the operator wallet ...');
  await sendAndConfirmTransaction(op.connection, new Transaction().add(SystemProgram.transfer({ fromPubkey: opKey.publicKey, toPubkey: player.publicKey, lamports: need - have })), [opKey]);
}

let net = 0;
for (let i = 1; i <= rounds; i++) {
  const before = await op.connection.getBalance(player.publicKey);
  const id = await op.nextRoundId();
  await op.openRound(id);
  const r = await op.round(id);
  if (i === 1) { // the operator wallet must not be able to bet
    try { await op.placeBet(id, Math.round(betSol * LAMPORTS), 0); console.log('  WARNING: the operator wallet was allowed to bet'); }
    catch { console.log('  check: operator wallet bet was refused, as designed'); }
  }
  await pl.placeBet(id, Math.round(betSol * LAMPORTS), 0);
  console.log(`\nRound ${id}: bet ${betSol} SOL placed, waiting for take-off ...`);
  await waitSlot(r.startSlot + slotsUntil(CASHOUT_AT));
  let cashed = false;
  try { await pl.cashOut(id); cashed = true; } catch (e) { console.log('  cash-out failed:', String(e.message).slice(0, 120)); }
  let off = null;
  while (off === null) { await sleep(300); await waitSlot(r.startSlot + 1); off = await op.crashOffset(r); }
  await op.reveal(id);
  for (const b of await op.bets(id)) await op.settle(b);
  const delta = (await op.connection.getBalance(player.publicKey) - before) / LAMPORTS;
  net += delta;
  console.log(`  crashed at ${(multiplierAt(off) / 100).toFixed(2)}x (slot ${off}) | cash-out sent: ${cashed ? 'yes @~1.5x' : 'no'} | player wallet change ${delta.toFixed(4)} SOL (includes small fees)`);
}
console.log(`\nDone. ${rounds} rounds, player net ${net.toFixed(4)} SOL.`);
const cfg = await op.config();
console.log('Reserved liability left in vault accounting:', Number(cfg.reserved), '(should be 0)');
