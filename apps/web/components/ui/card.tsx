import type { HTMLAttributes, ReactNode } from "react"

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode
  tone?: "default" | "tinted" | "muted"
  padding?: "none" | "sm" | "md" | "lg"
}

const toneClasses: Record<NonNullable<CardProps["tone"]>, string> = {
  default: "bg-white border border-[#d5dfe8]",
  tinted: "bg-[#f0faf8] border border-[#99d8cf]",
  muted: "bg-[#eef3f7] border border-[#d5dfe8]",
}

const paddingClasses: Record<NonNullable<CardProps["padding"]>, string> = {
  none: "",
  sm: "p-4",
  md: "p-5 sm:p-6",
  lg: "p-6 sm:p-8",
}

export function Card({
  children,
  tone = "default",
  padding = "md",
  className = "",
  ...props
}: CardProps) {
  return (
    <div
      className={[
        "rounded-xl",
        toneClasses[tone],
        paddingClasses[padding],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props}
    >
      {children}
    </div>
  )
}
