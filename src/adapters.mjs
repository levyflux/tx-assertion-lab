import { InputError } from "./errors.mjs";
import { normalizeAddress, normalizeBytes32, normalizeDiff, parseQuantity } from "./normalize.mjs";

const EMPTY_CODE_HASH = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";
const ZERO_WORD = "0x" + "00".repeat(32);

function normalizeCaseId(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new InputError("caseId must be a non-empty string", "$.caseId");
  }
  return value;
}

function accountAt(snapshot, address) {
  return snapshot[address] ?? {
    balance: "0",
    nonce: "0",
    codeHash: EMPTY_CODE_HASH,
    storage: {},
  };
}

function requireSnapshot(value, path) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new InputError("expected an address-keyed account snapshot", path);
  }
  return value;
}

function normalizeAccount(account, path) {
  if (account === null || typeof account !== "object" || Array.isArray(account)) {
    throw new InputError("expected an account object", path);
  }
  for (const key of Object.keys(account)) {
    if (!["balance", "nonce", "codeHash", "storage"].includes(key)) {
      throw new InputError(`unknown account field '${key}'`, path);
    }
  }
  if (account.storage === null || typeof account.storage !== "object" || Array.isArray(account.storage)) {
    throw new InputError("storage must be an object", `${path}.storage`);
  }
  const storage = {};
  for (const [rawSlot, rawValue] of Object.entries(account.storage)) {
    const slot = normalizeBytes32(rawSlot, `${path}.storage.${rawSlot}`);
    if (storage[slot] !== undefined) {
      throw new InputError(`duplicate normalized storage slot '${slot}'`, `${path}.storage`);
    }
    storage[slot] = normalizeBytes32(rawValue, `${path}.storage.${rawSlot}`);
  }
  return {
    balance: parseQuantity(account.balance, `${path}.balance`).toString(),
    nonce: parseQuantity(account.nonce, `${path}.nonce`).toString(),
    codeHash: normalizeBytes32(account.codeHash, `${path}.codeHash`),
    storage,
  };
}

function normalizeSnapshotKeys(snapshot, path) {
  const normalized = {};
  for (const [rawAddress, account] of Object.entries(snapshot)) {
    const address = normalizeAddress(rawAddress, `${path}.${rawAddress}`);
    if (normalized[address]) throw new InputError(`duplicate normalized address '${address}'`, path);
    normalized[address] = normalizeAccount(account, `${path}.${rawAddress}`);
  }
  return normalized;
}

export function adaptStateSnapshots(input, producer) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new InputError("expected a snapshot result object", "$");
  }
  const pre = normalizeSnapshotKeys(requireSnapshot(input.pre, "$.pre"), "$.pre");
  const post = normalizeSnapshotKeys(requireSnapshot(input.post, "$.post"), "$.post");
  const balances = [];
  const storage = [];
  const code = [];
  const nonce = [];
  const addresses = [...new Set([...Object.keys(pre), ...Object.keys(post)])].sort();
  for (const address of addresses) {
    const before = accountAt(pre, address);
    const after = accountAt(post, address);
    if (BigInt(before.balance) !== BigInt(after.balance)) {
      balances.push({ address, before: before.balance, after: after.balance });
    }
    if (BigInt(before.nonce) !== BigInt(after.nonce)) nonce.push({ address, changed: true });
    if (before.codeHash.toLowerCase() !== after.codeHash.toLowerCase()) {
      code.push({ address, before: before.codeHash, after: after.codeHash });
    }
    const slots = [...new Set([
      ...Object.keys(before.storage ?? {}),
      ...Object.keys(after.storage ?? {}),
    ])].sort();
    for (const slot of slots) {
      const beforeValue = before.storage?.[slot] ?? ZERO_WORD;
      const afterValue = after.storage?.[slot] ?? ZERO_WORD;
      if (beforeValue.toLowerCase() !== afterValue.toLowerCase()) {
        storage.push({ address, slot, before: beforeValue, after: afterValue });
      }
    }
  }

  const diff = normalizeDiff({
    schemaVersion: "0.1.0",
    specRevision: input.specRevision,
    completeness: input.completeness,
    gasPrecharge: input.gasPrecharge ?? null,
    changes: {
      balances,
      storage,
      code,
      nonce,
      events: input.events ?? [],
    },
  });
  return {
    format: "tx-assertion-lab/client-result@0.1.0",
    caseId: normalizeCaseId(input.caseId),
    producer,
    diff,
    receipt: input.receipt ?? null,
    provenance: {
      adapter: "state-snapshots@0.1.0",
      sourceFormat: input.format,
      warning:
        "Completeness is inherited from the producer. Snapshot conversion proves deterministic derivation, not that the producer captured global state.",
    },
  };
}

export function adaptClientOutput(input, producer = { name: "unknown", version: "unknown" }) {
  if (input?.format === "tx-assertion-lab/client-result@0.1.0") {
    return {
      ...input,
      caseId: normalizeCaseId(input.caseId),
      producer: input.producer ?? producer,
      diff: normalizeDiff(input.diff),
      receipt: input.receipt ?? null,
      provenance: input.provenance ?? { adapter: "canonical-pass-through@0.1.0" },
    };
  }
  if (["execution-specs-snapshot@0.1.0", "ethrex-snapshot@0.1.0"].includes(input?.format)) {
    return adaptStateSnapshots(input, producer);
  }
  throw new InputError(`unsupported client output format '${input?.format}'`, "$.format");
}
