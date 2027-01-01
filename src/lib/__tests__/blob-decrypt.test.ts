/**
 * The dapp has exactly one decrypt path: FEE. These tests pin that
 * `decryptToPlaintext` opens FEE envelopes (vectors in haven-aol/stream tests)
 * and refuses everything else loudly — there is no legacy routing and no
 * backwards compatibility.
 *
 * @module lib/__tests__/blob-decrypt.test
 */

import { describe, expect, it } from 'vitest'
import { decryptToPlaintext } from '../blob-decrypt'

describe('decryptToPlaintext (FEE only)', () => {
  it('refuses a legacy single-blob seal ([IV][ciphertext+tag])', async () => {
    const key = crypto.getRandomValues(new Uint8Array(32))
    const sealed = Uint8Array.from({ length: 12 + 64 }, (_, i) => i)
    await expect(decryptToPlaintext(sealed, key)).rejects.toThrow(/Malformed envelope:/)
  })

  it('refuses plaintext and empty input', async () => {
    const key = crypto.getRandomValues(new Uint8Array(32))
    await expect(decryptToPlaintext(new TextEncoder().encode('plain mp4 bytes'), key)).rejects.toThrow()
    await expect(decryptToPlaintext(new Uint8Array(0), key)).rejects.toThrow()
  })
})
