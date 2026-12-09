# PQ accounts: connecting an agent

Testnet only. Unaudited. Not for real funds.

The agent stays where it is, on whatever model and runtime it already uses. It gets one new capability, "pay under my
grant", through a signer whose key it cannot read. Nothing in this package calls a model.

```
agent runtime -- MCP (stdio) --> pq-account-mcp -- HTTP, localhost, bearer --> pq-account-signer -- transaction --> PQ account
  (no key)                        (no key)                                      (operator key only)                 (enforces the grant)
```

## Three separate surfaces

| Surface | Holds | Can do |
| --- | --- | --- |
| Read-only: `pq_account_status` (MCP), `pq-account status`, `pq-account-verify` | nothing | read the chain |
| Worker: `pq_pay` (MCP), the signer's `POST /v1/pay` | the operator key of one grant | pay within that grant |
| Owner and recovery: `pq-account grant`, `revoke`, `rekey`, `rotate-owner`, `withdraw`, `recover` and the rest | an owner or recovery key, used by a person | everything else |

The signer and the MCP adapter contain no owner or recovery code path. An agent given the MCP server cannot grant,
revoke, withdraw, rotate or recover, whatever it is told.

## Set-up

```sh
# the owner, once (the owner key stays offline afterwards)
pq-account keygen --role owner --out owner.json
pq-account keygen --role recovery --out recovery.json
pq-account create --owner owner.json --recovery recovery.json --recovery-delay 2d --relayer-key-file gas.key

# the operator, on the machine the signer will run on
pq-account keygen --role operator --out operator.json
pq-account pubkey --key operator.json --out operator.pub.json      # send this file to the owner

# the owner grants a mandate to that public key
pq-account grant --account <account> --key owner.json --operator operator.pub.json \
  --recipients <a>,<b> --max-per-payment 1000000 --total 20000000 --valid-for 7d --grant-id agent-1 \
  --relay --relayer-key-file gas.key

# the operator runs the signer, as a user the agent is not
pq-account-signer --key operator.json --account <account> --grant agent-1 --relayer-key-file gas.key
```

- An account takes a key only if the key registry has derived it from its public key. `create` and `--relay` register
  the keys they introduce. Without `--relay`, register the key yourself; anyone may send it, for any key:
  `pq-account register --pub operator.pub.json --relayer-key-file gas.key`.
- Give the owner a public key file, not a hash. The registry shows a key is well-formed; it does not show who holds
  it. The owner answers for the operator key it enrolls.
- Every authorization expires. Owner and recovery commands take `--expires-in <duration>` (default `10m`) and show
  the time in the review before signing. The signer gives each payment 2 minutes (`--valid-for <seconds>`).

## The signer

```
pq-account-signer --key <operator key file> --account <address> --grant <grant id or name>
    [--network robinhood-testnet | --rpc <url> --chain <id>]
    [--port 8791] [--token-file <file>] [--relayer-key-file <file>]
    [--max-per-request <units>] [--recipients a,b] [--per-minute <n>] [--valid-for <seconds>]
```

| Request | Auth | Answer |
| --- | --- | --- |
| `GET /healthz` | none | `{ "ok": true }` |
| `GET /v1/status` | bearer | the grant as the chain has it, and the signer's limits |
| `POST /v1/pay` `{ "to": address, "amount": "units" }` | bearer | signs, and relays if a gas wallet is configured |

Errors from `/v1/pay`: `bad-request` (400), `unauthorized` (401), `recipient-not-allowed`, `over-payment-limit`,
`over-allowance` (403), `grant-not-usable`, `payment-pending` (409), `rate-limited` (429), `clock-mismatch`,
`relay-failed`, `failed` (502).

It listens on 127.0.0.1 only. The bearer token is 32 random bytes in a 0600 file (default
`<key file>.signer-token`), compared in constant time. The signer refuses a token file that other users can read, and
refuses to start if the account's code is not the pinned code. It logs payments (amount, recipient, nonce, transaction
hash), never the key or the token.

## The MCP adapter

`pq-account-mcp` is a stdio MCP server. It holds no key and forwards two tools to the signer:

| Tool | Input | Effect |
| --- | --- | --- |
| `pq_account_status` | none | read-only: token, recipients, limit per payment, allowance left, window |
| `pq_pay` | `to` (address), `amount` (integer string of token units) | a payment under the grant |

Environment: `PQ_SIGNER_URL` (default `http://127.0.0.1:8791`, loopback only), `PQ_SIGNER_TOKEN_FILE` (required),
`PQ_MCP_READ_ONLY=1` (status tool only).

Generic MCP client definition: command `pq-account-mcp`, no args, env as above. The README has the exact
configuration for Claude Code and what is known for OpenClaw.

## What the signer protects, and what it does not

- The agent never has the key, so it cannot copy it, sign anything but a payment, or keep paying after the signer
  stops.
- The agent **can** ask for payments, and every request the grant allows will be signed. A prompt-injected agent can
  spend the grant. The bound on that is the grant, enforced on chain, and the signer's tighter local limits
  (`--max-per-request`, `--recipients`, `--per-minute`).
- The separation is only as good as the operating system's. An agent process that can read the key file or the
  signer's memory has the key; one that can read the token file can make requests. Run the signer as another user or
  on another machine.
- The signer reads the grant from its RPC. The chain id comes from its own configuration and it stops if the RPC
  disagrees; it refuses if the RPC's clock is more than 5 minutes from its own. A lying RPC can still make it refuse,
  or sign a payment the real chain rejects. It cannot make the account accept anything outside the grant.
- One payment at a time: while a signed payment is neither on chain nor expired, the signer answers
  `payment-pending` instead of signing another, so a retry does not become a second payment.
- A signer that relays spends its gas wallet. That wallet's balance is the most it can lose in fees.

## Afterwards

The owner can `revoke` the grant (the agent's next payment is refused), `rekey` it to a new operator key (same
budget, what is left of it), or let it expire. To check any account:
`pq-account-verify --account <account>`.
