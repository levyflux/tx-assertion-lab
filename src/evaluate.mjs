import { normalizeDiff, normalizePolicy } from "./normalize.mjs";

const STATE_DOMAINS = ["balances", "storage", "code", "nonce"];
const EMPTY_CODE_HASH = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";

function balanceKey(change) {
  return `balance:${change.address}`;
}

function storageKey(change) {
  return `storage:${change.address}:${change.slot}`;
}

function codeKey(change) {
  return `code:${change.address}`;
}

function nonceKey(change) {
  return `nonce:${change.address}`;
}

function eventKey(_event, index) {
  return `event:${index}`;
}

function ruleResult(rule, status, code, message, evidence = []) {
  return { id: rule.id, kind: rule.kind, status, code, message, evidence };
}

function evaluateShield(rule, diff, claimed) {
  const incomplete = STATE_DOMAINS.filter((domain) => !diff.completeness[domain]);
  if (incomplete.length > 0) {
    return ruleResult(
      rule,
      "indeterminate",
      "SHIELD_OBSERVATION_INCOMPLETE",
      `cannot prove the account is unchanged; incomplete domains: ${incomplete.join(", ")}`,
    );
  }

  const evidence = [];
  for (const change of diff.changes.balances) {
    if (change.address === rule.address) {
      claimed.add(balanceKey(change));
      evidence.push({ domain: "balances", change });
    }
  }
  for (const change of diff.changes.storage) {
    if (change.address === rule.address) {
      claimed.add(storageKey(change));
      evidence.push({ domain: "storage", change });
    }
  }
  for (const change of diff.changes.code) {
    if (change.address === rule.address) {
      claimed.add(codeKey(change));
      evidence.push({ domain: "code", change });
    }
  }
  for (const change of diff.changes.nonce) {
    if (change.address === rule.address) {
      claimed.add(nonceKey(change));
      evidence.push({ domain: "nonce", change });
    }
  }

  if (evidence.length > 0) {
    return ruleResult(
      rule,
      "fail",
      "ACCOUNT_SHIELD_VIOLATED",
      `${rule.address} has ${evidence.length} observed net state change(s)`,
      evidence,
    );
  }
  return ruleResult(
    rule,
    "pass",
    "ACCOUNT_NET_STATE_UNCHANGED",
    `${rule.address} has no observed net state change; intermediate writes are outside this verdict`,
  );
}

function evaluateBalance(rule, diff, claimed) {
  const change = diff.changes.balances.find((candidate) => candidate.address === rule.address);
  if (change) claimed.add(balanceKey(change));

  if (rule.basis === "excludingGasPrecharge" && !diff.gasPrecharge) {
    return ruleResult(
      rule,
      "indeterminate",
      "GAS_PRECHARGE_UNAVAILABLE",
      "cannot determine a gas-adjusted balance delta without gasPrecharge payer metadata",
      change ? [{ domain: "balances", change }] : [],
    );
  }

  if (!change && !diff.completeness.balances) {
    return ruleResult(
      rule,
      "indeterminate",
      "BALANCE_OBSERVATION_INCOMPLETE",
      `no complete balance observation is available for ${rule.address}`,
    );
  }

  let delta = change ? BigInt(change.after) - BigInt(change.before) : 0n;
  if (rule.basis === "excludingGasPrecharge" && diff.gasPrecharge?.payer === rule.address) {
    delta += BigInt(diff.gasPrecharge.amount);
  }

  const min = BigInt(rule.min);
  const max = BigInt(rule.max);
  const evidence = [{
    domain: "balances",
    address: rule.address,
    observedDelta: delta.toString(),
    basis: rule.basis,
    change: change ?? null,
  }];
  if (delta < min || delta > max) {
    return ruleResult(
      rule,
      "fail",
      "BALANCE_DELTA_OUT_OF_RANGE",
      `observed delta ${delta} is outside [${min}, ${max}]`,
      evidence,
    );
  }
  return ruleResult(
    rule,
    "pass",
    "BALANCE_DELTA_IN_RANGE",
    `observed delta ${delta} is inside [${min}, ${max}]`,
    evidence,
  );
}

function evaluateStorage(rule, diff, claimed) {
  const change = diff.changes.storage.find(
    (candidate) => candidate.address === rule.address && candidate.slot === rule.slot,
  );
  if (change) claimed.add(storageKey(change));

  if (!change && !diff.completeness.storage) {
    return ruleResult(
      rule,
      "indeterminate",
      "STORAGE_OBSERVATION_INCOMPLETE",
      `no complete storage observation is available for ${rule.address}:${rule.slot}`,
    );
  }
  if (!change) {
    return ruleResult(
      rule,
      "fail",
      "REQUIRED_STORAGE_TRANSITION_MISSING",
      `required transition was not observed for ${rule.address}:${rule.slot}`,
    );
  }

  const evidence = [{ domain: "storage", change }];
  if (change.before !== rule.before || change.after !== rule.after) {
    return ruleResult(
      rule,
      "fail",
      "STORAGE_TRANSITION_MISMATCH",
      "observed storage transition does not match the required before/after values",
      evidence,
    );
  }
  return ruleResult(
    rule,
    "pass",
    "STORAGE_TRANSITION_MATCHED",
    "observed storage transition matches",
    evidence,
  );
}

function evaluateCode(rule, diff, claimed) {
  const change = diff.changes.code.find((candidate) => candidate.address === rule.address);
  if (change) claimed.add(codeKey(change));
  if (!change && !diff.completeness.code) {
    return ruleResult(
      rule,
      "indeterminate",
      "CODE_OBSERVATION_INCOMPLETE",
      `no complete code-hash observation is available for ${rule.address}`,
    );
  }
  if (!change) {
    return ruleResult(
      rule,
      "fail",
      rule.kind === "deployment" ? "REQUIRED_EMPTY_CODE_TRANSITION_MISSING" : "REQUIRED_CODE_TRANSITION_MISSING",
      `required code-hash transition was not observed for ${rule.address}`,
    );
  }

  const expectedBefore = rule.kind === "deployment" ? EMPTY_CODE_HASH : rule.before;
  const expectedAfter = rule.kind === "deployment" ? rule.codeHash : rule.after;
  const evidence = [{ domain: "code", change }];
  if (change.before !== expectedBefore || change.after !== expectedAfter) {
    return ruleResult(
      rule,
      "fail",
      rule.kind === "deployment" ? "EMPTY_CODE_TRANSITION_MISMATCH" : "CODE_TRANSITION_MISMATCH",
      "observed code-hash transition does not match",
      evidence,
    );
  }
  return ruleResult(
    rule,
    "pass",
    rule.kind === "deployment" ? "EMPTY_CODE_TRANSITION_MATCHED" : "CODE_TRANSITION_MATCHED",
    rule.kind === "deployment"
      ? "observed empty-code-hash transition matches; creation provenance is not established"
      : "observed code-hash transition matches",
    evidence,
  );
}

function evaluateEvent(rule, diff, claimed) {
  const matching = [];
  diff.changes.events.forEach((event, globalIndex) => {
    if (event.emitter === rule.emitter) matching.push({ event, globalIndex });
  });
  const selected = matching[rule.occurrence];
  if (!selected && !diff.completeness.events) {
    return ruleResult(
      rule,
      "indeterminate",
      "EVENT_OBSERVATION_INCOMPLETE",
      `event occurrence ${rule.occurrence} for ${rule.emitter} is not established`,
    );
  }
  if (!selected) {
    return ruleResult(
      rule,
      "fail",
      "REQUIRED_EVENT_MISSING",
      `event occurrence ${rule.occurrence} for ${rule.emitter} was not observed`,
    );
  }
  claimed.add(eventKey(selected.event, selected.globalIndex));
  const evidence = [{ domain: "events", globalIndex: selected.globalIndex, event: selected.event }];
  const matches =
    selected.event.data === rule.data &&
    selected.event.topics.length === rule.topics.length &&
    selected.event.topics.every((topic, index) => topic === rule.topics[index]);
  if (!matches) {
    return ruleResult(
      rule,
      "fail",
      "EVENT_PATTERN_MISMATCH",
      "observed event topics or data do not match the required pattern",
      evidence,
    );
  }
  return ruleResult(rule, "pass", "EVENT_PATTERN_MATCHED", "observed event matches", evidence);
}

function unmatchedFindings(policy, diff, claimed) {
  const findings = [];
  const entries = [
    ["balances", diff.changes.balances, balanceKey],
    ["storage", diff.changes.storage, storageKey],
    ["code", diff.changes.code, codeKey],
    ["nonce", diff.changes.nonce, nonceKey],
    ["events", diff.changes.events, eventKey],
  ];

  for (const [domain, changes, keyOf] of entries) {
    if (policy.unmatched[domain] === "ignore") continue;
    changes.forEach((change, index) => {
      const key = keyOf(change, index);
      if (!claimed.has(key)) {
        findings.push({
          status: "fail",
          code: `UNMATCHED_${domain.toUpperCase()}_EFFECT`,
          message: `default-deny rejected unclaimed ${domain} effect '${key}'`,
          evidence: [{ domain, change }],
        });
      }
    });
  }
  return findings;
}

function completenessFindings(policy, diff) {
  return Object.entries(policy.unmatched)
    .filter(([domain, behavior]) => behavior === "deny" && !diff.completeness[domain])
    .map(([domain]) => ({
      status: "indeterminate",
      code: `INCOMPLETE_${domain.toUpperCase()}_ENUMERATION`,
      message: `default-deny cannot prove absence of unmatched ${domain} effects`,
      evidence: [],
    }));
}

export function evaluate(policyInput, diffInput) {
  const policy = normalizePolicy(policyInput);
  const diff = normalizeDiff(diffInput);
  const claimed = new Set();

  const rules = policy.rules.map((rule) => {
    if (rule.kind === "accountShield") return evaluateShield(rule, diff, claimed);
    if (rule.kind === "balanceDelta") return evaluateBalance(rule, diff, claimed);
    if (rule.kind === "storageTransition") return evaluateStorage(rule, diff, claimed);
    if (rule.kind === "codeTransition" || rule.kind === "deployment") {
      return evaluateCode(rule, diff, claimed);
    }
    return evaluateEvent(rule, diff, claimed);
  });

  const findings = [
    ...unmatchedFindings(policy, diff, claimed),
    ...completenessFindings(policy, diff),
  ];
  const statuses = [...rules.map((rule) => rule.status), ...findings.map((finding) => finding.status)];
  const verdict = statuses.includes("fail")
    ? "fail"
    : statuses.includes("indeterminate")
      ? "indeterminate"
      : "pass";

  return {
    schemaVersion: "0.1.0",
    verdict,
    meaning:
      verdict === "pass"
        ? "Every declared assertion passed and every deny-configured observed domain was complete. This is not a general transaction safety claim."
        : verdict === "fail"
          ? "At least one policy assertion or default-deny rule was definitively violated."
          : "No definitive violation was found, but required observations were incomplete.",
    policy: { name: policy.name, unmatched: policy.unmatched },
    input: { specRevision: diff.specRevision, completeness: diff.completeness },
    rules,
    findings,
  };
}
