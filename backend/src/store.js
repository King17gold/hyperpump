// Keeps the operator's secret seeds on disk so a restart can still reveal them. The file is private (0600).
// The seed is written BEFORE the commit is sent on-chain, so a crash can never lose a seed for a live round.
import fs from 'node:fs';
import path from 'node:path';
export class Store {
  constructor(dir) {
    this.file = path.join(dir, 'rounds.json');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.db = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : { rounds: {}, current: null };
  }
  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.db), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  get current() { return this.db.current === null ? null : this.db.rounds[this.db.current]; }
  put(r) { this.db.rounds[r.id] = r; this.db.current = r.id; this.save(); }
  update(r) { this.db.rounds[r.id] = r; this.save(); }
  recent(n = 20) {
    return Object.values(this.db.rounds).sort((a, b) => b.id - a.id).slice(0, n);
  }
}
