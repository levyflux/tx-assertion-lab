#!/usr/bin/env node

import { readFile } from "node:fs/promises";

const [, , vectorPath, behavior = "same"] = process.argv;
if (!vectorPath) {
  process.stderr.write("usage: fake-client <vector.json> [same|mutate|case-id]\n");
  process.exitCode = 1;
} else {
  const vector = JSON.parse(await readFile(vectorPath, "utf8"));
  const output = structuredClone(vector.clientOutput);
  if (behavior === "mutate") {
    output.post["0x1111111111111111111111111111111111111111"].balance = "8";
  }
  if (behavior === "case-id") output.caseId = "stale-case";
  process.stdout.write(`${JSON.stringify(output)}\n`);
}
