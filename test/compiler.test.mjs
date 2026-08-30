import assert from "node:assert/strict";
import test from "node:test";
import {
  compilePolicy,
  evaluate,
  executeCompiled,
  inspectCompilation,
  UnsupportedCompilationError,
} from "../src/index.mjs";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const SLOT = "0x" + "00".repeat(31) + "01";
const ZERO = "0x" + "00".repeat(32);
const ONE = "0x" + "00".repeat(31) + "01";
const EMPTY_CODE_HASH = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";
const CODE_HASH = "0x" + "ab".repeat(32);

function policy(rules, unmatched = {}) {
  return {
    schemaVersion: "0.1.0",
    name: "compiler test",
    unmatched: {
      balances: "ignore",
      storage: "ignore",
      code: "ignore",
      nonce: "ignore",
      events: "ignore",
      ...unmatched,
    },
    rules,
  };
}

function diff(changes = {}) {
  return {
    schemaVersion: "0.1.0",
    specRevision: "compiler-test",
    completeness: { balances: true, storage: true, code: true, nonce: true, events: true },
    gasPrecharge: null,
    changes: { balances: [], storage: [], code: [], nonce: [], events: [], ...changes },
  };
}

test("compiler emits pinned provisional opcodes and symbolic gas", () => {
  const artifact = compilePolicy(policy([{ id: "shield", kind: "accountShield", address: A }]));
  assert.match(artifact.profile.id, /^ethrex-eip-7906@1b6c6f15/);
  assert.equal(artifact.profile.provisional, true);
  assert.match(artifact.bytecode, /b8/);
  assert.equal(artifact.gasModel.classification, "symbolic-upper-bound");
  assert.equal(artifact.gasModel.terms[0].settled, false);
});

test("compiled account shield agrees with the reference evaluator", () => {
  const inputPolicy = policy([{ id: "shield", kind: "accountShield", address: A }]);
  const artifact = compilePolicy(inputPolicy);
  const unchanged = diff();
  const changed = diff({ balances: [{ address: A, before: "10", after: "9" }] });
  assert.equal(executeCompiled(artifact, unchanged).success, true);
  assert.equal(executeCompiled(artifact, changed).success, false);
  assert.equal(evaluate(inputPolicy, unchanged).verdict, "pass");
  assert.equal(evaluate(inputPolicy, changed).verdict, "fail");
});

test("compiled storage and deployment transitions enforce both endpoints", () => {
  const inputPolicy = policy([
    { id: "slot", kind: "storageTransition", address: A, slot: SLOT, before: ZERO, after: ONE },
    { id: "deploy", kind: "deployment", address: B, codeHash: CODE_HASH },
  ]);
  const artifact = compilePolicy(inputPolicy);
  const matching = diff({
    storage: [{ address: A, slot: SLOT, before: ZERO, after: ONE }],
    code: [{ address: B, before: EMPTY_CODE_HASH, after: CODE_HASH }],
  });
  assert.equal(executeCompiled(artifact, matching).success, true);
  matching.changes.storage[0].after = ZERO;
  assert.equal(executeCompiled(artifact, matching).success, false);
});

test("compiled event pattern checks emitter-local index, topics, and multiword data", () => {
  const topic = "0x" + "12".repeat(32);
  const data = "0x" + "34".repeat(40);
  const inputPolicy = policy([{
    id: "event",
    kind: "eventPattern",
    emitter: A,
    occurrence: 0,
    topics: [topic],
    data,
  }]);
  const artifact = compilePolicy(inputPolicy);
  const matching = diff({ events: [{ emitter: A, topics: [topic], data }] });
  assert.equal(executeCompiled(artifact, matching).success, true);
  const mutated = structuredClone(matching);
  mutated.changes.events[0].data = "0x" + "34".repeat(39) + "35";
  assert.equal(executeCompiled(artifact, mutated).success, false);
});

test("compiled raw balance ranges agree with reference semantics across deterministic cases", () => {
  let seed = 0x12345678;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  for (let index = 0; index < 200; index += 1) {
    const before = BigInt(random() % 1001);
    const after = BigInt(random() % 1001);
    const first = BigInt((random() % 401) - 200);
    const second = BigInt((random() % 401) - 200);
    const min = first < second ? first : second;
    const max = first < second ? second : first;
    const inputPolicy = policy([{
      id: "balance",
      kind: "balanceDelta",
      address: A,
      min: min.toString(),
      max: max.toString(),
      basis: "raw",
    }]);
    const inputDiff = diff({ balances: before === after ? [] : [{
      address: A,
      before: before.toString(),
      after: after.toString(),
    }] });
    const referencePass = evaluate(inputPolicy, inputDiff).verdict === "pass";
    const compiledPass = executeCompiled(compilePolicy(inputPolicy), inputDiff, {
      reads: { balances: { [A]: before.toString() } },
    }).success;
    assert.equal(compiledPass, referencePass, `case ${index}: ${before} -> ${after}, [${min}, ${max}]`);
  }
});

test("compiled default-deny counts reject extra effects", () => {
  const topic = "0x" + "12".repeat(32);
  const inputPolicy = policy([{
    id: "event",
    kind: "eventPattern",
    emitter: A,
    occurrence: 0,
    topics: [topic],
    data: "0x",
  }], { events: "deny" });
  const artifact = compilePolicy(inputPolicy);
  const one = diff({ events: [{ emitter: A, topics: [topic], data: "0x" }] });
  const two = diff({ events: [
    { emitter: A, topics: [topic], data: "0x" },
    { emitter: B, topics: [], data: "0x" },
  ] });
  assert.equal(executeCompiled(artifact, one).success, true);
  assert.equal(executeCompiled(artifact, two).success, false);
});

test("compiler rejects policies the draft opcodes cannot faithfully enforce", () => {
  const gasAdjusted = policy([{
    id: "gas",
    kind: "balanceDelta",
    address: A,
    min: "-1",
    max: "1",
    basis: "excludingGasPrecharge",
  }]);
  assert.equal(inspectCompilation(gasAdjusted).compilable, false);
  assert.throws(() => compilePolicy(gasAdjusted), UnsupportedCompilationError);

  const globalNonceDeny = policy(
    [{ id: "shield", kind: "accountShield", address: A }],
    { nonce: "deny" },
  );
  assert.throws(() => compilePolicy(globalNonceDeny), /cannot globally enumerate nonce-only changes/);

  const emptyDeployment = policy([{
    id: "empty-deployment",
    kind: "deployment",
    address: A,
    codeHash: EMPTY_CODE_HASH,
  }]);
  assert.throws(
    () => compilePolicy(emptyDeployment),
    /deployment codeHash must differ from the empty-code hash/,
  );
});
