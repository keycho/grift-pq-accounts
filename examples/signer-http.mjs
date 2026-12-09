#!/usr/bin/env node
// A CUSTOM AGENT, THE SHORT WAY: talk to a running pq-account-signer over its HTTP API. No model, no MCP.
// The agent holds no key. It holds the signer's bearer token, which lets it ask for payments the grant allows.
//
//   PQ_SIGNER_TOKEN_FILE=operator.json.signer-token node examples/signer-http.mjs <recipient> <amount in token units>
//   PQ_SIGNER_URL defaults to http://127.0.0.1:8791
import { readFileSync } from 'node:fs';
import { checkAuthorization } from 'grift-pq-accounts/client';

const [to, amount] = process.argv.slice(2);
if (!to || !amount || !process.env.PQ_SIGNER_TOKEN_FILE) { console.error('usage: PQ_SIGNER_TOKEN_FILE=<file> node examples/signer-http.mjs <recipient> <amount>'); process.exit(2); }
const url = process.env.PQ_SIGNER_URL || 'http://127.0.0.1:8791';
const headers = { authorization: `Bearer ${readFileSync(process.env.PQ_SIGNER_TOKEN_FILE, 'utf8').trim()}`, 'content-type': 'application/json' };

// 1. what may I pay right now?
const status = await fetch(`${url}/v1/status`, { headers }).then((r) => r.json());
console.log('grant usable:', status.ok, '| remaining:', status.remaining, '| most per payment:', status.maxPerPayment, '| recipients:', status.recipients);
if (!status.ok) { console.error(status.why); process.exit(1); }

// 2. pay. The signer checks its own limits, signs with the operator key, and relays if it was given a gas wallet.
const res = await fetch(`${url}/v1/pay`, { method: 'POST', headers, body: JSON.stringify({ to, amount: String(amount) }) });
const paid = await res.json();
if (res.status !== 200) { console.error(`refused (${res.status}):`, paid.error, '-', paid.detail); process.exit(1); }

if (paid.relayed) console.log('paid:', paid.amount, 'units to', paid.to, '| transaction', paid.tx);
else {
  // 3. a signer without a gas wallet returns the signed authorization. Anyone may relay it; check it first with the SDK.
  console.log('signed, not relayed. The authorization checks off chain:', checkAuthorization(paid.authorization).ok);
  console.log('relay it with: pq-account relay --auth <file> --relayer-key-file <gas wallet>');
}
