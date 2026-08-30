import { InputError } from "./errors.mjs";

export const EVM = Object.freeze({
  STOP: 0x00,
  SUB: 0x03,
  LT: 0x10,
  GT: 0x11,
  EQ: 0x14,
  ISZERO: 0x15,
  MLOAD: 0x51,
  JUMPI: 0x57,
  JUMPDEST: 0x5b,
  PUSH0: 0x5f,
  REVERT: 0xfd,
});

function bytesFromValue(value, width) {
  let integer;
  if (typeof value === "bigint") integer = value;
  else if (typeof value === "number" && Number.isSafeInteger(value)) integer = BigInt(value);
  else if (typeof value === "string" && /^0x[0-9a-fA-F]+$/.test(value)) integer = BigInt(value);
  else throw new InputError("cannot encode EVM push value", "compiler");
  if (integer < 0n) throw new InputError("EVM push value cannot be negative", "compiler");
  const hex = integer.toString(16);
  const inferred = Math.max(1, Math.ceil(hex.length / 2));
  const size = width ?? inferred;
  if (size < 1 || size > 32 || hex.length > size * 2) {
    throw new InputError(`value does not fit PUSH${size}`, "compiler");
  }
  return Buffer.from(hex.padStart(size * 2, "0"), "hex");
}

export class Assembler {
  constructor() {
    this.items = [];
    this.counter = 0;
  }

  uniqueLabel(prefix) {
    this.counter += 1;
    return `${prefix}_${this.counter}`;
  }

  label(name) {
    this.items.push({ kind: "label", name });
  }

  op(name, opcode, meta = {}) {
    this.items.push({ kind: "op", name, opcode, meta });
  }

  push(value, width) {
    if ((value === 0 || value === 0n || value === "0x0" || value === "0x00") && width === undefined) {
      this.op("PUSH0", EVM.PUSH0);
      return;
    }
    const bytes = bytesFromValue(value, width);
    this.items.push({ kind: "push", name: `PUSH${bytes.length}`, bytes, meta: {} });
  }

  pushLabel(name) {
    this.items.push({ kind: "labelRef", name: "PUSH2", label: name, meta: {} });
  }

  jumpIf(name) {
    this.pushLabel(name);
    this.op("JUMPI", EVM.JUMPI);
  }

  finalize() {
    const labels = new Map();
    let pc = 0;
    for (const item of this.items) {
      if (item.kind === "label") {
        if (labels.has(item.name)) throw new InputError(`duplicate label '${item.name}'`, "compiler");
        labels.set(item.name, pc);
      } else if (item.kind === "push") pc += 1 + item.bytes.length;
      else if (item.kind === "labelRef") pc += 3;
      else pc += 1;
    }
    if (pc > 0xffff) throw new InputError("compiled bytecode exceeds PUSH2 label space", "compiler");

    const output = [];
    const instructions = [];
    pc = 0;
    for (const item of this.items) {
      if (item.kind === "label") continue;
      if (item.kind === "op") {
        output.push(item.opcode);
        instructions.push({ pc, name: item.name, opcode: item.opcode, meta: item.meta });
        pc += 1;
      } else if (item.kind === "push") {
        const opcode = 0x5f + item.bytes.length;
        output.push(opcode, ...item.bytes);
        instructions.push({
          pc,
          name: item.name,
          opcode,
          immediate: `0x${item.bytes.toString("hex")}`,
          meta: item.meta,
        });
        pc += 1 + item.bytes.length;
      } else {
        const destination = labels.get(item.label);
        if (destination === undefined) throw new InputError(`unknown label '${item.label}'`, "compiler");
        const bytes = bytesFromValue(destination, 2);
        output.push(0x61, ...bytes);
        instructions.push({
          pc,
          name: "PUSH2",
          opcode: 0x61,
          immediate: `0x${bytes.toString("hex")}`,
          meta: { label: item.label },
        });
        pc += 3;
      }
    }
    return {
      bytecode: `0x${Buffer.from(output).toString("hex")}`,
      byteLength: output.length,
      labels: Object.fromEntries(labels),
      instructions,
    };
  }
}
