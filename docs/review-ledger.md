# Three-pass review ledger

Review date: 2026-08-30. Each pass used a different acceptance lens and was followed by targeted validation. “Confirmed defect” below means the repository behavior contradicted an explicit local contract or authoritative protocol behavior; upstream draft ambiguities remain ambiguities.

## Pass 1 — specification semantics and compiler fidelity

Authority checked: EIP-7906/EIP-8141 current text and pinned ethrex commit `1b6c6f15aad78b2ed95581883f5ab1b0f3ba93e9` opcode handlers.

| Item | Classification | Evidence and disposition |
| --- | --- | --- |
| Opcode byte/gas stability | specification ambiguity | EIP text does not fix opcode bytes and leaves `TXTRACE_GAS_COST` TBD. Kept a named provisional profile and symbolic gas; no mainnet claim. |
| `deployment` provenance | confirmed semantic overclaim | A code-hash diff proves an empty-code transition, not CREATE/CREATE2 provenance. Result codes/messages and docs now state the narrower fact. |
| EVM stack order and event indexing | accepted behavior | Compared compiler push order with pinned ethrex handlers; regression tests exercise storage, balance, code and emitter-local event paths. |
| Signed balance arithmetic | accepted behavior with evidence | Compiler branches on before/after and compares unsigned magnitude; 200 deterministic generated cases agree with the reference evaluator. |

Validation after pass: targeted compiler suite plus full Node test suite passed.

## Pass 2 — adversarial input and fail-closed behavior

| Item | Classification | Evidence and disposition |
| --- | --- | --- |
| Malformed POST_TX value throws | confirmed defect | `BigInt()` exceptions escaped the structured validator. Replaced with uint256 quantity parsing and added malformed/empty-string regressions. |
| Unknown CLI options ignored | confirmed defect | Parser accepted any `--flag`, allowing typos to change intent silently. Added command-specific allowlists and regression. |
| Duplicate differential client names | confirmed defect | Reports could not unambiguously identify baseline/compared producers. Duplicate names are rejected before execution. |
| Snapshot slot casing/shape | confirmed defect | Address keys were normalized, but slot keys/values and unchanged code hashes were not validated consistently. Accounts and storage are now fully canonicalized before diffing. |
| Command manifest isolation | accepted trust boundary | `shell:false`, timeout and output cap reduce hazards but do not sandbox arbitrary executables or process trees. Documented as trusted-input-only rather than claiming isolation. |
| Client divergence attribution | accepted behavior | Results remain `unresolved-divergence`; no client defect label is emitted without an authoritative expected result. |

Validation after pass: failure-path unit tests and executable two-client fixture example passed.

## Pass 3 — engineering completeness and maintainer handoff

| Item | Classification | Evidence and disposition |
| --- | --- | --- |
| Unknown compiler profile crashes CLI | confirmed defect | Profile lookup threw a generic error outside the CLI input handler. It now raises `InputError`; exit-code regression added. |
| Unsatisfied minimizer predicate appears internal | confirmed defect | Initial-case mismatch now raises `InputError`, preserving the public invalid-input classification. |
| Schema/runtime signed quantity mismatch | confirmed defect | Runtime allowed non-negative hex but schema allowed decimal only. Schema pattern aligned; runtime still performs range/cross-field checks. |
| README/research checkpoint stale | confirmed documentation defect | Old files claimed compiler/adapters/events were not implemented. Replaced with the actual capability matrix, limitations and evidence gap. |
| Package/syntax surface | accepted behavior | Every `.mjs` passes `node --check`; JSON files parse; `npm pack --dry-run` enumerates the intended research artifact. |

Validation after pass: full tests, direct CLI compile/evaluate/frame/differential smoke checks, JSON parse sweep, syntax sweep and package dry-run.

## Remaining evidence gaps

These are unresolved work, not hidden completed claims:

1. No native execution-specs or ethrex run has consumed generated POST_TX bytecode.
2. No second independent client has produced a real consensus comparison.
3. No runtime gas distribution or adversarial enumeration benchmark exists.
4. No account-level proof prevents omission/substitution of the assertion frame.
5. Draft rollback/gas-payment wording and unsettled opcode costs require upstream clarification.
6. No upstream fixture, issue, spec clarification, or maintainer acceptance has yet been produced.

## Final adversarial completion audit

After the three planned passes, a reference/backend mismatch was found: a `deployment` rule whose expected hash was the empty-code hash could fail off-chain as a missing transition but pass compiled bytecode against an untouched address. The policy normalizer and schema now reject that impossible “deployment,” and the compiler regression suite proves the fail-closed path. The same audit aligned signed-quantity canonical forms so `-0` and leading-zero decimals cannot enter through either runtime validation or schema.

A subsequent producer/consumer audit found that `caseId` was omitted from the differential fingerprint. Different or stale cases could therefore appear to agree when their normalized outputs happened to match. Adapters now require a non-empty identity, comparison includes it, and a stale-case regression must produce `unresolved-divergence` with `caseIdEqual: false`.
