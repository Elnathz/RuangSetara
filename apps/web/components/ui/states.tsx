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
      className="space-y-3 rounded-2xl border border-[#d8d0dc] bg-white p-5"
    >
      <p className="text-sm font-medium text-[#595959]">{label}</p>
      <div className="space-y-2.5" aria-hidden="true">
        {Array.from({ length: rows }).map((_, index) => (
          <div
            key={index}
            className="h-12 animate-pulse rounded-xl bg-[#f4eff6]"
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
    <div className="rounded-2xl border border-dashed border-[#c7c7c7] bg-white px-5 py-8 text-center">
      <h3 className="font-display text-lg font-semibold text-[#333333]">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-[#595959]">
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
      className="rounded-2xl border border-[#fecaca] bg-[#fef2f2] p-5 text-[#991b1b]"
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
