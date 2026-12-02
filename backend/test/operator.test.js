import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Operator } from '../src/operator.js';
import { Store } from '../src/store.js';
import { crashX100, slotsUntil, verifyCommit } from '../src/core.js';
import { makeServer } from '../src/api.js';

// A chain that follows the program's rules, with a slot counter the test controls.
class FakeChain {
  constructor() { this.s = 100; this.rounds = {}; this.next = 1; this.betsBy = {}; this.log = []; this.failSettle = 0; }
  async slot() { return this.s; }
  async nextRoundId() { return this.next; }
  async round(id) { return this.rounds[id] || null; }
  async openRound(id, commit) { assert.equal(id, this.next); this.next++; this.rounds[id] = { commit, startSlot: this.s + 60, revealDeadline: this.s + 60 + 400 + 150, openSlot: this.s, status: 0 }; }
  async reveal(id, seed) {
    const r = this.rounds[id]; assert.ok(verifyCommit(seed, r.commit), 'seed must match the commit');
    assert.ok(this.s >= r.startSlot + slotsUntil(crashX100(seed, id)), 'program rejects early reveal');
    r.status = 1; this.log.push(['reveal', id]);
  }
  async bets(id) { return (this.betsBy[id] || []).slice(); }
  async settle(b) { if (this.failSettle-- > 0) throw new Error('rpc busy'); this.betsBy[b.roundId] = this.betsBy[b.roundId].filter(x => x !== b); this.log.push(['settle', b.roundId]); }
  async refund(b) { this.betsBy[b.roundId] = this.betsBy[b.roundId].filter(x => x !== b); this.log.push(['refund', b.roundId]); }
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hp-'));

test('full round: open, wait for the crash, reveal, settle, start the next round', async () => {
  const chain = new FakeChain(), store = new Store(tmp()), op = new Operator({ chain, store });
  await op.tick(); const r = store.current; assert.equal(r.phase, 'open');
  chain.betsBy[1] = [{ roundId: 1, address: 'b1' }, { roundId: 1, address: 'b2' }];
  chain.s = r.startSlot; await op.tick(); assert.equal(store.current.phase, 'open', 'must not reveal at the start');
  chain.s = r.startSlot + slotsUntil(r.crashX100) + 2; await op.tick(); assert.equal(store.current.phase, 'open', 'margin not reached');
  chain.s += 1; await op.tick(); assert.equal(store.current.phase, 'revealed');
  await op.tick(); assert.equal(chain.log.filter(l => l[0] === 'settle').length, 2);
  assert.equal(store.current.phase, 'settled');
  await op.tick(); assert.equal(store.current.id, 2, 'next round opened');
});
test('failed settlements are retried, not dropped', async () => {
  const chain = new FakeChain(), store = new Store(tmp()), op = new Operator({ chain, store });
  await op.tick(); const r = store.current; chain.betsBy[1] = [{ roundId: 1, address: 'b1' }]; chain.failSettle = 1;
  chain.s = r.startSlot + slotsUntil(r.crashX100) + 10; await op.tick(); await op.tick();
  assert.equal(store.current.phase, 'revealed', 'first settle failed, round stays open for retry');
  await op.tick(); assert.equal(store.current.phase, 'settled');
});
test('restart after a crash keeps the same seed and still reveals', async () => {
  const dir = tmp(), chain = new FakeChain(); let store = new Store(dir); let op = new Operator({ chain, store });
  await op.tick(); const seed = store.current.seed;
  store = new Store(dir); op = new Operator({ chain, store }); // process restarted
  assert.equal(store.current.seed, seed); chain.s = store.current.startSlot + 450; await op.tick(); assert.equal(store.current.phase, 'revealed');
});
test('a crash between saving the seed and opening the round does not open twice', async () => {
  const dir = tmp(), chain = new FakeChain(); const store = new Store(dir);
  store.put({ id: 1, phase: 'pending-open', seed: '11'.repeat(32), commit: '22'.repeat(32), crashX100: 150 });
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
test('the seed file is private and the API never leaks a live seed', async () => {
  const dir = tmp(), chain = new FakeChain(), store = new Store(dir), op = new Operator({ chain, store });
  await op.tick(); const r = store.current;
  assert.equal(fs.statSync(path.join(dir, 'rounds.json')).mode & 0o077, 0, 'file must not be readable by others');
  const srv = makeServer({ store, chain }).listen(0); await new Promise(r => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  let body = await (await fetch(base + '/api/state')).text();
  assert.ok(!body.includes(r.seed) && !body.includes('crashX100'), 'live round must not expose seed or crash'); assert.ok(body.includes(r.commit));
  assert.equal((await fetch(base + '/api/verify/1')).status, 404);
  chain.s = r.startSlot + 450; await op.tick();
  body = await (await fetch(base + '/api/state')).text(); assert.ok(body.includes(r.seed));
  const v = await (await fetch(base + '/api/verify/1')).json(); assert.equal(v.commitMatches, true); assert.equal(v.crashX100, r.crashX100);
  srv.close();
});
