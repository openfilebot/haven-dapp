/**
 * FBL (Flexible Byte Layout) large-file reading for gated records.
 *
 * A gated Arkiv record whose `fcid` is an FBL root candidate (dag-cbor)
 * and whose `piece` locates the manifest piece is read as:
 *   1. fetch the manifest piece bytes via the caller's existing
 *      piece/Synapse fetch and {@link parseManifestCar} them,
 *   2. {@link leafPiecesFromManifest} maps the tree's leaves (in order)
 *      to the pieces that store them — no extra Arkiv/on-chain field,
 *   3. a {@link createFblReader} serves manifest blocks from memory and
 *      leaf blocks from the pre-fetched leaf piece bytes, and the stored
 *      bytes are reassembled with `size()` / `readRange()` in chunks.
 *
 * The returned bytes are the stored bytes exactly as sliced — ciphertext
 * for gated records — so callers feed them into the existing
 * decrypt/playback/download path unchanged. When the fetched piece is
 * not an FBL manifest (no piece index), this returns `null` and the
 * caller keeps its legacy single-piece path.
 *
 * @module lib/fbl-read
 */

import {
  cidBytesToStr,
  cidStrToBytes,
  createFblReader,
  isFblRootCandidate,
  leafPiecesFromManifest,
  parseManifestCar,
} from 'haven-aol'
import { reassembleUnixfsFileFromCar } from './unixfs-car'

/** Chunk size for `readRange` reassembly (stored bytes, leaf-aligned reads stay cheap). */
export const FBL_READ_CHUNK_BYTES = 1024 * 1024

const LEAF_FETCH_CONCURRENCY = 3

/** Fetch one piece's bytes (the app's existing piece/Synapse fetch). */
export type FetchPieceBytesFn = (pieceCid: string) => Promise<Uint8Array>

export interface FetchFblStoredBytesOptions {
  /** Arkiv `fcid` — the (candidate) FBL root CID string. */
  fcid?: string | null
  /** Arkiv `piece` — piece CID of the manifest piece. */
  manifestPiece?: string | null
  /** Existing piece fetch; returns that piece's downloaded bytes. */
  fetchPieceBytes: FetchPieceBytesFn
  chunkBytes?: number
  onProgress?: (downloaded: number, total: number) => void
}

function cidHex(cid: Uint8Array): string {
  return Array.from(cid, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Piece downloads come back wrapped (UnixFS CAR around the stored file,
 * or a raw-block CAR for single-block leaves). Unwrap to the stored file
 * bytes when that yields the expected length; otherwise keep the bytes
 * as downloaded (they may already be the raw stored bytes).
 */
async function unwrapPieceBytes(
  bytes: Uint8Array,
  expectedLength?: number
): Promise<Uint8Array> {
  if (expectedLength != null && bytes.length === expectedLength) return bytes
  try {
    const unwrapped = await reassembleUnixfsFileFromCar(bytes)
    if (
      unwrapped.length > 0 &&
      (expectedLength == null || unwrapped.length === expectedLength)
    ) {
      return unwrapped
    }
  } catch {
    // Not a wrapped piece we can walk — fall through with raw bytes.
  }
  return bytes
}

async function parseManifestPiece(
  manifestPieceBytes: Uint8Array
): Promise<Map<string, Uint8Array> | null> {
  try {
    return parseManifestCar(manifestPieceBytes)
  } catch {
    // The manifest piece download may wrap the manifest CAR as a file.
    try {
      return parseManifestCar(await unwrapPieceBytes(manifestPieceBytes))
    } catch {
      return null
    }
  }
}

/**
 * Assemble the stored bytes for an FBL gated record, or `null` when the
 * record is not an FBL layout (not a root candidate, or the manifest
 * piece carries no leaf piece index) and the caller must use its legacy
 * single-piece path. Piece-fetch and reader errors propagate: once the
 * manifest index has proven the layout, a missing leaf is a real
 * retrieval failure, not a legacy record.
 */
export async function fetchFblStoredBytes(
  options: FetchFblStoredBytesOptions
): Promise<Uint8Array | null> {
  const fcid = options.fcid?.trim()
  const manifestPiece = options.manifestPiece?.trim()
  if (!fcid || !manifestPiece || !isFblRootCandidate(fcid)) {
    return null
  }

  let rootCid: Uint8Array
  try {
    rootCid = cidStrToBytes(fcid)
  } catch {
    return null
  }

  const manifestBlocks = await parseManifestPiece(
    await options.fetchPieceBytes(manifestPiece)
  )
  if (manifestBlocks == null) return null

  const leafPieces = leafPiecesFromManifest(rootCid, manifestBlocks)
  if (leafPieces == null) return null

  // `createFblReader`'s fetchBlock is synchronous, so leaf pieces are
  // fetched (async, via the existing piece fetch) before reading.
  const leafBytesByCid = new Map<string, Uint8Array>()
  let nextLeaf = 0
  const fetchLeaf = async (): Promise<void> => {
    while (nextLeaf < leafPieces.length) {
      const leaf = leafPieces[nextLeaf++]!
      const pieceBytes = await options.fetchPieceBytes(leaf.piece)
      leafBytesByCid.set(
        leaf.cid,
        await unwrapPieceBytes(pieceBytes, leaf.length > 0 ? leaf.length : undefined)
      )
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.min(LEAF_FETCH_CONCURRENCY, leafPieces.length) },
      () => fetchLeaf()
    )
  )

  const reader = createFblReader({
    rootCid,
    fetchBlock: (cid) => {
      const fromManifest = manifestBlocks.get(cidHex(cid))
      if (fromManifest != null) return fromManifest
      const leaf = leafBytesByCid.get(cidBytesToStr(cid))
      if (leaf != null) return leaf
      throw new Error(`No piece known for FBL block ${cidBytesToStr(cid)}`)
    },
  })

  const total = reader.size()
  const chunkBytes =
    options.chunkBytes != null && options.chunkBytes > 0
      ? options.chunkBytes
      : FBL_READ_CHUNK_BYTES
  const out = new Uint8Array(total)
  let offset = 0
  while (offset < total) {
    const length = Math.min(chunkBytes, total - offset)
    out.set(reader.readRange(offset, length), offset)
    offset += length
    options.onProgress?.(offset, total)
  }
  return out
}
