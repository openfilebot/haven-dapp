import { describe, it, expect, beforeEach, afterEach, vi, type MockedFunction } from 'vitest'
/**
 * Unit tests for security-cleanup.ts
 * 
 * Tests for the security cleanup coordinator utilities.
 */

import {
  onWalletDisconnect,
  onAccountChange,
  onChainChange,
  onSessionExpired,
  onSecurityClear,
  configureCleanup,
  getCleanupOptions,
  resetCleanupOptions,
  hasCachedAuthData,
} from '../../security-cleanup'

vi.mock('../../haven-aol/haven-aol-nonce', () => ({
  clearNonce: vi.fn(),
}))

vi.mock('../../haven-aol/haven-aol-verification-key-cache', () => ({
  clearVerificationKeyCache: vi.fn(),
}))

vi.mock('../../haven-aol/haven-aol-client', () => ({
  clearAgentCache: vi.fn(),
}))

vi.mock('../../aes-key-cache', () => ({
  clearAllKeys: vi.fn(),
  getCachedKeyCount: vi.fn(),
}))

vi.mock('../../video-cache', () => ({
  clearAllVideos: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../opfs', () => ({
  clearAllStaging: vi.fn().mockResolvedValue(undefined),
}))

import { clearNonce } from '../../haven-aol/haven-aol-nonce'
import { clearAllKeys, getCachedKeyCount } from '../../aes-key-cache'
import { clearAllVideos } from '../../video-cache'
import { clearAllStaging } from '../../opfs'

const mockedClearNonce = clearNonce as MockedFunction<typeof clearNonce>
const mockedClearAllKeys = clearAllKeys as MockedFunction<typeof clearAllKeys>
const mockedClearAllVideos = clearAllVideos as MockedFunction<typeof clearAllVideos>
const mockedClearAllStaging = clearAllStaging as MockedFunction<typeof clearAllStaging>

describe('security-cleanup', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetCleanupOptions()
  })

  afterEach(() => {
    resetCleanupOptions()
  })

  describe('onWalletDisconnect', () => {
    it('clears Haven-AOL nonce for address', () => {
      const address = '0x1234567890123456789012345678901234567890'

      onWalletDisconnect(address)

      expect(mockedClearNonce).toHaveBeenCalledWith(address)
    })

    it('clears all AES keys', () => {
      const address = '0x123'

      onWalletDisconnect(address)

      expect(mockedClearAllKeys).toHaveBeenCalled()
    })

    it('clears staging files', async () => {
      const address = '0x123'

      onWalletDisconnect(address)

      // Wait for async cleanup
      await new Promise(r => setTimeout(r, 0))

      expect(mockedClearAllStaging).toHaveBeenCalled()
    })

    it('does not clear videos by default', async () => {
      const address = '0x123'

      onWalletDisconnect(address)

      // Wait for async cleanup
      await new Promise(r => setTimeout(r, 0))

      expect(mockedClearAllVideos).not.toHaveBeenCalled()
    })

    it('clears videos when configured', async () => {
      const address = '0x123'
      configureCleanup({ clearVideosOnDisconnect: true })

      onWalletDisconnect(address)

      // Wait for async cleanup
      await new Promise(r => setTimeout(r, 0))

      expect(mockedClearAllVideos).toHaveBeenCalled()
    })

    it('handles empty address', () => {
      // Should not throw
      expect(() => onWalletDisconnect('')).not.toThrow()
      
      // Should not clear anything
      expect(mockedClearNonce).not.toHaveBeenCalled()
    })

    it('handles staging cleanup errors gracefully', async () => {
      const address = '0x123'
      mockedClearAllStaging.mockRejectedValueOnce(new Error('Staging error'))

      // Should not throw
      expect(() => onWalletDisconnect(address)).not.toThrow()

      // Wait for async cleanup
      await new Promise(r => setTimeout(r, 0))

      // Auth and keys should still be cleared
      expect(mockedClearNonce).toHaveBeenCalled()
      expect(mockedClearAllKeys).toHaveBeenCalled()
    })
  })

  describe('onAccountChange', () => {
    it('clears old account session', () => {
      const oldAddress = '0xold'
      const newAddress = '0xnew'

      onAccountChange(oldAddress, newAddress)

      expect(mockedClearNonce).toHaveBeenCalledWith(oldAddress)
    })

    it('clears AES keys', () => {
      const oldAddress = '0xold'
      const newAddress = '0xnew'

      onAccountChange(oldAddress, newAddress)

      expect(mockedClearAllKeys).toHaveBeenCalled()
    })

    it('clears staging files', async () => {
      const oldAddress = '0xold'
      const newAddress = '0xnew'

      onAccountChange(oldAddress, newAddress)

      await new Promise(r => setTimeout(r, 0))

      expect(mockedClearAllStaging).toHaveBeenCalled()
    })

    it('does not clear videos by default', async () => {
      const oldAddress = '0xold'
      const newAddress = '0xnew'

      onAccountChange(oldAddress, newAddress)

      await new Promise(r => setTimeout(r, 0))

      expect(mockedClearAllVideos).not.toHaveBeenCalled()
    })

    it('clears videos when configured', async () => {
      const oldAddress = '0xold'
      const newAddress = '0xnew'
      configureCleanup({ clearVideosOnAccountChange: true })

      onAccountChange(oldAddress, newAddress)

      await new Promise(r => setTimeout(r, 0))

      expect(mockedClearAllVideos).toHaveBeenCalled()
    })

    it('handles missing addresses', () => {
      // Should not throw with null addresses
      expect(() => onAccountChange('', '0xnew')).not.toThrow()
      expect(() => onAccountChange('0xold', '')).not.toThrow()
      expect(() => onAccountChange('', '')).not.toThrow()

      // Should not clear when addresses are invalid
      expect(mockedClearNonce).not.toHaveBeenCalled()
    })

    it('normalizes addresses', () => {
      const oldAddress = '0xABC'
      const newAddress = '0xDEF'

      onAccountChange(oldAddress, newAddress)

      // Should clear the old address
      expect(mockedClearNonce).toHaveBeenCalledWith(oldAddress)
    })
  })

  describe('onChainChange', () => {
    it('does not clear Haven-AOL nonces (chain-agnostic)', () => {
      onChainChange(1, 137)

      expect(mockedClearNonce).not.toHaveBeenCalled()
    })

    it('does not clear AES keys', () => {
      onChainChange(1, 137)

      expect(mockedClearAllKeys).not.toHaveBeenCalled()
    })

    it('does not clear videos', async () => {
      onChainChange(1, 137)

      await new Promise(r => setTimeout(r, 0))

      expect(mockedClearAllVideos).not.toHaveBeenCalled()
    })

    it('does not clear staging', async () => {
      onChainChange(1, 137)

      await new Promise(r => setTimeout(r, 0))

      expect(mockedClearAllStaging).not.toHaveBeenCalled()
    })

    it('handles invalid chain IDs', () => {
      // Should not throw
      expect(() => onChainChange(0, 137)).not.toThrow()
      expect(() => onChainChange(1, 0)).not.toThrow()
      expect(() => onChainChange(0, 0)).not.toThrow()

      // Should not clear when chain IDs are invalid
      expect(mockedClearNonce).not.toHaveBeenCalled()
    })
  })

  describe('onSessionExpired', () => {
    it('clears Haven-AOL nonces', () => {
      onSessionExpired()

      expect(mockedClearNonce).toHaveBeenCalledWith()
    })

    it('does not clear AES keys', () => {
      onSessionExpired()

      expect(mockedClearAllKeys).not.toHaveBeenCalled()
    })

    it('does not clear videos', async () => {
      onSessionExpired()

      await new Promise(r => setTimeout(r, 0))

      expect(mockedClearAllVideos).not.toHaveBeenCalled()
    })

    it('does not clear staging', async () => {
      onSessionExpired()

      await new Promise(r => setTimeout(r, 0))

      expect(mockedClearAllStaging).not.toHaveBeenCalled()
    })
  })

  describe('onSecurityClear', () => {
    it('clears all sessions', async () => {
      await onSecurityClear()

      expect(mockedClearNonce).toHaveBeenCalledWith()
    })

    it('clears all keys', async () => {
      await onSecurityClear()

      expect(mockedClearAllKeys).toHaveBeenCalled()
    })

    it('clears all videos', async () => {
      await onSecurityClear()

      expect(mockedClearAllVideos).toHaveBeenCalled()
    })

    it('clears all staging', async () => {
      await onSecurityClear()

      expect(mockedClearAllStaging).toHaveBeenCalled()
    })

    it('returns status for each operation', async () => {
      const result = await onSecurityClear()

      expect(result.sessionsCleared).toBe(true)
      expect(result.keysCleared).toBe(true)
      expect(result.videosCleared).toBe(true)
      expect(result.stagingCleared).toBe(true)
    })

    it('returns false for failed operations', async () => {
      mockedClearAllVideos.mockRejectedValueOnce(new Error('Video error'))

      const result = await onSecurityClear()

      expect(result.sessionsCleared).toBe(true)
      expect(result.keysCleared).toBe(true)
      expect(result.videosCleared).toBe(false)
      expect(result.stagingCleared).toBe(true)
    })

    it('continues even if some operations fail', async () => {
      mockedClearNonce.mockImplementation(() => {
        throw new Error('Auth error')
      })

      const result = await onSecurityClear()

      // Auth failed but others should still run
      expect(result.sessionsCleared).toBe(false)
      expect(result.keysCleared).toBe(true)
      expect(result.videosCleared).toBe(true)
      expect(result.stagingCleared).toBe(true)
    })

    it('handles all failures gracefully', async () => {
      mockedClearNonce.mockImplementation(() => {
        throw new Error('Auth error')
      })
      mockedClearAllKeys.mockImplementation(() => {
        throw new Error('Keys error')
      })
      mockedClearAllVideos.mockRejectedValueOnce(new Error('Videos error'))
      mockedClearAllStaging.mockRejectedValueOnce(new Error('Staging error'))

      const result = await onSecurityClear()

      expect(result.sessionsCleared).toBe(false)
      expect(result.keysCleared).toBe(false)
      expect(result.videosCleared).toBe(false)
      expect(result.stagingCleared).toBe(false)
    })
  })

  describe('configureCleanup', () => {
    it('sets clearVideosOnDisconnect option', () => {
      configureCleanup({ clearVideosOnDisconnect: true })

      const options = getCleanupOptions()
      expect(options.clearVideosOnDisconnect).toBe(true)
    })

    it('sets clearVideosOnAccountChange option', () => {
      configureCleanup({ clearVideosOnAccountChange: true })

      const options = getCleanupOptions()
      expect(options.clearVideosOnAccountChange).toBe(true)
    })

    it('merges with existing options', () => {
      configureCleanup({ clearVideosOnDisconnect: true })
      configureCleanup({ clearVideosOnAccountChange: true })

      const options = getCleanupOptions()
      expect(options.clearVideosOnDisconnect).toBe(true)
      expect(options.clearVideosOnAccountChange).toBe(true)
    })

    it('does not affect unspecified options', () => {
      configureCleanup({ clearVideosOnDisconnect: true })
      
      const before = getCleanupOptions()
      configureCleanup({}) // Empty update
      const after = getCleanupOptions()

      expect(after.clearVideosOnDisconnect).toBe(before.clearVideosOnDisconnect)
    })
  })

  describe('getCleanupOptions', () => {
    it('returns default options initially', () => {
      const options = getCleanupOptions()

      expect(options.clearVideosOnDisconnect).toBe(false)
      expect(options.clearVideosOnAccountChange).toBe(false)
    })

    it('returns read-only copy', () => {
      const options = getCleanupOptions()
      
      // Attempt to modify (TypeScript should prevent this, but runtime check)
      try {
        ;(options as any).clearVideosOnDisconnect = true
      } catch {
        // Expected to fail
      }

      // Original should be unchanged
      expect(getCleanupOptions().clearVideosOnDisconnect).toBe(false)
    })
  })

  describe('resetCleanupOptions', () => {
    it('resets to defaults', () => {
      configureCleanup({ clearVideosOnDisconnect: true })
      expect(getCleanupOptions().clearVideosOnDisconnect).toBe(true)

      resetCleanupOptions()

      expect(getCleanupOptions().clearVideosOnDisconnect).toBe(false)
    })

    it('resets all options', () => {
      configureCleanup({
        clearVideosOnDisconnect: true,
        clearVideosOnAccountChange: true,
      })

      resetCleanupOptions()

      const options = getCleanupOptions()
      expect(options.clearVideosOnDisconnect).toBe(false)
      expect(options.clearVideosOnAccountChange).toBe(false)
    })
  })

  describe('hasCachedAuthData', () => {
    it.each([[0, false], [1, true], [2, true]] as const)('checks %i cached keys', (count, expected) => {
      vi.mocked(getCachedKeyCount).mockReturnValue(count)
      expect(hasCachedAuthData()).toBe(expected)
    })
  })
})
