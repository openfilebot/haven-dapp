/**
 * FEE (FRC-0120) scheme 2 vectors for the share-link player: envelopes are
 * built here with raw WebCrypto (A256KW wrap + chunked AES-GCM STREAM)
 * following the wire profile openfilebot seals with, then opened through
 * the production dispatcher. Byte agreement with the real
 * `filecoin-encryption-envelope` library is pinned in openfilebot's
 * golden-vector test (`dsh-haven-aol/tests/keyref.spec.ts`).
 *
 * @module lib/__tests__/fee-decrypt.test
 */

import { describe, expect, it } from 'vitest'
import { decryptFeeSealed, isFeeEnvelope } from '../fee-decrypt'

// Minimal deterministic CBOR encoder (ints, bstr, text, arrays, maps, tag).
function head(major: number, value: number, out: number[]): void {
  const m = major << 5
  if (value < 24) out.push(m | value)
  else if (value < 256) out.push(m | 24, value)
  else if (value < 65536) out.push(m | 25, value >> 8, value & 255)
  else out.push(m | 26, (value >>> 24) & 255, (value >> 16) & 255, (value >> 8) & 255, value & 255)
}
function encInt(v: number, out: number[]): void { if (v >= 0) head(0, v, out); else head(1, -1 - v, out) }
function encBstr(b: Uint8Array, out: number[]): void { head(2, b.length, out); out.push(...b) }
function encText(s: string, out: number[]): void { const b = new TextEncoder().encode(s); head(3, b.length, out); out.push(...b) }

async function sealFee(plaintext: Uint8Array, chunkSize = 4096): Promise<{ sealed: Uint8Array; kek: Uint8Array }> {
  const subtle = crypto.subtle
  const kek = crypto.getRandomValues(new Uint8Array(32))
  const cekRaw = crypto.getRandomValues(new Uint8Array(32))
  const kid = crypto.getRandomValues(new Uint8Array(16))
  const baseNonce = crypto.getRandomValues(new Uint8Array(7))
  const kekKey = await subtle.importKey('raw', kek as BufferSource, 'AES-KW', false, ['wrapKey'])
  const cekKey = await subtle.importKey('raw', cekRaw as BufferSource, { name: 'AES-GCM', length: 256 }, true, ['encrypt'])
  const wrapped = new Uint8Array(await subtle.wrapKey('raw', cekKey, kekKey, 'AES-KW'))

  const prot: number[] = []
  head(5, 4, prot)
  encInt(1, prot); encInt(-65793, prot)
  encInt(5, prot); encBstr(baseNonce, prot)
  encInt(-1, prot); encInt(chunkSize, prot)
  encInt(-65789, prot); encInt(plaintext.length, prot)
  const protBytes = new Uint8Array(prot)

  const aad: number[] = []
  head(4, 3, aad); encText('Encrypt', aad); encBstr(protBytes, aad); encBstr(new Uint8Array(0), aad)
  const aadBytes = new Uint8Array(aad)

  const chunks: Uint8Array[] = []
  const count = Math.max(1, Math.ceil(plaintext.length / chunkSize))
  for (let i = 0; i < count; i++) {
    const nonce = new Uint8Array(12)
    nonce.set(baseNonce, 0)
    new DataView(nonce.buffer).setUint32(7, i, false)
    nonce[11] = i === count - 1 ? 1 : 0
    const ct = new Uint8Array(await subtle.encrypt(
      { name: 'AES-GCM', iv: nonce as BufferSource, additionalData: aadBytes as BufferSource, tagLength: 128 },
      cekKey, plaintext.subarray(i * chunkSize, (i + 1) * chunkSize) as BufferSource))
    chunks.push(ct)
  }

  const env: number[] = []
  head(6, 96, env)
  head(4, 4, env)
  encBstr(protBytes, env)
  head(5, 0, env)
  env.push(0xf6) // ciphertext: null (detached)
  head(4, 1, env)
  head(4, 3, env)
  encBstr(new Uint8Array(0), env)
  head(5, 2, env); encInt(1, env); encInt(-5, env); encInt(4, env); encBstr(kid, env)
  encBstr(wrapped, env)
  const envelope = new Uint8Array(env)
  const sealed = new Uint8Array(envelope.length + chunks.reduce((n, c) => n + c.length, 0))
  sealed.set(envelope, 0)
  let at = envelope.length
  for (const c of chunks) { sealed.set(c, at); at += c.length }
  return { sealed, kek }
}

describe('decryptFeeSealed (FEE route of decryptToPlaintext)', () => {
  it('detects the Tag 96 prefix', async () => {
    const { sealed } = await sealFee(new TextEncoder().encode('x'))
    expect(isFeeEnvelope(sealed)).toBe(true)
    expect(sealed[0]).toBe(0xd8)
    expect(sealed[1]).toBe(0x60)
  })

  it('opens a multi-chunk FEE envelope with the gate KEK', async () => {
    const plaintext = crypto.getRandomValues(new Uint8Array(9000))
    const { sealed, kek } = await sealFee(plaintext)
    await expect(decryptFeeSealed(sealed, kek)).resolves.toEqual(plaintext)
  })

  it('fails loud with the wrong KEK and on truncation', async () => {
    const { sealed, kek } = await sealFee(new TextEncoder().encode('haven'.repeat(100)))
    const wrong = crypto.getRandomValues(new Uint8Array(32))
    await expect(decryptFeeSealed(sealed, wrong)).rejects.toThrow()
    await expect(decryptFeeSealed(sealed.slice(0, sealed.length - 4), kek)).rejects.toThrow()
  })

  it('legacy single-blob seals still route to the old path', async () => {
    const key = crypto.getRandomValues(new Uint8Array(32))
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ck = await crypto.subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, ['encrypt'])
    const plain = new TextEncoder().encode('legacy')
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, ck, plain as BufferSource))
    const sealed = new Uint8Array(12 + ct.length)
    sealed.set(iv, 0); sealed.set(ct, 12)
    // SDK decryptFile is exercised by blob-decrypt.test.ts; here only the
    // routing guard matters: FEE detection must not claim legacy bytes.
    expect(isFeeEnvelope(sealed)).toBe(false)
  })
})
