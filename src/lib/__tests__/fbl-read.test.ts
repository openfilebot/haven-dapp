/**
 * FBL large-file reading tests (haven-aol 0.3.0 manifest discovery).
 *
 * Fixtures are the shared haven-aol FBL manifest vectors (the sibling
 * checkout this app vendors), so the layout under test is byte-identical
 * to the one haven-cli writes.
 *
 * @module lib/__tests__/fbl-read
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { fetchFblStoredBytes } from '../fbl-read'

interface FblFixtureVector {
  rootCid: string
  manifestCarHex: string
  manifestPieceHex: string
  manifestPieceCid: string
  fileHex: string
  leaves: { cid: string; piece: string; dataHex: string }[]
}

const FIXTURE = JSON.parse(
  readFileSync(
    join(process.cwd(), 'haven-aol', 'tests', 'fixtures', 'fbl-manifest.json'),
    'utf-8'
  )
) as Record<string, FblFixtureVector & Record<string, string>>

const unhex = (s: string) => new Uint8Array(Buffer.from(s, 'hex'))

function fixtureFetch(vector: FblFixtureVector, manifestBytes?: Uint8Array) {
  const leafByPiece = new Map(vector.leaves.map((l) => [l.piece, unhex(l.dataHex)]))
  return vi.fn(async (pieceCid: string) => {
    if (pieceCid === vector.manifestPieceCid) {
      return manifestBytes ?? unhex(vector.manifestPieceHex)
    }
    const leaf = leafByPiece.get(pieceCid)
    if (leaf == null) throw new Error(`unexpected piece fetch: ${pieceCid}`)
    return leaf
  })
}

describe('fetchFblStoredBytes', () => {
  for (const name of ['flat', 'nested'] as const) {
    it(`assembles the stored bytes for the ${name} manifest`, async () => {
      const vector = FIXTURE[name]!
      const fetchPieceBytes = fixtureFetch(vector)

      const data = await fetchFblStoredBytes({
        fcid: vector.rootCid,
        manifestPiece: vector.manifestPieceCid,
        fetchPieceBytes,
        chunkBytes: 3,
      })

      expect(data).toEqual(unhex(vector.fileHex))
      // Manifest first, then exactly the leaf pieces from the index.
      expect(fetchPieceBytes.mock.calls[0]?.[0]).toBe(vector.manifestPieceCid)
      expect(fetchPieceBytes).toHaveBeenCalledTimes(1 + vector.leaves.length)
      for (const leaf of vector.leaves) {
        expect(fetchPieceBytes).toHaveBeenCalledWith(leaf.piece)
      }
    })
  }

  it('also accepts a manifest piece that already is the manifest CAR', async () => {
    const vector = FIXTURE.flat!
    const data = await fetchFblStoredBytes({
      fcid: vector.rootCid,
      manifestPiece: vector.manifestPieceCid,
      fetchPieceBytes: fixtureFetch(vector, unhex(vector.manifestCarHex)),
    })
    expect(data).toEqual(unhex(vector.fileHex))
  })

  it('returns null for a non-candidate fcid without fetching', async () => {
    const fetchPieceBytes = vi.fn(async () => new Uint8Array())
    await expect(
      fetchFblStoredBytes({
        fcid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
        manifestPiece: FIXTURE.flat!.manifestPieceCid,
        fetchPieceBytes,
      })
    ).resolves.toBeNull()
    expect(fetchPieceBytes).not.toHaveBeenCalled()
  })

  it('returns null when the manifest has no piece index (legacy record)', async () => {
    const vector = FIXTURE.flat!
    const fetchPieceBytes = fixtureFetch(
      vector,
      unhex(FIXTURE.noIndexManifestCarHex!)
    )
    await expect(
      fetchFblStoredBytes({
        fcid: FIXTURE.noIndexRootCid!,
        manifestPiece: vector.manifestPieceCid,
        fetchPieceBytes,
      })
    ).resolves.toBeNull()
  })

  it('returns null for malformed manifest bytes', async () => {
    const vector = FIXTURE.flat!
    await expect(
      fetchFblStoredBytes({
        fcid: vector.rootCid,
        manifestPiece: vector.manifestPieceCid,
        fetchPieceBytes: async () => new Uint8Array([1, 2, 3]),
      })
    ).resolves.toBeNull()
  })

  it('propagates leaf fetch failures once the layout is proven', async () => {
    const vector = FIXTURE.flat!
    const fetchPieceBytes = vi.fn(async (pieceCid: string) => {
      if (pieceCid === vector.manifestPieceCid) {
        return unhex(vector.manifestCarHex)
      }
      throw new Error('leaf piece unavailable')
    })
    await expect(
      fetchFblStoredBytes({
        fcid: vector.rootCid,
        manifestPiece: vector.manifestPieceCid,
        fetchPieceBytes,
      })
    ).rejects.toThrow('leaf piece unavailable')
  })
})
