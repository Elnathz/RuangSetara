import Link from "next/link"
import type { ButtonHTMLAttributes, ReactNode } from "react"
import { SpinnerIcon } from "./icons"

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger"
export type ButtonSize = "md" | "sm" | "lg"

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-[#0f766e] text-white border border-transparent hover:bg-[#115e59] active:bg-[#134e4a] disabled:bg-[#7fb3ae]",
  secondary:
    "bg-[#e6f6f3] text-[#115e59] border border-[#99d8cf] hover:bg-[#d5f0eb] active:bg-[#c2e8e1] disabled:opacity-60",
  outline:
    "bg-white text-[#17314a] border border-[#b6c5d3] hover:bg-[#eef3f7] active:bg-[#e2eaf1] disabled:opacity-60",
  ghost:
    "bg-transparent text-[#17314a] border border-transparent hover:bg-[#eef3f7] active:bg-[#e2eaf1] disabled:opacity-60",
  danger:
    "bg-[#b91c1c] text-white border border-transparent hover:bg-[#991b1b] active:bg-[#7f1d1d] disabled:bg-[#dc9393]",
}

const sizeClasses: Record<ButtonSize, string> = {
  sm: "min-h-11 px-3.5 text-sm",
  md: "min-h-11 px-4.5 text-sm",
  lg: "min-h-12 px-5.5 text-base",
}

export function getButtonClasses({
  variant = "primary",
  size = "md",
  fullWidth = false,
  className = "",
}: {
  variant?: ButtonVariant
  size?: ButtonSize
  fullWidth?: boolean
  className?: string
}) {
  return [
    "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors",
    variantClasses[variant],
    sizeClasses[size],
    fullWidth ? "w-full" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ")
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  loadingLabel?: string
  fullWidth?: boolean
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  loadingLabel,
  fullWidth = false,
  disabled,
  className = "",
  type = "button",
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={getButtonClasses({ variant, size, fullWidth, className })}
      {...props}
    >
      {loading ? (
        <>
          <SpinnerIcon className="h-4 w-4 animate-spin" />
          <span>{loadingLabel ?? children}</span>
        </>
      ) : (
        children
      )}
    </button>
  )
}

export interface ButtonLinkProps {
  href: string
  variant?: ButtonVariant
  size?: ButtonSize
  fullWidth?: boolean
  className?: string
  children: ReactNode
}

export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  fullWidth = false,
  className = "",
  children,
}: ButtonLinkProps) {
  return (
    <Link
      href={href}
      className={getButtonClasses({ variant, size, fullWidth, className })}
    >
      {children}
    </Link>
  )
}
