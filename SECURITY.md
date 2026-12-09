# Security

**Status: Robinhood Chain testnet. Unaudited. Not for real funds.**

The contracts, the ML-DSA-65 verifier they call, the key registry's arithmetic and these tools have had no
professional security review. Do not send anything of value to an account made with them.

## Reporting a vulnerability

Open a private security advisory on this repository: the **Security** tab, then **Report a vulnerability**. Please do
not open a public issue for something that could be used against an account.

Useful in a report:

- what is affected: a contract (which address), the command-line tools, the signer, the MCP adapter, or the SDK;
- how to reproduce it, on a local chain if you can;
- what an attacker gains.

Never include a key file, a seed, a gas wallet key or a signer token in a report. If a report needs a key to
reproduce, generate a fresh one and say how.

## What counts

- A signature, or anything else, that makes an account accept an action its owner, operator or recovery key did not
  authorize; a payment outside a grant's terms; a replay.
- A key the registry accepts that it should refuse, or a difference between the registry's key derivation and
  FIPS 204.
- The tools signing something other than what they showed, sending a key, seed or token anywhere, writing a key file
  with loose permissions, overwriting a key file, or accepting an address whose code is not the pinned code.
- The signer answering without its bearer token, listening beyond 127.0.0.1, or signing outside its limits.
- The MCP adapter exposing anything other than `pq_account_status` and `pq_pay`.

## Known limits, not vulnerabilities

These are stated in the README and in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md):

- The chain, its relayers and its consensus are classical.
- The key registry cannot prove that a key was generated honestly or that anyone holds its secret.
- A stolen owner key can withdraw everything; recovery does not reverse payments.
- An agent that can reach the signer can spend its grant, and no more than its grant.
- An agent that can read the operator key file has the key. Separation is the operating system's.
- Key files are 0600 files holding a seed. There is no hardware-backed storage.
- A signature made offline (`--epoch`, `--nonce`) is not preceded by a check of the code at the account.
