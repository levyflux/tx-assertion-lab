import { InputError } from "./errors.mjs";
import { normalizeDiff, normalizePolicy } from "./normalize.mjs";

async function minimizeArray(initial, buildCandidate, predicate) {
  let current = initial;
  let granularity = 2;
  let attempts = 0;
  while (current.length > 0) {
    const chunkSize = Math.ceil(current.length / granularity);
    let reduced = false;
    for (let start = 0; start < current.length; start += chunkSize) {
      const candidate = current.slice(0, start).concat(current.slice(start + chunkSize));
      attempts += 1;
      if (await predicate(buildCandidate(candidate))) {
        current = candidate;
        granularity = Math.max(2, granularity - 1);
        reduced = true;
        break;
      }
    }
    if (reduced) continue;
    if (granularity >= current.length) break;
    granularity = Math.min(current.length, granularity * 2);
  }
  return { value: current, attempts };
}

export async function minimizeCase(caseInput, predicate) {
  let policy = normalizePolicy(caseInput.policy);
  let diff = normalizeDiff(caseInput.diff);
  const originalEffectCount = Object.values(diff.changes).reduce((sum, values) => sum + values.length, 0);
  let attempts = 0;
  if (!(await predicate({ policy, diff }))) {
    throw new InputError("the initial case does not preserve the target predicate", "case");
  }

  if (policy.rules.length > 1) {
    const minimizedRules = await minimizeArray(
      policy.rules,
      (rules) => ({ policy: { ...policy, rules }, diff }),
      async (candidate) => candidate.policy.rules.length > 0 && await predicate(candidate),
    );
    policy = { ...policy, rules: minimizedRules.value };
    attempts += minimizedRules.attempts;
  }

  for (const domain of ["balances", "storage", "code", "nonce", "events"]) {
    const minimized = await minimizeArray(
      diff.changes[domain],
      (changes) => ({
        policy,
        diff: { ...diff, changes: { ...diff.changes, [domain]: changes } },
      }),
      predicate,
    );
    diff = { ...diff, changes: { ...diff.changes, [domain]: minimized.value } };
    attempts += minimized.attempts;
  }
  return {
    format: "tx-assertion-lab/minimized-case@0.1.0",
    policy,
    diff,
    attempts,
    originalEffectCount,
    minimizedEffectCount: Object.values(diff.changes).reduce((sum, values) => sum + values.length, 0),
  };
}
