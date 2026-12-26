import type { ReactNode } from "react"
import { AlertCircleIcon } from "./icons"
import { Button } from "./button"

export function LoadingState({
  label = "Memuat data...",
  rows = 3,
}: {
  label?: string
  rows?: number
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="space-y-3 rounded-xl border border-[#d5dfe8] bg-white p-5"
    >
      <p className="text-sm font-medium text-[#4a6075]">{label}</p>
      <div className="space-y-2.5" aria-hidden="true">
        {Array.from({ length: rows }).map((_, index) => (
          <div
            key={index}
            className="h-12 animate-pulse rounded-lg bg-[#eef3f7]"
          />
        ))}
      </div>
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="rounded-xl border border-dashed border-[#b6c5d3] bg-white px-5 py-8 text-center">
      <h3 className="text-base font-semibold text-[#17314a]">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-[#4a6075]">
        {description}
      </p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  )
}

export function ErrorState({
  title = "Gagal memuat data",
  description,
  onRetry,
  retryLabel = "Coba lagi",
}: {
  title?: string
  description: string
  onRetry?: () => void
  retryLabel?: string
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-[#fecaca] bg-[#fef2f2] p-5 text-[#991b1b]"
    >
      <div className="flex items-start gap-3">
        <AlertCircleIcon className="mt-0.5 h-5 w-5 shrink-0" />
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold">{title}</h3>
          <p className="text-sm leading-relaxed">{description}</p>
          {onRetry ? (
            <div className="pt-2">
              <Button variant="outline" size="sm" onClick={onRetry}>
                {retryLabel}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
