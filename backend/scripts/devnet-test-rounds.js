// Plays full rounds on devnet: open -> bet -> cash out -> reveal -> settle.
// Usage: node scripts/devnet-test-rounds.js [rounds] [betSol]   (default 3 rounds, 0.02 SOL)
// The operator wallet plays too. That is fine on devnet, and exactly what must be blocked on mainnet.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chain, loadKeypair } from '../src/chain.js';
import { newSeed, commitOf, crashX100, slotsUntil } from '../src/core.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const LAMPORTS = 1_000_000_000;
const keyFile = process.env.OPERATOR_KEYPAIR || path.join(os.homedir(), '.config/solana/id.json');
const chain = new Chain({
  rpcUrl: process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com',
  keypair: loadKeypair(keyFile),
  idl: JSON.parse(fs.readFileSync(path.join(here, '../idl/hyperpump.json'), 'utf8')),
});
const rounds = Number(process.argv[2] ?? 3), betSol = Number(process.argv[3] ?? 0.02);
const CASHOUT_AT = 150; // try to cash out at 1.50x
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitSlot = async target => { for (;;) { const s = await chain.slot(); if (s >= target) return s; await sleep(150); } };
const me = chain.keypair.publicKey;
if (!(await chain.config())) { console.error('Run devnet-setup.js first.'); process.exit(1); }

let totalDelta = 0;
for (let i = 1; i <= rounds; i++) {
  const before = await chain.connection.getBalance(me);
  const id = await chain.nextRoundId();
  const seed = newSeed(), crash = crashX100(seed, id);
  await chain.openRound(id, commitOf(seed));
  const r = await chain.round(id);
  await chain.placeBet(id, Math.round(betSol * LAMPORTS), 0);
  console.log(`\nRound ${id}: bet ${betSol} SOL placed, waiting for take-off ...`);
  await waitSlot(r.startSlot);
  let cashed = false;
  if (crash > CASHOUT_AT + 10) { // only try to cash out if the plane is going to get there
    await waitSlot(r.startSlot + slotsUntil(CASHOUT_AT));
    try { await chain.cashOut(id); cashed = true; } catch (e) { console.log('  cash-out failed:', String(e.message).slice(0, 120)); }
  }
  await waitSlot(r.startSlot + slotsUntil(crash) + 3);
  await chain.reveal(id, seed);
  for (const b of await chain.bets(id)) await chain.settle(b);
  const after = await chain.connection.getBalance(me);
  const delta = (after - before) / LAMPORTS;
  totalDelta += delta;
  console.log(`  crashed at ${(crash / 100).toFixed(2)}x | cashed out: ${cashed ? 'yes @1.5x' : 'no'} | wallet change ${delta.toFixed(4)} SOL (includes small network/rent fees)`);
}
console.log(`\nDone. ${rounds} rounds, net wallet change ${totalDelta.toFixed(4)} SOL.`);
const cfg = await chain.config();
console.log('Reserved liability left in vault accounting:', Number(cfg.reserved), '(should be 0)');
