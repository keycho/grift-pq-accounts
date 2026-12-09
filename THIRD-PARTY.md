# Third-party software

This package is MIT licensed. It depends on the packages below; none of their code is copied into this repository.
Versions are those in `package-lock.json`. Licence names are from each package's own `package.json`; every package ships a licence file, and those of the five
direct dependencies were read and are MIT.

## Direct dependencies

| Package | Version | Licence | Used for |
| --- | --- | --- | --- |
| `@modelcontextprotocol/sdk` | 1.32.1 | MIT | the MCP server in `pq-account-mcp` and the client in the example |
| `@noble/hashes` | 1.8.0 | MIT | SHAKE and Keccak for the on-chain key form |
| `@noble/post-quantum` | 0.7.1 | MIT | ML-DSA-65 key generation, signing and verification |
| `viem` | 2.58.10 | MIT | ABI encoding, RPC calls, the gas wallet's transactions |
| `zod` | 4.6.7 | MIT | input schemas of the MCP tools |

Nothing in the dependency tree is under a licence other than MIT, ISC, BSD-2-Clause or BSD-3-Clause.

## All installed packages (115)

| Package | Version | Licence |
| --- | --- | --- |
| `@adraffy/ens-normalize` | 1.11.1 | MIT |
| `@hono/node-server` | 2.1.11 | MIT |
| `@modelcontextprotocol/sdk` | 1.32.1 | MIT |
| `@noble/ciphers` | 2.4.0 | MIT |
| `@noble/curves` | 2.4.0 | MIT |
| `@noble/curves > @noble/hashes` | 2.4.0 | MIT |
| `@noble/hashes` | 1.8.0 | MIT |
| `@noble/post-quantum` | 0.7.1 | MIT |
| `@noble/post-quantum > @noble/hashes` | 2.4.0 | MIT |
| `@scure/base` | 1.2.6 | MIT |
| `@scure/bip32` | 1.7.0 | MIT |
| `@scure/bip32 > @noble/curves` | 1.9.7 | MIT |
| `@scure/bip39` | 1.6.0 | MIT |
| `abitype` | 1.2.3 | MIT |
| `accepts` | 2.0.0 | MIT |
| `ajv` | 8.20.0 | MIT |
| `ajv-formats` | 3.0.1 | MIT |
| `body-parser` | 2.4.0 | MIT |
| `body-parser > content-type` | 2.1.0 | MIT |
| `bytes` | 3.1.2 | MIT |
| `call-bind-apply-helpers` | 1.0.2 | MIT |
| `call-bound` | 1.0.4 | MIT |
| `content-disposition` | 2.0.1 | MIT |
| `content-type` | 1.0.5 | MIT |
| `cookie` | 0.7.2 | MIT |
| `cookie-signature` | 1.2.2 | MIT |
| `cors` | 2.8.6 | MIT |
| `cross-spawn` | 7.1.2 | MIT |
| `debug` | 4.4.3 | MIT |
| `depd` | 2.0.0 | MIT |
| `dunder-proto` | 1.0.1 | MIT |
| `ee-first` | 1.1.1 | MIT |
| `encodeurl` | 2.0.3 | MIT |
| `es-define-property` | 1.0.1 | MIT |
| `es-errors` | 1.3.0 | MIT |
| `es-object-atoms` | 1.1.2 | MIT |
| `escape-html` | 1.0.3 | MIT |
| `etag` | 1.8.1 | MIT |
| `eventemitter3` | 5.0.1 | MIT |
| `eventsource` | 3.0.7 | MIT |
| `eventsource-parser` | 3.1.1 | MIT |
| `express` | 5.3.0 | MIT |
| `express > content-type` | 2.1.0 | MIT |
| `express-rate-limit` | 8.7.5 | MIT |
| `fast-deep-equal` | 3.1.3 | MIT |
| `fast-uri` | 3.1.9 | BSD-3-Clause |
| `finalhandler` | 2.1.1 | MIT |
| `forwarded` | 0.2.0 | MIT |
| `fresh` | 2.0.0 | MIT |
| `function-bind` | 1.1.2 | MIT |
| `get-intrinsic` | 1.3.0 | MIT |
| `get-proto` | 1.0.1 | MIT |
| `gopd` | 1.2.0 | MIT |
| `has-symbols` | 1.1.0 | MIT |
| `hasown` | 2.0.4 | MIT |
| `hono` | 4.13.24 | MIT |
| `http-errors` | 2.0.1 | MIT |
| `iconv-lite` | 0.7.3 | MIT |
| `inherits` | 2.0.4 | ISC |
| `ip-address` | 10.7.7 | MIT |
| `ipaddr.js` | 1.9.1 | MIT |
| `is-promise` | 4.0.0 | MIT |
| `isexe` | 2.0.0 | ISC |
| `isows` | 1.0.7 | MIT |
| `jose` | 6.3.1 | MIT |
| `json-schema-traverse` | 1.0.0 | MIT |
| `json-schema-typed` | 8.0.2 | BSD-2-Clause |
| `math-intrinsics` | 1.1.0 | MIT |
| `media-typer` | 1.1.1 | MIT |
| `merge-descriptors` | 2.0.0 | MIT |
| `mime-db` | 1.54.0 | MIT |
| `mime-types` | 3.0.2 | MIT |
| `ms` | 2.1.3 | MIT |
| `negotiator` | 1.1.0 | MIT |
| `negotiator > content-type` | 2.1.0 | MIT |
| `object-assign` | 4.1.1 | MIT |
| `object-inspect` | 1.14.0 | MIT |
| `on-finished` | 2.4.2 | MIT |
| `once` | 1.4.0 | ISC |
| `ox` | 0.14.45 | MIT |
| `ox > @noble/ciphers` | 1.3.0 | MIT |
| `ox > @noble/curves` | 1.9.1 | MIT |
| `parseurl` | 1.3.3 | MIT |
| `path-key` | 3.1.1 | MIT |
| `path-to-regexp` | 8.4.2 | MIT |
| `pkce-challenge` | 5.0.2 | MIT |
| `proxy-addr` | 2.0.8 | MIT |
| `qs` | 6.17.1 | BSD-3-Clause |
| `range-parser` | 1.3.0 | MIT |
| `raw-body` | 3.0.2 | MIT |
| `require-from-string` | 2.0.2 | MIT |
| `router` | 2.3.0 | MIT |
| `safer-buffer` | 2.1.2 | MIT |
| `send` | 1.2.1 | MIT |
| `serve-static` | 2.2.1 | MIT |
| `setprototypeof` | 1.2.0 | ISC |
| `shebang-command` | 2.0.0 | MIT |
| `shebang-regex` | 3.0.0 | MIT |
| `side-channel` | 1.1.1 | MIT |
| `side-channel-list` | 1.0.1 | MIT |
| `side-channel-map` | 1.0.1 | MIT |
| `side-channel-weakmap` | 1.0.2 | MIT |
| `statuses` | 2.0.2 | MIT |
| `toidentifier` | 1.0.1 | MIT |
| `type-is` | 2.1.0 | MIT |
| `type-is > content-type` | 2.1.0 | MIT |
| `unpipe` | 1.0.0 | MIT |
| `vary` | 1.1.2 | MIT |
| `viem` | 2.58.10 | MIT |
| `viem > @noble/curves` | 1.9.1 | MIT |
| `which` | 2.0.2 | ISC |
| `wrappy` | 1.0.2 | ISC |
| `ws` | 8.21.0 | MIT |
| `zod` | 4.6.7 | MIT |
| `zod-to-json-schema` | 3.25.2 | ISC |

A `>` marks a copy nested under another package.

## Not a dependency, but referenced

| Project | Licence | How it is used |
| --- | --- | --- |
| [ZKNoxHQ/ETHDILITHIUM](https://github.com/ZKNoxHQ/ETHDILITHIUM), contract `ZKNOX_dilithium65`, commit `ec2f7e61c1f130da920994ff344a7d5c14a79469` | MIT | The deployed ML-DSA-65 verifier, used unchanged. Its source is not copied here. `contracts/PQKeyRegistry.sol` imports its `ZKNOX_shake_fast.sol`. |
