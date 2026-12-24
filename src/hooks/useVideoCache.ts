/**
 * React Hook for Video Cache (Progressive Playback Default)
 *
 * The primary React hook that implements progressive video playback with
 * background caching. For encrypted videos, playback starts immediately
 * after the first chunk is decrypted (~1MB = sub-second to first frame),
 * with remaining chunks decrypted and fed to MediaSource in real time.
 * After all chunks finish, the full content is written to Cache API for
 * instant replay on subsequent visits.
 *
 * Features:
 * - Cache-first loading: checks Cache API before any network/crypto operations
 * - Cache HIT = instant playback with zero network/crypto operations
 * - Cache MISS = progressive playback: plays as it decrypts, caches after completion
 * - Sub-second time-to-first-frame via MediaSource Extensions API
 * - Fallback to full-file decrypt for browsers without MSE support
 * - AES key cache: skips ICP canister on replay within session
 * - Arkiv cache integration: updates metadata after cache operations
 * - Progress tracking with granular loading stages
 *
 * @module hooks/useVideoCache
 */

'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useWalletClient } from 'wagmi'
import { useServiceWorker } from './useServiceWorker'
import { hasVideo, putVideo, deleteVideo, getVideoUrl } from '@/lib/video-cache'
import { requirePieceCid } from '@/lib/download-cid'
import { requestPersistentStorageSilent, isPersisted } from '@/lib/storage-persistence'
import { touchVideo } from '@/lib/cache-expiration'
import { getVideoCacheService } from '@/services/cacheService'
import {
  DEFAULT_PIECE_DOWNLOAD_TIMEOUT_MS,
  fetchPinnedContent,
} from '@/services/ipfsService'
import { prepareEncryptedContentInputs } from '@/lib/encrypted-playback-prepare'
import { isPlaybackCancellation, toPlaybackLoadError } from '@/lib/playback-errors'
import type { WalletClientLike } from '@/lib/haven-aol'
import { concatenateChunks, openSealed, sealedSize } from 'haven-aol/stream'
import {
  createStreamingPlayback,
  type MediaElementLike,
  type StreamingPlayback,
} from 'haven-aol/stream-player'
import { createBufferLifecycle } from '@/lib/buffer-lifecycle'
import type { Video } from '@/types'

// ============================================================================
// Types
// ============================================================================

/**
 * Loading stages for cache-first video loading with progressive playback.
 * Provides granular progress display for UI.
 */
export type LoadingStage =
  | 'checking-cache'    // Checking if video is in Cache API
  | 'fetching'         // Downloading encrypted data via Synapse (piece CID)
  | 'authenticating'   // Authenticating with Haven-AOL (EIP-712)
  | 'decrypting-key'   // Recovering AES key from ICP canister
  | 'streaming'        // Progressive decryption + playback in progress
  | 'caching'          // Writing full content to Cache API (background)
  | 'ready'            // Video fully cached and ready
  | 'error'            // Loading failed

/**
 * Return type for the useVideoCache hook.
 */
export interface UseVideoCacheReturn {
  /** URL to set as <video src> — either progressive (MediaSource) or cache URL */
  videoUrl: string | null

  /** Whether the video was served from cache (instant playback) */
  isCached: boolean

  /** Whether the video is currently being loaded (any stage before ready) */
  isLoading: boolean

  /** Whether the video is playing progressively (still decrypting) */
  isStreaming: boolean

  /** Current loading stage for progress display */
  loadingStage: LoadingStage

  /** Progress percentage (0-100) */
  progress: number

  /** Number of chunks decrypted so far (during streaming) */
  chunksDecrypted: number

  /** Total estimated chunks */
  totalChunks: number

  /** Error if loading failed */
  error: Error | null

  /** Whether the video can be downloaded (fully cached) */
  canDownload: boolean

  /**
   * Bind the mounted <video> element to the shared streaming player so
   * an unbuffered seek can restart in-page decryption at the playhead.
   */
  bindMediaElement: (el: HTMLVideoElement | null) => void

  /** Retry loading */
  retry: () => void

  /** Evict this video from cache */
  evict: () => Promise<void>
}

// ============================================================================
// Progress Weights for Each Stage
// ============================================================================

const PROGRESS_WEIGHTS: Record<LoadingStage, number> = {
  'checking-cache': 5,
  authenticating: 12,
  'decrypting-key': 22,
  fetching: 30,   // 30-58 mapped from byte progress during piece download
  streaming: 58,   // 58-95 mapped from chunk decrypt progress
  caching: 95,
  ready: 100,
  error: 0,
}

const FETCH_PROGRESS_START = PROGRESS_WEIGHTS.fetching
const FETCH_PROGRESS_END = 58

// ============================================================================
// Hook
// ============================================================================

/**
 * React hook for progressive video playback with background caching.
 *
 * This is the main integration point between the VideoPlayer component and
 * the decryption + caching layer. It implements the progressive-first strategy:
 *
 * 1. Check if video is in Cache API
 * 2. Cache HIT: serve instantly via Service Worker
 * 3. Cache MISS: wallet/key → fetch piece → progressive playback → cache (background)
 *
 * Progressive playback means:
 * - Video starts playing after the FIRST chunk decrypts (~1MB, sub-second)
 * - Remaining chunks decrypt and feed to MediaSource SourceBuffer in real time
 * - After all chunks finish, full content is written to Cache API
 * - On next visit, cache serves instantly
 *
 * @param video - The video to load (null if no video selected)
 * @returns UseVideoCacheReturn object with state and control functions
 */
export function useVideoCache(video: Video | null): UseVideoCacheReturn {
  useServiceWorker()
  const { data: walletClient } = useWalletClient()

  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [isCached, setIsCached] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isStreaming, setIsStreaming] = useState(false)
  const [loadingStage, setLoadingStage] = useState<LoadingStage>('checking-cache')
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<Error | null>(null)
  const [canDownload, setCanDownload] = useState(false)
  const [chunksDecrypted, setChunksDecrypted] = useState(0)
  const [totalChunks, setTotalChunks] = useState(0)

  // Refs for cleanup
  const isMountedRef = useRef(true)
  const abortControllerRef = useRef<AbortController | null>(null)

  // Refs for callbacks — breaks the dependency chain that causes infinite loops
  const walletClientRef = useRef(walletClient)
  const streamRef = useRef<StreamingPlayback | null>(null)
  const mediaElementRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    walletClientRef.current = walletClient
  }, [walletClient])

  const bindMediaElement = useCallback((el: HTMLVideoElement | null) => {
    mediaElementRef.current = el
    if (el) streamRef.current?.bindMedia(el as unknown as MediaElementLike)
  }, [])

  const stopStream = useCallback(() => {
    streamRef.current?.stop()
    streamRef.current = null
  }, [])

  // Guard against re-entry
  const isLoadingRef = useRef(false)

  // Track mount state
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      abortControllerRef.current?.abort()
    }
  }, [])

  /**
   * Update loading stage and progress.
   */
  const updateStage = useCallback((stage: LoadingStage, customProgress?: number) => {
    if (isMountedRef.current) {
      setLoadingStage(stage)
      setProgress(customProgress ?? PROGRESS_WEIGHTS[stage])
    }
  }, [])

  /**
   * Main video loading function implementing progressive-first strategy.
   */
  const loadVideo = useCallback(
    async (videoToLoad: Video) => {
      // Prevent re-entry
      if (isLoadingRef.current) return
      isLoadingRef.current = true

      // Cancel any ongoing operation
      abortControllerRef.current?.abort()
      abortControllerRef.current = new AbortController()
      const signal = abortControllerRef.current.signal

      // Reset streaming playback for new video
      stopStream()

      setIsLoading(true)
      setIsStreaming(false)
      setError(null)
      setIsCached(false)
      setCanDownload(false)
      setVideoUrl(null)
      setChunksDecrypted(0)
      setTotalChunks(0)

      try {
        // Non-encrypted videos: fetch via Synapse piece CID, store in cache, serve via SW
        if (!videoToLoad.isEncrypted) {
          requirePieceCid(videoToLoad)
          updateStage('fetching')

          const result = await fetchPinnedContent(videoToLoad, {
            abortSignal: signal,
          })

          if (signal.aborted) throw new Error('Loading cancelled')

          const mimeType = videoToLoad.contentMimeType // undefined -> putVideo sniffs plaintext
          await putVideo(videoToLoad.id, result.data, mimeType)

          // Notify arkiv-cache
          try {
            const cacheService = getVideoCacheService(videoToLoad.owner)
            await cacheService.updateVideoCacheStatus(videoToLoad.id, 'cached', Date.now())
          } catch { /* non-critical */ }

          const persisted = await isPersisted()
          if (!persisted) requestPersistentStorageSilent().catch(() => {})

          if (isMountedRef.current) {
            setVideoUrl(getVideoUrl(videoToLoad.id))
            setIsCached(true)
            setCanDownload(true)
            updateStage('ready')
            setIsLoading(false)
          }
          return
        }

        // =====================================================================
        // ENCRYPTED VIDEO FLOW — Progressive Playback
        // =====================================================================

        // Step 1: Check cache
        updateStage('checking-cache')

        const cached = await hasVideo(videoToLoad.id)

        if (signal.aborted) throw new Error('Loading cancelled')

        if (cached) {
          // Cache HIT — instant playback
          touchVideo(videoToLoad.id)

          if (isMountedRef.current) {
            setVideoUrl(getVideoUrl(videoToLoad.id))
            setIsCached(true)
            setCanDownload(true)
            updateStage('ready')
            setIsLoading(false)
          }
          return
        }

        requirePieceCid(videoToLoad)

        const lifecycle = createBufferLifecycle()

        const currentWalletClient = walletClientRef.current
        if (!currentWalletClient) {
          throw new Error('Please connect your wallet to decrypt this video.')
        }

        // Wallet sign + ICP key and Filecoin piece download in parallel
        updateStage('authenticating')

        const { aesKey, encryptedData } = await prepareEncryptedContentInputs({
          video: videoToLoad,
          walletClient: currentWalletClient as unknown as WalletClientLike,
          signal,
          abortParallel: () => abortControllerRef.current?.abort(),
          timeoutMs: DEFAULT_PIECE_DOWNLOAD_TIMEOUT_MS,
          onKeyProgress: (msg) => {
            if (!isMountedRef.current) return
            if (msg.includes('Sign')) {
              updateStage('authenticating')
            } else if (
              msg.includes('key') ||
              msg.includes('Key') ||
              msg.includes('network')
            ) {
              updateStage('decrypting-key')
            }
          },
          onFetchProgress: (downloaded, total) => {
            if (!isMountedRef.current || total <= 0) return
            const ratio = Math.min(1, downloaded / total)
            updateStage(
              'fetching',
              FETCH_PROGRESS_START +
                Math.round(ratio * (FETCH_PROGRESS_END - FETCH_PROGRESS_START))
            )
          },
        })

        lifecycle.track('aesKey', aesKey)
        lifecycle.track('encrypted', encryptedData)

        if (signal.aborted) throw new Error('Loading cancelled')

        if (signal.aborted) throw new Error('Loading cancelled')

        // Step 5: True-streaming playback through the shared player.
        // Sealed bytes are range-decrypted in this page and fed to a
        // MediaSource SourceBuffer by haven-aol/stream-player; the
        // <video> mounts from the URL onUrl hands back, which fires
        // sourceopen and starts the pump. No plaintext server exists.
        const mimeType = videoToLoad.contentMimeType || 'video/mp4'
        updateStage('streaming')

        // Open the sealed object through the shared stream module:
        // the FEE chunk size gives the estimated chunk count.
        const sealed = await openSealed(encryptedData, { kek: aesKey }, signal)
        const totalPlaintextSize = await sealedSize(sealed)
        const estimatedChunks = Math.max(1, Math.ceil(totalPlaintextSize / sealed.chunkSize))
        if (isMountedRef.current) {
          setTotalChunks(estimatedChunks)
        }

        // Collect the plaintext for the background cache write, but
        // only while chunks arrive strictly in order: an unbuffered
        // seek restarts decryption at the playhead, and a re-delivered
        // chunk must not corrupt the cached copy.
        const allChunks: Uint8Array[] = []
        let collectedBytes = 0
        let cacheIntact = true

        const playback = createStreamingPlayback(sealed, {
          mimeType,
          signal,
          onUrl: (playbackUrl) => {
            if (isMountedRef.current) {
              setVideoUrl(playbackUrl)
              setIsStreaming(true)
            }
          },
          onChunk: (chunk, plaintextOffset) => {
            if (!cacheIntact) return
            if (plaintextOffset !== collectedBytes) {
              cacheIntact = false
              allChunks.length = 0
              return
            }
            allChunks.push(chunk)
            collectedBytes += chunk.byteLength
            if (isMountedRef.current) {
              const chunkIdx = Math.floor(plaintextOffset / sealed.chunkSize)
              setChunksDecrypted(chunkIdx + 1)
              const pct = Math.min(
                95,
                PROGRESS_WEIGHTS.streaming +
                  Math.round((collectedBytes / totalPlaintextSize) * (95 - PROGRESS_WEIGHTS.streaming))
              )
              setProgress(pct)
            }
          },
        })
        streamRef.current = playback
        if (mediaElementRef.current) {
          playback.bindMedia(mediaElementRef.current as unknown as MediaElementLike)
        }

        await playback.done

        if (signal.aborted) throw new Error('Loading cancelled')

        // Step 7: Background cache write
        updateStage('caching')

        if (isMountedRef.current) {
          setIsStreaming(false)
        }

        // Concatenate all chunks and write to Cache API. Skipped when
        // a seek restart broke the in-order collection: the next visit
        // streams again rather than caching a corrupt copy.
        if (cacheIntact && collectedBytes === totalPlaintextSize) {
          const fullPlaintext = concatenateChunks(allChunks, totalPlaintextSize)
          await putVideo(videoToLoad.id, fullPlaintext, mimeType)
        }

        // Release buffers
        lifecycle.release('encrypted')
        lifecycle.release('aesKey')

        // Notify arkiv-cache
        try {
          const cacheService = getVideoCacheService(videoToLoad.owner)
          await cacheService.updateVideoCacheStatus(videoToLoad.id, 'cached', Date.now())
        } catch { /* non-critical */ }

        // Request persistent storage
        const persisted = await isPersisted()
        if (!persisted) requestPersistentStorageSilent().catch(() => {})

        // Step 8: Done — switch to cache URL for future stability,
        // but only when the cache write actually happened; otherwise
        // keep the streaming player's URL so playback doesn't break.
        if (isMountedRef.current) {
          if (cacheIntact && collectedBytes === totalPlaintextSize) {
            // Switch to cache URL (service worker serves from Cache API)
            setVideoUrl(getVideoUrl(videoToLoad.id))
            setIsCached(true)
            setCanDownload(true)
          }
          updateStage('ready')
        }
      } catch (err) {
        if (isPlaybackCancellation(err)) {
          return
        }

        console.error('[useVideoCache] Loading failed:', err)

        if (isMountedRef.current) {
          setError(toPlaybackLoadError(err))
          updateStage('error')
          setIsStreaming(false)
        }
      } finally {
        isLoadingRef.current = false
        if (isMountedRef.current) {
          setIsLoading(false)
        }
      }
    },
    [updateStage, stopStream]
  )

  /**
   * Retry loading the video.
   */
  const retry = useCallback(() => {
    if (video) {
      stopStream()
      loadVideo(video)
    }
  }, [video, loadVideo, stopStream])

  /**
   * Evict this video from cache.
   */
  const evict = useCallback(async () => {
    if (!video) return

    try {
      await deleteVideo(video.id)

      // Notify arkiv-cache
      try {
        const cacheService = getVideoCacheService(video.owner)
        await cacheService.updateVideoCacheStatus(video.id, 'not-cached')
      } catch { /* non-critical */ }

      if (isMountedRef.current) {
        setIsCached(false)
        setCanDownload(false)
        setVideoUrl(null)
      }
    } catch (err) {
      console.error('[useVideoCache] Failed to evict video:', err)
    }
  }, [video])

  /**
   * Load video when it changes.
   */
  useEffect(() => {
    if (video?.id) {
      loadVideo(video)
    } else {
      // Reset state when video is null
      stopStream()
      setVideoUrl(null)
      setIsCached(false)
      setCanDownload(false)
      setError(null)
      setLoadingStage('checking-cache')
      setProgress(0)
      setIsLoading(false)
      setIsStreaming(false)
      setChunksDecrypted(0)
      setTotalChunks(0)
    }

    return () => {
      abortControllerRef.current?.abort()
    }
  }, [video?.id, loadVideo]) // eslint-disable-line react-hooks/exhaustive-deps

  return {
    videoUrl,
    isCached,
    isLoading,
    isStreaming,
    loadingStage,
    progress,
    chunksDecrypted,
    totalChunks,
    error,
    canDownload,
    bindMediaElement,
    retry,
    evict,
  }
}
