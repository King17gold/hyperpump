// Round loop. Talks to the chain only through the `chain` object, so tests can swap in a fake.
// There is no secret anywhere in this file: the crash point comes from the chain's own slot hashes, and anyone
// (not only this operator) can reveal a round once its crash slot has passed.
import { multiplierAt } from './core.js';
export class Operator {
  constructor({ chain, store, log = () => {} }) { this.chain = chain; this.store = store; this.log = log; this.failures = 0; }
  async tick() {
    const r = this.store.current;
    if (!r || r.phase === 'settled') return this.#newRound();
    const slot = await this.chain.slot();
    if (r.phase === 'pending-open') {
      const onChain = await this.chain.round(r.id);
      if (onChain) return this.#opened(r, onChain);
      await this.chain.openRound(r.id);
      return this.#opened(r, await this.chain.round(r.id));
    }
    if (r.phase === 'open') {
      if (slot > r.revealDeadline) { r.phase = 'expired'; this.store.update(r); this.log('round expired, refunding', r.id); return; }
      if (slot <= r.startSlot) return;
      const off = await this.chain.crashOffset(r);
      if (off === null) return; // the crash slot has not happened yet
      try { await this.chain.reveal(r.id); }
      catch (e) { this.log('reveal failed, will retry', String(e.message || e)); return; }
      r.phase = 'revealed'; r.crashOffset = off; r.crashX100 = multiplierAt(off); this.store.update(r); this.log('revealed', r.id, r.crashX100);
      return;
    }
    if (r.phase === 'revealed' || r.phase === 'expired') {
      const bets = await this.chain.bets(r.id);
      for (const b of bets) {
        try { r.phase === 'revealed' ? await this.chain.settle(b) : await this.chain.refund(b); this.failures = 0; }
        catch (e) { this.failures++; this.log('settle failed, will retry', String(e.message || e)); }
      }
      if ((await this.chain.bets(r.id)).length === 0) { r.phase = 'settled'; this.store.update(r); this.log('settled', r.id); }
    }
  }
  async #newRound() {
    const id = await this.chain.nextRoundId();
    const r = { id, phase: 'pending-open' };
    this.store.put(r);
    await this.chain.openRound(id);
    return this.#opened(r, await this.chain.round(id));
  }
  #opened(r, onChain) {
    Object.assign(r, { phase: 'open', startSlot: onChain.startSlot, revealDeadline: onChain.revealDeadline, openSlot: onChain.openSlot, edgeBps: onChain.edgeBps, maxWinX100: onChain.maxWinX100 });
    this.store.update(r); this.log('opened', r.id);
  }
  /** What the website shows. The result appears once the round is revealed. */
  static publicView(r) {
    const done = r.phase === 'revealed' || r.phase === 'settled';
    return { id: r.id, phase: r.phase, startSlot: r.startSlot, revealDeadline: r.revealDeadline, edgeBps: r.edgeBps, maxWinX100: r.maxWinX100,
      ...(done ? { crashOffset: r.crashOffset, crashX100: r.crashX100 } : {}) };
  }
  async run(intervalMs = 400, signal) {
    while (!signal?.aborted) {
      try { await this.tick(); } catch (e) { this.log('tick error', String(e.message || e)); }
      await new Promise(r => setTimeout(r, intervalMs));
    }
  }
}
