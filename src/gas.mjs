const FIXED_GAS = Object.freeze({
  STOP: 0,
  SUB: 3,
  LT: 3,
  GT: 3,
  EQ: 3,
  ISZERO: 3,
  MLOAD: 3,
  JUMPI: 10,
  JUMPDEST: 1,
  PUSH0: 2,
  PUSH1: 3,
  PUSH2: 3,
  PUSH20: 3,
  PUSH32: 3,
  REVERT: 0,
});

export function buildSymbolicGasModel(profile, instructions) {
  let knownSyntacticUpperBound = 0;
  let txtraceCalls = 0;
  let txdiffLocalCalls = 0;
  let txdiffAccountCalls = 0;
  let txdiffStorageCalls = 0;
  let eventCopyCalls = 0;
  let eventCopyBytes = 0;

  for (const instruction of instructions) {
    if (instruction.name === "TXTRACE") txtraceCalls += 1;
    else if (instruction.name === "TXDIFF") {
      const selector = instruction.meta.selector;
      if (selector <= 0x01) txdiffStorageCalls += 1;
      else if (selector <= 0x05) txdiffAccountCalls += 1;
      else txdiffLocalCalls += 1;
    } else if (instruction.name === "EVENTDATACOPY") {
      eventCopyCalls += 1;
      eventCopyBytes += instruction.meta.length;
    } else {
      knownSyntacticUpperBound += FIXED_GAS[instruction.name] ?? 0;
    }
  }

  return {
    classification: "symbolic-upper-bound",
    frameIntrinsicGas: profile.gas.frameIntrinsic,
    knownOpcodeGasSyntacticUpperBound: knownSyntacticUpperBound,
    terms: [
      { symbol: "TXTRACE_GAS_COST", maxCoefficient: txtraceCalls + txdiffLocalCalls, settled: false },
      {
        symbol: "TXDIFF_ACCOUNT_ACCESS",
        maxCoefficient: txdiffAccountCalls,
        perUseDraftRange: [100, 2600],
        settled: true,
      },
      {
        symbol: "TXDIFF_STORAGE_ACCESS",
        maxCoefficient: txdiffStorageCalls,
        perUseDraftRange: [100, 2100],
        settled: true,
      },
      {
        symbol: "EVENTDATACOPY",
        maxCoefficient: eventCopyCalls,
        bytesCopied: eventCopyBytes,
        settled: false,
      },
      { symbol: "MEMORY_EXPANSION", settled: true, valueDependsOnRuntimePath: true },
      { symbol: "ASSERTION_TARGET_ACCESS", settled: true, perUseDraftRange: [100, 2600] },
      { symbol: "FRAME_DATA_INTRINSIC", settled: true, valueDependsOnFrameEncoding: true },
    ],
    caveat:
      "The known value sums every syntactically present fixed-cost instruction, so it is a conservative code bound rather than an executed-path measurement. Client benchmarks remain required.",
  };
}
