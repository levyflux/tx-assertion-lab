import assert from "node:assert/strict";
import test from "node:test";
import {
  adaptStateSnapshots,
  minimizeCase,
  runDifferential,
} from "../src/index.mjs";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const EMPTY = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";
const CASED_SLOT = "0x" + "AB".repeat(32);
const vectorPath = new URL("./fixtures/differential-vector.json", import.meta.url).pathname;
const fakeClientPath = new URL("../fixtures/fake-client.mjs", import.meta.url).pathname;

function balancePolicy() {
  return {
    schemaVersion: "0.1.0",
    name: "balance",
    unmatched: { balances: "ignore", storage: "ignore", code: "ignore", nonce: "ignore", events: "ignore" },
    rules: [{ id: "balance", kind: "balanceDelta", address: A, min: "-2", max: "-1", basis: "raw" }],
  };
}

test("snapshot adapter deterministically derives all supported state domains", () => {
  const result = adaptStateSnapshots({
    format: "execution-specs-snapshot@0.1.0",
    caseId: "all-domains",
    specRevision: "test",
    completeness: { balances: true, storage: true, code: true, nonce: true, events: true },
    pre: {
      [A.toUpperCase().replace("0X", "0x")]: {
        balance: "10",
        nonce: "0",
        codeHash: EMPTY,
        storage: {
          ["0x" + "00".repeat(32)]: "0x" + "00".repeat(32),
          [CASED_SLOT]: "0x" + "CD".repeat(32),
        },
      },
    },
    post: {
      [A]: {
        balance: "9",
        nonce: "1",
        codeHash: "0x" + "11".repeat(32),
        storage: {
          ["0x" + "00".repeat(32)]: "0x" + "22".repeat(32),
          [CASED_SLOT.toLowerCase()]: "0x" + "cd".repeat(32),
        },
      },
    },
    events: [],
  }, { name: "execution-specs", version: "test" });
  assert.equal(result.diff.changes.balances.length, 1);
  assert.equal(result.diff.changes.storage.length, 1);
  assert.equal(result.diff.changes.code.length, 1);
  assert.equal(result.diff.changes.nonce.length, 1);
  assert.equal(result.diff.changes.balances[0].address, A);
});

test("differential runner reports agreement and unresolved divergences without defect labels", async () => {
  const sameClients = ["one", "two"].map((name) => ({
    name,
    mode: "command",
    command: process.execPath,
    args: [fakeClientPath, "{vector}", "same"],
  }));
  const agreement = await runDifferential({ policy: balancePolicy(), vectorPath, clients: sameClients });
  assert.equal(agreement.agreement, true);

  const divergence = await runDifferential({
    policy: balancePolicy(),
    vectorPath,
    clients: [sameClients[0], {
      name: "mutated",
      mode: "command",
      command: process.execPath,
      args: [fakeClientPath, "{vector}", "mutate"],
    }],
  });
  assert.equal(divergence.agreement, false);
  assert.equal(divergence.comparison.divergences[0].classification, "unresolved-divergence");

  const wrongCase = await runDifferential({
    policy: balancePolicy(),
    vectorPath,
    clients: [sameClients[0], {
      name: "stale",
      mode: "command",
      command: process.execPath,
      args: [fakeClientPath, "{vector}", "case-id"],
    }],
  });
  assert.equal(wrongCase.agreement, false);
  assert.equal(wrongCase.comparison.divergences[0].caseIdEqual, false);
});

test("snapshot adapter requires a non-empty case identity", () => {
  assert.throws(() => adaptStateSnapshots({
    format: "ethrex-snapshot@0.1.0",
    specRevision: "test",
    completeness: { balances: true, storage: true, code: true, nonce: true, events: true },
    pre: {},
    post: {},
    events: [],
  }, { name: "ethrex" }), /caseId must be a non-empty string/);
});

test("minimizer removes unrelated rules and effects while preserving a predicate", async () => {
  const caseInput = {
    policy: {
      ...balancePolicy(),
      rules: [
        ...balancePolicy().rules,
        { id: "other", kind: "balanceDelta", address: B, min: "0", max: "10", basis: "raw" },
      ],
    },
    diff: {
      schemaVersion: "0.1.0",
      specRevision: "test",
      completeness: { balances: true, storage: true, code: true, nonce: true, events: true },
      gasPrecharge: null,
      changes: {
        balances: [
          { address: A, before: "10", after: "5" },
          { address: B, before: "1", after: "2" },
        ],
        storage: [],
        code: [],
        nonce: [],
        events: [],
      },
    },
  };
  const minimized = await minimizeCase(caseInput, async ({ policy, diff }) => {
    return policy.rules.some((rule) => rule.id === "balance") &&
      diff.changes.balances.some((change) => change.address === A);
  });
  assert.equal(minimized.policy.rules.length, 1);
  assert.equal(minimized.diff.changes.balances.length, 1);
  assert.equal(minimized.minimizedEffectCount, 1);
});

test("differential runner rejects ambiguous client identities", async () => {
  await assert.rejects(
    runDifferential({
      policy: balancePolicy(),
      vectorPath,
      clients: [
        { name: "duplicate", mode: "file", path: vectorPath },
        { name: "duplicate", mode: "file", path: vectorPath },
      ],
    }),
    /client names must be unique/,
  );
});
