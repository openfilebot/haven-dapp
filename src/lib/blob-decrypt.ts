/**
 * The dapp's one decryption entry point: every payload is a FEE
 * (FRC-0120) scheme 2 envelope sealed by openfilebot, opened with the
 * gate-recovered KEK from `decryptAnyContentKey` through the shared
 * `haven-aol/stream` module (over `filecoin-encryption-envelope`).
 * There are no legacy formats and no backwards compatibility —
 * non-FEE bytes fail loudly instead of being routed somewhere else.
 *
 * @module lib/blob-decrypt
 */

import { concatenateChunks, openSealed, type DecryptProgress } from 'haven-aol/stream'

export type FeeDecryptProgress = DecryptProgress

/** Decrypt a FEE envelope to full plaintext. */
export async function decryptToPlaintext(
  encryptedData: Uint8Array,
  aesKey: Uint8Array,
  signal?: AbortSignal,
  onChunkProgress?: FeeDecryptProgress,
): Promise<Uint8Array> {
  const sealed = await openSealed(encryptedData, { kek: aesKey }, signal)
  const chunks: Uint8Array[] = []
  for await (const chunk of sealed.chunks({ signal, onProgress: onChunkProgress })) {
    chunks.push(chunk)
  }
  return concatenateChunks(chunks)
}
