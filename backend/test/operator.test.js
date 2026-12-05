import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Operator } from '../src/operator.js';
import { Store } from '../src/store.js';
import { crashOffset, multiplierAt } from '../src/core.js';
import { makeServer } from '../src/api.js';
import { entries } from './core.test.js';

// A chain that follows the program's rules, with a slot counter the test controls. Slot hashes come from a fixed salt.
class FakeChain {
  constructor(salt = 3) { this.s = 100; this.salt = salt; this.rounds = {}; this.next = 1; this.betsBy = {}; this.log = []; this.failSettle = 0; this.failReveal = 0; }
  async slot() { return this.s; }
  async nextRoundId() { return this.next; }
  async round(id) { return this.rounds[id] || null; }
  async openRound(id) { assert.equal(id, this.next); this.next++; this.rounds[id] = { id, startSlot: this.s + 60, revealDeadline: this.s + 60 + 400 + 60, openSlot: this.s, status: 0, edgeBps: 1000, maxWinX100: 1000 }; }
  async crashOffset(r) {
    const all = entries(r.startSlot, 405, this.salt).filter(e => e.slot < this.s); // only slots that already happened
    return crashOffset({ startSlot: r.startSlot, roundId: r.id, edgeBps: r.edgeBps, now: this.s, entries: all });
  }
  async reveal(id) {
    if (this.failReveal-- > 0) throw new Error('rpc busy');
    assert.notEqual(await this.crashOffset(this.rounds[id]), null, 'program rejects reveal before the crash slot');
    this.rounds[id].status = 1; this.log.push(['reveal', id]);
  }
  async bets(id) { return (this.betsBy[id] || []).slice(); }
  async settle(b) { if (this.failSettle-- > 0) throw new Error('rpc busy'); this.betsBy[b.roundId] = this.betsBy[b.roundId].filter(x => x !== b); this.log.push(['settle', b.roundId]); }
  async refund(b) { this.betsBy[b.roundId] = this.betsBy[b.roundId].filter(x => x !== b); this.log.push(['refund', b.roundId]); }
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hp-'));
// First slot at which the fake chain has produced the block that crashes the round.
const crashSlotOf = (chain, r) => r.startSlot + crashOffset({ startSlot: r.startSlot, roundId: r.id, edgeBps: r.edgeBps, now: r.startSlot + 1000, entries: entries(r.startSlot, 405, chain.salt) });

test('full round: open, wait for the crash slot, reveal, settle, start the next round', async () => {
  const chain = new FakeChain(), store = new Store(tmp()), op = new Operator({ chain, store });
  await op.tick(); const r = store.current; assert.equal(r.phase, 'open');
  chain.betsBy[1] = [{ roundId: 1, address: 'b1' }, { roundId: 1, address: 'b2' }];
  const crashSlot = crashSlotOf(chain, r);
  chain.s = r.startSlot; await op.tick(); assert.equal(store.current.phase, 'open', 'must not reveal at the start');
  chain.s = crashSlot; await op.tick(); assert.equal(store.current.phase, 'open', 'the crash slot itself has not finished yet');
  chain.s = crashSlot + 1; await op.tick(); assert.equal(store.current.phase, 'revealed');
  assert.equal(store.current.crashOffset, crashSlot - r.startSlot); assert.equal(store.current.crashX100, multiplierAt(crashSlot - r.startSlot));
  await op.tick(); assert.equal(chain.log.filter(l => l[0] === 'settle').length, 2);
  assert.equal(store.current.phase, 'settled');
  await op.tick(); assert.equal(store.current.id, 2, 'next round opened');
});
test('a failed reveal is retried', async () => {
  const chain = new FakeChain(), store = new Store(tmp()), op = new Operator({ chain, store });
  await op.tick(); const r = store.current; chain.failReveal = 1; chain.s = r.startSlot + 450;
  await op.tick(); assert.equal(store.current.phase, 'open'); await op.tick(); assert.equal(store.current.phase, 'revealed');
});
test('failed settlements are retried, not dropped', async () => {
  const chain = new FakeChain(), store = new Store(tmp()), op = new Operator({ chain, store });
  await op.tick(); const r = store.current; chain.betsBy[1] = [{ roundId: 1, address: 'b1' }]; chain.failSettle = 1;
  chain.s = r.startSlot + 450; await op.tick(); await op.tick();
  assert.equal(store.current.phase, 'revealed', 'first settle failed, round stays open for retry');
  await op.tick(); assert.equal(store.current.phase, 'settled');
});
test('restart after a crash picks the round up and still reveals', async () => {
  const dir = tmp(), chain = new FakeChain(); let store = new Store(dir); let op = new Operator({ chain, store });
  await op.tick();
  store = new Store(dir); op = new Operator({ chain, store }); // process restarted
  assert.equal(store.current.phase, 'open'); chain.s = store.current.startSlot + 450; await op.tick(); assert.equal(store.current.phase, 'revealed');
});
test('a crash between saving the round and opening it on-chain does not open twice', async () => {
  const dir = tmp(), chain = new FakeChain(); const store = new Store(dir);
  store.put({ id: 1, phase: 'pending-open' });
  await new Operator({ chain, store }).tick(); assert.equal(store.current.phase, 'open'); assert.equal(chain.next, 2);
  store.current.phase = 'pending-open'; store.update(store.current); // pretend we crashed right after the on-chain open
  await new Operator({ chain, store: new Store(dir) }).tick(); assert.equal(chain.next, 2);
});
test('a round nobody reveals in time is refunded', async () => {
  const chain = new FakeChain(), store = new Store(tmp()), op = new Operator({ chain, store });
  await op.tick(); const r = store.current; chain.betsBy[1] = [{ roundId: 1, address: 'b1' }];
  chain.s = r.revealDeadline + 1; await op.tick(); assert.equal(store.current.phase, 'expired');
  await op.tick(); assert.equal(store.current.phase, 'settled'); assert.deepEqual(chain.log, [['refund', 1]]);
});
test('the API shows the result only after the round is revealed', async () => {
  const chain = new FakeChain(), store = new Store(tmp()), op = new Operator({ chain, store });
  await op.tick(); const r = store.current;
  const srv = makeServer({ store, chain }).listen(0); await new Promise(res => srv.once('listening', res));
  const base = `http://127.0.0.1:${srv.address().port}`;
  let body = await (await fetch(base + '/api/state')).text(); assert.ok(!body.includes('crashX100') && !body.includes('crashOffset'));
  assert.equal((await fetch(base + '/api/verify/1')).status, 404);
  chain.s = r.startSlot + 450; await op.tick();
  body = await (await fetch(base + '/api/state')).text(); assert.ok(body.includes('crashX100'));
  const v = await (await fetch(base + '/api/verify/1')).json(); assert.equal(v.crashOffset, store.current.crashOffset);
  srv.close();
});
