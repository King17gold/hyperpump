// Round loop. Talks to the chain only through the `chain` object, so tests can swap in a fake.
import { newSeed, commitOf, crashX100, slotsUntil } from './core.js';
export const REVEAL_MARGIN_SLOTS = 3; // reveal a few slots after the crash so no cash-out is cut off
export class Operator {
  constructor({ chain, store, log = () => {} }) { this.chain = chain; this.store = store; this.log = log; this.failures = 0; }
  async tick() {
    let r = this.store.current;
    if (!r || r.phase === 'settled') return this.#newRound();
    const slot = await this.chain.slot();
    if (r.phase === 'pending-open') {
      const onChain = await this.chain.round(r.id);
      if (onChain) return this.#opened(r, onChain);
      await this.chain.openRound(r.id, Buffer.from(r.commit, 'hex'));
      return this.#opened(r, await this.chain.round(r.id));
    }
    if (r.phase === 'open') {
      if (slot > r.revealDeadline) { r.phase = 'expired'; this.store.update(r); this.log('round expired, refunding', r.id); return; }
      if (slot >= r.startSlot + slotsUntil(r.crashX100) + REVEAL_MARGIN_SLOTS) {
        await this.chain.reveal(r.id, Buffer.from(r.seed, 'hex'));
        r.phase = 'revealed'; this.store.update(r); this.log('revealed', r.id, r.crashX100);
      }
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
    const seed = newSeed(), commit = commitOf(seed);
    const r = { id, phase: 'pending-open', seed: seed.toString('hex'), commit: commit.toString('hex'), crashX100: crashX100(seed, id) };
    this.store.put(r); // seed is safe on disk before anything is published
    await this.chain.openRound(id, commit);
    return this.#opened(r, await this.chain.round(id));
  }
  #opened(r, onChain) {
    r.phase = 'open'; r.startSlot = onChain.startSlot; r.revealDeadline = onChain.revealDeadline; r.openSlot = onChain.openSlot;
    this.store.update(r); this.log('opened', r.id);
  }
  /** What the public may see. The seed and crash point stay hidden until the round is revealed. */
  static publicView(r) {
    const done = r.phase === 'revealed' || r.phase === 'settled';
    return { id: r.id, commit: r.commit, phase: r.phase, startSlot: r.startSlot, revealDeadline: r.revealDeadline,
      ...(done ? { seed: r.seed, crashX100: r.crashX100 } : {}) };
  }
  async run(intervalMs = 400, signal) {
    while (!signal?.aborted) {
      try { await this.tick(); } catch (e) { this.log('tick error', String(e.message || e)); }
      await new Promise(r => setTimeout(r, intervalMs));
    }
  }
}
