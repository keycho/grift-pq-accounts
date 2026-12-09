# Changelog

## 0.1.0 (2026-12-09)

First public package. Protocol `grift.world/pq-account/v2`. Robinhood Chain testnet. Unaudited.

- `pq-account`: keys, gas wallet, account creation, key registration, test-token mint, grants, payments, revocation,
  re-keying, owner rotation, withdrawal, recovery, status.
- `pq-account-signer`: the operator's local signer (127.0.0.1, bearer token).
- `pq-account-mcp`: an MCP server over stdio with two tools, `pq_account_status` and `pq_pay`.
- `pq-account-verify`: independent verification of an account's history from chain data.
- SDK modules: `client`, `protocol`, `mldsa`, `keystore`, `audit`, `signer`, `model`, `network`.
- A built-in network profile, `robinhood-testnet`, used when no network is given.
- The tools refuse flags they do not know, and compare the code at an account with pinned code hashes before an
  online signature, before relaying and before finalizing.
- There is no deployment command: the package works with the deployed testnet contracts, or with any deployment of
  the same pinned code given by `--rpc`, `--chain` and `--factory`.
