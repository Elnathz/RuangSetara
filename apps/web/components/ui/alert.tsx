import type { ReactNode } from "react"
import { AlertCircleIcon, CheckCircleIcon } from "./icons"

export type AlertTone = "info" | "warning" | "error" | "success"

const toneClasses: Record<AlertTone, string> = {
  info: "border-[#bfdbfe] bg-[#eff6ff] text-[#1e3a8a]",
  warning: "border-[#fde68a] bg-[#fffbeb] text-[#78350f]",
  error: "border-[#fecaca] bg-[#fef2f2] text-[#991b1b]",
  success: "border-[#99d8cf] bg-[#e6f6f3] text-[#115e59]",
}

export interface AlertProps {
  tone: AlertTone
  title: string
  description?: string
  action?: ReactNode
  className?: string
}

export function Alert({
  tone,
  title,
  description,
  action,
  className = "",
}: AlertProps) {
  const isError = tone === "error"
  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      className={[
        "flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-start sm:justify-between",
        toneClasses[tone],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex items-start gap-3">
        {tone === "success" ? (
          <CheckCircleIcon className="mt-0.5 h-5 w-5 shrink-0" />
        ) : (
          <AlertCircleIcon className="mt-0.5 h-5 w-5 shrink-0" />
        )}
        <div className="space-y-1">
          <p className="text-sm font-semibold">{title}</p>
          {description ? (
            <p className="text-sm leading-relaxed opacity-90">{description}</p>
          ) : null}
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}
