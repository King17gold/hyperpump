import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import anchor from '@coral-xyz/anchor';
import { Keypair } from '@solana/web3.js';
import { Chain } from '../src/chain.js';
const idl = JSON.parse(fs.readFileSync(new URL('../idl/hyperpump.json', import.meta.url), 'utf8'));
const mk = () => new Chain({ rpcUrl: 'http://127.0.0.1:1', keypair: Keypair.generate(), idl });
test('the generated IDL loads and encodes the calls the operator makes', () => {
  const c = mk().program.coder;
  assert.equal(c.instruction.encode('openRound', { roundId: new anchor.BN(7) }).length, 8 + 8);
  assert.equal(c.instruction.encode('reveal', {}).length, 8);
  assert.equal(c.instruction.encode('settleBet', {}).length, 8);
  const s = { minBet: new anchor.BN(1), maxBet: new anchor.BN(2), maxWinX100: 1000, edgeBps: 1000 };
  assert.equal(c.instruction.encode('initialize', { s, windowSlots: new anchor.BN(30), revealSlots: new anchor.BN(60) }).length, 8 + 8 + 8 + 4 + 4 + 8 + 8);
  assert.equal(c.instruction.encode('updateSettings', { s }).length, 8 + 24);
});
test('the program exposes no way to supply randomness', () => {
  const reveal = idl.instructions.find(i => i.name === 'reveal');
  assert.deepEqual(reveal.args, []);
  assert.ok(!idl.instructions.find(i => i.name === 'open_round').args.some(a => a.name !== 'round_id'));
});
test('bet accounts start with round_id right after the discriminator (the filter the operator uses)', async () => {
  const chain = mk();
  const buf = await chain.program.coder.accounts.encode('bet', { roundId: new anchor.BN(12345), player: Keypair.generate().publicKey,
    amount: new anchor.BN(1), targetX100: 0, cashoutSlot: new anchor.BN(0), bump: 1 });
  const expected = Buffer.alloc(8); expected.writeBigUInt64LE(12345n);
  assert.deepEqual(Buffer.from(buf).subarray(8, 16), expected);
});
