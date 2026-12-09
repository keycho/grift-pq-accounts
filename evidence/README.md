# Evidence

`manifest.json` is the public record of one scripted run on Robinhood Chain testnet (chain 46630) on 2026-12-09:
the deployed contracts, every transaction of the recorded account
`0x86491E3628a6d48C217B53200c22eB5B50cAA3C3`, the attempts the contracts refused, and the result of the standalone
verifier. No AI model took part in the run. It is kept unchanged.

Check it yourself. This reads the chain and sends nothing:

```sh
pq-account-verify --account 0x86491E3628a6d48C217B53200c22eB5B50cAA3C3
```

Its summary line begins `VERIFIED: 90 checks passed, 0 failed`.

Notes on reading the manifest:

- It was written before this package existed. Paths such as `docs/pq-accounts/...` and the command
  `node pqaccount-verify.mjs --rpc ... --chain 46630 --account ...` refer to the repository and site the run was made
  from; the command above is the same verifier.
- `run.revision` names a commit of that repository, which is not this one.
- `counts.modelTests` reports local test results at that revision (contract tests, a differential test, a Lean
  model). Those tests are not part of this package and were not rerun here.
- The `history` section describes version 1, which is superseded.
