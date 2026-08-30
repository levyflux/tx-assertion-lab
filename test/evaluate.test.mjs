import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { InputError, evaluate, normalizeDiff, normalizePolicy } from "../src/index.mjs";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const SLOT = "0x" + "00".repeat(31) + "01";
const ZERO = "0x" + "00".repeat(32);
const ONE = "0x" + "00".repeat(31) + "01";
const EMPTY_CODE_HASH = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";
const CODE_HASH = "0x" + "ab".repeat(32);

function basePolicy(rule, unmatched = {}) {
  return {
    schemaVersion: "0.1.0",
    name: "test policy",
    unmatched: {
      balances: "ignore",
      storage: "ignore",
      code: "ignore",
      nonce: "ignore",
      events: "ignore",
      ...unmatched,
    },
    rules: [rule],
  };
}

function baseDiff(changes = {}, completeness = {}) {
  return {
    schemaVersion: "0.1.0",
    specRevision: "test-revision",
    completeness: {
      balances: true,
      storage: true,
      code: true,
      nonce: true,
      events: true,
      ...completeness,
    },
    gasPrecharge: null,
    changes: {
      balances: [],
      storage: [],
      code: [],
      nonce: [],
      events: [],
      ...changes,
    },
  };
}

test("checked-in example passes with gas pre-charge removed", async () => {
  const [policy, diff] = await Promise.all([
    readFile(new URL("../examples/shield-policy.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../examples/shield-diff.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  const result = evaluate(policy, diff);
  assert.equal(result.verdict, "pass");
  assert.equal(result.rules[0].evidence[0].observedDelta, "-100");
});

test("balance range mismatch fails", () => {
  const policy = basePolicy({
    id: "balance",
    kind: "balanceDelta",
    address: A,
    min: "-5",
    max: "5",
    basis: "raw",
  });
  const diff = baseDiff({ balances: [{ address: A, before: "100", after: "90" }] });
  assert.equal(evaluate(policy, diff).verdict, "fail");
});

test("a missing complete balance change evaluates as zero", () => {
  const policy = basePolicy({
    id: "no-balance-change",
    kind: "balanceDelta",
    address: A,
    min: "0",
    max: "0",
    basis: "raw",
  });
  assert.equal(evaluate(policy, baseDiff()).verdict, "pass");
});

test("gas-adjusted balance is indeterminate when pre-charge metadata is absent", () => {
  const policy = basePolicy({
    id: "adjusted-balance",
    kind: "balanceDelta",
    address: A,
    min: "-100",
    max: "-100",
    basis: "excludingGasPrecharge",
  });
  const diff = baseDiff({ balances: [{ address: A, before: "1000", after: "890" }] });
  const result = evaluate(policy, diff);
  assert.equal(result.verdict, "indeterminate");
  assert.equal(result.rules[0].code, "GAS_PRECHARGE_UNAVAILABLE");
});

test("gas-adjusted zero delta is still indeterminate without payer metadata", () => {
  const policy = basePolicy({
    id: "adjusted-zero",
    kind: "balanceDelta",
    address: A,
    min: "0",
    max: "0",
    basis: "excludingGasPrecharge",
  });
  const result = evaluate(policy, baseDiff());
  assert.equal(result.verdict, "indeterminate");
  assert.equal(result.rules[0].code, "GAS_PRECHARGE_UNAVAILABLE");
});

test("account shield fails and claims all state changes for its account", () => {
  const policy = basePolicy({ id: "shield", kind: "accountShield", address: A }, {
    balances: "deny",
    storage: "deny",
    code: "deny",
    nonce: "deny",
  });
  const diff = baseDiff({
    balances: [{ address: A, before: "10", after: "9" }],
    storage: [{ address: A, slot: SLOT, before: ZERO, after: ONE }],
  });
  const result = evaluate(policy, diff);
  assert.equal(result.verdict, "fail");
  assert.equal(result.rules[0].code, "ACCOUNT_SHIELD_VIOLATED");
  assert.equal(result.findings.length, 0);
});

test("account shield is indeterminate if any state domain is incomplete", () => {
  const policy = basePolicy({ id: "shield", kind: "accountShield", address: A });
  const result = evaluate(policy, baseDiff({}, { nonce: false }));
  assert.equal(result.verdict, "indeterminate");
  assert.match(result.rules[0].message, /nonce/);
});

test("account shield evaluates net state and does not claim visibility into restored writes", () => {
  const policy = basePolicy({ id: "shield", kind: "accountShield", address: A });
  const diff = baseDiff({ balances: [{ address: A, before: "10", after: "10" }] });
  const result = evaluate(policy, diff);
  assert.equal(result.verdict, "pass");
  assert.equal(result.rules[0].code, "ACCOUNT_NET_STATE_UNCHANGED");
  assert.match(result.rules[0].message, /intermediate writes are outside/);
});

test("exact storage transition passes and a missing transition fails", () => {
  const policy = basePolicy({
    id: "slot",
    kind: "storageTransition",
    address: A,
    slot: SLOT,
    before: ZERO,
    after: ONE,
  });
  const present = baseDiff({ storage: [{ address: A, slot: SLOT, before: ZERO, after: ONE }] });
  assert.equal(evaluate(policy, present).verdict, "pass");
  assert.equal(evaluate(policy, baseDiff()).verdict, "fail");
});

test("deployment and code transition rules claim exact code changes", () => {
  const deployed = baseDiff({ code: [{ address: A, before: EMPTY_CODE_HASH, after: CODE_HASH }] });
  const deployment = basePolicy({
    id: "deployment",
    kind: "deployment",
    address: A,
    codeHash: CODE_HASH,
  }, { code: "deny" });
  assert.equal(evaluate(deployment, deployed).verdict, "pass");

  const transition = basePolicy({
    id: "code",
    kind: "codeTransition",
    address: A,
    before: EMPTY_CODE_HASH,
    after: ONE,
  });
  assert.equal(evaluate(transition, deployed).verdict, "fail");
});

test("event patterns use emitter-local occurrence and claim the global event", () => {
  const firstTopic = "0x" + "11".repeat(32);
  const otherTopic = "0x" + "22".repeat(32);
  const diff = baseDiff({ events: [
    { emitter: B, topics: [otherTopic], data: "0x00" },
    { emitter: A, topics: [firstTopic], data: "0x1234" },
  ] });
  const policy = basePolicy({
    id: "event",
    kind: "eventPattern",
    emitter: A,
    occurrence: 0,
    topics: [firstTopic],
    data: "0x1234",
  }, { events: "deny" });
  const failedForOtherUnclaimedEvent = evaluate(policy, diff);
  assert.equal(failedForOtherUnclaimedEvent.verdict, "fail");
  assert.equal(failedForOtherUnclaimedEvent.rules[0].status, "pass");
  assert.equal(failedForOtherUnclaimedEvent.findings[0].code, "UNMATCHED_EVENTS_EFFECT");

  const onlyMatching = baseDiff({ events: [diff.changes.events[1]] });
  assert.equal(evaluate(policy, onlyMatching).verdict, "pass");
});

test("missing event is indeterminate only when event enumeration is incomplete", () => {
  const policy = basePolicy({
    id: "event",
    kind: "eventPattern",
    emitter: A,
    occurrence: 0,
    topics: [],
    data: "0x",
  });
  assert.equal(evaluate(policy, baseDiff()).verdict, "fail");
  assert.equal(evaluate(policy, baseDiff({}, { events: false })).verdict, "indeterminate");
});

test("default deny rejects an unclaimed effect", () => {
  const policy = basePolicy(
    { id: "shield", kind: "accountShield", address: A },
    { balances: "deny" },
  );
  const diff = baseDiff({ balances: [{ address: B, before: "1", after: "2" }] });
  const result = evaluate(policy, diff);
  assert.equal(result.verdict, "fail");
  assert.equal(result.findings[0].code, "UNMATCHED_BALANCES_EFFECT");
});

test("default deny becomes indeterminate when its domain is incomplete", () => {
  const policy = basePolicy(
    { id: "balance", kind: "balanceDelta", address: A, min: "0", max: "0", basis: "raw" },
    { storage: "deny" },
  );
  const result = evaluate(policy, baseDiff({}, { storage: false }));
  assert.equal(result.verdict, "indeterminate");
  assert.equal(result.findings[0].code, "INCOMPLETE_STORAGE_ENUMERATION");
});

test("normalization sorts changes, lowercases identifiers, and removes net-zero rows", () => {
  const diff = baseDiff({
    balances: [
      { address: B.toUpperCase().replace("0X", "0x"), before: "0x01", after: "0x02" },
      { address: A, before: "7", after: "7" },
    ],
  });
  const normalized = normalizeDiff(diff);
  assert.deepEqual(normalized.changes.balances, [{ address: B, before: "1", after: "2" }]);
});

test("duplicate resources and contradictory shield overlaps are rejected", () => {
  const duplicateDiff = baseDiff({
    balances: [
      { address: A, before: "1", after: "2" },
      { address: A, before: "2", after: "3" },
    ],
  });
  assert.throws(() => normalizeDiff(duplicateDiff), InputError);

  const duplicateHiddenByNetZero = baseDiff({
    balances: [
      { address: A, before: "1", after: "1" },
      { address: A, before: "1", after: "2" },
    ],
  });
  assert.throws(() => normalizeDiff(duplicateHiddenByNetZero), InputError);

  const overlappingPolicy = {
    ...basePolicy({ id: "shield", kind: "accountShield", address: A }),
    rules: [
      { id: "shield", kind: "accountShield", address: A },
      { id: "balance", kind: "balanceDelta", address: A, min: "0", max: "0", basis: "raw" },
    ],
  };
  assert.throws(() => normalizePolicy(overlappingPolicy), InputError);

  const duplicateShield = {
    ...basePolicy({ id: "shield-one", kind: "accountShield", address: A }),
    rules: [
      { id: "shield-one", kind: "accountShield", address: A },
      { id: "shield-two", kind: "accountShield", address: A },
    ],
  };
  assert.throws(() => normalizePolicy(duplicateShield), InputError);
});

test("empty policies and unknown fields are rejected", () => {
  assert.throws(
    () => normalizePolicy({ ...basePolicy({ id: "x", kind: "accountShield", address: A }), rules: [] }),
    InputError,
  );
  assert.throws(
    () => normalizeDiff({ ...baseDiff(), unexpected: true }),
    InputError,
  );
  assert.throws(
    () => normalizePolicy({ ...basePolicy({ id: "x", kind: "accountShield", address: A }), name: " " }),
    InputError,
  );
  assert.throws(
    () => normalizeDiff({ ...baseDiff(), specRevision: "" }),
    InputError,
  );
  assert.throws(
    () => normalizePolicy(basePolicy({
      id: "overflow",
      kind: "balanceDelta",
      address: A,
      min: "0",
      max: (1n << 255n).toString(),
      basis: "raw",
    })),
    InputError,
  );
});

test("rejects non-canonical signed quantities", () => {
  const input = basePolicy();
  input.rules = [{ id: "balance", kind: "balanceDelta", address: A, min: "-0", max: "01", basis: "raw" }];
  assert.throws(() => normalizePolicy(input), /expected a decimal integer/);
});
