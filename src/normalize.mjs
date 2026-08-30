import { InputError } from "./errors.mjs";

export const SCHEMA_VERSION = "0.1.0";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const BYTES = /^0x(?:[0-9a-fA-F]{2})*$/;
const QUANTITY = /^(?:0|[1-9][0-9]*|0x[0-9a-fA-F]+)$/;
const DOMAINS = ["balances", "storage", "code", "nonce", "events"];
const UINT256_MAX = (1n << 256n) - 1n;
const INT256_MIN = -(1n << 255n);
const INT256_MAX = (1n << 255n) - 1n;
const EMPTY_CODE_HASH = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";

function object(value, path) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new InputError("expected an object", path);
  }
  return value;
}

function array(value, path) {
  if (!Array.isArray(value)) {
    throw new InputError("expected an array", path);
  }
  return value;
}

function string(value, path) {
  if (typeof value !== "string") {
    throw new InputError("expected a string", path);
  }
  return value;
}

function nonEmptyString(value, path) {
  const result = string(value, path);
  if (result.trim().length === 0) {
    throw new InputError("expected a non-empty string", path);
  }
  return result;
}

function boolean(value, path) {
  if (typeof value !== "boolean") {
    throw new InputError("expected a boolean", path);
  }
  return value;
}

function exactKeys(value, allowed, path) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new InputError(`unknown field '${key}'`, path);
    }
  }
}

export function normalizeAddress(value, path) {
  const address = string(value, path);
  if (!ADDRESS.test(address)) {
    throw new InputError("expected a 20-byte 0x-prefixed address", path);
  }
  return address.toLowerCase();
}

export function normalizeBytes32(value, path) {
  const bytes = string(value, path);
  if (!BYTES32.test(bytes)) {
    throw new InputError("expected a 32-byte 0x-prefixed value", path);
  }
  return bytes.toLowerCase();
}

function normalizeBytes(value, path) {
  const bytes = string(value, path);
  if (!BYTES.test(bytes)) {
    throw new InputError("expected an even-length 0x-prefixed byte string", path);
  }
  return bytes.toLowerCase();
}

export function parseQuantity(value, path, { signed = false } = {}) {
  const quantity = string(value, path);
  const signedDecimal = signed && /^-[1-9][0-9]*$/.test(quantity);
  if (!QUANTITY.test(quantity) && !signedDecimal) {
    throw new InputError(
      signed
        ? "expected a decimal integer or non-negative hexadecimal quantity"
        : "expected a non-negative decimal or hexadecimal quantity",
      path,
    );
  }

  const parsed = BigInt(quantity);
  if (!signed && parsed < 0n) {
    throw new InputError("quantity cannot be negative", path);
  }
  if (!signed && parsed > UINT256_MAX) {
    throw new InputError("quantity exceeds uint256", path);
  }
  if (signed && (parsed < INT256_MIN || parsed > INT256_MAX)) {
    throw new InputError("quantity is outside the int256 range", path);
  }
  return parsed;
}

function normalizeBalanceChange(value, index) {
  const path = `$.changes.balances[${index}]`;
  const change = object(value, path);
  exactKeys(change, ["address", "before", "after"], path);
  const before = parseQuantity(change.before, `${path}.before`);
  const after = parseQuantity(change.after, `${path}.after`);
  return {
    address: normalizeAddress(change.address, `${path}.address`),
    before: before.toString(),
    after: after.toString(),
  };
}

function normalizeStorageChange(value, index) {
  const path = `$.changes.storage[${index}]`;
  const change = object(value, path);
  exactKeys(change, ["address", "slot", "before", "after"], path);
  return {
    address: normalizeAddress(change.address, `${path}.address`),
    slot: normalizeBytes32(change.slot, `${path}.slot`),
    before: normalizeBytes32(change.before, `${path}.before`),
    after: normalizeBytes32(change.after, `${path}.after`),
  };
}

function normalizeCodeChange(value, index) {
  const path = `$.changes.code[${index}]`;
  const change = object(value, path);
  exactKeys(change, ["address", "before", "after"], path);
  return {
    address: normalizeAddress(change.address, `${path}.address`),
    before: normalizeBytes32(change.before, `${path}.before`),
    after: normalizeBytes32(change.after, `${path}.after`),
  };
}

function normalizeNonceChange(value, index) {
  const path = `$.changes.nonce[${index}]`;
  const change = object(value, path);
  exactKeys(change, ["address", "changed"], path);
  if (boolean(change.changed, `${path}.changed`) !== true) {
    throw new InputError("canonical nonce entries must represent a change", `${path}.changed`);
  }
  return {
    address: normalizeAddress(change.address, `${path}.address`),
    changed: true,
  };
}

function normalizeEvent(value, index) {
  const path = `$.changes.events[${index}]`;
  const event = object(value, path);
  exactKeys(event, ["emitter", "topics", "data"], path);
  const topics = array(event.topics, `${path}.topics`);
  if (topics.length > 4) {
    throw new InputError("an EVM event can have at most four topics", `${path}.topics`);
  }
  return {
    emitter: normalizeAddress(event.emitter, `${path}.emitter`),
    topics: topics.map((topic, topicIndex) =>
      normalizeBytes32(topic, `${path}.topics[${topicIndex}]`),
    ),
    data: normalizeBytes(event.data, `${path}.data`),
  };
}

function rejectDuplicates(items, keyOf, path) {
  const seen = new Set();
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) {
      throw new InputError(`duplicate canonical key '${key}'`, path);
    }
    seen.add(key);
  }
}

function normalizeCompleteness(value) {
  const path = "$.completeness";
  const completeness = object(value, path);
  exactKeys(completeness, DOMAINS, path);
  return Object.fromEntries(
    DOMAINS.map((domain) => [domain, boolean(completeness[domain], `${path}.${domain}`)]),
  );
}

function normalizeGas(value) {
  if (value === null || value === undefined) return null;
  const path = "$.gasPrecharge";
  const gas = object(value, path);
  exactKeys(gas, ["payer", "amount"], path);
  return {
    payer: normalizeAddress(gas.payer, `${path}.payer`),
    amount: parseQuantity(gas.amount, `${path}.amount`).toString(),
  };
}

export function normalizeDiff(value) {
  const root = object(value, "$");
  exactKeys(root, ["schemaVersion", "specRevision", "completeness", "gasPrecharge", "changes"], "$");
  if (string(root.schemaVersion, "$.schemaVersion") !== SCHEMA_VERSION) {
    throw new InputError(`unsupported schemaVersion '${root.schemaVersion}'`, "$.schemaVersion");
  }

  const changes = object(root.changes, "$.changes");
  exactKeys(changes, DOMAINS, "$.changes");

  const rawBalances = array(changes.balances, "$.changes.balances").map(normalizeBalanceChange);
  const rawStorage = array(changes.storage, "$.changes.storage").map(normalizeStorageChange);
  const rawCode = array(changes.code, "$.changes.code").map(normalizeCodeChange);
  const nonce = array(changes.nonce, "$.changes.nonce")
    .map(normalizeNonceChange)
    .sort((a, b) => a.address.localeCompare(b.address));
  const events = array(changes.events, "$.changes.events").map(normalizeEvent);

  rejectDuplicates(rawBalances, (change) => change.address, "$.changes.balances");
  rejectDuplicates(rawStorage, (change) => `${change.address}:${change.slot}`, "$.changes.storage");
  rejectDuplicates(rawCode, (change) => change.address, "$.changes.code");
  rejectDuplicates(nonce, (change) => change.address, "$.changes.nonce");

  const balances = rawBalances
    .filter((change) => change.before !== change.after)
    .sort((a, b) => a.address.localeCompare(b.address));
  const storage = rawStorage
    .filter((change) => change.before !== change.after)
    .sort((a, b) => `${a.address}:${a.slot}`.localeCompare(`${b.address}:${b.slot}`));
  const code = rawCode
    .filter((change) => change.before !== change.after)
    .sort((a, b) => a.address.localeCompare(b.address));

  return {
    schemaVersion: SCHEMA_VERSION,
    specRevision: nonEmptyString(root.specRevision, "$.specRevision"),
    completeness: normalizeCompleteness(root.completeness),
    gasPrecharge: normalizeGas(root.gasPrecharge),
    changes: { balances, storage, code, nonce, events },
  };
}

function normalizeRule(value, index) {
  const path = `$.rules[${index}]`;
  const rule = object(value, path);
  const kind = string(rule.kind, `${path}.kind`);
  const id = string(rule.id, `${path}.id`);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id)) {
    throw new InputError("id must be 1-64 safe identifier characters", `${path}.id`);
  }

  if (kind === "accountShield") {
    exactKeys(rule, ["id", "kind", "address"], path);
    return { id, kind, address: normalizeAddress(rule.address, `${path}.address`) };
  }

  if (kind === "balanceDelta") {
    exactKeys(rule, ["id", "kind", "address", "min", "max", "basis"], path);
    const min = parseQuantity(rule.min, `${path}.min`, { signed: true });
    const max = parseQuantity(rule.max, `${path}.max`, { signed: true });
    if (min > max) throw new InputError("min cannot exceed max", path);
    const basis = string(rule.basis, `${path}.basis`);
    if (!["raw", "excludingGasPrecharge"].includes(basis)) {
      throw new InputError("basis must be 'raw' or 'excludingGasPrecharge'", `${path}.basis`);
    }
    return {
      id,
      kind,
      address: normalizeAddress(rule.address, `${path}.address`),
      min: min.toString(),
      max: max.toString(),
      basis,
    };
  }

  if (kind === "storageTransition") {
    exactKeys(rule, ["id", "kind", "address", "slot", "before", "after"], path);
    const before = normalizeBytes32(rule.before, `${path}.before`);
    const after = normalizeBytes32(rule.after, `${path}.after`);
    if (before === after) {
      throw new InputError("storageTransition must describe an actual net change", path);
    }
    return {
      id,
      kind,
      address: normalizeAddress(rule.address, `${path}.address`),
      slot: normalizeBytes32(rule.slot, `${path}.slot`),
      before,
      after,
    };
  }

  if (kind === "codeTransition" || kind === "deployment") {
    const allowed = kind === "deployment"
      ? ["id", "kind", "address", "codeHash"]
      : ["id", "kind", "address", "before", "after"];
    exactKeys(rule, allowed, path);
    if (kind === "deployment") {
      const codeHash = normalizeBytes32(rule.codeHash, `${path}.codeHash`);
      if (codeHash === EMPTY_CODE_HASH) {
        throw new InputError("deployment codeHash must differ from the empty-code hash", `${path}.codeHash`);
      }
      return {
        id,
        kind,
        address: normalizeAddress(rule.address, `${path}.address`),
        codeHash,
      };
    }
    const before = normalizeBytes32(rule.before, `${path}.before`);
    const after = normalizeBytes32(rule.after, `${path}.after`);
    if (before === after) throw new InputError("codeTransition must describe a net change", path);
    return {
      id,
      kind,
      address: normalizeAddress(rule.address, `${path}.address`),
      before,
      after,
    };
  }

  if (kind === "eventPattern") {
    exactKeys(rule, ["id", "kind", "emitter", "occurrence", "topics", "data"], path);
    if (!Number.isSafeInteger(rule.occurrence) || rule.occurrence < 0) {
      throw new InputError("occurrence must be a non-negative safe integer", `${path}.occurrence`);
    }
    const topics = array(rule.topics, `${path}.topics`);
    if (topics.length > 4) {
      throw new InputError("an EVM event can have at most four topics", `${path}.topics`);
    }
    return {
      id,
      kind,
      emitter: normalizeAddress(rule.emitter, `${path}.emitter`),
      occurrence: rule.occurrence,
      topics: topics.map((topic, topicIndex) =>
        normalizeBytes32(topic, `${path}.topics[${topicIndex}]`),
      ),
      data: normalizeBytes(rule.data, `${path}.data`),
    };
  }

  throw new InputError(`unsupported rule kind '${kind}'`, `${path}.kind`);
}

export function normalizePolicy(value) {
  const root = object(value, "$");
  exactKeys(root, ["schemaVersion", "name", "unmatched", "rules"], "$");
  if (string(root.schemaVersion, "$.schemaVersion") !== SCHEMA_VERSION) {
    throw new InputError(`unsupported schemaVersion '${root.schemaVersion}'`, "$.schemaVersion");
  }

  const unmatchedInput = object(root.unmatched, "$.unmatched");
  exactKeys(unmatchedInput, DOMAINS, "$.unmatched");
  const unmatched = {};
  for (const domain of DOMAINS) {
    const behavior = string(unmatchedInput[domain], `$.unmatched.${domain}`);
    if (!["deny", "ignore"].includes(behavior)) {
      throw new InputError("expected 'deny' or 'ignore'", `$.unmatched.${domain}`);
    }
    unmatched[domain] = behavior;
  }

  const rules = array(root.rules, "$.rules").map(normalizeRule);
  if (rules.length === 0) {
    throw new InputError("at least one assertion rule is required", "$.rules");
  }
  rejectDuplicates(rules, (rule) => rule.id, "$.rules");

  const shieldedAddresses = new Set(
    rules.filter((rule) => rule.kind === "accountShield").map((rule) => rule.address),
  );
  const claimedResources = new Set();
  for (const rule of rules) {
    if (rule.kind !== "accountShield" && rule.address && shieldedAddresses.has(rule.address)) {
      throw new InputError(
        `rule '${rule.id}' overlaps accountShield for ${rule.address}`,
        "$.rules",
      );
    }
    if (rule.kind === "accountShield") {
      const key = `shield:${rule.address}`;
      if (claimedResources.has(key)) throw new InputError(`duplicate claim '${key}'`, "$.rules");
      claimedResources.add(key);
    }
    if (rule.kind === "balanceDelta") {
      const key = `balance:${rule.address}`;
      if (claimedResources.has(key)) throw new InputError(`duplicate claim '${key}'`, "$.rules");
      claimedResources.add(key);
    }
    if (rule.kind === "storageTransition") {
      const key = `storage:${rule.address}:${rule.slot}`;
      if (claimedResources.has(key)) throw new InputError(`duplicate claim '${key}'`, "$.rules");
      claimedResources.add(key);
    }
    if (rule.kind === "codeTransition" || rule.kind === "deployment") {
      const key = `code:${rule.address}`;
      if (claimedResources.has(key)) throw new InputError(`duplicate claim '${key}'`, "$.rules");
      claimedResources.add(key);
    }
    if (rule.kind === "eventPattern") {
      const key = `event:${rule.emitter}:${rule.occurrence}`;
      if (claimedResources.has(key)) throw new InputError(`duplicate claim '${key}'`, "$.rules");
      claimedResources.add(key);
    }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    name: nonEmptyString(root.name, "$.name"),
    unmatched,
    rules,
  };
}
