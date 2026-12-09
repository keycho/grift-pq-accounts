# PQ accounts: specification (version 2)

Testnet only. Unaudited. Not for real funds.

A token account for an agent that somebody else operates. Every action that carries authority is authorized by an
ML-DSA-65 signature (FIPS 204, pure mode, with a context string) that the account verifies on chain. Reference source:
[`../contracts`](../contracts).

Protocol version: `grift.world/pq-account/v2`. Version 2 differs from version 1 in two ways: a key can be enrolled
only if the on-chain key registry derived it from a FIPS 204 public key, and every signed message carries a deadline.
The message domain and contexts changed with it, so nothing signed for a version 1 account verifies on a version 2
account, or the reverse.

## Parts

| Part | What it is |
| --- | --- |
| `PQAccount` | The account. An EIP-1167 clone of a fixed implementation. Holds ERC-20 tokens. It has no code that receives or sends the native coin (coin forced into its address is stuck there), makes no arbitrary calls, approves no spenders and cannot be upgraded. |
| `PQAccountFactory` | Creates accounts with CREATE2 and initializes them in the same transaction. The salt commits to the owner key hash, the recovery key hash, the delay and a user salt, so an address can be computed before it exists and nobody else can take it with other keys. It has no owner and no other function. |
| `PQKeyRegistry` | The only way a key hash becomes usable in an account. `register(publicKey)` takes the 1,952-byte FIPS 204 public key, derives the verifier's expanded key on chain, refuses malformed keys, records the hash and emits the public key. |
| ML-DSA-65 verifier | `ZKNOX_dilithium65` from <https://github.com/ZKNoxHQ/ETHDILITHIUM>, used unchanged, and the Keccak-f[1600] helper it calls. The registry calls the same helper. |
| Relayer | Any ordinary wallet. It submits the transaction and pays its gas. It has no authority: the account never reads `msg.sender`. |

The tools accept an address as a PQ account only if its implementation, factory, verifier, key registry and helper
match the code hashes in [`../src/data/pins.json`](../src/data/pins.json).

## Keys

Three roles, all ML-DSA-65, each signing under its own context string:

| Role | Context | Can |
| --- | --- | --- |
| owner | `grift.world/pq-account/v2/owner` | grant, revoke, revoke all, re-key a grant, rotate itself, withdraw, cancel a recovery, schedule a new recovery key |
| operator (one per grant) | `grift.world/pq-account/v2/operator` | pay under its grant, and nothing else |
| recovery | `grift.world/pq-account/v2/recovery` | start a recovery, and nothing else |

The account stores each key as `keccak256(expanded key)`. The expanded key (38,112 bytes) is a deterministic function
of the 1,952-byte public key: the matrix `A_hat = ExpandA(rho)`, `NTT(t1 * 2^13)` and `tr = SHAKE256(publicKey, 64)`.
The caller presents it with every call, the account checks its hash, and the verifier uses it. No classical (ECDSA)
key has any authority.

### The key registry

The verifier checks the length of the expanded key and nothing else about it. Given an all-zero expanded key, anyone
can construct a signature the verifier accepts. The registry exists so that such bytes can never be enrolled:

- `PQKeyRegistry.register(bytes publicKey)` derives the expanded key on chain from the public key, records its
  `keccak256` in `isRegistered`, and emits `KeyRegistered(keyHash, publicKey)`.
- It reverts `BadKeyLength` for any input that is not 1,952 bytes, and `DegenerateKey` if any of the six `t1`
  polynomials is all zero.
- Registration is permissionless and permanent. Registering a key gives nobody any authority, and registering it
  twice changes nothing. It costs its caller about 10.3 million gas.
- The account reverts `KeyNotRegistered` at every place a key hash is enrolled: creation, `grant`, `rekeyGrant`,
  `rotateOwner`, `scheduleRecoveryKey` and `initiateRecovery`.

What the registry does not show: that a key was generated honestly, that anyone holds its secret, or that only one
party does. A `t1` that was chosen instead of computed from a secret could still be weak. Whoever enrolls a key
answers for it. The registry's arithmetic is hand-written assembly and is unaudited.

## What is signed

```
message = abi.encode(DOMAIN, block.chainid, address(this), epoch, kind, nonce, deadline, fields)
DOMAIN  = keccak256("grift.world/pq-account/v2")
types:    bytes32, uint256, address, uint32, uint8, uint64, uint48, bytes
```

`fields` is the ABI encoding of the action's own values. The signature is over these bytes directly.

- Chain id and account address stop a signature being used on another chain or account.
- `kind` and the role's context stop it being read as another action.
- The nonce (per grant for payments, per account for owner and recovery actions) stops it being used twice.
- `epoch` ends every outstanding signature when the owner revokes everything or the account is recovered.
- `deadline` (unix seconds) is the last second at which the account accepts the message; later it reverts `Expired`.

| Kind | Number | Role | Fields |
| --- | --- | --- | --- |
| grant | 1 | owner | `(bytes32 grantId, bytes32 operatorKeyHash, address token, address[] recipients, uint128 maxPerPayment, uint128 totalAllowance, uint48 validAfter, uint48 validUntil)` as one tuple |
| revoke | 2 | owner | `(bytes32 grantId)` |
| revokeAll | 3 | owner | empty |
| rekeyGrant | 4 | owner | `(bytes32 grantId, bytes32 newOperatorKeyHash)` |
| rotateOwner | 5 | owner | `(bytes32 newOwnerKeyHash)` |
| withdraw | 6 | owner | `(address token, address to, uint256 amount)` |
| cancelRecovery | 7 | owner | empty |
| scheduleRecoveryKey | 8 | owner | `(bytes32 newRecoveryKeyHash)` |
| pay | 16 | operator | `(bytes32 grantId, address token, address to, uint128 amount)` |
| initiateRecovery | 32 | recovery | `(bytes32 newOwnerKeyHash, bytes32 newRecoveryKeyHash)` |

The signer chooses the deadline: the command line's default is 10 minutes (`--expires-in`), the operator signer's is
2 minutes. A signed message that was never mined stays usable by anyone who holds it until its deadline passes or
that role's nonce moves. A call that reverts consumes nothing: the same signature may be relayed again until then.

### Order of checks

A call is refused with the first of these that applies:

1. Structural checks on the call and the state it refers to: `GrantExists`, `BadGrant`, `BadConfig`, `GrantNotLive`,
   `RecoveryPending`, `NothingPending`.
2. `KeyNotRegistered`, for each key hash the call would enroll.
3. `Expired`, if the block time is past the deadline.
4. `WrongKey`, if the presented key does not hash to the stored key hash of the role.
5. `BadSignature`, if the signature is not 3,309 bytes or the verifier does not answer exactly true.

`grant` checks each recipient (not zero, not the account itself, not repeated) after the signature and reverts
`BadGrant` there. `pay` checks in this order: `GrantNotLive`, `Expired`, `NotRecipient`, `OverPaymentLimit`,
`OverAllowance`, `WrongKey`, `BadSignature`.

## Grants

A grant is one owner signature over: grant id, operator key hash, token, recipients (1 to 16), most per payment,
total allowance, valid-after, valid-until. Its terms never change afterwards. The operator key must be registered and
must not be the current owner or recovery key.

`pay(grantId, to, amount, deadline, key, signature)` succeeds only if all of these hold, checked on chain:

- the grant exists, is not revoked, belongs to the current epoch, and the block time is inside its window;
- the block time is not past `deadline`;
- `to` is one of its recipients;
- `0 < amount <= maxPerPayment` and `amount <= totalAllowance - spent`;
- `key` hashes to the grant's operator key and the signature verifies over the pay message with the grant's nonce;
- the token transfer lowers the account's balance by exactly `amount`.

Then `spent += amount` and `nonce += 1`. The allowance is for the grant's whole life; there is no recurring budget.
Caps are per grant: two live grants on one token add up.

- `revoke(grantId)` ends a grant for good, in the transaction that carries it.
- `revokeAll()` raises the epoch: every grant ends.
- `rekeyGrant(grantId, newOperatorKeyHash)` replaces a grant's operator key and keeps `spent` and the nonce, so
  rotating an agent's key never refreshes its budget.

## Owner actions

`rotateOwner(newOwnerKeyHash)` replaces the owner key; the address, balances and grants stay.
`withdraw(token, to, amount)` moves tokens out, with no cap and no delay: the owner key is the root of the account.

## Recovery

Set at creation: a recovery key and a delay (60 seconds to 90 days).

1. The recovery key signs `initiateRecovery(newOwnerKeyHash, newRecoveryKeyHash)`. It takes effect at `now + delay`.
2. Until then the owner key may `cancelRecovery()`.
3. After the delay anyone may `finalizeRecovery()`: the account answers to the new keys at the same address, the
   epoch rises (every grant ends, every old signature is dead), and any scheduled recovery-key change is dropped.

Replacing the recovery key: the owner signs `scheduleRecoveryKey`; it takes effect after the same delay
(`finalizeRecoveryKey`, by anyone). The key being replaced has no say. When the change takes effect, a recovery the
old key started is dropped, and a recovery cannot be finalized while a key change is due.

| Event | Outcome |
| --- | --- |
| Operator key stolen | Loss bounded by that grant's remaining allowance, to its listed recipients only. The owner revokes or re-keys. |
| Owner key lost | The recovery key starts a recovery; after the delay the owner holds a new key at the same address. Every grant ends. |
| Recovery key stolen | The thief can start a recovery; the owner cancels it and schedules a new recovery key, which the thief cannot stop. The owner must notice within the delay. |
| Owner key stolen | **Not covered.** The thief can withdraw at once and can cancel any recovery. Recovery cannot undo payments or withdrawals. |
| Owner and recovery keys both lost | The account's tokens are stuck for good. |

## Deliberately absent

ERC-4337, paymasters, modules, upgrades, arbitrary calls, token approvals, EIP-1271, native-coin handling, session
keys beyond grants, recurring budgets, multi-signature, guardians.
