// Entry point. Config comes from environment variables, never from code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chain, loadKeypair } from './chain.js';
import { Store } from './store.js';
import { Operator } from './operator.js';
import { makeServer } from './api.js';
const here = path.dirname(fileURLToPath(import.meta.url));
const need = k => { if (!process.env[k]) { console.error(`Missing ${k}. See README.md`); process.exit(1); } return process.env[k]; };
const rpcUrl = process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
const chain = new Chain({ rpcUrl, keypair: loadKeypair(need('OPERATOR_KEYPAIR')),
  idl: JSON.parse(fs.readFileSync(process.env.IDL_PATH || path.join(here, '../idl/hyperpump.json'), 'utf8')) });
const store = new Store(process.env.DATA_DIR || path.join(here, '../data'));
const op = new Operator({ chain, store, log: (...a) => console.log(new Date().toISOString(), ...a) });
makeServer({ store, chain, rpcUrl, publicDir: path.join(here, '../../web/public') })
  .listen(process.env.PORT || 3000, () => console.log('Hyperpump backend on :' + (process.env.PORT || 3000)));
if (process.env.RUN_OPERATOR !== '0') op.run();
