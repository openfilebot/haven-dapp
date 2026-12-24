/**
 * The dapp's one decryption entry point: every payload is a FEE
 * (FRC-0120) scheme 2 envelope sealed by openfilebot, opened with the
 * gate-recovered KEK from `decryptAnyContentKey`. There are no legacy
 * formats and no backwards compatibility — non-FEE bytes fail loudly
 * in `./fee-decrypt` instead of being routed somewhere else.
 *
 * @module lib/blob-decrypt
 */

import { decryptFeeSealed, type FeeDecryptProgress } from './fee-decrypt'

export type { FeeDecryptProgress }

/** Decrypt a FEE envelope to full plaintext. */
export async function decryptToPlaintext(
  encryptedData: Uint8Array,
  aesKey: Uint8Array,
  signal?: AbortSignal,
  onChunkProgress?: FeeDecryptProgress,
): Promise<Uint8Array> {
  return decryptFeeSealed(encryptedData, aesKey, signal, onChunkProgress)
}
