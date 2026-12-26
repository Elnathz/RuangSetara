import type { ReactNode } from "react"
import { AlertCircleIcon, CheckCircleIcon, ClockIcon, SpinnerIcon } from "./icons"

export type StatusTone = "ready" | "active" | "waiting" | "processing" | "warning" | "error" | "neutral"

const toneClasses: Record<StatusTone, string> = {
  ready: "bg-[#e6f6f3] text-[#115e59] border-[#99d8cf]",
  active: "bg-[#e6f6f3] text-[#115e59] border-[#5ec2b5]",
  waiting: "bg-[#eef3f7] text-[#334155] border-[#cbd5e1]",
  processing: "bg-[#eff6ff] text-[#1d4ed8] border-[#bfdbfe]",
  warning: "bg-[#fffbeb] text-[#92400e] border-[#fde68a]",
  error: "bg-[#fef2f2] text-[#b91c1c] border-[#fecaca]",
  neutral: "bg-[#f1f5f9] text-[#334155] border-[#cbd5e1]",
}

function getToneIcon(tone: StatusTone): ReactNode {
  switch (tone) {
    case "ready":
    case "active":
      return <CheckCircleIcon className="h-3.5 w-3.5 shrink-0" />
    case "processing":
      return <SpinnerIcon className="h-3.5 w-3.5 shrink-0 animate-spin" />
    case "warning":
    case "error":
      return <AlertCircleIcon className="h-3.5 w-3.5 shrink-0" />
    case "waiting":
    case "neutral":
    default:
      return <ClockIcon className="h-3.5 w-3.5 shrink-0" />
  }
}

export interface StatusBadgeProps {
  tone: StatusTone
  label: string
  className?: string
}

export function StatusBadge({ tone, label, className = "" }: StatusBadgeProps) {
  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold leading-none",
        toneClasses[tone],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {getToneIcon(tone)}
      <span>{label}</span>
    </span>
  )
}
