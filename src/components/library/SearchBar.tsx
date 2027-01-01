'use client'

/**
 * Search Bar Component
 * 
 * Provides a debounced search input with clear button.
 * Used for filtering videos by title and creator.
 * 
 * @module components/library/SearchBar
 */

import { useState, useEffect, useCallback, useRef } from 'react'
import { Search, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'

interface SearchBarProps {
  /** Current search value */
  value: string
  /** Callback when search value changes (debounced) */
  onChange: (value: string) => void
  /** Placeholder text */
  placeholder?: string
  /** Debounce delay in milliseconds */
  debounceMs?: number
}

/**
 * Search bar with debounced input and clear button.
 * 
 * Features:
 * - Debounced onChange callback (300ms default)
 * - Clear button when input has value
 * - Search icon
 * - Accessible input
 */
export function SearchBar({ 
  value, 
  onChange, 
  placeholder = 'Search videos…  ( / )',
  debounceMs = 300 
}: SearchBarProps) {
  const [inputValue, setInputValue] = useState(value)
  const inputRef = useRef<HTMLInputElement>(null)

  // '/' jumps here from anywhere (suite pattern), unless already typing
  // somewhere or holding a modifier key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target
      if (
        t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        t instanceof HTMLSelectElement ||
        (t instanceof HTMLElement && t.isContentEditable)
      ) {
        return
      }
      e.preventDefault()
      inputRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  
  // URL changes (including pagination) also recreate onChange. Never send the
  // current query back to the router: doing so resets the page to one.
  useEffect(() => {
    if (inputValue === value) return
    const timer = setTimeout(() => {
      onChange(inputValue)
    }, debounceMs)
    
    return () => clearTimeout(timer)
  }, [inputValue, value, onChange, debounceMs])
  
  // Sync with external value
  useEffect(() => {
    setInputValue(value)
  }, [value])
  
  const handleClear = useCallback(() => {
    setInputValue('')
    if (value) onChange('')
    inputRef.current?.focus()
  }, [onChange, value])
  
  return (
    <div className="relative">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
      <Input
        ref={inputRef}
        type="search"
        enterKeyHint="search"
        value={inputValue}
        onChange={(e) => setInputValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' && inputValue) {
            e.preventDefault()
            handleClear()
          } else if (e.key === 'Enter' && inputValue !== value) {
            e.preventDefault()
            onChange(inputValue)
          }
        }}
        placeholder={placeholder}
        className="pl-10 pr-12 w-full [&::-webkit-search-cancel-button]:hidden min-h-[44px] text-base-ios touch-manipulation"
        aria-label="Search videos"
        aria-keyshortcuts="/"
      />
      {inputValue && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute right-0 top-1/2 -translate-y-1/2 h-11 w-11 hover:bg-transparent touch-manipulation"
          onClick={handleClear}
          aria-label="Clear search"
        >
          <X className="w-4 h-4 text-muted-foreground" />
        </Button>
      )}
    </div>
  )
}
