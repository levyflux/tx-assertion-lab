import { Assembler, EVM } from "./assembler.mjs";
import { InputError } from "./errors.mjs";
import { buildSymbolicGasModel } from "./gas.mjs";
import { normalizePolicy } from "./normalize.mjs";
import { getProfile } from "./profiles.mjs";

const EMPTY_CODE_HASH = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";

export class UnsupportedCompilationError extends Error {
  constructor(reasons) {
    super(`policy is not faithfully compilable:\n- ${reasons.join("\n- ")}`);
    this.name = "UnsupportedCompilationError";
    this.reasons = reasons;
  }
}

function emitTxDiff(asm, profile, selector, address, in3 = 0n) {
  asm.push(in3, typeof in3 === "string" && in3.length === 66 ? 32 : undefined);
  asm.push(address, 20);
  asm.push(selector);
  asm.op("TXDIFF", profile.opcodes.TXDIFF, { selector, address });
}

function emitTxTrace(asm, profile, selector, indexEmitter = null) {
  asm.push(selector);
  if (indexEmitter) indexEmitter();
  else asm.push(0);
  asm.op("TXTRACE", profile.opcodes.TXTRACE, { selector });
}

function emitEventIndex(asm, profile, rule) {
  emitTxDiff(asm, profile, 0x09, rule.emitter, BigInt(rule.occurrence));
}

function emitRevert(asm) {
  asm.push(0);
  asm.push(0);
  asm.op("REVERT", EVM.REVERT);
}

function assertTop(asm, prefix) {
  const passed = asm.uniqueLabel(`${prefix}_passed`);
  asm.jumpIf(passed);
  emitRevert(asm);
  asm.label(passed);
  asm.op("JUMPDEST", EVM.JUMPDEST);
}

function emitQueryEquals(asm, expected, query, prefix, width = 32) {
  asm.push(expected, width);
  query();
  asm.op("EQ", EVM.EQ);
  assertTop(asm, prefix);
}

function emitBefore(asm, profile, rule) {
  emitTxDiff(asm, profile, 0x02, rule.address);
}

function emitAfter(asm, profile, rule) {
  emitTxDiff(asm, profile, 0x03, rule.address);
}

function emitAfterGeBefore(asm, profile, rule) {
  emitBefore(asm, profile, rule);
  emitAfter(asm, profile, rule);
  asm.op("LT", EVM.LT);
  asm.op("ISZERO", EVM.ISZERO);
}

function emitAfterLeBefore(asm, profile, rule) {
  emitBefore(asm, profile, rule);
  emitAfter(asm, profile, rule);
  asm.op("GT", EVM.GT);
  asm.op("ISZERO", EVM.ISZERO);
}

function emitGain(asm, profile, rule) {
  emitBefore(asm, profile, rule);
  emitAfter(asm, profile, rule);
  asm.op("SUB", EVM.SUB);
}

function emitLoss(asm, profile, rule) {
  emitAfter(asm, profile, rule);
  emitBefore(asm, profile, rule);
  asm.op("SUB", EVM.SUB);
}

function assertUnsignedGe(asm, valueEmitter, minimum, prefix) {
  asm.push(minimum);
  valueEmitter();
  asm.op("LT", EVM.LT);
  asm.op("ISZERO", EVM.ISZERO);
  assertTop(asm, prefix);
}

function assertUnsignedLe(asm, valueEmitter, maximum, prefix) {
  asm.push(maximum);
  valueEmitter();
  asm.op("GT", EVM.GT);
  asm.op("ISZERO", EVM.ISZERO);
  assertTop(asm, prefix);
}

function emitRawBalanceRule(asm, profile, rule) {
  const minimum = BigInt(rule.min);
  const maximum = BigInt(rule.max);
  if (minimum >= 0n) {
    emitAfterGeBefore(asm, profile, rule);
    assertTop(asm, `${rule.id}_nonnegative`);
    assertUnsignedGe(asm, () => emitGain(asm, profile, rule), minimum, `${rule.id}_minimum`);
  } else {
    const lowerPassed = asm.uniqueLabel(`${rule.id}_lower_passed`);
    emitAfterGeBefore(asm, profile, rule);
    asm.jumpIf(lowerPassed);
    assertUnsignedLe(asm, () => emitLoss(asm, profile, rule), -minimum, `${rule.id}_negative_minimum`);
    asm.label(lowerPassed);
    asm.op("JUMPDEST", EVM.JUMPDEST);
  }

  if (maximum <= 0n) {
    emitAfterLeBefore(asm, profile, rule);
    assertTop(asm, `${rule.id}_nonpositive`);
    assertUnsignedGe(asm, () => emitLoss(asm, profile, rule), -maximum, `${rule.id}_maximum`);
  } else {
    const upperPassed = asm.uniqueLabel(`${rule.id}_upper_passed`);
    emitAfterLeBefore(asm, profile, rule);
    asm.jumpIf(upperPassed);
    assertUnsignedLe(asm, () => emitGain(asm, profile, rule), maximum, `${rule.id}_positive_maximum`);
    asm.label(upperPassed);
    asm.op("JUMPDEST", EVM.JUMPDEST);
  }
}

function bytesToWords(data) {
  const raw = Buffer.from(data.slice(2), "hex");
  const words = [];
  for (let offset = 0; offset < raw.length; offset += 32) {
    const word = Buffer.alloc(32);
    raw.subarray(offset, offset + 32).copy(word);
    words.push(`0x${word.toString("hex")}`);
  }
  return words;
}

function emitRule(asm, profile, rule, memory) {
  if (rule.kind === "accountShield") {
    emitTxDiff(asm, profile, 0x0a, rule.address);
    asm.op("ISZERO", EVM.ISZERO);
    assertTop(asm, rule.id);
    return;
  }
  if (rule.kind === "balanceDelta") {
    emitRawBalanceRule(asm, profile, rule);
    return;
  }
  if (rule.kind === "storageTransition") {
    emitQueryEquals(
      asm,
      rule.before,
      () => emitTxDiff(asm, profile, 0x00, rule.address, rule.slot),
      `${rule.id}_before`,
    );
    emitQueryEquals(
      asm,
      rule.after,
      () => emitTxDiff(asm, profile, 0x01, rule.address, rule.slot),
      `${rule.id}_after`,
    );
    return;
  }
  if (rule.kind === "codeTransition" || rule.kind === "deployment") {
    const before = rule.kind === "deployment" ? EMPTY_CODE_HASH : rule.before;
    const after = rule.kind === "deployment" ? rule.codeHash : rule.after;
    emitQueryEquals(
      asm,
      before,
      () => emitTxDiff(asm, profile, 0x04, rule.address),
      `${rule.id}_before`,
    );
    emitQueryEquals(
      asm,
      after,
      () => emitTxDiff(asm, profile, 0x05, rule.address),
      `${rule.id}_after`,
    );
    return;
  }

  emitQueryEquals(
    asm,
    rule.topics.length,
    () => emitTxTrace(asm, profile, 0x0e, () => emitEventIndex(asm, profile, rule)),
    `${rule.id}_topic_count`,
  );
  rule.topics.forEach((topic, index) => {
    emitQueryEquals(
      asm,
      topic,
      () => emitTxTrace(asm, profile, 0x0f + index, () => emitEventIndex(asm, profile, rule)),
      `${rule.id}_topic_${index}`,
    );
  });
  const length = (rule.data.length - 2) / 2;
  emitQueryEquals(
    asm,
    length,
    () => emitTxTrace(asm, profile, 0x13, () => emitEventIndex(asm, profile, rule)),
    `${rule.id}_data_length`,
  );
  if (length > 0) {
    const offset = memory.next;
    const words = bytesToWords(rule.data);
    memory.next += words.length * 32;
    asm.push(length);
    asm.push(0);
    asm.push(offset);
    emitEventIndex(asm, profile, rule);
    asm.op("EVENTDATACOPY", profile.opcodes.EVENTDATACOPY, { length, memoryOffset: offset });
    words.forEach((word, index) => {
      emitQueryEquals(
        asm,
        word,
        () => {
          asm.push(offset + index * 32);
          asm.op("MLOAD", EVM.MLOAD);
        },
        `${rule.id}_data_word_${index}`,
      );
    });
  }
}

function compilationReasons(policy) {
  const reasons = [];
  if (policy.rules.some((rule) => rule.kind === "balanceDelta" && rule.basis !== "raw")) {
    reasons.push("balanceDelta basis 'excludingGasPrecharge' needs overflow-safe 257-bit arithmetic and is reference-only in this profile");
  }
  if (policy.unmatched.nonce === "deny") {
    reasons.push("EIP-7906 cannot globally enumerate nonce-only changes");
  }
  if (policy.unmatched.code === "deny") {
    reasons.push("EIP-7906 does not globally enumerate every arbitrary codehash change");
  }
  if (policy.unmatched.balances === "deny") {
    const balanceRules = policy.rules.filter((rule) => rule.kind === "balanceDelta");
    if (balanceRules.some((rule) => BigInt(rule.min) <= 0n && BigInt(rule.max) >= 0n)) {
      reasons.push("balance default-deny requires every balance rule to require a non-zero change");
    }
  }
  return reasons;
}

function emitDefaultDenyCounts(asm, profile, policy) {
  const configurations = [
    ["balances", 0x00, policy.rules.filter((rule) => rule.kind === "balanceDelta").length],
    ["storage", 0x01, policy.rules.filter((rule) => rule.kind === "storageTransition").length],
    ["events", 0x0c, policy.rules.filter((rule) => rule.kind === "eventPattern").length],
  ];
  for (const [domain, selector, expected] of configurations) {
    if (policy.unmatched[domain] !== "deny") continue;
    emitQueryEquals(
      asm,
      expected,
      () => emitTxTrace(asm, profile, selector),
      `default_deny_${domain}`,
    );
  }
}

export function inspectCompilation(policyInput) {
  const policy = normalizePolicy(policyInput);
  const reasons = compilationReasons(policy);
  return {
    compilable: reasons.length === 0,
    reasons,
    ruleCapabilities: policy.rules.map((rule) => ({
      id: rule.id,
      kind: rule.kind,
      compilable: !(rule.kind === "balanceDelta" && rule.basis !== "raw"),
    })),
  };
}

export function compilePolicy(policyInput, options = {}) {
  const policy = normalizePolicy(policyInput);
  const profile = getProfile(options.profile);
  const reasons = compilationReasons(policy);
  if (reasons.length > 0) throw new UnsupportedCompilationError(reasons);

  const asm = new Assembler();
  const memory = { next: 0 };
  const ruleRanges = [];
  for (const rule of policy.rules) {
    const startItem = asm.items.length;
    emitRule(asm, profile, rule, memory);
    ruleRanges.push({ id: rule.id, kind: rule.kind, startItem, endItem: asm.items.length });
  }
  emitDefaultDenyCounts(asm, profile, policy);
  asm.op("STOP", EVM.STOP);
  const assembled = asm.finalize();
  if (!assembled.bytecode.startsWith("0x") || assembled.byteLength === 0) {
    throw new InputError("compiler produced invalid bytecode", "compiler");
  }

  return {
    format: "tx-assertion-lab/compiled-policy@0.1.0",
    policy: { name: policy.name, schemaVersion: policy.schemaVersion },
    profile,
    bytecode: assembled.bytecode,
    byteLength: assembled.byteLength,
    instructions: assembled.instructions,
    labels: assembled.labels,
    rules: ruleRanges,
    memoryBytes: memory.next,
    gasModel: buildSymbolicGasModel(profile, assembled.instructions),
    warnings: [
      ...profile.warnings,
      "A successful assertion proves only the compiled policy; it is not a general transaction safety verdict.",
    ],
  };
}
