# Specification lock

Research snapshot date: 2026-08-30

The prototype models concepts from these draft specifications:

- [EIP-7906: Transaction Assertions via State Diff Opcode](https://eips.ethereum.org/EIPS/eip-7906)
- [EIP-8141: Frame Transaction](https://eips.ethereum.org/EIPS/eip-8141)

Fixtures must identify a `specRevision`. Hand-written fixtures may use a descriptive label; any conformance claim must pin a source commit or immutable content hash.

The compiler profile is pinned to ethrex commit `1b6c6f15aad78b2ed95581883f5ab1b0f3ba93e9`. That implementation uses provisional opcode bytes `0xb6`, `0xb7`, and `0xb8` and a provisional `TXTRACE` cost of 100. These values are implementation evidence, not standardized assignments.

## Assumptions currently implemented

- State changes are net prestate-to-current-state changes.
- Repeated writes to a storage slot collapse to one net transition.
- Event order remains execution order.
- The gas payer's balance at assertion time includes the gas pre-charge.
- Missing data is distinct from an observed zero change.

## Specification ambiguities

These are tracked as ambiguities, not client defects:

1. The EIP-7906 constants table lists `EVENTDATACOPY_GAS_COST` as `TBD`, while its opcode section specifies a fixed cost of `3` plus memory expansion and copying.
2. The normative `POST_TX` rules and anti-denial-of-service rationale preserve the validation prefix and charge consumed gas after assertion failure. A later security paragraph uses broader wording that can be read differently.

The structural frame validator does not simulate rollback, gas payment, validation-prefix persistence, frame immutability, or VERIFY enforcement, so it does not resolve the second ambiguity. A future execution model must encode named semantic variants until the specification authors clarify the intended text.

## Known costs, not estimates

The current EIP-8141 draft defines:

- `FRAME_TX_PER_FRAME_COST = 475`;
- frame data through its intrinsic calldata formula;
- per-frame execution and state gas pools.

The current EIP-7906 draft defines exact warm/cold costs for some direct `TXDIFF` reads but leaves `TXTRACE_GAS_COST` unsettled. The compiler therefore emits symbolic terms and does not publish a fabricated total gas range.
