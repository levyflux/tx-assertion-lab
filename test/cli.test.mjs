import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const root = new URL("..", import.meta.url);

test("CLI evaluates the checked-in example", () => {
  const result = spawnSync(
    process.execPath,
    ["./src/cli.mjs", "evaluate", "--policy", "./examples/shield-policy.json", "--diff", "./examples/shield-diff.json"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).verdict, "pass");
});

test("CLI rejects an incomplete command", () => {
  const result = spawnSync(process.execPath, ["./src/cli.mjs", "evaluate"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /required option\(s\) missing: --policy, --diff/);
});

test("CLI rejects unknown options instead of silently ignoring them", () => {
  const result = spawnSync(
    process.execPath,
    ["./src/cli.mjs", "evaluate", "--policy", "./examples/shield-policy.json", "--diff", "./examples/shield-diff.json", "--typo", "yes"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unknown option '--typo'/);
});

test("CLI compiles a supported policy and validates frame structure", () => {
  const compiled = spawnSync(
    process.execPath,
    ["./src/cli.mjs", "compile", "--policy", "./examples/compiled-policy.json"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(compiled.status, 0, compiled.stderr);
  assert.match(JSON.parse(compiled.stdout).bytecode, /^0x[0-9a-f]+$/);

  const frames = spawnSync(
    process.execPath,
    [
      "./src/cli.mjs",
      "validate-frames",
      "--transaction",
      "./examples/frames.json",
      "--required-target",
      "0x5555555555555555555555555555555555555555",
    ],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(frames.status, 0, frames.stderr);
  assert.equal(JSON.parse(frames.stdout).valid, true);
});

test("CLI classifies an unknown compiler profile as invalid input", () => {
  const result = spawnSync(
    process.execPath,
    ["./src/cli.mjs", "compile", "--policy", "./examples/compiled-policy.json", "--profile", "unknown"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unknown compiler profile/);
});

test("CLI exposes distinct fail and indeterminate exit codes", async (context) => {
  const directory = await mkdtemp(join(tmpdir(), "tx-assertion-lab-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const policyPath = new URL("../examples/shield-policy.json", import.meta.url);
  const diffPath = new URL("../examples/shield-diff.json", import.meta.url);
  const [policySource, diffSource] = await Promise.all([
    readFile(policyPath, "utf8"),
    readFile(diffPath, "utf8"),
  ]);
  const policyFile = join(directory, "policy.json");
  const failFile = join(directory, "fail.json");
  const indeterminateFile = join(directory, "indeterminate.json");
  const failDiff = JSON.parse(diffSource);
  failDiff.changes.balances.push({
    address: "0x3333333333333333333333333333333333333333",
    before: "1",
    after: "0",
  });
  const indeterminateDiff = JSON.parse(diffSource);
  indeterminateDiff.completeness.nonce = false;
  await Promise.all([
    writeFile(policyFile, policySource),
    writeFile(failFile, JSON.stringify(failDiff)),
    writeFile(indeterminateFile, JSON.stringify(indeterminateDiff)),
  ]);

  const failed = spawnSync(
    process.execPath,
    ["./src/cli.mjs", "evaluate", "--policy", policyFile, "--diff", failFile],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(failed.status, 2, failed.stderr);
  assert.equal(JSON.parse(failed.stdout).verdict, "fail");

  const indeterminate = spawnSync(
    process.execPath,
    ["./src/cli.mjs", "evaluate", "--policy", policyFile, "--diff", indeterminateFile],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(indeterminate.status, 3, indeterminate.stderr);
  assert.equal(JSON.parse(indeterminate.stdout).verdict, "indeterminate");

  const invalidMinimize = spawnSync(
    process.execPath,
    ["./src/cli.mjs", "minimize", "--policy", policyFile, "--diff", new URL("../examples/shield-diff.json", import.meta.url).pathname, "--verdict", "fail"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(invalidMinimize.status, 1);
  assert.match(invalidMinimize.stderr, /initial case does not preserve/);
});
