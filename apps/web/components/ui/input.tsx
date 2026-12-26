import type { InputHTMLAttributes, TextareaHTMLAttributes } from "react"

export interface InputFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string
  label: string
  hint?: string
  error?: string
}

export function InputField({
  id,
  label,
  hint,
  error,
  className = "",
  required,
  ...props
}: InputFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-[#17314a]">
        {label}
        {required ? (
          <span className="ml-1 text-[#b91c1c]" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      <input
        id={id}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={[
          "min-h-11 w-full rounded-lg border bg-white px-3.5 py-2.5 text-sm text-[#17314a] placeholder:text-[#64748b] transition-colors",
          error
            ? "border-[#b91c1c] bg-[#fffafa]"
            : "border-[#b6c5d3] hover:border-[#7c95ac]",
          "disabled:bg-[#eef3f7] disabled:text-[#4a6075]",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
        {...props}
      />
      {hint ? (
        <p id={hintId} className="text-xs leading-relaxed text-[#4a6075]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-[#b91c1c]">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export interface TextareaFieldProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  id: string
  label: string
  hint?: string
  error?: string
}

export function TextareaField({
  id,
  label,
  hint,
  error,
  className = "",
  required,
  rows = 3,
  ...props
}: TextareaFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-[#17314a]">
        {label}
        {required ? (
          <span className="ml-1 text-[#b91c1c]" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      <textarea
        id={id}
        rows={rows}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={[
          "w-full rounded-lg border bg-white px-3.5 py-2.5 text-sm text-[#17314a] placeholder:text-[#64748b] transition-colors",
          error
            ? "border-[#b91c1c] bg-[#fffafa]"
            : "border-[#b6c5d3] hover:border-[#7c95ac]",
          "disabled:bg-[#eef3f7] disabled:text-[#4a6075]",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
        {...props}
      />
      {hint ? (
        <p id={hintId} className="text-xs leading-relaxed text-[#4a6075]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-[#b91c1c]">
          {error}
        </p>
      ) : null}
    </div>
  )
}
