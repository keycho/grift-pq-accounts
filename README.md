# grift-pq-accounts

Command-line tools and a JavaScript SDK for GRIFT PQ accounts.

**Status: Robinhood Chain testnet. Unaudited. Not for real funds.**

A PQ account is a smart-contract token account on an EVM chain. Every key with authority over it is an ML-DSA-65
(FIPS 204) key, and the contract verifies each signature on chain, inside the transaction that uses it.

- The **owner key** grants and revokes spending authority, rotates itself, withdraws, and can cancel a recovery.
- An **operator key** (your agent) can pay under one grant: one token, listed recipients, a limit per payment, a
  total, a time window. It can do nothing else.
- The **recovery key** can start a recovery that installs new owner and recovery keys after a fixed delay.

Anyone can relay a signed message. The relayer is an ordinary wallet that pays the gas and gets no authority. The
account never reads who sent the transaction.

Protocol version: `grift.world/pq-account/v2`. Deployed on Robinhood Chain testnet (chain 46630).

If you prefer a browser, <https://www.grift.world/quantum/accounts/create> does the same in ten guided steps, with keys generated in the tab. Overview, deployed contracts and the recorded testnet run: <https://www.grift.world/quantum/accounts>. How this compares with related projects, and why no "first" is claimed: [docs/PRIOR-ART.md](docs/PRIOR-ART.md).

## What is in the package

| Command | What it does |
| --- | --- |
| `pq-account` | Keys, account creation, grants, owner and recovery actions, status |
| `pq-account-signer` | A local HTTP service that holds one operator key and signs payments under one grant |
| `pq-account-mcp` | A Model Context Protocol server (stdio) that gives an agent two tools: `pq_account_status` and `pq_pay` |
| `pq-account-verify` | Re-verifies an account's whole history from chain data. Sends nothing |

The same operations are available as functions: see [SDK](#sdk).

## Install

Node 20 or later.

```sh
npm install -g github:keycho/grift-pq-accounts
```

Without installing:

```sh
npx -y -p github:keycho/grift-pq-accounts pq-account-verify --account 0x86491E3628a6d48C217B53200c22eB5B50cAA3C3
```

That command reads the chain and re-verifies the recorded testnet account. Its summary line begins
`VERIFIED: 90 checks passed, 0 failed`.

## Network

The tools have one built-in network profile, `robinhood-testnet`, and use it when you give none of `--network`,
`--rpc`, `--chain`, `--profile`.

| Setting | Value |
| --- | --- |
| RPC | `https://rpc.testnet.chain.robinhood.com` |
| Chain id | 46630 |
| Factory | `0x34f851113eedfd741103Ed0b873FAa00ec3de5CA` |
| Test token (PQT, 6 decimals, no value, open mint) | `0x38fcAde7ef52BC42e59c359B5fFaab5B0b29dB4e` |
| Explorer | <https://explorer.testnet.chain.robinhood.com> |
| Faucet | <https://faucet.testnet.chain.robinhood.com> |

Explicit flags (`--rpc`, `--chain`, `--factory`, `--token`) override a `--profile <json>` file, which overrides the
built-in profile. If you give `--rpc` or `--chain` without `--network`, nothing from the testnet profile is assumed.
A flag the tools do not know is an error.

## Quickstart: from zero in about ten minutes

Work in an empty directory. Amounts are integers of the token's smallest unit: PQT has 6 decimals, so `1000000` is
one PQT.

Every owner and recovery command prints exactly what will be signed and waits for you to type `yes`. In a script,
pass `--yes` after reviewing the same output. Every signed message expires: `--expires-in` (default `10m`).

**1. Make a gas wallet.** An ordinary key that pays gas. It has no authority over any account.

```sh
pq-account gas-wallet new --out gas.key
```

It prints the wallet's address and the faucet URL, never the key.

**2. Fund it.** Open <https://faucet.testnet.chain.robinhood.com> and send testnet ETH to that address. The faucet is run by Robinhood Chain. When we read it on 2026-12-10 it sent 0.01 testnet ETH per request, once every 24 hours, and asked for a Cloudflare check and a Google account; one request is enough for this quickstart. The whole
quickstart registers six keys at about 10.3 million gas each and sends about eight more transactions at about
2 million gas each. For scale: the recorded testnet run in [`evidence/manifest.json`](evidence/manifest.json) made
27 accepted operations and 40 deliberately refused ones for about 0.0017 testnet ETH.

**3. Generate the keys.** One file per key, mode 0600, never overwritten. Back them up.

```sh
pq-account keygen --role owner --out owner.json
pq-account keygen --role recovery --out recovery.json
pq-account keygen --role operator --out operator.json
```

**4. Create the account.** This registers the owner and recovery public keys in the key registry, then creates the
account. The 60-second recovery delay is the minimum, chosen so step 11 is quick; use days for anything you keep.

```sh
pq-account create --owner owner.json --recovery recovery.json --recovery-delay 60s --relayer-key-file gas.key
```

Take `account` from the output, and choose a recipient (any address that is not the account; the gas wallet's
address will do):

```sh
export ACCOUNT=0x...
export SHOP=0x...
```

**5. Mint test tokens to the account.**

```sh
pq-account mint-test-tokens --account $ACCOUNT --amount 100000000 --relayer-key-file gas.key
```

**6. Grant the operator a mandate.** At most 5 PQT a payment, 50 PQT in total, to `$SHOP` only, for 7 days.

```sh
pq-account grant --account $ACCOUNT --key owner.json --operator operator.json --recipients $SHOP \
  --max-per-payment 5000000 --total 50000000 --valid-for 7d --grant-id demo --relay --relayer-key-file gas.key
```

`--grant-id demo` names the grant; its id is `keccak256("demo")`, and `--grant demo` means the same in every command.

**7. Start the signer.** In a second terminal, in the same directory:

```sh
pq-account-signer --key operator.json --account $ACCOUNT --grant demo --relayer-key-file gas.key
```

It listens on `http://127.0.0.1:8791` and writes its bearer token to `operator.json.signer-token` (mode 0600).

**8. Pay through the signer.**

```sh
curl -s -X POST http://127.0.0.1:8791/v1/pay \
  -H "authorization: Bearer $(cat operator.json.signer-token)" -H 'content-type: application/json' \
  -d "{\"to\":\"$SHOP\",\"amount\":\"1000000\"}"
```

The answer carries the transaction hash. A payment over the limit, or to another address, is refused.

**9. Revoke the grant.** The signer's next payment is refused.

```sh
pq-account revoke --account $ACCOUNT --key owner.json --grant demo --relay --relayer-key-file gas.key
```

**10. Rotate the owner key.** The account address does not change.

```sh
pq-account keygen --role owner --out owner2.json
pq-account rotate-owner --account $ACCOUNT --key owner.json --new-owner owner2.json --relay --relayer-key-file gas.key
```

**11. Recover.** The recovery key names a new owner key and a new recovery key. After the delay anyone can finalize.

```sh
pq-account keygen --role owner --out owner3.json
pq-account keygen --role recovery --out recovery2.json
pq-account recover --account $ACCOUNT --key recovery.json --new-owner owner3.json --new-recovery recovery2.json \
  --relay --relayer-key-file gas.key
```

Wait a little over 60 seconds, then:

```sh
pq-account finalize-recovery --account $ACCOUNT --relayer-key-file gas.key
```

Before the delay has passed the account answers `TooEarly`.

**12. Check and verify.**

```sh
pq-account status --account $ACCOUNT
pq-account-verify --account $ACCOUNT
```

`pq-account-verify` reads the account's history from the chain, re-verifies every ML-DSA-65 signature the account
accepted with a second implementation (`@noble/post-quantum`), replays the rules, and compares the result with the
chain. It exits non-zero if any check fails.

Notes:

- In real use the operator generates its own key and sends the owner only the public half:
  `pq-account pubkey --key operator.json --out operator.pub.json`. `--operator`, `--owner`, `--recovery`,
  `--new-owner` and `--new-recovery` all take a public key file.
- `PQ_RELAYER_KEY_FILE=gas.key` in the environment stands in for `--relayer-key-file gas.key`.
- Without `--relay`, a signing command prints an authorization (JSON). Anyone can submit it:
  `pq-account relay --auth <file> --relayer-key-file gas.key`. With `--epoch` and `--nonce` a signing command needs no
  network at all, so an owner key can stay on a machine that has none.
- `pq-account --help` lists every command.

## Connect your agent

The agent stays on whatever model and runtime it already uses. It gets one capability, "pay under my grant", through
a signer whose key it cannot read.

```
agent runtime -- MCP (stdio) --> pq-account-mcp -- HTTP, localhost, bearer --> pq-account-signer -- transaction --> PQ account
  (no key)                        (no key)                                      (operator key only)                 (enforces the grant)
```

The MCP server reads two environment variables: `PQ_SIGNER_URL` (default `http://127.0.0.1:8791`; a loopback address
is required) and `PQ_SIGNER_TOKEN_FILE` (the signer's token file; required). `PQ_MCP_READ_ONLY=1` exposes the status
tool only. It exposes no owner tool and no recovery tool. The network is the signer's: start the signer first, as in
quickstart step 7.

Run the signer as a different OS user from the agent, or on another machine, with the key file readable by that user
alone. An agent that can read the key file has the key. An agent that can read the token file can ask for payments,
and every request the grant allows will be signed: a prompt-injected agent can spend the grant, and no more than the
grant. [docs/AGENTS.md](docs/AGENTS.md) has the details.

### Claude Code

```sh
claude mcp add --env PQ_SIGNER_URL=http://127.0.0.1:8791 \
  --env PQ_SIGNER_TOKEN_FILE=/absolute/path/to/operator.json.signer-token \
  --transport stdio pq-account -- pq-account-mcp
```

Everything after `--` is the server command. Keep `--transport stdio` between `--env` and the server name: the
Claude Code documentation says a name placed directly after `--env` is read as another `KEY=value` pair. Add
`--scope project` to write the entry to the project's `.mcp.json` instead of your local configuration.

The equivalent `.mcp.json`:

```json
{
  "mcpServers": {
    "pq-account": {
      "command": "pq-account-mcp",
      "args": [],
      "env": {
        "PQ_SIGNER_URL": "http://127.0.0.1:8791",
        "PQ_SIGNER_TOKEN_FILE": "/absolute/path/to/operator.json.signer-token"
      }
    }
  }
}
```

If the package is not installed globally, use `"command": "npx"` and
`"args": ["-y", "-p", "github:keycho/grift-pq-accounts", "pq-account-mcp"]`.

Source: <https://code.claude.com/docs/en/mcp> (read 2026-12-09). The command above follows that page; it was not
executed while writing this README.

### OpenClaw

OpenClaw's documentation describes MCP server definitions saved under `mcp.servers` in the OpenClaw configuration,
managed with `openclaw mcp`. For a stdio server the documented fields are `command` (required), `args`, `env` and
`cwd`. With the documented `set` command, which takes one JSON object:

```sh
openclaw mcp set pq-account '{"command":"pq-account-mcp","args":[],"env":{"PQ_SIGNER_URL":"http://127.0.0.1:8791","PQ_SIGNER_TOKEN_FILE":"/absolute/path/to/operator.json.signer-token"}}'
```

What is confirmed from OpenClaw's documentation: the `mcp.servers` block; `openclaw mcp set <name> '<json>'`;
`openclaw mcp add <name> --command <cmd> --arg <arg> --env KEY=VALUE --cwd <dir>`; the stdio field names above; and
`openclaw mcp show <name> --json` to print what was saved. What is not confirmed: the path of the configuration file,
whether `add` accepts `--env` more than once (which is why `set` is used here), and the behaviour of this exact
command, which was not run against OpenClaw. Check it with `openclaw mcp show pq-account --json` and
`openclaw mcp doctor --probe`.

Sources: <https://docs.openclaw.ai/cli/mcp/registry.md>, <https://docs.openclaw.ai/cli/mcp/transports.md>,
<https://docs.openclaw.ai/gateway/config-extensions.md> (read 2026-12-09).

### Any other MCP client

The generic stdio server definition:

- command: `pq-account-mcp`
- args: none
- env: `PQ_SIGNER_URL=http://127.0.0.1:8791`, `PQ_SIGNER_TOKEN_FILE=<path to the signer's token file>`

### Custom agents

Two runnable examples, neither of which uses a model:

- [`examples/signer-http.mjs`](examples/signer-http.mjs) talks to the signer's HTTP API directly and checks a returned
  authorization with the SDK.
- [`examples/mcp-client.mjs`](examples/mcp-client.mjs) starts `pq-account-mcp` with the official MCP client, lists the
  tools, pays within the grant, and is refused over the limit, to a stranger, and for an owner tool that does not exist.

```sh
PQ_SIGNER_TOKEN_FILE=operator.json.signer-token node examples/signer-http.mjs $SHOP 250000
PQ_SIGNER_TOKEN_FILE=operator.json.signer-token node examples/mcp-client.mjs $SHOP 250000
```

The signer's HTTP API:

| Request | Auth | Answer |
| --- | --- | --- |
| `GET /healthz` | none | `{ "ok": true }` |
| `GET /v1/status` | bearer token | the grant as the chain has it, and the signer's own limits |
| `POST /v1/pay` with `{ "to": address, "amount": "units" }` | bearer token | `{ signed, relayed, tx, ... }`, or the signed authorization when the signer has no gas wallet |

Local limits tighter than the grant: `--max-per-request <units>`, `--recipients a,b`, `--per-minute <n>`.

## SDK

```js
import { client, protocol, mldsa, keystore, audit, signer, network } from 'grift-pq-accounts';
// or one module at a time: 'grift-pq-accounts/client', '/protocol', '/mldsa', '/keystore', '/audit', '/signer', '/model', '/network'

const net = network.NETWORKS['robinhood-testnet'];
const conn = client.connect({ rpc: net.rpc, chainId: net.chainId });

// read (nothing secret)
const check = await client.inspectAccount(conn, account);   // is the code at this address the pinned PQ account code?
const state = await client.readAccount(conn, account);      // epoch, key hashes, nonces, pending recovery
const grant = await client.readGrant(conn, account, grantId);

// authorize (one key, one message, built locally from the fields)
const key = keystore.loadKey('operator.json', 'operator');
const auth = await client.authorizeNow(conn, key.seed, account, 'pay', { grantId, to, amount: 1000000n });
client.checkAuthorization(auth);                             // { ok: true }: the message is its fields, the signature is the key's

// relay (any funded ordinary wallet; it has no authority)
const relayer = client.relayer(conn, gasWalletPrivateKey);
const receipt = await client.relay(conn, relayer, auth);
```

| Function | Module | Purpose |
| --- | --- | --- |
| `connect`, `relayer` | client | a chain connection; a gas-paying wallet |
| `inspectAccount` | client | compare the account, implementation, factory, verifier, key registry and Keccak helper with pinned code hashes |
| `readAccount`, `readGrant`, `readToken`, `listGrantIds` | client | read state |
| `authorize`, `authorizeNow` | client | sign one message; `authorizeNow` reads the epoch and nonce first and sets a deadline (default 10 minutes) |
| `checkAuthorization`, `callOf`, `simulate` | client | check an authorization off chain; the contract call it becomes; would the chain accept it |
| `relay`, `finalize`, `createAccount`, `predictAddress`, `computeAddress`, `registerKey` | client | send transactions from the relayer |
| `message`, `contextFor`, `KIND`, `VERSION`, `DOMAIN`, the ABIs | protocol | the message format |
| `sign`, `verify`, `publicKeyOf`, `expandKey`, `keyHashOf` | mldsa | ML-DSA-65 through `@noble/post-quantum`, and the on-chain key form |
| `createKey`, `loadKey`, `publicPart` | keystore | key files |
| `createSigner`, `loadOrCreateToken` | signer | the operator's signer, embeddable |
| `audit` | audit | what `pq-account-verify` runs |

`inspectAccount` is not called by `authorize` or `authorizeNow`. Call it yourself before signing for an address you
were given; the command-line tools do.

## Message format (version 2)

A signature is ML-DSA-65 in pure mode (not HashML-DSA) with a per-role context string
(`grift.world/pq-account/v2/owner`, `/operator`, `/recovery`) over:

```
abi.encode(DOMAIN, chainId, account, epoch, kind, nonce, deadline, fields)
DOMAIN = keccak256("grift.world/pq-account/v2")
types:   bytes32, uint256, address, uint32, uint8, uint64, uint48, bytes
```

A message is bound to one chain, one account, one key epoch, one action, one nonce and a deadline (unix seconds, the
last second the account accepts it). `fields` is the ABI encoding of the action's own values; a payment's are
`(bytes32 grantId, address token, address to, uint128 amount)`.

Kinds: grant 1, revoke 2, revokeAll 3, rekeyGrant 4, rotateOwner 5, withdraw 6, cancelRecovery 7,
scheduleRecoveryKey 8, pay 16, initiateRecovery 32.

A key is named by `keccak256` of the verifier's 38,112-byte expanded key form, which the key registry derives on
chain from the 1,952-byte FIPS 204 public key. An account accepts only registered keys. [docs/SPEC.md](docs/SPEC.md)
has the full rules.

## Deployed contracts (Robinhood Chain testnet, version 2)

| Contract | Address |
| --- | --- |
| PQAccountFactory | [`0x34f851113eedfd741103Ed0b873FAa00ec3de5CA`](https://explorer.testnet.chain.robinhood.com/address/0x34f851113eedfd741103Ed0b873FAa00ec3de5CA) |
| PQAccount implementation | [`0x5740ff9fCB7F3B5C093321D379C105a997216C91`](https://explorer.testnet.chain.robinhood.com/address/0x5740ff9fCB7F3B5C093321D379C105a997216C91) |
| PQKeyRegistry | [`0x8C5A75b29c88145260E836d6FF120fbe989E93Ac`](https://explorer.testnet.chain.robinhood.com/address/0x8C5A75b29c88145260E836d6FF120fbe989E93Ac) |
| ML-DSA-65 verifier (`ZKNOX_dilithium65`) | [`0xf492c54600637d7039676141699011237E59061B`](https://explorer.testnet.chain.robinhood.com/address/0xf492c54600637d7039676141699011237E59061B) |
| Keccak-f[1600] helper (pinned bytecode) | [`0x0fcAcC52c2b0b5036b03EF0A7A5c79eeB773f534`](https://explorer.testnet.chain.robinhood.com/address/0x0fcAcC52c2b0b5036b03EF0A7A5c79eeB773f534) |
| Test token PQT (no value) | [`0x38fcAde7ef52BC42e59c359B5fFaab5B0b29dB4e`](https://explorer.testnet.chain.robinhood.com/address/0x38fcAde7ef52BC42e59c359B5fFaab5B0b29dB4e) |
| Recorded account | [`0x86491E3628a6d48C217B53200c22eB5B50cAA3C3`](https://explorer.testnet.chain.robinhood.com/address/0x86491E3628a6d48C217B53200c22eB5B50cAA3C3) |

The five contracts that have Solidity source are source-verified on Sourcify (exact match). Reference source is in
[`contracts/`](contracts/). The verifier is `ZKNOX_dilithium65` from
<https://github.com/ZKNoxHQ/ETHDILITHIUM> (MIT), used unchanged and not copied here. Source verification shows that
deployed code matches published source. It is not a security review.

The record of the testnet run is [`evidence/manifest.json`](evidence/manifest.json).

## Fees

Gas is paid by whoever relays, in the chain's native coin, separately from the token allowance. The account never
pays gas, and an operator key cannot spend the account's tokens on fees.

| Call | Gas, about |
| --- | --- |
| A payment | 1.9 million |
| A grant | 2.1 million |
| A key registration | 10.3 million |

The most a call can cost its relayer is its gas limit times the gas price the relayer chose. A call that reverts
still costs the gas it used. A signer that relays its own payments spends its gas wallet as the agent asks for
payments; keep little in it and use `--per-minute`. Nothing here is hosted for you: you run the signer beside your
agent and choose your own RPC.

## Security model and limits

- **Unaudited.** The contracts, the ML-DSA-65 verifier, the key registry's arithmetic and these tools have had no
  professional security review. Testnet only, with a test token that has no value.
- **What a quantum attacker does not get:** a forged owner, operator or recovery authorization, short of breaking
  ML-DSA-65. No ECDSA key has authority over an account.
- **The chain and the relayers are classical.** Relayers sign transactions with ECDSA, and consensus, sequencing and
  bridges are classical. A relayer can decline to send a message or delay it. It cannot change one. A token whose
  issuer can freeze or move balances can do that to an account.
- **The key registry** rejects malformed keys and keys with an all-zero `t1` polynomial. It cannot prove a key was
  generated honestly, or that anyone holds its secret. Whoever enrolls a key answers for it. Generate keys with this
  tool on a machine you trust.
- **Recovery does not reverse payments.** It replaces lost or exposed keys after a delay and ends every grant.
  Someone who holds the owner key can withdraw everything at once and can cancel a recovery. Someone who holds the
  recovery key can take the account after the delay unless the owner cancels. If both keys are lost, the tokens are
  stuck.
- **An operator key, or a prompt-injected agent, can spend its grant**: at most the remaining allowance, in the
  grant's token, to its listed recipients, inside its window.
- **The Lean proof is of a model, not of the bytecode.** A Lean 4 model of the account rules exists outside this
  package, with theorems about that model. It treats ML-DSA-65 as an ideal signature and does not cover the verifier,
  the key registry's arithmetic, the EVM or the compiler. The deployed contracts are not formally verified.
- **Key files** hold a 32-byte seed in a 0600 file. There is no hardware-backed storage. `@noble/post-quantum` is not
  hardened against side channels from hostile software on the same machine.
- **Pinned code.** The tools accept an address as a PQ account only if its code and the code it depends on match the
  hashes in [`src/data/pins.json`](src/data/pins.json), and check this before an online signature. A signature made
  offline with `--epoch` and `--nonce` has no such check.
- **A lying RPC** can make the tools refuse, or produce a signature the real chain rejects. The chain id comes from
  configuration, and the tools stop if the RPC disagrees.

[docs/THREAT-MODEL.md](docs/THREAT-MODEL.md) has the full table. To report a vulnerability, see
[SECURITY.md](SECURITY.md).

## Development

```sh
npm ci
npm test
```

The tests run offline.

## Licence

MIT. See [LICENSE](LICENSE) and [THIRD-PARTY.md](THIRD-PARTY.md).
