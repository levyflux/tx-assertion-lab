import assert from "node:assert/strict";
import test from "node:test";
import { validatePostTxStructure } from "../src/frames.mjs";

const ASSERTION = "0x1111111111111111111111111111111111111111";

test("validates a required trailing POST_TX suffix", () => {
  const result = validatePostTxStructure({ frames: [
    { mode: 1, target: null, value: "0" },
    { mode: 2, target: "0x2222222222222222222222222222222222222222", value: "0" },
    { mode: 3, target: ASSERTION, value: "0" },
  ] }, { requiredTargets: [ASSERTION] });
  assert.equal(result.valid, true);
  assert.equal(result.postTxStart, 2);
});

test("rejects a frame after POST_TX and a missing required assertion", () => {
  const result = validatePostTxStructure({ frames: [
    { mode: 3, target: ASSERTION, value: "0" },
    { mode: 2, target: "0x2222222222222222222222222222222222222222", value: "0" },
  ] }, { requiredTargets: ["0x3333333333333333333333333333333333333333"] });
  assert.equal(result.valid, false);
  assert.deepEqual(result.errors.map((error) => error.code), [
    "POST_TX_SUFFIX_VIOLATION",
    "REQUIRED_POST_TX_TARGET_MISSING",
  ]);
});

test("requires explicit zero-value POST_TX targets", () => {
  const result = validatePostTxStructure({ frames: [
    { mode: 3, target: null, value: "1" },
  ] });
  assert.equal(result.valid, false);
  assert.deepEqual(result.errors.map((error) => error.code), [
    "POST_TX_TARGET_REQUIRED",
    "POST_TX_VALUE_FORBIDDEN",
  ]);
});

test("reports malformed POST_TX values instead of throwing", () => {
  const result = validatePostTxStructure({ frames: [
    { mode: 3, target: ASSERTION, value: "not-a-quantity" },
  ] });
  assert.equal(result.valid, false);
  assert.equal(result.errors[0].code, "INVALID_POST_TX_VALUE");
  const empty = validatePostTxStructure({ frames: [
    { mode: 3, target: ASSERTION, value: "" },
  ] });
  assert.equal(empty.errors[0].code, "INVALID_POST_TX_VALUE");
});
