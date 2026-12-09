# PQ accounts: prior art and what is different here

Sources were read on **2026-12-09** (first pass) and again on **2026-12-10** (second pass, which found the projects in the
first table). Descriptions are of what those pages and repositories said on those days, in our words; projects change. None
of these projects has reviewed, endorsed or partnered with this work. Where we read only a README or documentation and not
the contract source, the row says less.

## No "first" claim

We make none. The second pass looked for counterexamples and found them: on-chain post-quantum agent mandates with no
classical authority were published before our testnet run of 2026-12-09 (agentag v2, three days earlier; Hashgate and Ostra
earlier still, with hash-based signatures), and ML-DSA-65 agent payments with key rotation and delayed recovery exist under
a classical owner (Vaultice). The field is moving daily: about 25 post-quantum repositories for Robinhood Chain alone were
created between 2026-11-29 and 2026-12-09.

## Closest work

| Project | What it does | Where the PQ signature is checked | Where spending limits live | Classical key with authority | Network, date | Source |
|---|---|---|---|---|---|---|
| agentag v2 (MandateVault) | Owner-signed mandates and agent-signed ETH payments from a shared vault; bonded owners, merchant reports | on chain, ML-DSA-87 (skalenetwork/mldsa-solidity), in the paying transaction | on chain: lifetime cap, merchant allowlist, expiry, revocation | none in v2 (governor is an ML-DSA key id); no rotation or recovery | Base Sepolia, 2026-12-06 | [repo](https://github.com/enliven17/agentag-ethglobal), [MandateVault.sol](https://github.com/enliven17/agentag-ethglobal/blob/main/contracts/src/v2/MandateVault.sol) |
| Vaultice | One wallet contract per agent; agent pays over x402 | on chain, ML-DSA-65 per payment or batch; SLH-DSA for cold recovery | on chain: per-payment cap, daily limit, allowlist, STOP, per token | yes: owner is an address (sets rules, rotates agent key, withdraws); guardians are addresses | Robinhood Chain mainnet, 2026-12-05 | [repo](https://github.com/vaultice/vaultice), [VaulticeWallet.sol](https://github.com/vaultice/vaultice/blob/HEAD/contracts/contracts/wallet/VaulticeWallet.sol) |
| Hashgate | ERC-4337 account for AI payment agents | on chain, WOTS one-time signatures in validateUserOp, owner and agent | on chain: per-payment cap, total budget, expiry, payee allowlist | none claimed (paymaster admin manages gas deposit only) | QDay Aevum testnet, 2026-11-18 | [repo](https://github.com/vibhanshu-s/hashgate) (README only) |
| Ostra | USDG vault with agent key, policy and MCP server | on chain, WOTS (keccak), vault key and agent key | on chain: per-spend limit, daily budget, allowlists, expiry | optional ordinary-wallet guardians; upgrades gated by WOTS + 72 h | Robinhood Chain mainnet, Oct to Nov 2026 | [security](https://docs.ostraagent.xyz/security), [post-quantum](https://docs.ostraagent.xyz/post-quantum), [agents](https://docs.ostraagent.xyz/agents), [plugin](https://github.com/ostraagent/ostra-hermes) (docs only) |
| Ensure | Spending cards for agents; agent signs vouchers, merchant settles | on chain via QoreChain's pqcVerify precompile, ML-DSA-87 | on chain: total limit, per-merchant cap, allowlist, expiry, freeze | chain accounts are hybrid; freeze is a plain call; ed25519 key tops up gas | QoreChain testnet, 2026-12-01 | [repo](https://github.com/Rampop01/ensure) |
| Kaeon | Vault whose only owner is an ML-DSA-65 key; one agent session | on chain, ML-DSA-65, owner actions only | on chain: one token, daily limit, expiry | agent is an ordinary (ECDSA) address within its limit; no recovery | Robinhood Chain mainnet, 2026-12-08 | [repo](https://github.com/kaeonrun/kaeon), [PQVault.sol](https://github.com/kaeonrun/kaeon/blob/HEAD/contracts/PQVault.sol) |
| Qythera | Smart account whose only owner is an ML-DSA-65 key; agent session | on chain, ML-DSA-65, owner actions only | on chain: one asset, daily limit, expiry | agent session key is ECDSA; no recovery | not deployed (fork rehearsal), 2026-12-04 | [repo](https://github.com/Qytheragent/qythera) |
| Kryo | ML-DSA-65 vaults, up to 5-key multisig, timelocked recovery, MCP server | on chain, ML-DSA-65 (Yul), owner actions | on chain: per-agent rolling daily limit | agents are ECDSA addresses | Robinhood Chain mainnet, 2026-12-08 | [repo](https://github.com/usekryo/kryo) |
| Vantyx | Offline vault; owner proofs by hash chain, Winternitz or ML-DSA-65 | on chain (Winternitz and ML-DSA-65 modes) | on chain: agent allowances with daily and total caps | agents and guardian are addresses (guardian can only evacuate to a fixed address) | Robinhood Chain mainnet and others, 2026-12-07 | [repo](https://github.com/vantyx-dev/vantyx-contracts) |
| Hashfort V3 and forks (Crusader Vault, Clavys) | ML-DSA-65 primary key, SLH-DSA recovery key, daily key, agents, guardians | on chain, ML-DSA-65 and SLH-DSA; Clavys adds a hash-based session key | on chain: daily limits per token, agent limits and targets | yes: classical daily key, agents, guardians (Clavys turns them off after its tripwire) | Robinhood Chain mainnet, Dec 2026 | [Crusader](https://github.com/crusadervault/crusader-vault), [Clavys](https://github.com/clavys-dev/clavys-contracts) |
| Mortise | Modular agent vault (ERC-7579), MCP server, optional post-quantum lock, "quantum agents" | on chain, HSS/LMS and SLH-DSA, in addition to the wallet key | on chain (Gate): adapters, markets, per-token caps, lease | yes: owner root is ECDSA or passkey, plus the hash-based signature when locked | Robinhood Chain mainnet, 2026-11-29 | [repo](https://github.com/mortiseagentvault/mortise) |
| qID on Aevum | Owner grant signed with ML-DSA-44, activated on chain; agent pays under it | on chain at grant activation, not per payment | on chain: one payee, total cap, per-payment cap, expiry | agent is an EOA session key | QDay Aevum testnet, 2026-12-08 | [repo](https://github.com/MendeMatthias/qid-aevum-agent-limits) |
| Allowance | ERC-4337 agent account with payee verification and MCP server | on chain, ML-DSA-65 for owner rule changes, together with ECDSA | on chain: caps, approved suppliers | yes: owner ECDSA required too; agent session key classical | QDay Aevum testnet, 2026-11-16 | [repo](https://github.com/noegng/Allowance) |
| Phylax Warden, QoreGuard, PQ Guardian Agent | Agent accounts on QoreChain with ML-DSA-87 owner approvals | on chain via pqcVerify precompile, owner actions | on chain: caps, allowlists, expiry | yes: agent payments are secp256k1; accounts hybrid | QoreChain testnet, Nov to Dec 2026 | [Phylax](https://github.com/pextacy/phylax), [QoreGuard](https://github.com/matrixneoaiagent/qoreguard), [Guardian](https://github.com/lembang78/pq-guardian-agent) |
| Lattice (Hedera) | Treasury agent; larger actions need wallet plus ML-DSA-65 | on chain (ZKNOX ETHDILITHIUM), owner actions | on chain: per-trade and daily caps | yes: owner wallet also required; agent key ECDSA | Hedera testnet, 2026-12-05 | [repo](https://github.com/UranusLin/lattice) |
| pq-agents (Post Quantum Agent) | Agent marketplace on ZKNOX hybrid ERC-4337 accounts, MCP server | on chain, ML-DSA-44 with ECDSA | none on chain (off-chain limit in the MCP server) | yes: both required | ARC testnet, 2026 | [repo](https://github.com/EmanHerawy/pq-agents) |
| pqam | Spec and library for ML-DSA or hybrid signed mandates | off chain (library); enforcement left to others | not an enforcer | hybrid during transition | none, Nov to Dec 2026 | [repo](https://github.com/eltociear/pqam) |
| Quantum (smart account) | ML-DSA-65 verifier in Rust for Arbitrum Stylus, Kernel v3 validator | on chain (Stylus) | none described | yes by default: ECDSA root retained; removing it is called a sharp-edge operation | not named | [security boundaries](https://docs.quantum.phd/smart-account/security-boundaries) |
| Leash | MCP gateway for agents; ML-DSA-65 on requests to the gateway; Winternitz recovery module for Safes | gateway (off chain) for ML-DSA; recovery module on chain | gateway for EVM Safes; on chain for Solana (Squads) | yes: Safe owners are ordinary keys | Base, BNB, Elysium, HyperEVM, Robinhood Chain, Arc | [docs](https://getleash.app/docs) |
| DQS Validator | ERC-7579 validator: one-time rotating ECDSA key plus ML-DSA-44 on every operation | on chain | none | yes (both required) | Arbitrum Sepolia and Robinhood Chain testnet, 2026-12-04 | [repo](https://github.com/DiamondzShadow/dqs-validator) |
| Kohaku pq-account | ERC-4337 account verifying two signatures: ECDSA (k1 or r1) plus ML-DSA or Falcon | on chain | none | hybrid | Sepolia, Arbitrum Sepolia | [repo](https://github.com/ethereum/kohaku/tree/master/packages/pq-account) |
| Graviton PQ-Guard | Post-quantum authorization for agents, with a Lean proof of an abstract model | off chain; in the reference code, signature validity reaches the checker as a caller-supplied boolean | off chain | n/a (not an on-chain account) | read 2026-12-09, not re-read | [article](https://gravitonresearch.org/writing/post-quantum-agent-auth/), [code](https://github.com/GravitonR/graviton-cert/tree/main/packages/pq-guard), [Lean](https://github.com/GravitonR/graviton-cert/blob/main/GravitonCert/Studies/PostQuantumAgentAuth.lean) |
| Sigil | Agent accounts with on-chain spending limits and a published security architecture | none (ECDSA) | on chain | yes | read 2026-12-09, not re-read | [repository](https://github.com/Arven-Digital/sigil-public), [architecture](https://github.com/Arven-Digital/sigil-public/blob/main/docs/security-architecture.md) |
| RFC-ATF-1 | Signed, offline-verifiable receipts of agent actions | off chain | not an enforcement layer | n/a | read 2026-12-09, not re-read | [repository](https://github.com/Costenho19/rfc-atf-1) |
| ZKNOX ETHDILITHIUM | The Solidity ML-DSA verifier this work vendors | on chain | n/a (a verifier) | n/a | read 2026-12-09, not re-read | [repository](https://github.com/ZKNoxHQ/ETHDILITHIUM) |
| Fireblocks evm-ml-dsa-verifier | Solidity ML-DSA-44 verifier; source of the Keccak-f[1600] helper used here | on chain | n/a | n/a | read 2026-12-09, not re-read | [repository](https://github.com/fireblocks-labs/evm-ml-dsa-verifier) |
| EIP-8051, EIP-8355 | Draft proposals for ML-DSA verification precompiles | would be on chain, cheaply | n/a | n/a | read 2026-12-09, not re-read | [8051](https://eips.ethereum.org/EIPS/eip-8051), [8355](https://eips.ethereum.org/EIPS/eip-8355) |

Standard: [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final). Background on why agents should hold limited keys and
on formal verification of wallets: [Buterin, April 2026](https://vitalik.eth.limo/general/2026/04/02/secure_llms.html),
[May 2026](https://vitalik.eth.limo/general/2026/05/18/fv.html).

## What is different here, stated narrowly

> Among the projects we read on 2026-12-09 and 2026-12-10, PQ accounts is the only one in which the owner, the agent's
> signature on each payment, and delayed recovery are all ML-DSA-65 (FIPS 204) signatures verified by the account contract
> itself, with a per-grant mandate (one token, listed recipients, per-payment cap, lifetime allowance, validity window)
> and same-address rotation, and with no classical key in any role.

The three closest, and how each differs:

1. **agentag v2**: the same no-classical ML-DSA design for owner and agent (ML-DSA-87), but no key rotation or recovery,
   no per-payment cap, ETH only, and a shared vault with governor-approved merchants in place of a per-user account.
2. **Vaultice**: the same ML-DSA-65 agent payments, caps, agent key rotation and delayed recovery, but the owner is an
   Ethereum address: a classical key sets the rules, rotates the agent key and withdraws.
3. **Hashgate and Ostra**: the same shape (no classical owner, post-quantum agent mandate on chain; Ostra with an MCP
   server), but with WOTS one-time hash-based signatures and not ML-DSA; Ostra's vault code is upgradeable.

Things we found no counterpart for among the ML-DSA agent wallets above, searched less thoroughly and so held loosely: a
standalone verifier that replays an account's whole history from chain data; a machine-checked (Lean) model of the rules;
and a key registry that derives the verifier's expanded key on chain and refuses malformed keys (Vantyx has a comparable
on-chain key-binding check; Kaeon refuses a zero t1; Graviton has a Lean model, off chain).

Two statements that are true without any comparison:

- Every authority over the account (owner, agent, recovery) is an ML-DSA-65 key, and every signature is verified by the
  account contract in the transaction that uses it. No ECDSA key can spend, change rules, recover or upgrade.
- Anyone can create such an account on Robinhood Chain testnet from a browser, with keys generated locally, and connect
  their own agent with open-source tools (CLI, local signer, MCP server).

## What is not claimed

- Not "first", in any form (see the top of this file).
- Not a new signature scheme or verifier: the verifier is ZKNOX's, the standard is NIST's.
- Not post-quantum security for the chain, its sequencer, its bridge, the relayer's fee wallet or the token contract.
- Not a formally verified contract: the proof is about a model.
- Not audited, and not for mainnet or real funds.

## What the search did not cover

Not read: Latvyn, StonkBroker Wallet, PQSafe, flyai Quantum Vault, Olympus contracts, Qapitum, private repositories
(Vantyx app, Ostra contracts), and the ETHGlobal showcase pages (they refused automated reading). Not checked against
primary sources: Algorand Falcon accounts, Solana Winternitz vault, QRL Zond, and mainstream agent wallets (AgentKit,
MetaMask delegation, Safe, ZeroDev, Rhinestone, AP2, Skyfire); a search returned no on-chain post-quantum feature for
those, which is not proof of absence.
