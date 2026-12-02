// Public HTTP API. Never returns a seed before its round is revealed.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Operator } from './operator.js';
import { verifyCommit, crashX100 } from './core.js';
const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function pubkey(s) {
  if (typeof s !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return null;
  let n = 0n; for (const c of s) n = n * 58n + BigInt(A.indexOf(c));
  let h = n.toString(16); if (h.length % 2) h = '0' + h; if (n === 0n) h = '';
  const b = Buffer.concat([Buffer.alloc(s.match(/^1*/)[0].length), Buffer.from(h, 'hex')]);
  return b.length === 32 ? b : null;
}
export function makeServer({ store, chain, rpcUrl, publicDir }) {
  const nonces = new Map(), hits = new Map();
  setInterval(() => { hits.clear(); for (const [k, v] of nonces) if (v.exp < Date.now()) nonces.delete(k); }, 60000).unref();
  const send = (res, code, data) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x'), ip = req.socket.remoteAddress, address = u.searchParams.get('address');
      if (u.pathname.startsWith('/api/')) { const n = (hits.get(ip) || 0) + 1; hits.set(ip, n); if (n > 240) return send(res, 429, { error: 'slow down' }); }
      if (u.pathname === '/api/state') {
        const cur = store.current;
        return send(res, 200, { slot: chain ? await chain.slot() : null, round: cur && Operator.publicView(cur),
          recent: store.recent(20).filter(r => r.phase === 'revealed' || r.phase === 'settled').map(Operator.publicView) });
      }
      const m = u.pathname.match(/^\/api\/verify\/(\d+)$/);
      if (m) {
        const r = store.db.rounds[m[1]];
        if (!r || !(r.phase === 'revealed' || r.phase === 'settled')) return send(res, 404, { error: 'not revealed yet' });
        const seed = Buffer.from(r.seed, 'hex');
        return send(res, 200, { id: r.id, commitMatches: verifyCommit(seed, Buffer.from(r.commit, 'hex')), crashX100: crashX100(seed, r.id) });
      }
      if (u.pathname === '/api/balance') {
        if (!pubkey(address)) return send(res, 400, { error: 'bad address' });
        const r = await fetch(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(8000),
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [address] }) });
        const v = (await r.json()).result?.value;
        return Number.isFinite(v) ? send(res, 200, { lamports: v }) : send(res, 502, { error: 'rpc failed' });
      }
      if (u.pathname === '/api/nonce') {
        if (!pubkey(address) || nonces.size > 10000) return send(res, 400, { error: 'bad request' });
        const message = `Sign in to Hyperpump\nHost: ${req.headers.host}\nWallet: ${address}\nNonce: ${crypto.randomBytes(16).toString('hex')}\nThis does not send a transaction.`;
        nonces.set(address, { message, exp: Date.now() + 300000 }); return send(res, 200, { message });
      }
      if (u.pathname === '/api/verify' && req.method === 'POST') {
        let body = ''; for await (const c of req) { body += c; if (body.length > 2000) return send(res, 413, { error: 'too big' }); }
        const { address: a, signature } = JSON.parse(body), k = pubkey(a), n = nonces.get(a);
        if (!k || !n || n.exp < Date.now()) return send(res, 401, { error: 'sign in again' });
        const key = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: k.toString('base64url') }, format: 'jwk' });
        if (!crypto.verify(null, Buffer.from(n.message), key, Buffer.from(String(signature), 'base64'))) return send(res, 401, { error: 'bad signature' });
        nonces.delete(a); return send(res, 200, { ok: true });
      }
      if (u.pathname === '/' && publicDir) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end('<!doctype html>\n' + fs.readFileSync(path.join(publicDir, 'index.html'))); }
      send(res, 404, { error: 'not found' });
    } catch (e) { send(res, 500, { error: 'server error' }); }
  });
}
