#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import process from "node:process";
import { compilePolicy, inspectCompilation, UnsupportedCompilationError } from "./compiler.mjs";
import { runDifferential } from "./differential.mjs";
import { InputError } from "./errors.mjs";
import { evaluate } from "./evaluate.mjs";
import { validatePostTxStructure } from "./frames.mjs";
import { minimizeCase } from "./minimize.mjs";

const COMMANDS = Object.freeze({
  evaluate: { required: ["--policy", "--diff"], optional: [] },
  compile: { required: ["--policy"], optional: ["--profile"] },
  "inspect-compile": { required: ["--policy"], optional: [] },
  "validate-frames": { required: ["--transaction"], optional: ["--required-target"] },
  differential: { required: ["--policy", "--vector", "--manifest"], optional: [] },
  minimize: { required: ["--policy", "--diff", "--verdict"], optional: [] },
});

function usage() {
  return `Usage:
  tx-assertion evaluate --policy <policy.json> --diff <diff.json>
  tx-assertion compile --policy <policy.json> [--profile <profile-id>]
  tx-assertion inspect-compile --policy <policy.json>
  tx-assertion validate-frames --transaction <frames.json> [--required-target <address>]
  tx-assertion differential --policy <policy.json> --vector <vector.json> --manifest <clients.json>
  tx-assertion minimize --policy <policy.json> --diff <diff.json> --verdict <fail|indeterminate>

Exit codes:
  0  requested check passed or command completed
  1  invalid command or input
  2  policy/structure failed, compilation unsupported, or clients diverged
  3  result indeterminate or a differential client failed`;
}

function parseArgs(argv) {
  const command = argv[0];
  const definition = COMMANDS[command];
  if (!definition) throw new InputError(`unknown command '${command ?? ""}'`, "argv");
  const allowed = new Set([...definition.required, ...definition.optional]);
  const options = {};
  for (let index = 1; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!flag?.startsWith("--") || value === undefined) {
      throw new InputError(`invalid argument sequence near '${flag ?? "<end>"}'`, "argv");
    }
    if (!allowed.has(flag)) throw new InputError(`unknown option '${flag}'`, "argv");
    if (options[flag] !== undefined) throw new InputError(`duplicate option '${flag}'`, "argv");
    options[flag] = value;
  }
  const missing = definition.required.filter((flag) => options[flag] === undefined);
  if (missing.length > 0) {
    throw new InputError(`required option(s) missing: ${missing.join(", ")}`, "argv");
  }
  return { command, options };
}

async function readJson(path) {
  let source;
  try {
    source = await readFile(path, "utf8");
  } catch (error) {
    throw new InputError(`cannot read '${path}': ${error.message}`, "file");
  }
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new InputError(`invalid JSON in '${path}': ${error.message}`, "file");
  }
}

function output(value, exitCode = 0) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  process.exitCode = exitCode;
}

async function execute(command, options) {
  if (command === "evaluate") {
    const [policy, diff] = await Promise.all([
      readJson(options["--policy"]),
      readJson(options["--diff"]),
    ]);
    const result = evaluate(policy, diff);
    output(result, result.verdict === "pass" ? 0 : result.verdict === "fail" ? 2 : 3);
    return;
  }
  if (command === "compile" || command === "inspect-compile") {
    const policy = await readJson(options["--policy"]);
    if (command === "inspect-compile") {
      const result = inspectCompilation(policy);
      output(result, result.compilable ? 0 : 2);
      return;
    }
    try {
      output(compilePolicy(policy, { profile: options["--profile"] }));
    } catch (error) {
      if (!(error instanceof UnsupportedCompilationError)) throw error;
      output({ compilable: false, reasons: error.reasons }, 2);
    }
    return;
  }
  if (command === "validate-frames") {
    const transaction = await readJson(options["--transaction"]);
    const result = validatePostTxStructure(transaction, {
      requiredTargets: options["--required-target"] ? [options["--required-target"]] : [],
    });
    output(result, result.valid ? 0 : 2);
    return;
  }
  if (command === "differential") {
    const [policy, manifest] = await Promise.all([
      readJson(options["--policy"]),
      readJson(options["--manifest"]),
    ]);
    const result = await runDifferential({
      policy,
      vectorPath: options["--vector"],
      clients: manifest.clients,
    });
    output(result, result.failures.length > 0 ? 3 : result.agreement ? 0 : 2);
    return;
  }
  const targetVerdict = options["--verdict"];
  if (!["fail", "indeterminate"].includes(targetVerdict)) {
    throw new InputError("--verdict must be 'fail' or 'indeterminate'", "argv");
  }
  const [policy, diff] = await Promise.all([
    readJson(options["--policy"]),
    readJson(options["--diff"]),
  ]);
  const result = await minimizeCase({ policy, diff }, async (candidate) =>
    evaluate(candidate.policy, candidate.diff).verdict === targetVerdict,
  );
  output(result);
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const { command, options } = parseArgs(argv);
    await execute(command, options);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    process.stderr.write(`${error.message}\n\n${usage()}\n`);
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
