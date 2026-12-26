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
      <label htmlFor={id} className="block text-sm font-semibold text-[#333333]">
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
          "min-h-11 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#333333] placeholder:text-[#707070] transition-colors",
          error
            ? "border-[#b91c1c] bg-[#fffafa]"
            : "border-[#b8b0be] hover:border-[#8e7d98]",
          "disabled:bg-[#f4eff6] disabled:text-[#595959]",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
        {...props}
      />
      {hint ? (
        <p id={hintId} className="text-xs leading-relaxed text-[#595959]">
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
      <label htmlFor={id} className="block text-sm font-semibold text-[#333333]">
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
          "w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#333333] placeholder:text-[#707070] transition-colors",
          error
            ? "border-[#b91c1c] bg-[#fffafa]"
            : "border-[#b8b0be] hover:border-[#8e7d98]",
          "disabled:bg-[#f4eff6] disabled:text-[#595959]",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
        {...props}
      />
      {hint ? (
        <p id={hintId} className="text-xs leading-relaxed text-[#595959]">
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
