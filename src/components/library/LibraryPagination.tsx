'use client'

/**
 * Numbered page navigation for the video library (1, 2, 3 …).
 *
 * @module components/library/LibraryPagination
 */

import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getVisiblePageTokens, type PageToken } from '@/lib/pagination'
import { cn } from '@/lib/utils'

export interface LibraryPaginationProps {
  currentPage: number
  totalPages: number
  onPageChange: (page: number) => void
  className?: string
}

export function LibraryPagination({
  currentPage,
  totalPages,
  onPageChange,
  className,
}: LibraryPaginationProps) {
  if (totalPages <= 1) {
    return null
  }

  const tokens = getVisiblePageTokens(currentPage, totalPages)

  return (
    <nav
      className={cn('@container flex items-center justify-center gap-2', className)}
      aria-label="Library pagination"
    >
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="size-11 shrink-0"
        onClick={() => onPageChange(currentPage - 1)}
        disabled={currentPage <= 1}
        aria-label="Previous page"
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>

      <form
        key={`${currentPage}-${totalPages}`}
        className="flex min-w-0 items-center gap-2 text-sm tabular-nums @lg:hidden"
        onSubmit={(event) => {
          event.preventDefault()
          const page = Number(new FormData(event.currentTarget).get('page'))
          if (Number.isInteger(page) && page >= 1 && page <= totalPages && page !== currentPage) {
            onPageChange(page)
          }
        }}
      >
        <input
          type="number"
          inputMode="numeric"
          enterKeyHint="go"
          name="page"
          aria-label={`Page number, 1 to ${totalPages}`}
          min={1}
          max={totalPages}
          required
          defaultValue={currentPage}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.currentTarget.value = String(currentPage)
              event.currentTarget.select()
            }
          }}
          className="h-11 w-16 min-w-0 appearance-none border border-input bg-transparent text-center text-base focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-inner-spin-button]:appearance-none"
        />
        <span className="whitespace-nowrap text-muted-foreground">of {totalPages}</span>
        <Button type="submit" variant="outline" className="size-11 shrink-0 px-0">Go</Button>
      </form>

      <PageNumberButtons
        tokens={tokens}
        currentPage={currentPage}
        onPageChange={onPageChange}
      />

      <Button
        type="button"
        variant="outline"
        size="icon"
        className="size-11 shrink-0"
        onClick={() => onPageChange(currentPage + 1)}
        disabled={currentPage >= totalPages}
        aria-label="Next page"
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
    </nav>
  )
}

function PageNumberButtons({
  tokens,
  currentPage,
  onPageChange,
}: {
  tokens: PageToken[]
  currentPage: number
  onPageChange: (page: number) => void
}) {
  return (
    <div className="hidden flex-wrap items-center justify-center gap-1 @lg:flex">
      {tokens.map((token, index) =>
        token === 'ellipsis' ? (
          <span
            key={`ellipsis-${index}`}
            className="px-2 text-sm text-muted-foreground select-none"
            aria-hidden
          >
            …
          </span>
        ) : (
          <Button
            key={token}
            type="button"
            variant={token === currentPage ? 'secondary' : 'outline'}
            size="sm"
            className="min-w-9 h-9 px-3"
            onClick={() => onPageChange(token)}
            aria-label={`Page ${token}`}
            aria-current={token === currentPage ? 'page' : undefined}
          >
            {token}
          </Button>
        )
      )}
    </div>
  )
}
