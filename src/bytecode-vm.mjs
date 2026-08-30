import { normalizeDiff } from "./normalize.mjs";

const MODULUS = 1n << 256n;
const MASK = MODULUS - 1n;
const EMPTY_CODE_HASH = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";

function word(value) {
  return ((BigInt(value) % MODULUS) + MODULUS) % MODULUS;
}

function addressWord(address) {
  return BigInt(address);
}

function bytes32Word(value) {
  return BigInt(value);
}

function asSafeIndex(value) {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("index exceeds safe interpreter range");
  return Number(value);
}

function accountFlags(diff, address) {
  let flags = 0n;
  if (diff.changes.nonce.some((change) => change.address === address)) flags |= 1n;
  if (diff.changes.balances.some((change) => change.address === address)) flags |= 2n;
  if (diff.changes.storage.some((change) => change.address === address)) flags |= 4n;
  if (diff.changes.code.some((change) => change.address === address)) flags |= 8n;
  return flags;
}

function readFallback(reads, domain, key, fallback) {
  return reads?.[domain]?.[key] ?? fallback;
}

function txdiff(diff, reads, selector, addressValue, in3) {
  const address = `0x${addressValue.toString(16).padStart(40, "0").slice(-40)}`;
  if (selector <= 0x01) {
    const slot = `0x${in3.toString(16).padStart(64, "0")}`;
    const change = diff.changes.storage.find(
      (candidate) => candidate.address === address && candidate.slot === slot,
    );
    const fallback = readFallback(reads, "storage", `${address}:${slot}`, "0x" + "00".repeat(32));
    return bytes32Word(change ? (selector === 0 ? change.before : change.after) : fallback);
  }
  if (selector <= 0x03) {
    if (in3 !== 0n) throw new Error("non-zero scalar TXDIFF operand");
    const change = diff.changes.balances.find((candidate) => candidate.address === address);
    const fallback = readFallback(reads, "balances", address, "0");
    return BigInt(change ? (selector === 2 ? change.before : change.after) : fallback);
  }
  if (selector <= 0x05) {
    if (in3 !== 0n) throw new Error("non-zero scalar TXDIFF operand");
    const change = diff.changes.code.find((candidate) => candidate.address === address);
    const fallback = readFallback(reads, "code", address, EMPTY_CODE_HASH);
    return bytes32Word(change ? (selector === 4 ? change.before : change.after) : fallback);
  }
  if (selector === 0x06) {
    if (in3 !== 0n) throw new Error("non-zero scalar TXDIFF operand");
    return BigInt(diff.changes.storage.filter((change) => change.address === address).length);
  }
  if (selector === 0x07) {
    const globalIndices = diff.changes.storage
      .map((change, index) => ({ change, index }))
      .filter(({ change }) => change.address === address)
      .map(({ index }) => index);
    const selected = globalIndices[asSafeIndex(in3)];
    if (selected === undefined) throw new Error("storage local index out of bounds");
    return BigInt(selected);
  }
  if (selector === 0x08) {
    if (in3 !== 0n) throw new Error("non-zero scalar TXDIFF operand");
    return BigInt(diff.changes.events.filter((event) => event.emitter === address).length);
  }
  if (selector === 0x09) {
    const globalIndices = diff.changes.events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => event.emitter === address)
      .map(({ index }) => index);
    const selected = globalIndices[asSafeIndex(in3)];
    if (selected === undefined) throw new Error("event local index out of bounds");
    return BigInt(selected);
  }
  if (selector === 0x0a) {
    if (in3 !== 0n) throw new Error("non-zero scalar TXDIFF operand");
    return accountFlags(diff, address);
  }
  throw new Error(`unsupported TXDIFF selector ${selector}`);
}

function txtrace(diff, selector, in2) {
  const index = asSafeIndex(in2);
  if (selector === 0x00) return BigInt(diff.changes.balances.length);
  if (selector === 0x01) return BigInt(diff.changes.storage.length);
  if (selector === 0x02) {
    return BigInt(diff.changes.code.filter(
      (change) => change.before === EMPTY_CODE_HASH && change.after !== EMPTY_CODE_HASH,
    ).length);
  }
  if (selector >= 0x03 && selector <= 0x05) {
    const change = diff.changes.balances[index];
    if (!change) throw new Error("balance index out of bounds");
    if (selector === 0x03) return addressWord(change.address);
    return BigInt(selector === 0x04 ? change.before : change.after);
  }
  if (selector >= 0x06 && selector <= 0x09) {
    const change = diff.changes.storage[index];
    if (!change) throw new Error("storage index out of bounds");
    if (selector === 0x06) return addressWord(change.address);
    if (selector === 0x07) return bytes32Word(change.slot);
    return bytes32Word(selector === 0x08 ? change.before : change.after);
  }
  if (selector === 0x0c) return BigInt(diff.changes.events.length);
  if (selector >= 0x0d && selector <= 0x13) {
    const event = diff.changes.events[index];
    if (!event) throw new Error("event index out of bounds");
    if (selector === 0x0d) return addressWord(event.emitter);
    if (selector === 0x0e) return BigInt(event.topics.length);
    if (selector <= 0x12) {
      const topic = event.topics[selector - 0x0f];
      if (!topic) throw new Error("event topic out of bounds");
      return bytes32Word(topic);
    }
    return BigInt((event.data.length - 2) / 2);
  }
  if (selector === 0x14) return BigInt(diff.gasPrecharge?.amount ?? 0);
  if (selector === 0x15) return addressWord(diff.gasPrecharge?.payer ?? "0x0000000000000000000000000000000000000000");
  throw new Error(`unsupported TXTRACE selector ${selector}`);
}

export function executeCompiled(artifact, diffInput, options = {}) {
  const diff = normalizeDiff(diffInput);
  const code = Buffer.from(artifact.bytecode.slice(2), "hex");
  const stack = [];
  let memory = Buffer.alloc(0);
  let pc = 0;
  let steps = 0;
  const pop = () => {
    if (stack.length === 0) throw new Error("stack underflow");
    return stack.pop();
  };
  const push = (value) => {
    if (stack.length >= 1024) throw new Error("stack overflow");
    stack.push(word(value));
  };
  const ensureMemory = (end) => {
    if (end <= memory.length) return;
    const expanded = Buffer.alloc(end);
    memory.copy(expanded);
    memory = expanded;
  };

  try {
    while (pc < code.length) {
      if (++steps > (options.maxSteps ?? 100000)) throw new Error("step limit exceeded");
      const opcode = code[pc++];
      if (opcode === 0x00) return { success: true, halted: "stop", steps };
      if (opcode === 0x5f) push(0n);
      else if (opcode >= 0x60 && opcode <= 0x7f) {
        const size = opcode - 0x5f;
        if (pc + size > code.length) throw new Error("truncated PUSH immediate");
        push(BigInt(`0x${code.subarray(pc, pc + size).toString("hex")}`));
        pc += size;
      } else if (opcode === 0x03) {
        const lhs = pop();
        const rhs = pop();
        push(lhs - rhs);
      } else if (opcode === 0x10 || opcode === 0x11 || opcode === 0x14) {
        const lhs = pop();
        const rhs = pop();
        push(opcode === 0x10 ? lhs < rhs : opcode === 0x11 ? lhs > rhs : lhs === rhs);
      } else if (opcode === 0x15) push(pop() === 0n);
      else if (opcode === 0x51) {
        const offset = asSafeIndex(pop());
        ensureMemory(offset + 32);
        push(BigInt(`0x${memory.subarray(offset, offset + 32).toString("hex")}`));
      } else if (opcode === 0x57) {
        const destination = asSafeIndex(pop());
        const condition = pop();
        if (condition !== 0n) {
          if (code[destination] !== 0x5b) throw new Error("invalid jump destination");
          pc = destination;
        }
      } else if (opcode === 0x5b) {
        // JUMPDEST
      } else if (opcode === 0xfd) {
        pop();
        pop();
        return { success: false, halted: "revert", steps };
      } else if (opcode === artifact.profile.opcodes.TXDIFF) {
        const selector = asSafeIndex(pop());
        const address = pop();
        const in3 = pop();
        push(txdiff(diff, options.reads, selector, address, in3));
      } else if (opcode === artifact.profile.opcodes.TXTRACE) {
        const in2 = pop();
        const selector = asSafeIndex(pop());
        push(txtrace(diff, selector, in2));
      } else if (opcode === artifact.profile.opcodes.EVENTDATACOPY) {
        const eventIndex = asSafeIndex(pop());
        const memoryOffset = asSafeIndex(pop());
        const dataOffset = asSafeIndex(pop());
        const length = asSafeIndex(pop());
        const event = diff.changes.events[eventIndex];
        if (!event) throw new Error("event index out of bounds");
        const data = Buffer.from(event.data.slice(2), "hex");
        if (dataOffset + length > data.length) throw new Error("event data slice out of bounds");
        ensureMemory(memoryOffset + length);
        data.copy(memory, memoryOffset, dataOffset, dataOffset + length);
      } else throw new Error(`unsupported opcode 0x${opcode.toString(16)}`);
    }
    return { success: true, halted: "end-of-code", steps };
  } catch (error) {
    return { success: false, halted: "exceptional", error: error.message, steps };
  }
}
