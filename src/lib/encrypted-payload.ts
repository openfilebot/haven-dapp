/**
 * Locate the FEE envelope inside a Synapse / FilBeam download.
 *
 * openfilebot stores one raw-codec block per piece (single-block CARv1),
 * and large files use the FBL manifest layout read by `haven-aol/stream`. The
 * piece GET returns CAR bytes, not the raw sealed file, so this module
 * extracts the leaf block that holds the FEE (Tag 96) envelope before
 * decryption. FEE is the only format: there is no legacy extraction, no
 * byte scanning, and no backwards compatibility.
 *
 * @module lib/encrypted-payload
 */

import { CarReader } from '@ipld/car'
import { isFeeEnvelope } from 'haven-aol/stream'

export class EncryptedPayloadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EncryptedPayloadError'
  }
}

async function extractFromCarBlocks(carBytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    const reader = await CarReader.fromBytes(carBytes)
    let best: Uint8Array | null = null
    for await (const block of reader.blocks()) {
      const bytes = block.bytes
      if (!bytes || !isFeeEnvelope(bytes)) continue
      if (best == null || bytes.length > best.length) best = bytes
    }
    return best
  } catch {
    return null
  }
}

/** Strip CAR wrapper bytes and return the raw FEE envelope. */
export async function extractHavenEncryptedPayload(
  downloaded: Uint8Array,
): Promise<Uint8Array> {
  if (isFeeEnvelope(downloaded)) {
    return downloaded
  }
  const fromCarBlock = await extractFromCarBlocks(downloaded)
  if (fromCarBlock != null) {
    return fromCarBlock
  }
  throw new EncryptedPayloadError(
    'Could not extract a FEE (FRC-0120) envelope from the Filecoin download. ' +
      'The piece holds no Tag 96 block; re-seal and re-pin with the current openfilebot.',
  )
}
