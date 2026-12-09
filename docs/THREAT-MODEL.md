# PQ accounts: threat model

Testnet only. Unaudited. Not for real funds.

## Architecture

```
 owner (person, offline key) --+                          +-- ML-DSA-65 verifier (ZKNOX_dilithium65) -- Keccak helper (pinned code hash)
 recovery key (offline) -------+  signed authorizations   |
 operator signer (per grant) --+--> relayer (any wallet) --+--> PQAccount (clone) -- transfer --> ERC-20 token
                                    pays gas, no authority      checks key hash, deadline, signature, grant, nonce, epoch
 agent -- MCP --> adapter --> signer                        PQAccountFactory: CREATE2 + initialize
 anyone --> PQKeyRegistry.register(public key): derives the expanded key on chain, records its hash, emits the public key
 anyone --> pq-account-verify: reads the chain, re-verifies every signature off chain with a second implementation
```

Trust placed, in order of weight:

1. **ML-DSA-65** (FIPS 204) is unforgeable, and SHAKE and Keccak behave as hashes.
2. **The on-chain verifier** (`ZKNOX_dilithium65`, <https://github.com/ZKNoxHQ/ETHDILITHIUM>) accepts only valid
   signatures under a well-formed key. It is unaudited. It has been tested with NIST ACVP signature-verification
   vectors and by fuzzing against `@noble/post-quantum`. That is testing, not proof.
3. **The key registry** derives the expanded key as FIPS 204 says. Unaudited; its arithmetic is hand-written assembly.
   `pq-account-verify` recomputes every registered key's expansion off chain.
4. **The account contract** implements [SPEC.md](SPEC.md). Unaudited.
5. **The chain** executes contracts correctly and eventually includes transactions.
6. **The token** is an ordinary ERC-20.

## What an attacker with a quantum computer gets

| Target | Result |
| --- | --- |
| Forge an owner, operator or recovery authorization | Not possible without breaking ML-DSA-65: there is no ECDSA key to attack. |
| The relayer's wallet (ECDSA) | They can spend the relayer's own gas money. They gain nothing over the account: any wallet can relay. |
| The chain itself (validator, sequencer, bridge keys; other users' ECDSA accounts) | Out of scope and **not protected**. A chain whose consensus or bridge is broken can rewrite or freeze anything, including this account and the token's ledger. |
| The token contract's admin keys | Out of scope. A token whose issuer can mint, freeze or move balances can do that to this account. |
| Recorded public keys | ML-DSA public keys are published on chain by the key registry, by design; that is safe under assumption 1. |

Authorization of this account's actions is post-quantum. The system around it is not.

## Degenerate keys

The verifier checks only the length of the 38,112-byte expanded key. Given an all-zero expanded key, anyone can
construct a signature it accepts. An account therefore enrolls a key hash only if `PQKeyRegistry` derived it on chain
from a 1,952-byte public key. The registry refuses wrong lengths and any all-zero `t1` polynomial, and the account
refuses unregistered hashes at creation, grant, re-key, owner rotation, scheduling a recovery key and starting a
recovery.

What this does not do:

- It does not prove a key was honestly generated, or that anyone holds its secret.
- A key with a very small or deliberately chosen `t1` could still be weak. Only all-zero `t1` polynomials are refused.
- A proof-of-possession signature at registration would not fix a publicly forgeable key: anyone can produce that
  signature too.
- It does not protect against a bug in the registry's own arithmetic.

An owner who enrolls a bad key harms their own account; an operator who supplies a bad key exposes only its own
grant; a recovery key that names bad keys hands the account to whoever can sign for them after the delay.

## Deadlines

Every signed message carries a deadline inside the signed bytes, and the account reverts `Expired` after it. The
signer chooses the deadline and the contract accepts any value, so a careless signer can still make a long-lived
message. The deadline is compared with the block's timestamp, which the chain's sequencer sets. Before the deadline, a
signed message that has not been mined can be submitted by anyone who holds it; to void it early, send any other
action from the same role, which moves the nonce.

## What recovery covers

Recovery replaces a lost or exposed owner key, and the recovery key with it, after the delay set at creation. When it
completes, the epoch rises, so every grant ends; the new owner grants again. The address and balances stay.

Recovery does not:

- reverse a payment or a withdrawal already made;
- protect against a compromised owner key that the attacker actively uses. The owner key can withdraw everything at
  once, and can cancel every recovery the recovery key starts;
- help when both the owner key and the recovery key are lost.

A stolen recovery key can take the account: its holder starts a recovery, and after the delay anyone can finalize it.
The owner stops this by cancelling within the delay, and removes the thief for good by scheduling a new recovery key,
which the old key cannot veto.

## The relayer, and fee exposure

The relayer submits a signed call and pays the gas. It cannot alter a message, cannot move the account's assets and
gains no authority. It can censor: decline to send, or delay until the deadline has passed. Anyone else who holds the
signed message can relay it instead. It sees every message it relays.

The account never pays gas and has no code that sends the native coin. The most one call can cost is the gas limit
times the gas price, both chosen by the relayer. Measured: a payment about 1.9 million gas, a grant about 2.1 million,
a key registration about 10.3 million. A call that reverts still costs its relayer the gas it used. For a signer that
relays its own payments, its gas wallet's balance is the most it can lose in fees.

## Classical threats

| Threat | Outcome | What remains |
| --- | --- | --- |
| Operator key stolen, or the agent is prompt-injected | Loss at most the grant's remaining allowance, only in its token, only to its recipients, only inside its window | That amount is lost. Choose recipients and caps accordingly. |
| Operator signs, relayer withholds | Nothing moves; anyone else can relay the same authorization before its deadline | Delay |
| Relayer or observer alters a relayed call | Rejected: any changed field breaks the signature | Gas wasted by whoever sent it |
| Replay on the same account, another account, another chain, after revocation, after recovery, after the deadline, on a version 1 account | Rejected (nonce, address, chain id, revoked flag, epoch, deadline, versioned domain and contexts) | None known |
| Signature for one role presented as another | Rejected (context string and kind) | Do not reuse one key in two roles |
| Owner key stolen | **Full loss**: `withdraw` has no cap or delay, and the thief can cancel every recovery | Keep it offline |
| Recovery key stolen | The owner cancels the recovery and schedules a new recovery key | The owner must notice within the delay |
| Owner key lost | Recovery after the delay | Grants end at recovery |
| Both lost | Tokens stuck | Nothing |
| Front-running `create` | The address commits to the keys and delay, so a front-runner only creates the same account for you | None |
| A key hash that is not a real key | Refused on chain: `KeyNotRegistered` | A well-formed but weak or unheld key can still be enrolled by whoever has the authority to enroll keys |
| Malicious or unusual token (fee-on-transfer, rebasing, hooks) | `pay` and `withdraw` revert unless the balance falls by exactly the amount; state is written before the transfer | Such tokens may simply not work |
| Verifier, registry or helper replaced | Not possible after deployment: their addresses are immutable and clones cannot be upgraded | A deployer could publish a factory over a bad verifier, which is why the tools compare code with pinned hashes |
| Lying RPC | The chain id is taken from configuration and the tools stop if the RPC disagrees; the signer refuses when the RPC's clock is more than 5 minutes from its own; the command line signs exactly the chain, epoch and nonce it showed for review | An RPC can still lie about the epoch, a nonce, a grant or a balance. That yields a signature the real chain rejects, or one valid for a state the owner did not see, until its deadline |
| A look-alike account or factory | The tools compare the implementation, factory, verifier, key registry and helper code with pinned hashes and refuse anything else | Only builds the pins know are accepted. An offline signature (`--epoch`, `--nonce`) has no such check |
| A signed owner or recovery action that was never mined | It stays valid until its deadline or until that role's nonce moves | Keep deadlines short |
| Signer's bearer token missing or weak | The signer refuses tokens under 32 characters and token files readable by other users | Anyone who can read the token file can request payments within the grant |
| Agent retries a payment that is still in flight | The signer signs one payment at a time | A relayer other than the signer's could still submit late, within the deadline |
| Seed file read from disk | That key is compromised | Files are mode 0600 and never overwritten; nothing more. No hardware-backed ML-DSA storage is used |
| Gas wallet key read from disk | The thief spends that wallet's gas money | It has no authority over any account. Keep little in it |

## Not defended

Denial of service by the chain or sequencer; censorship by a relayer when nobody else holds the signed message; loss
from a bug in the unaudited verifier, key registry or account; a weak or unheld key that its enroller chose to enroll;
social engineering of the owner into signing a bad grant (the command line shows the exact fields, which helps only if
read); side-channel attacks on the JavaScript signer (`@noble/post-quantum` is not hardened against hostile software
on the same machine).

## The model proof

A Lean 4 model of the account rules exists outside this package, with theorems about that model: the owner key
changes only by a signed rotation or a finalized recovery; a grant's spending never exceeds its allowance; a revoked
grant never pays again; a message is accepted at most once and never after its deadline; every key an account holds
was registered first. The proof is about the model, not the deployed bytecode. It treats ML-DSA-65 as an ideal
signature and does not cover the verifier, the key registry's arithmetic, the EVM or the compiler. The link between
the model and the contract is a differential test, which is testing, not proof.
