/**
 * Payload extraction is FEE-only: a raw Tag 96 envelope passes through,
 * anything else is refused. CAR-block extraction is covered by the
 * haven-aol/stream vectors; there are no legacy detectors to pin.
 *
 * @module lib/__tests__/encrypted-payload.test
 */

import { describe, expect, it, vi } from 'vitest'

// No CAR parsing is exercised here (raw-envelope passthrough and refusal),
// so the CAR reader is stubbed: this workspace has no node_modules.
vi.mock('@ipld/car', () => ({ CarReader: { fromBytes: async () => ({ blocks: async function* () {} }) } }))
import { EncryptedPayloadError, extractHavenEncryptedPayload } from '../encrypted-payload'

describe('extractHavenEncryptedPayload (FEE only)', () => {
  it('passes a raw FEE envelope through unchanged', async () => {
    const fee = new Uint8Array([0xd8, 0x60, 1, 2, 3, 4])
    await expect(extractHavenEncryptedPayload(fee)).resolves.toEqual(fee)
  })

  it('refuses legacy chunked bytes and plain bytes', async () => {
    const legacy = crypto.getRandomValues(new Uint8Array(4096))
    await expect(extractHavenEncryptedPayload(legacy)).rejects.toThrow(EncryptedPayloadError)
    await expect(extractHavenEncryptedPayload(new TextEncoder().encode('hello'))).rejects.toThrow(EncryptedPayloadError)
  })
})
