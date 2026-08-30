import { InputError } from "./errors.mjs";
import { normalizeAddress, parseQuantity } from "./normalize.mjs";

const POST_TX = 3;
const MAX_FRAMES = 64;

function frameError(code, message, index = null) {
  return { code, message, frameIndex: index };
}

export function validatePostTxStructure(transaction, options = {}) {
  if (transaction === null || typeof transaction !== "object" || Array.isArray(transaction)) {
    throw new InputError("expected a transaction object", "$");
  }
  if (!Array.isArray(transaction.frames)) {
    throw new InputError("expected an array", "$.frames");
  }
  const requiredTargets = (options.requiredTargets ?? []).map((target, index) =>
    normalizeAddress(target, `options.requiredTargets[${index}]`),
  );
  const errors = [];
  if (transaction.frames.length === 0 || transaction.frames.length > MAX_FRAMES) {
    errors.push(frameError("FRAME_COUNT_OUT_OF_RANGE", `frame count must be between 1 and ${MAX_FRAMES}`));
  }

  let suffixStarted = false;
  const postTargets = new Set();
  transaction.frames.forEach((frame, index) => {
    if (frame === null || typeof frame !== "object" || Array.isArray(frame)) {
      errors.push(frameError("INVALID_FRAME", "frame must be an object", index));
      return;
    }
    if (!Number.isInteger(frame.mode) || frame.mode < 0 || frame.mode > POST_TX) {
      errors.push(frameError("INVALID_FRAME_MODE", "mode must be an integer from 0 through 3", index));
      return;
    }
    if (frame.mode === POST_TX) {
      suffixStarted = true;
      if (frame.target === null || frame.target === undefined) {
        errors.push(frameError("POST_TX_TARGET_REQUIRED", "POST_TX target must be explicit", index));
      } else {
        try {
          postTargets.add(normalizeAddress(frame.target, `$.frames[${index}].target`));
        } catch (error) {
          errors.push(frameError("INVALID_POST_TX_TARGET", error.message, index));
        }
      }
      if (frame.value !== undefined) {
        try {
          if (parseQuantity(frame.value, `$.frames[${index}].value`) !== 0n) {
            errors.push(frameError("POST_TX_VALUE_FORBIDDEN", "POST_TX cannot carry value", index));
          }
        } catch {
          errors.push(frameError("INVALID_POST_TX_VALUE", "POST_TX value must be an integer quantity", index));
        }
      }
    } else if (suffixStarted) {
      errors.push(frameError(
        "POST_TX_SUFFIX_VIOLATION",
        "every frame after the first POST_TX frame must also be POST_TX",
        index,
      ));
    }
  });

  for (const target of requiredTargets) {
    if (!postTargets.has(target)) {
      errors.push(frameError(
        "REQUIRED_POST_TX_TARGET_MISSING",
        `required assertion target ${target} is absent from the POST_TX suffix`,
      ));
    }
  }

  return {
    valid: errors.length === 0,
    postTxStart: transaction.frames.findIndex((frame) => frame?.mode === POST_TX),
    postTxCount: transaction.frames.filter((frame) => frame?.mode === POST_TX).length,
    errors,
    limitations: [
      "This validator checks EIP-7906 suffix and required-target invariants, not every EIP-8141 transaction validity rule.",
      "Target immutability and VERIFY-frame enforcement require code/state evidence and are not proven structurally.",
    ],
  };
}
