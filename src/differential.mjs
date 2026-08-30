import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { adaptClientOutput } from "./adapters.mjs";
import { InputError } from "./errors.mjs";
import { evaluate } from "./evaluate.mjs";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_OUTPUT_BYTES = 5 * 1024 * 1024;

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalJson(value[key])]),
    );
  }
  return value;
}

function replaceVector(args, vectorPath) {
  return args.map((argument) => argument === "{vector}" ? vectorPath : argument);
}

async function runCommand(client, vectorPath) {
  if (typeof client.command !== "string" || client.command.length === 0) {
    throw new InputError("command client requires a command", `client.${client.name}`);
  }
  if (!Array.isArray(client.args) || !client.args.includes("{vector}")) {
    throw new InputError("command client args must contain '{vector}'", `client.${client.name}.args`);
  }
  const timeoutMs = client.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = client.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new InputError("timeoutMs must be a positive safe integer", `client.${client.name}.timeoutMs`);
  }
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1) {
    throw new InputError("maxOutputBytes must be a positive safe integer", `client.${client.name}.maxOutputBytes`);
  }
  return await new Promise((resolve, reject) => {
    const child = spawn(client.command, replaceVector(client.args, vectorPath), {
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });
    const stdout = [];
    const stderr = [];
    let outputBytes = 0;
    let settled = false;
    const finish = (callback) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback();
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new Error(`client '${client.name}' timed out after ${timeoutMs}ms`)));
    }, timeoutMs);
    const collect = (target) => (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) {
        child.kill("SIGKILL");
        finish(() => reject(new Error(`client '${client.name}' exceeded output limit`)));
        return;
      }
      target.push(chunk);
    };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.on("error", (error) => finish(() => reject(error)));
    child.on("close", (code, signal) => finish(() => {
      if (code !== 0) {
        reject(new Error(
          `client '${client.name}' exited with ${code ?? signal}: ${Buffer.concat(stderr).toString("utf8").trim()}`,
        ));
        return;
      }
      resolve(Buffer.concat(stdout).toString("utf8"));
    }));
  });
}

export async function runClient(client, vectorPath) {
  if (client === null || typeof client !== "object" || Array.isArray(client)) {
    throw new InputError("client must be an object", "client");
  }
  if (typeof client.name !== "string" || client.name.trim().length === 0) {
    throw new InputError("client name must be a non-empty string", "client.name");
  }
  let source;
  if (client.mode === "file") {
    if (typeof client.path !== "string") throw new InputError("file client requires path", "client.path");
    source = await readFile(client.path.replaceAll("{vector}", vectorPath), "utf8");
  } else if (client.mode === "command") {
    source = await runCommand(client, vectorPath);
  } else {
    throw new InputError("client mode must be 'command' or 'file'", `client.${client.name}.mode`);
  }
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw new InputError(`client '${client.name}' emitted invalid JSON: ${error.message}`, "client.output");
  }
  return adaptClientOutput(parsed, {
    name: client.name,
    version: client.version ?? "unreported",
    commit: client.commit ?? null,
  });
}

function fingerprint(result) {
  return JSON.stringify(canonicalJson({
    caseId: result.output.caseId,
    diff: result.output.diff,
    receipt: result.output.receipt,
    policyVerdict: result.evaluation.verdict,
    ruleStatuses: result.evaluation.rules.map(({ id, status, code }) => ({ id, status, code })),
  }));
}

export function compareClientResults(results) {
  if (results.length === 0) throw new InputError("at least one client result is required", "clients");
  const baseline = results[0];
  const baselineFingerprint = fingerprint(baseline);
  const divergences = [];
  for (const result of results.slice(1)) {
    if (fingerprint(result) !== baselineFingerprint) {
      divergences.push({
        classification: "unresolved-divergence",
        baseline: baseline.client,
        compared: result.client,
        policyVerdicts: [baseline.evaluation.verdict, result.evaluation.verdict],
        caseIdEqual: baseline.output.caseId === result.output.caseId,
        diffEqual: JSON.stringify(canonicalJson(baseline.output.diff)) === JSON.stringify(canonicalJson(result.output.diff)),
        receiptEqual:
          JSON.stringify(canonicalJson(baseline.output.receipt)) === JSON.stringify(canonicalJson(result.output.receipt)),
        disposition:
          "Minimize and compare against a pinned authoritative expectation before calling either client defective.",
      });
    }
  }
  return { agreement: divergences.length === 0, baseline: baseline.client, divergences };
}

export async function runDifferential({ policy, vectorPath, clients }) {
  if (!Array.isArray(clients) || clients.length === 0) {
    throw new InputError("at least one client is required", "clients");
  }
  const names = clients.map((client) => client?.name);
  if (new Set(names).size !== names.length) {
    throw new InputError("client names must be unique", "clients");
  }
  const settled = await Promise.allSettled(clients.map((client) => runClient(client, vectorPath)));
  const results = [];
  const failures = [];
  settled.forEach((entry, index) => {
    const client = clients[index];
    if (entry.status === "rejected") {
      failures.push({ client: client.name, classification: "runner-failure", message: entry.reason.message });
    } else {
      results.push({
        client: client.name,
        output: entry.value,
        evaluation: evaluate(policy, entry.value.diff),
      });
    }
  });
  return {
    format: "tx-assertion-lab/differential-report@0.1.0",
    agreement: failures.length === 0 && results.length > 0 && compareClientResults(results).agreement,
    comparison: results.length > 0 ? compareClientResults(results) : null,
    results,
    failures,
  };
}
