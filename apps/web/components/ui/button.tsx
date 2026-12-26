import Link from "next/link"
import type { ButtonHTMLAttributes, ReactNode } from "react"
import { SpinnerIcon } from "./icons"

export type ButtonVariant = "primary" | "soft" | "secondary" | "outline" | "ghost" | "danger"
export type ButtonSize = "md" | "sm" | "lg"

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-[#9317a8] text-white border border-transparent hover:bg-[#7b128e] active:bg-[#630e73] disabled:bg-[#c896d1]",
  soft:
    "bg-[#f8d3ff] text-[#333333] border border-transparent hover:bg-[#f2beff] active:bg-[#eaa6fc] disabled:opacity-60",
  secondary:
    "bg-[#fdf4ff] text-[#7b128e] border border-[#d69be2] hover:bg-[#f8d3ff] active:bg-[#f2beff] disabled:opacity-60",
  outline:
    "bg-white text-[#9317a8] border border-[#9317a8] hover:bg-[#fdf4ff] active:bg-[#f8d3ff] disabled:opacity-60",
  ghost:
    "bg-transparent text-[#333333] border border-transparent hover:bg-[#f4eff6] active:bg-[#eadfed] disabled:opacity-60",
  danger:
    "bg-[#b91c1c] text-white border border-transparent hover:bg-[#991b1b] active:bg-[#7f1d1d] disabled:bg-[#dc9393]",
}

const sizeClasses: Record<ButtonSize, string> = {
  sm: "min-h-11 px-4 text-sm",
  md: "min-h-11 px-5 text-sm",
  lg: "min-h-12 px-6 text-sm sm:text-base",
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
    "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-colors",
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
