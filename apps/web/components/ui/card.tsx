import type { HTMLAttributes, ReactNode } from "react"

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode
  tone?: "default" | "tinted" | "lavender" | "muted"
  padding?: "none" | "sm" | "md" | "lg"
  radius?: "default" | "large"
}

const toneClasses: Record<NonNullable<CardProps["tone"]>, string> = {
  default: "bg-white border border-[#d8d0dc]",
  tinted: "bg-[#fdf4ff] border border-[#e6b9f0]",
  lavender: "bg-[#f8d3ff] border border-transparent text-[#333333]",
  muted: "bg-[#f4eff6] border border-[#d8d0dc]",
}

const paddingClasses: Record<NonNullable<CardProps["padding"]>, string> = {
  none: "",
  sm: "p-4 sm:p-5",
  md: "p-5 sm:p-6",
  lg: "p-6 sm:p-8",
}

const radiusClasses: Record<NonNullable<CardProps["radius"]>, string> = {
  default: "rounded-2xl",
  large: "rounded-3xl sm:rounded-[36px]",
}

export function Card({
  children,
  tone = "default",
  padding = "md",
  radius = "default",
  className = "",
  ...props
}: CardProps) {
  return (
    <div
      className={[
        radiusClasses[radius],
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
