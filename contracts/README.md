# Contracts (reference source)

MIT. Unaudited. Deployed on Robinhood Chain testnet only.

These five files are the Solidity source of the contracts this package talks to, kept byte for byte as they were
compiled, so that they can be compared with the source published on Sourcify:

| File | Contract |
| --- | --- |
| `PQAccount.sol` | the account (deployed once as an implementation; each account is an EIP-1167 clone of it) |
| `PQAccountFactory.sol` | creates accounts with CREATE2 |
| `PQKeyRegistry.sol` | derives a key's on-chain form from its public key and records its hash |
| `IMLDSA65Verifier.sol` | the interface the account calls the verifier through |
| `TestToken.sol` | the valueless test token (PQT) |

The deployed bytecode is source-verified on Sourcify (exact match: bytecode and metadata hash), built with
solc 0.8.30, via IR, 1,000,000 optimizer runs, EVM version cancun. Addresses are in the top-level README. For
example: <https://repo.sourcify.dev/46630/0x5740ff9fCB7F3B5C093321D379C105a997216C91>. Source verification shows that
deployed code matches published source. It says nothing about whether that source is correct.

## The verifier is not in this directory

The ML-DSA-65 verifier is `ZKNOX_dilithium65` from <https://github.com/ZKNoxHQ/ETHDILITHIUM> (MIT), used unchanged at
commit `ec2f7e61c1f130da920994ff344a7d5c14a79469`.
It is not copied here. `PQKeyRegistry.sol` imports `ethdilithium/ZKNOX_shake_fast.sol` from that project, so these
files do not compile on their own: to build them, add that repository as a dependency and map `ethdilithium/` to its
`src` directory. This package does not need a build; it ships the ABIs it uses in `src/protocol.js` and the code
hashes it accepts in `src/data/pins.json`.

## Paths in comments

Because the files are unchanged, a few comments refer to paths in the repository they were developed in
(`docs/pq-accounts/SPEC.md`, `vendor/ethdilithium`, `js/pqaccount/mldsa.js`). Here those are `docs/SPEC.md`, the
ETHDILITHIUM repository linked above, and `src/mldsa.js`.
