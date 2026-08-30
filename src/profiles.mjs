import { InputError } from "./errors.mjs";

export const ETHREX_EIP7906_2026_08_30 = Object.freeze({
  id: "ethrex-eip-7906@1b6c6f15aad78b2ed95581883f5ab1b0f3ba93e9",
  provisional: true,
  source: "https://github.com/lambdaclass/ethrex/tree/1b6c6f15aad78b2ed95581883f5ab1b0f3ba93e9",
  opcodes: Object.freeze({
    TXTRACE: 0xb6,
    EVENTDATACOPY: 0xb7,
    TXDIFF: 0xb8,
  }),
  gas: Object.freeze({
    frameIntrinsic: 475,
    txtrace: null,
    implementationTxtrace: 100,
    eventDataCopyFixed: null,
  }),
  warnings: Object.freeze([
    "Opcode byte assignments are pinned to an ethrex feature branch and are not fixed by the current EIP text.",
    "The EIP leaves TXTRACE_GAS_COST unresolved; ethrex uses a provisional value of 100.",
    "This profile must not be presented as a mainnet opcode schedule.",
  ]),
});

export function getProfile(id = ETHREX_EIP7906_2026_08_30.id) {
  if (id !== ETHREX_EIP7906_2026_08_30.id) {
    throw new InputError(`unknown compiler profile '${id}'`, "compiler.profile");
  }
  return ETHREX_EIP7906_2026_08_30;
}
