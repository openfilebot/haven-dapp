/**
 * FEE (FRC-0120) scheme 2 decryption for the share-link player.
 *
 * openfilebot seals exclusively as FEE COSE_Encrypt (Tag 96) envelopes
 * (`0xd8 0x60`): a fresh per-file CEK wrapped with A256KW under the KEK
 * recovered through the Haven-AOL gate, then chunked AES-256-GCM STREAM
 * (alg -65793, 256 KiB chunks). This module is the dapp's only decryptor:
 * there are no legacy formats and no backwards compatibility, so anything
 * that is not a FEE envelope fails loudly here.
 *
 * Wire details are reproduced from `filecoin-encryption-envelope` (the
 * library openfilebot seals with): per-chunk nonce is
 * baseNonce(7) || chunkIndex(4, BE) || lastFlag(1); the AAD is the CBOR
 * Enc_structure `["Encrypt", protectedHeaderBytes, h'']`.
 *
 * @module lib/fee-decrypt
 */

const ALG_CHUNKED = -65793
const HEADER_ALG = 1
const HEADER_IV = 5
const HEADER_CHUNK_SIZE = -1
const HEADER_PLAINTEXT_LENGTH = -65789
const RECIPIENT_ALG = 1
const TAG_SIZE = 16

/** Cheap prefix check: COSE_Encrypt Tag 96 (`0xd8 0x60`) or Encrypt0 (`0xd0`). */
export function isFeeEnvelope(data: Uint8Array): boolean {
  if (data.length < 2) return false
  return (data[0] === 0xd8 && data[1] === 0x60) || data[0] === 0xd0
}

type CborValue = unknown

/** Minimal CBOR decoder for the FEE profile: ints, bstr, text, arrays, maps, tags, null. */
export function cborDecodeFirst(bytes: Uint8Array, offset = 0): { value: CborValue; offset: number } {
  let pos = offset
  const readArg = (info: number): number => {
    if (info < 24) return info
    if (info === 24) return bytes[pos++]!
    if (info === 25) { const v = (bytes[pos]! << 8) | bytes[pos + 1]!; pos += 2; return v }
    if (info === 26) { const v = bytes[pos]! * 2 ** 24 + (bytes[pos + 1]! << 16) + (bytes[pos + 2]! << 8) + bytes[pos + 3]!; pos += 4; return v }
    if (info === 27) { let v = 0; for (let i = 0; i < 8; i++) v = v * 256 + bytes[pos++]!; return v }
    throw new Error(`fee: unsupported CBOR additional info ${info}`)
  }
  const decode = (): CborValue => {
    const head = bytes[pos++]!
    const major = head >> 5
    const info = head & 31
    if (major === 0) return readArg(info)
    if (major === 1) return -1 - readArg(info)
    if (major === 2 || major === 3) {
      const len = readArg(info)
      const slice = bytes.subarray(pos, pos + len); pos += len
      return major === 2 ? new Uint8Array(slice) : new TextDecoder().decode(slice)
    }
    if (major === 4) { const len = readArg(info); const out: CborValue[] = []; for (let i = 0; i < len; i++) out.push(decode()); return out }
    if (major === 5) { const len = readArg(info); const out = new Map<CborValue, CborValue>(); for (let i = 0; i < len; i++) { const k = decode(); out.set(k, decode()) } return out }
    if (major === 6) { const tag = readArg(info); return { tag, value: decode() } }
    if (major === 7) {
      if (info === 22) return null
      if (info === 21) return true
      if (info === 20) return false
      throw new Error(`fee: unsupported CBOR simple value ${info}`)
    }
    throw new Error(`fee: unsupported CBOR major type ${major}`)
  }
  const value = decode()
  return { value, offset: pos }
}

function cborEncodeHead(major: number, value: number, out: number[]): void {
  const m = major << 5
  if (value < 24) out.push(m | value)
  else if (value < 256) out.push(m | 24, value)
  else if (value < 65536) out.push(m | 25, value >> 8, value & 255)
  else out.push(m | 26, (value >>> 24) & 255, (value >> 16) & 255, (value >> 8) & 255, value & 255)
}

/** Enc_structure AAD: `["Encrypt", protectedBytes, h'']` as RFC 8949 CBOR. */
export function encStructureAad(protectedBytes: Uint8Array): Uint8Array {
  const out: number[] = []
  cborEncodeHead(4, 3, out)
  const ctx = new TextEncoder().encode('Encrypt')
  cborEncodeHead(3, ctx.length, out); out.push(...ctx)
  cborEncodeHead(2, protectedBytes.length, out); out.push(...protectedBytes)
  cborEncodeHead(2, 0, out)
  return new Uint8Array(out)
}

function chunkNonce(baseNonce: Uint8Array, index: number, isLast: boolean): Uint8Array {
  const nonce = new Uint8Array(12)
  nonce.set(baseNonce, 0)
  new DataView(nonce.buffer).setUint32(7, index, false)
  nonce[11] = isLast ? 1 : 0
  return nonce
}

export type FeeDecryptProgress = (chunkIndex: number, totalChunks: number) => void

export interface FeeHeader {
  chunkSize: number
  plaintextLength?: number
  estimatedChunks: number
  envelopeLength: number
}

interface ParsedFee {
  cekKey: CryptoKey
  baseNonce: Uint8Array
  chunkSize: number
  plaintextLength?: number
  ciphertext: Uint8Array
  aad: Uint8Array
}

async function parseFee(sealed: Uint8Array, kek: Uint8Array): Promise<ParsedFee & { envelopeLength: number }> {
  if (kek.length !== 32) throw new Error(`fee: KEK must be 32 bytes, got ${kek.length}`)
  const subtle = globalThis.crypto.subtle
  const { value: tagged, offset: envelopeLength } = cborDecodeFirst(sealed, 0)
  const envelope = tagged as { tag?: number; value?: unknown }
  if (!envelope || envelope.tag !== 96 || !Array.isArray(envelope.value)) {
    throw new Error('fee: not a COSE_Encrypt (Tag 96) envelope')
  }
  const [protectedBytes, , , recipients] = envelope.value as [Uint8Array, unknown, unknown, unknown[]]
  if (!(protectedBytes instanceof Uint8Array)) throw new Error('fee: missing protected header')
  const { value: protectedHeader } = cborDecodeFirst(protectedBytes, 0)
  if (!(protectedHeader instanceof Map)) throw new Error('fee: protected header is not a map')
  if (protectedHeader.get(HEADER_ALG) !== ALG_CHUNKED) {
    throw new Error(`fee: unsupported content alg ${String(protectedHeader.get(HEADER_ALG))}`)
  }
  const baseNonce = protectedHeader.get(HEADER_IV) as Uint8Array
  const chunkSize = protectedHeader.get(HEADER_CHUNK_SIZE) as number
  const plaintextLength = protectedHeader.get(HEADER_PLAINTEXT_LENGTH) as number | undefined
  if (!(baseNonce instanceof Uint8Array) || baseNonce.length !== 7) throw new Error('fee: bad base nonce')
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) throw new Error('fee: bad chunk size')

  const recipient = (recipients ?? []).find((r) => {
    if (!Array.isArray(r)) return false
    const unprotected = r[1]
    return unprotected instanceof Map && unprotected.get(RECIPIENT_ALG) === -5
  }) as [Uint8Array, Map<unknown, unknown>, Uint8Array] | undefined
  if (!recipient) throw new Error('fee: no A256KW recipient in envelope')

  const kekKey = await subtle.importKey('raw', kek as BufferSource, 'AES-KW', false, ['unwrapKey'])
  const cekKey = await subtle.unwrapKey('raw', recipient[2] as BufferSource, kekKey, 'AES-KW', { name: 'AES-GCM', length: 256 }, false, ['decrypt'])

  return {
    cekKey, baseNonce, chunkSize, plaintextLength,
    ciphertext: sealed.subarray(envelopeLength),
    aad: encStructureAad(protectedBytes), envelopeLength,
  }
}

function feeChunkCount(parsed: ParsedFee): number {
  const chunkCipherSize = parsed.chunkSize + TAG_SIZE
  return parsed.plaintextLength !== undefined
    ? Math.max(1, Math.ceil(parsed.plaintextLength / parsed.chunkSize))
    : Math.max(1, Math.ceil(parsed.ciphertext.length / chunkCipherSize))
}

/** Header facts without unwrapping: chunk size, declared length, chunk estimate. */
export function parseFeeHeader(sealed: Uint8Array): FeeHeader {
  const { value: tagged, offset: envelopeLength } = cborDecodeFirst(sealed, 0)
  const envelope = tagged as { tag?: number; value?: unknown }
  if (!envelope || envelope.tag !== 96 || !Array.isArray(envelope.value)) {
    throw new Error('fee: not a COSE_Encrypt (Tag 96) envelope')
  }
  const [protectedBytes] = envelope.value as [Uint8Array]
  const { value: protectedHeader } = cborDecodeFirst(protectedBytes, 0)
  if (!(protectedHeader instanceof Map)) throw new Error('fee: protected header is not a map')
  const chunkSize = protectedHeader.get(HEADER_CHUNK_SIZE) as number
  const plaintextLength = protectedHeader.get(HEADER_PLAINTEXT_LENGTH) as number | undefined
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) throw new Error('fee: bad chunk size')
  const estimatedChunks = plaintextLength !== undefined
    ? Math.max(1, Math.ceil(plaintextLength / chunkSize))
    : Math.max(1, Math.ceil((sealed.length - envelopeLength) / (chunkSize + TAG_SIZE)))
  return { chunkSize, plaintextLength, estimatedChunks, envelopeLength }
}

/**
 * Decrypt a FEE scheme 2 envelope chunk by chunk with the gate-recovered
 * KEK (raw bytes, as returned by `decryptAnyContentKey`). openfilebot
 * seals carry exactly one A256KW recipient, which is the one unwrapped
 * here. Each chunk is yielded only after its GCM tag verifies.
 */
export async function* decryptFeeSealedChunks(
  sealed: Uint8Array,
  kek: Uint8Array,
  options: { signal?: AbortSignal; onProgress?: FeeDecryptProgress } = {},
): AsyncGenerator<Uint8Array> {
  const { signal, onProgress } = options
  if (signal?.aborted) throw new Error('Decryption cancelled')
  const parsed = await parseFee(sealed, kek)
  const chunkCount = feeChunkCount(parsed)
  const chunkCipherSize = parsed.chunkSize + TAG_SIZE
  let total = 0
  for (let i = 0; i < chunkCount; i++) {
    if (signal?.aborted) throw new Error('Decryption cancelled')
    const start = i * chunkCipherSize
    const end = i === chunkCount - 1 ? parsed.ciphertext.length : start + chunkCipherSize
    const plain = new Uint8Array(await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: chunkNonce(parsed.baseNonce, i, i === chunkCount - 1) as BufferSource, additionalData: parsed.aad as BufferSource, tagLength: TAG_SIZE * 8 },
      parsed.cekKey, parsed.ciphertext.subarray(start, end) as BufferSource))
    total += plain.length
    onProgress?.(i, chunkCount)
    yield plain
  }
  if (parsed.plaintextLength !== undefined && total !== parsed.plaintextLength) {
    throw new Error('fee: plaintext length mismatch (truncated?)')
  }
}

/** Concatenate chunks into one buffer. */
export function concatenateChunks(chunks: Uint8Array[], totalSize?: number): Uint8Array {
  const size = totalSize ?? chunks.reduce((acc, c) => acc + c.byteLength, 0)
  const out = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength }
  return out
}

/** Decrypt a whole FEE envelope to plaintext. The only decrypt path in the dapp. */
export async function decryptFeeSealed(
  sealed: Uint8Array,
  kek: Uint8Array,
  signal?: AbortSignal,
  onProgress?: FeeDecryptProgress,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  for await (const chunk of decryptFeeSealedChunks(sealed, kek, { signal, onProgress })) chunks.push(chunk)
  return concatenateChunks(chunks)
}
