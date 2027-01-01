"use client";

/**
 * Video Grid Component
 * 
 * Main video library component with grid/list view, search, filters,
 * loading states, and cache status indicators. Uses lazy loading for 
 * video cards to optimize initial page load performance.
 * 
 * @module components/library/VideoGrid
 */

import { Suspense, lazy, useMemo, useCallback, useRef, useEffect } from "react";
import {
  LIBRARY_PAGE_SIZE,
  clampPage,
  getPageCount,
  getPageItemRange,
  slicePage,
} from "@/lib/pagination";
import { LibraryPagination } from "./LibraryPagination";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useVideoResults } from "@/hooks/useVideoSearch";
import { useCacheStatus } from "@/hooks/useCacheStatus";
import { useLibraryQueryState } from "@/hooks/useLibraryQueryState";
import { VideoListItem } from "./VideoListItem";
import { SearchBar } from "./SearchBar";
import { FilterControls } from "./FilterControls";
import { ViewToggle } from "./ViewToggle";
import { Skeleton } from "@/components/ui/skeleton";
import { SelectableVideoCard } from "./SelectableVideoCard";
import { MultiSelectToolbar } from "./MultiSelectToolbar";
import { useMultiSelect } from "@/hooks/useMultiSelect";
import { useDownloadQueue } from "@/hooks/useDownloadQueue";
import { Cloud } from "lucide-react";
import type { ViewMode } from "@/types";

// Lazy load VideoCard for better initial load performance
const VideoCard = lazy(() =>
  import("./VideoCard").then((mod) => ({ default: mod.VideoCard }))
);

// Audio releases render their own card (record plate + audio badge).
const AudioCard = lazy(() =>
  import("./AudioCard").then((mod) => ({ default: mod.AudioCard }))
);

/**
 * Format bytes to human-readable string
 */
function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

/**
 * Video card skeleton for loading state.
 */
function VideoCardSkeleton() {
  return (
    <div className="space-y-2">
      <Skeleton className="aspect-video border border-line" />
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-3 w-1/2" />
    </div>
  );
}

/**
 * Main video grid component with search, filters, view toggle, and cache status.
 * 
 * Features:
 * - Responsive grid and list layouts
 * - Debounced search
 * - Filter by encrypted status and AI data
 * - View mode toggle (grid/list)
 * - Loading skeletons
 * - Empty state
 * - Lazy loaded video cards for performance
 * - Cache status badges for encrypted videos
 * - Cache stats in header
 * - Multi-select batch download with queue panel
 */
export function VideoGrid() {
  const {
    searchQuery,
    filters,
    viewMode,
    page,
    sortBy,
    sortOrder,
    setSearchQuery,
    setFilters,
    setViewMode,
    setPage,
    clearSearchAndFilters,
  } = useLibraryQueryState()

  const router = useRouter();

  // Multi-select hook
  const {
    isSelectMode,
    toggleSelectMode,
    toggleSelection,
    isSelected,
    getSelectionOrder,
    selectedVideos,
    selectedCount,
    clearSelection,
    isMaxReached,
  } = useMultiSelect();

  // Download queue hook
  const {
    enqueue,
    dequeue,
    clear: clearQueue,
    cancel: cancelQueue,
    queue,
    isProcessing,
    currentItem,
    completedCount,
    totalCount: queueTotalCount,
  } = useDownloadQueue();

  const handleVideoClick = useCallback(
    (video: { id: string }) => {
      router.push(`/watch?v=${encodeURIComponent(video.id)}`);
    },
    [router]
  );

  const handleDownloadAll = useCallback(() => {
    if (selectedVideos.length === 0) return;
    enqueue(selectedVideos);
    clearSelection();
    toggleSelectMode();
  }, [selectedVideos, enqueue, clearSelection, toggleSelectMode]);

  const {
    videos,
    totalCount,
    filteredCount,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useVideoResults({
    query: searchQuery,
    filters,
    sortBy,
    sortOrder,
  });

  const totalPages = useMemo(
    () => getPageCount(filteredCount, LIBRARY_PAGE_SIZE),
    [filteredCount]
  );

  const currentPage = useMemo(
    () => clampPage(page, totalPages),
    [page, totalPages]
  );

  const paginatedVideos = useMemo(
    () => slicePage(videos, currentPage, LIBRARY_PAGE_SIZE),
    [videos, currentPage]
  );

  const pageRange = useMemo(
    () => getPageItemRange(filteredCount, currentPage, LIBRARY_PAGE_SIZE),
    [filteredCount, currentPage]
  );

  const hasQuery = Boolean(searchQuery.trim())
  const hasFilters = Boolean(filters.encrypted || filters.hasAiData)
  const resultSummary = useRef<HTMLDivElement>(null)
  const requestedPage = useRef<number | null>(null)
  useEffect(() => {
    if (requestedPage.current !== currentPage) return
    requestedPage.current = null
    resultSummary.current?.focus({ preventScroll: true })
    resultSummary.current?.scrollIntoView({ block: "start" })
  }, [currentPage])

  // Encrypted IDs for cache status (filtered set; badges only shown on current page)
  const encryptedVideoIds = useMemo(() => {
    return videos.filter((v) => v.isEncrypted).map((v) => v.id);
  }, [videos]);

  // Check cache status for encrypted videos
  const { cacheStatus, cachedCount, totalCacheSize, isLoading: isCacheLoading } = useCacheStatus(encryptedVideoIds);

  // Keep the last successful collection usable when a background refresh fails.
  const retry = (
    <Button type="button" variant="outline" className="min-h-11 shrink-0"
      disabled={isFetching} onClick={() => void refetch()}>
      {isFetching ? "Retrying…" : "Try again"}
    </Button>
  );

  // Handle loading state
  if (isLoading && !totalCount) {
    return (
      <div className="space-y-4">
        <span role="status" className="sr-only">Loading your library…</span>
        <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
          <div className="flex-1 w-full sm:w-auto">
            <div className="h-10 bg-line animate-pulse" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-10 w-10 bg-line animate-pulse" />
            <div className="h-10 w-24 bg-line animate-pulse" />
          </div>
        </div>
        <VideoGridSkeleton viewMode={viewMode} />
      </div>
    );
  }

  // Handle error state
  if (isError && !totalCount) {
    return (
      <div className="text-center py-20">
        <div className="w-16 h-16 mx-auto mb-4 bg-destructive/10 flex items-center justify-center">
          <ErrorIcon className="w-8 h-8 text-destructive" />
        </div>
        <h2 role="alert" className="text-lg font-semibold mb-2">Couldn’t load your library</h2>
        <p className="text-muted-foreground max-w-sm mx-auto mb-4">
          Check your connection and try again.
        </p>
        {retry}
      </div>
    );
  }

  // Handle empty state (no videos at all)
  if (totalCount === 0) {
    return <EmptyState />;
  }

  return (
    <div className="space-y-4">
      {/* Controls */}
      <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 items-stretch sm:items-center justify-between">
        <div className="flex-1 w-full sm:w-auto">
          <SearchBar
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search videos…  ( / )"
          />
        </div>
        <div className="flex items-center gap-2 justify-end flex-wrap">
          <MultiSelectToolbar
            isSelectMode={isSelectMode}
            onToggleSelectMode={toggleSelectMode}
            selectedCount={selectedCount}
            isMaxReached={isMaxReached}
            onDownloadAll={handleDownloadAll}
            onClearSelection={clearSelection}
            isProcessing={isProcessing}
          />
          <FilterControls filters={filters} onChange={setFilters} />
          <ViewToggle mode={viewMode} onChange={setViewMode} />
        </div>
      </div>

      {isError && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
          <p role="status" className="text-sm text-fg">
            {isFetching ? "Refreshing your library…" : "Couldn’t refresh. Showing your last saved results."}
          </p>
          {retry}
        </div>
      )}

      {/* Results count and cache stats */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
        <div ref={resultSummary} tabIndex={-1} role="status" className="scroll-mt-20 text-sm text-muted-foreground">
          {filteredCount === 0 ? (
            "No videos"
          ) : filteredCount === totalCount ? (
            <>
              Showing {pageRange.start}–{pageRange.end} of {totalCount} video
              {totalCount !== 1 ? "s" : ""}
            </>
          ) : (
            <>
              Showing {pageRange.start}–{pageRange.end} of {filteredCount} (
              {totalCount} total)
            </>
          )}
        </div>
        
        {/* Cache stats - show when videos are cached */}
        {!isCacheLoading && cachedCount > 0 && (
          <div className="text-sm text-green-600 dark:text-green-400 flex items-center gap-1.5">
            <Cloud className="w-3.5 h-3.5" />
            <span>
              {cachedCount} video{cachedCount !== 1 ? "s" : ""} cached for instant playback
              {totalCacheSize > 0 && ` • ${formatBytes(totalCacheSize)}`}
            </span>
          </div>
        )}
      </div>

      {/* Grid/List */}
      {viewMode === "grid" ? (
        <Suspense
          fallback={
            <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
              {Array.from({ length: LIBRARY_PAGE_SIZE }).map((_, i) => (
                <VideoCardSkeleton key={i} />
              ))}
            </div>
          }
        >
          <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
            {paginatedVideos.map((video) => {
              const queueItem = queue.find((q) => q.video.id === video.id)
              if (video.mediaKind === 'audio') {
                return (
                  <AudioCard
                    key={video.id}
                    video={video}
                    onClick={handleVideoClick}
                    isCached={cacheStatus.get(video.id) ?? false}
                  />
                )
              }
              return (
                <SelectableVideoCard
                  key={video.id}
                  video={video}
                  isSelectMode={isSelectMode}
                  isSelected={isSelected(video.id)}
                  selectionOrder={getSelectionOrder(video.id)}
                  isMaxReached={isMaxReached}
                  onToggleSelection={toggleSelection}
                  onClick={handleVideoClick}
                  isCached={cacheStatus.get(video.id) ?? false}
                  queueStatus={queueItem?.status}
                  queueProgress={queueItem?.progress}
                />
              )
            })}
          </div>
        </Suspense>
      ) : (
        <div className="space-y-2">
          {paginatedVideos.map((video) => (
            <VideoListItem 
              key={video.id} 
              video={video} 
              isCached={cacheStatus.get(video.id) ?? false}
            />
          ))}
        </div>
      )}

      {totalPages > 1 && filteredCount > 0 && (
        <LibraryPagination
          currentPage={currentPage}
          totalPages={totalPages}
          onPageChange={(next) => {
            if (next === currentPage) return
            requestedPage.current = next
            setPage(next)
          }}
        />
      )}

      {/* Empty search results */}
      {filteredCount === 0 && totalCount > 0 && (
        <div className="text-center py-12">
          <div className="mx-auto mb-3 w-12 h-12 flex items-center justify-center border border-line-strong text-fg-4">
            <SearchIcon className="w-6 h-6 text-muted-foreground" />
          </div>
          <h3 className="text-base font-medium mb-1">
            {hasQuery ? 'No videos match your search' : 'No videos match these filters'}
          </h3>
          <p className="text-sm text-muted-foreground">
            {hasFilters && hasQuery
              ? 'Keep your search and try it without filters.'
              : hasFilters ? 'Remove filters to see the full library.' : 'Try fewer words or a different creator.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {hasQuery && hasFilters && (
              <Button type="button" variant="outline" className="min-h-11" onClick={() => {
                resultSummary.current?.focus()
                setFilters({})
              }}>
                Remove filters
              </Button>
            )}
            <Button type="button" variant="outline" className="min-h-11" onClick={() => {
              resultSummary.current?.focus()
              clearSearchAndFilters()
            }}>
              {hasQuery && hasFilters ? 'Clear search and filters' : hasFilters ? 'Clear filters' : 'Clear search'}
            </Button>
          </div>
        </div>
      )}

    </div>
  );
}

/**
 * Skeleton loader for video grid.
 */
function VideoGridSkeleton({ viewMode }: { viewMode: ViewMode }) {
  if (viewMode === "grid") {
    return (
      <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="aspect-video border border-line" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {Array.from({ length: 5 }).map((_, i) => (
        <div key={i} className="flex gap-4 p-4 border ">
          <Skeleton className="w-40 h-24 flex-shrink-0 border border-line" />
          <div className="flex-1 space-y-2 py-2">
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-4 w-1/4" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Empty state when no videos exist.
 */
function EmptyState() {
  return (
    <div className="text-center py-20">
      <div className="mx-auto mb-4 w-16 h-16 flex items-center justify-center border border-line-strong text-fg-4">
        <VideoIcon className="w-8 h-8 text-muted-foreground" />
      </div>
      <h3 className="text-lg font-semibold mb-2">Your library is empty</h3>
      <p className="text-muted-foreground max-w-sm mx-auto">
        This library holds everything your wallet can open: videos you upload, and
        community content unlocked by tokens or NFTs you hold. You don&apos;t hold any
        gating tokens yet, and you haven&apos;t uploaded anything.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link href="/community" className="action action-sealed py-2">
          Find a community
        </Link>
        <Link href="/publish" className="action action-keyline py-2">
          Publish your first video
        </Link>
      </div>
    </div>
  );
}

/**
 * Video icon for empty state.
 */
function VideoIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className={className}
    >
      <path d="m22 8-6 4 6 4V8Z" />
      <rect width="14" height="12" x="2" y="6" rx="2" ry="2" />
    </svg>
  );
}

/**
 * Search icon for empty search results.
 */
function SearchIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className={className}
    >
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

/**
 * Error icon for error state.
 */
function ErrorIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className={className}
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" x2="12" y1="8" y2="12" />
      <line x1="12" x2="12.01" y1="16" y2="16" />
    </svg>
  );
}
