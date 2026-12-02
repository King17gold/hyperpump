import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import anchor from '@coral-xyz/anchor';
import { Keypair, Connection } from '@solana/web3.js';
import { Chain } from '../src/chain.js';
const idl = JSON.parse(fs.readFileSync(new URL('../idl/hyperpump.json', import.meta.url), 'utf8'));
test('the generated IDL loads and encodes the calls the operator makes', () => {
  const chain = new Chain({ rpcUrl: 'http://127.0.0.1:1', keypair: Keypair.generate(), idl });
  const c = chain.program.coder;
  const ix = c.instruction.encode('openRound', { roundId: new anchor.BN(7), commit: Array(32).fill(9) });
  assert.equal(ix.length, 8 + 8 + 32);
  assert.equal(c.instruction.encode('reveal', { seed: Array(32).fill(1) }).length, 8 + 32);
  assert.equal(c.instruction.encode('settleBet', {}).length, 8);
});
test('bet accounts start with round_id right after the discriminator (the filter the operator uses)', async () => {
  const chain = new Chain({ rpcUrl: 'http://127.0.0.1:1', keypair: Keypair.generate(), idl });
  const buf = await chain.program.coder.accounts.encode('bet', { roundId: new anchor.BN(12345), player: Keypair.generate().publicKey,
    amount: new anchor.BN(1), targetX100: 0, cashoutSlot: new anchor.BN(0), bump: 1 });
  const expected = Buffer.alloc(8); expected.writeBigUInt64LE(12345n);
  assert.deepEqual(Buffer.from(buf).subarray(8, 16), expected);
});
