'use client'

/**
 * Video Player Controls Component
 * 
 * Provides a complete video player UI with:
 * - Play/pause controls
 * - Seek/progress bar with buffered indication
 * - Volume control with mute toggle
 * - Fullscreen toggle
 * - Keyboard shortcuts
 * - Auto-hiding controls overlay
 * 
 * @module components/player/VideoPlayerControls
 */

import { useRef, useState, useEffect, useCallback } from 'react'
import { 
  Play, Pause, Volume2, VolumeX, Maximize, Minimize,
  SkipBack, SkipForward
} from 'lucide-react'

interface VideoPlayerControlsProps {
  src: string
  title: string
  poster?: string
  /** When set, playback position resumes from this key (paired with the
   * stored duration so progressive-stream partial files don't mis-seek). */
  resumeKey?: string
  /** Receives the mounted <video> element (null on unmount) so the
   * shared streaming player can restart decryption on unbuffered seeks. */
  onVideoElement?: (el: HTMLVideoElement | null) => void
}

export function VideoPlayerControls({ src, title, poster, resumeKey, onVideoElement }: VideoPlayerControlsProps) {
  const videoRef = useRef<HTMLVideoElement>(null)

  // Hand the element to the streaming player once mounted.
  useEffect(() => {
    onVideoElement?.(videoRef.current)
    return () => onVideoElement?.(null)
  }, [onVideoElement])
  const lastPosSaveRef = useRef(0)

  const savePosition = useCallback((force = false) => {
    if (!resumeKey) return
    const video = videoRef.current
    if (!video || !Number.isFinite(video.currentTime)) return
    const now = performance.now()
    if (!force && now - lastPosSaveRef.current < 5000) return
    lastPosSaveRef.current = now
    const key = `haven-dapp:watch-pos:v1:${resumeKey}`
    try {
      const dur = video.duration
      // Finished (or effectively finished) videos restart from the top next time.
      if (Number.isFinite(dur) && dur > 0 && video.currentTime >= dur * 0.95) {
        localStorage.removeItem(key)
      } else if (video.currentTime > 5) {
        localStorage.setItem(key, JSON.stringify({ position: video.currentTime, duration: Number.isFinite(dur) ? dur : 0 }))
      }
    } catch {
      // ignore unavailable storage
    }
  }, [resumeKey])

  // Flush the resume position when the tab/page goes away.
  useEffect(() => {
    const flush = () => savePosition(true)
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [savePosition])
  const containerRef = useRef<HTMLDivElement>(null)
  
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(1)
  const [isMuted, setIsMuted] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [showControls, setShowControls] = useState(true)
  const [buffered, setBuffered] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const lastTap = useRef<{ side: 'left' | 'right'; time: number } | null>(null)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const touchPointer = useRef(false)
  const previousVolume = useRef(1)
  const [showTapFeedback, setShowTapFeedback] = useState<'left' | 'right' | null>(null)
  
  // Control functions defined first so they can be used in effects
  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    
    if (!video.paused) {
      video.pause()
    } else {
      video.play().catch(err => {
        console.error('[VideoPlayerControls] Play failed:', err)
      })
    }
  }, [])
  
  const toggleMute = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    
    if (video.volume === 0) video.volume = previousVolume.current
    video.muted = !isMuted
    setVolume(video.volume)
    setIsMuted(video.muted)
  }, [isMuted])
  
  const toggleFullscreen = useCallback(async () => {
    const container = containerRef.current
    if (!container) return
    
    try {
      if (!isFullscreen) {
        await container.requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch (err) {
      console.error('[VideoPlayerControls] Fullscreen error:', err)
    }
  }, [isFullscreen])
  
  const seek = useCallback((seconds: number) => {
    const video = videoRef.current
    if (!video || !Number.isFinite(duration) || duration <= 0) return

    video.currentTime = Math.max(0, Math.min(video.currentTime + seconds, duration))
  }, [duration])
  
  const revealControls = useCallback(() => {
    clearTimeout(hideTimer.current)
    setShowControls(true)
    if (isPlaying && !isDragging) {
      hideTimer.current = setTimeout(() => setShowControls(false), 3000)
    }
  }, [isPlaying, isDragging])

  useEffect(() => {
    revealControls()
    return () => clearTimeout(hideTimer.current)
  }, [revealControls])

  useEffect(() => () => clearTimeout(feedbackTimer.current), [])

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const target = e.target
      if (target instanceof HTMLElement && target !== document.body) {
        if (!containerRef.current?.contains(target) || target.isContentEditable || target.closest('input, select, textarea')) return
        if (e.key === ' ' && target.closest('button')) return
      }
      if (![' ', 'k', 'm', 'f', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
      revealControls()
      if (e.repeat && !e.key.startsWith('Arrow')) {
        e.preventDefault()
        return
      }
      switch (e.key) {
        case ' ':
        case 'k':
          e.preventDefault()
          togglePlay()
          break
        case 'f':
          e.preventDefault()
          toggleFullscreen()
          break
        case 'm':
          e.preventDefault()
          toggleMute()
          break
        case 'ArrowLeft':
          e.preventDefault()
          seek(-10)
          break
        case 'ArrowRight':
          e.preventDefault()
          seek(10)
          break
        case 'ArrowUp':
        case 'ArrowDown': {
          e.preventDefault()
          const video = videoRef.current
          if (!video) break
          const nv = Math.min(1, Math.max(0, Math.round((video.volume + (e.key === 'ArrowUp' ? 0.1 : -0.1)) * 10) / 10))
          if (nv > 0) previousVolume.current = nv
          video.volume = nv
          video.muted = nv === 0
          setVolume(nv)
          setIsMuted(nv === 0)
          break
        }
      }
    }
    
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [revealControls, seek, toggleFullscreen, toggleMute, togglePlay])
  
  // Fullscreen change listener
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement)
    }
    
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange)
  }, [])
  
  const handleTimeUpdate = () => {
    const video = videoRef.current
    if (!video) return

    setCurrentTime(video.currentTime)
    savePosition()
    
    // Calculate buffered end time
    if (video.buffered.length > 0) {
      const bufferedEnd = video.buffered.end(video.buffered.length - 1)
      setBuffered(bufferedEnd)
    }
  }
  
  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value)
    const video = videoRef.current
    if (!video) return
    
    video.currentTime = time
    setCurrentTime(time)
  }
  
  // Keep mouse playback and touch gestures on the video itself. Controls
  // above the picture must never trigger a second gesture underneath.
  const handleTap = (e: React.PointerEvent<HTMLVideoElement>) => {
    if (e.pointerType !== 'touch' || !e.isPrimary) return
    const rect = e.currentTarget.getBoundingClientRect()
    const side = e.clientX - rect.left < rect.width / 2 ? 'left' : 'right'
    const last = lastTap.current
    if (last && last.side === side && e.timeStamp - last.time < 300) {
      lastTap.current = null
      seek(side === 'left' ? -10 : 10)
      setShowTapFeedback(side)
      clearTimeout(feedbackTimer.current)
      feedbackTimer.current = setTimeout(() => setShowTapFeedback(null), 500)
    } else {
      lastTap.current = { side, time: e.timeStamp }
    }
    revealControls()
  }

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newVolume = parseFloat(e.target.value)
    const video = videoRef.current
    if (!video) return
    
    if (newVolume > 0) previousVolume.current = newVolume
    video.muted = newVolume === 0
    video.volume = newVolume
    setVolume(newVolume)
    setIsMuted(newVolume === 0)
  }
  
  const formatTime = (seconds: number) => {
    if (!seconds || isNaN(seconds)) return '0:00'
    const mins = Math.floor(seconds / 60)
    const secs = Math.floor(seconds % 60)
    const hours = Math.floor(mins / 60)
    
    if (hours > 0) {
      return `${hours}:${(mins % 60).toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }
  
  return (
    <div 
      ref={containerRef}
      className="relative w-full h-full max-w-full max-h-full min-h-0 min-w-0 group"
      onPointerMove={revealControls}
      onFocus={revealControls}
      onPointerLeave={e => {
        if (e.pointerType === 'mouse' && isPlaying && !isDragging) setShowControls(false)
      }}
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        className="w-full h-full max-w-full max-h-full object-contain touch-manipulation"
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={() => {
          const video = videoRef.current
          if (video) {
            setDuration(video.duration)
            setVolume(video.volume)
            // Resume where this video left off — only when the stored duration
            // matches this file (progressive streams can start shorter).
            if (resumeKey && Number.isFinite(video.duration) && video.duration > 0) {
              try {
                const raw = localStorage.getItem(`haven-dapp:watch-pos:v1:${resumeKey}`)
                const saved = raw ? JSON.parse(raw) as { position?: unknown; duration?: unknown } : null
                const pos = saved && typeof saved.position === 'number' && Number.isFinite(saved.position) ? saved.position : 0
                const savedDur = saved && typeof saved.duration === 'number' && Number.isFinite(saved.duration) ? saved.duration : 0
                if (pos > 5 && pos < video.duration * 0.95 && Math.abs(savedDur - video.duration) <= 2) {
                  video.currentTime = pos
                  setCurrentTime(pos)
                }
              } catch {
                // ignore corrupt/unavailable storage
              }
            }
          }
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => { setIsPlaying(false); savePosition(true) }}
        onEnded={() => {
          if (resumeKey) {
            try { localStorage.removeItem(`haven-dapp:watch-pos:v1:${resumeKey}`) } catch { /* ignore */ }
          }
        }}
        onPointerDown={e => { touchPointer.current = e.pointerType === 'touch' }}
        onPointerUp={handleTap}
        onClick={e => {
          if (!touchPointer.current || e.detail === 0) togglePlay()
        }}
        playsInline
        controls={false}
      />
      
      {/* Double tap feedback indicators */}
      {showTapFeedback === 'left' && (
        <div className="absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none">
          <div className="bg-black/70 text-[oklch(0.968_0.005_90)] px-4 py-2 text-lg font-medium animate-pulse">
            « -10s
          </div>
        </div>
      )}
      {showTapFeedback === 'right' && (
        <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none">
          <div className="bg-black/70 text-[oklch(0.968_0.005_90)] px-4 py-2 text-lg font-medium animate-pulse">
            +10s »
          </div>
        </div>
      )}
      
      {/* Controls overlay */}
      <div 
        className={`absolute inset-0 pointer-events-none flex flex-col justify-end transition-opacity duration-300 has-[:focus-visible]:opacity-100 has-[:focus-visible]:[&>div]:pointer-events-auto ${
          showControls ? 'opacity-100' : 'opacity-0'
        }`}
        style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.85), transparent 130px)' }}
      >
        {/* Progress bar */}
        <div className={`px-4 py-3 ${showControls ? 'pointer-events-auto' : ''}`}>
          <div 
            className="relative h-1.5 cursor-pointer group/progress has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-white border border-[oklch(0.98_0.01_90/0.25)]"
          >
            {/* Buffered */}
            <div 
              className="absolute h-full bg-[oklch(0.98_0.01_90/0.22)]"
              style={{ width: duration > 0 ? `${(buffered / duration) * 100}%` : '0%' }}
            />
            {/* Played */}
            <div 
              className="absolute h-full bg-seal"
              style={{ width: duration > 0 ? `${(currentTime / duration) * 100}%` : '0%' }}
            />
            {/* Thumb - larger on mobile for easier touch */}
            <div 
              className={`
                absolute bg-seal transition-opacity
                w-4 h-4 sm:w-3 sm:h-3 -mt-1.5 sm:-mt-1
                ${isDragging ? 'opacity-100 scale-125' : 'opacity-80 sm:opacity-0 group-hover/progress:sm:opacity-100'}
              `}
              style={{ 
                left: duration > 0 ? `${(currentTime / duration) * 100}%` : '0%', 
                transform: 'translateX(-50%)' 
              }}
            />
            <input
              type="range"
              aria-label="Seek"
              aria-valuetext={`${formatTime(currentTime)} of ${formatTime(duration)}`}
              min={0}
              max={duration || 0}
              value={currentTime}
              onChange={handleSeek}
              onPointerDown={e => {
                e.currentTarget.setPointerCapture(e.pointerId)
                setIsDragging(true)
              }}
              onLostPointerCapture={() => setIsDragging(false)}
              onPointerUp={() => setIsDragging(false)}
              onPointerCancel={() => setIsDragging(false)}
              className="absolute top-1/2 -translate-y-1/2 w-full h-7 opacity-0 cursor-pointer touch-none"
            />
          </div>
        </div>
        
        {/* Control buttons */}
        <div className={`flex items-center justify-between px-2 sm:px-4 pb-2 sm:pb-4 ${showControls ? 'pointer-events-auto' : ''}`}>
          <div className="flex items-center gap-2">
            <button 
              onClick={togglePlay}
              className="p-3 sm:p-2 hover:bg-[oklch(0.98_0.01_90/0.12)] text-[oklch(0.968_0.005_90)] transition-colors touch-manipulation min-h-[44px] min-w-[44px] flex items-center justify-center"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              aria-keyshortcuts="k"
            >
              {isPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6" />}
            </button>
            
            <button 
              onClick={() => seek(-10)}
              className="p-3 sm:p-2 hover:bg-[oklch(0.98_0.01_90/0.12)] text-[oklch(0.968_0.005_90)] transition-colors touch-manipulation min-h-[44px] min-w-[44px] hidden sm:flex items-center justify-center"
              aria-label="Skip back 10 seconds"
              aria-keyshortcuts="ArrowLeft"
            >
              <SkipBack className="w-5 h-5" />
            </button>
            
            <button 
              onClick={() => seek(10)}
              className="p-3 sm:p-2 hover:bg-[oklch(0.98_0.01_90/0.12)] text-[oklch(0.968_0.005_90)] transition-colors touch-manipulation min-h-[44px] min-w-[44px] hidden sm:flex items-center justify-center"
              aria-label="Skip forward 10 seconds"
              aria-keyshortcuts="ArrowRight"
            >
              <SkipForward className="w-5 h-5" />
            </button>
            
            {/* Volume control */}
            <div className="flex items-center gap-2 group/volume">
              <button 
                onClick={toggleMute}
                className="p-3 sm:p-2 hover:bg-[oklch(0.98_0.01_90/0.12)] text-[oklch(0.968_0.005_90)] transition-colors touch-manipulation min-h-[44px] min-w-[44px] flex items-center justify-center"
                aria-label={isMuted ? 'Unmute' : 'Mute'}
                aria-keyshortcuts="m"
              >
                {isMuted || volume === 0 ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </button>
              
              <div className="hidden sm:flex w-0 overflow-hidden group-hover/volume:w-20 focus-within:w-20 items-center justify-center transition-[width] duration-200">
                <input
                  type="range"
                  aria-label="Volume"
                  aria-valuetext={isMuted ? 'Muted' : `${Math.round(volume * 100)} percent`}
                  min={0}
                  max={1}
                  step={0.1}
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChange}
                  className="w-16 shrink-0 h-7 focus-visible:outline-offset-[-2px] cursor-pointer accent-[var(--seal)]"
                />
              </div>
            </div>
            
            <span className="text-[oklch(0.968_0.005_90)] text-nano font-[family-name:var(--font-ledger)] tracking-[0.06em] tabular-nums ml-3">
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>
          
          <button 
            onClick={toggleFullscreen}
            className="p-3 sm:p-2 hover:bg-[oklch(0.98_0.01_90/0.12)] text-[oklch(0.968_0.005_90)] transition-colors touch-manipulation min-h-[44px] min-w-[44px] flex items-center justify-center"
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            aria-keyshortcuts="f"
          >
            {isFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
          </button>
        </div>
      </div>
      
      {/* Title overlay (shown briefly on play) */}
      {showControls && title && (
        <div className="pointer-events-none absolute top-0 left-0 right-0 p-4 bg-gradient-to-b from-black/60 to-transparent">
          <h2 className="text-[oklch(0.968_0.005_90)] text-small font-medium truncate tracking-[-0.014em]">{title}</h2>
        </div>
      )}
    </div>
  )
}
