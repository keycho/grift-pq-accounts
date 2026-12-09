import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NETWORKS, DEFAULT_NETWORK, builtinFor, settings } from '../src/network.js';
import * as index from '../src/index.js';
import { tmp } from './helpers.mjs';

test('the built-in profile is the Robinhood Chain testnet deployment', () => {
  assert.equal(DEFAULT_NETWORK, 'robinhood-testnet');
  const n = NETWORKS['robinhood-testnet'];
  assert.equal(n.rpc, 'https://rpc.testnet.chain.robinhood.com'); assert.equal(n.chainId, 46630);
  assert.equal(n.factory, '0x34f851113eedfd741103Ed0b873FAa00ec3de5CA'); assert.equal(n.token, '0x38fcAde7ef52BC42e59c359B5fFaab5B0b29dB4e');
  assert.equal(n.explorer, 'https://explorer.testnet.chain.robinhood.com'); assert.equal(n.faucet, 'https://faucet.testnet.chain.robinhood.com');
  assert.equal(n.testnet, true);
});

test('the profile is the default only when no chain was configured', () => {
  assert.equal(builtinFor({}).chainId, 46630);
  assert.equal(builtinFor({ network: 'robinhood-testnet', rpc: 'http://x' }).chainId, 46630);
  assert.deepEqual(builtinFor({ rpc: 'http://127.0.0.1:8545' }), {});
  assert.deepEqual(builtinFor({ chain: '31337' }), {});
  assert.deepEqual(builtinFor({ profile: 'net.json' }), {});
  assert.throws(() => builtinFor({ network: 'mainnet' }), /no such network/);
});

test('flags win over the profile file, which wins over the built-in profile', () => {
  assert.equal(settings([]).get('rpc'), 'https://rpc.testnet.chain.robinhood.com');
  assert.equal(settings([]).get('chainId', 'chain'), 46630);
  const s = settings(['--rpc', 'http://127.0.0.1:8545', '--chain', '31337']);
  assert.equal(s.get('rpc'), 'http://127.0.0.1:8545'); assert.equal(s.get('chainId', 'chain'), '31337');
  assert.equal(s.get('factory'), undefined, 'nothing from the testnet is assumed for another chain');
  assert.equal(s.get('token'), undefined);
  const f = join(tmp(), 'net.json'); writeFileSync(f, JSON.stringify({ rpc: 'http://file', chainId: 5, factory: '0xF' }));
  const p = settings(['--profile', f, '--chain', '6']);
  assert.equal(p.get('rpc'), 'http://file'); assert.equal(p.get('chainId', 'chain'), '6'); assert.equal(p.get('factory'), '0xF'); assert.equal(p.get('token'), undefined);
  const both = settings(['--network', 'robinhood-testnet', '--rpc', 'http://mine']);
  assert.equal(both.get('rpc'), 'http://mine'); assert.equal(both.get('factory'), NETWORKS['robinhood-testnet'].factory);
});

test('the package entry point exports its modules by name', () => {
  for (const k of ['client', 'protocol', 'mldsa', 'keystore', 'audit', 'signer', 'model', 'network']) assert.equal(typeof index[k], 'object', k);
  assert.equal(index.VERSION, 'grift.world/pq-account/v2');
  assert.equal(typeof index.client.authorizeNow, 'function'); assert.equal(typeof index.audit.audit, 'function'); assert.equal(typeof index.signer.createSigner, 'function');
});
