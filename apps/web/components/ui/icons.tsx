import type { SVGProps } from "react"

type IconProps = SVGProps<SVGSVGElement>

const baseProps: IconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
}

export function BrandMarkIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3" y="4" width="18" height="16" rx="4" />
      <path d="M8.5 15V9.5a1.5 1.5 0 0 1 3 0V12" />
      <path d="M11.5 12V8.8a1.5 1.5 0 0 1 3 0V12" />
      <path d="M14.5 11.2a1.3 1.3 0 0 1 2.5.4V14a3.5 3.5 0 0 1-3.5 3.5H11a2.5 2.5 0 0 1-2.5-2.5Z" />
    </svg>
  )
}

export function HomeIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5.5 9.5V20h13V9.5" />
      <path d="M9.5 20v-5.5h5V20" />
    </svg>
  )
}

export function VideoLiveIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3" y="6" width="13" height="12" rx="2.5" />
      <path d="m16 10 5-3v10l-5-3" />
    </svg>
  )
}

export function StudioFilmIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="m10 9.5 5 2.5-5 2.5v-5Z" />
      <path d="M7 5v14" />
    </svg>
  )
}

export function SettingsIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2.2M12 18.3v2.2M4.9 6.5l1.6 1.5M17.5 16l1.6 1.5M3.5 12h2.2M18.3 12h2.2M4.9 17.5l1.6-1.5M17.5 8l1.6-1.5" />
    </svg>
  )
}

export function CalendarIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M8 3.5v3M16 3.5v3M3.5 9.5h17" />
    </svg>
  )
}

export function UploadIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 15.5V5.5" />
      <path d="m8 9.5 4-4 4 4" />
      <path d="M4 16.5v1.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1.5" />
    </svg>
  )
}

export function AccessibilityIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="5.5" r="2" />
      <path d="M5 9.5h14" />
      <path d="M12 9.5V15l-3.5 5M12 15l3.5 5" />
    </svg>
  )
}

export function CaptionIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
      <path d="M7.5 11.5h4M13.5 11.5h3M7.5 14.5h2.5M12 14.5h4.5" />
    </svg>
  )
}

export function RepeatHandIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L19.5 9" />
      <path d="M19.5 4.5V9H15" />
      <path d="M19.5 12a7.5 7.5 0 0 1-12.8 5.3L4.5 15" />
      <path d="M4.5 19.5V15H9" />
    </svg>
  )
}

export function CheckCircleIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.2 2.4 2.4 4.8-5" />
    </svg>
  )
}

export function AlertCircleIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4.5" />
      <path d="M12 16h.01" />
    </svg>
  )
}

export function ClockIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v4.8l3 1.7" />
    </svg>
  )
}

export function CloseIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  )
}

export function MenuIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  )
}

export function SpinnerIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M12 3a9 9 0 1 0 9 9" />
    </svg>
  )
}

export function MicIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="9" y="3.5" width="6" height="10.5" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3M9 21h6" />
    </svg>
  )
}

export function MicOffIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M9 9.5v1.5a3 3 0 0 0 5.1 2.1" />
      <path d="M15 9.5V6.5a3 3 0 0 0-5.4-1.8" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 10.6 5" />
      <path d="M12 18v3M9 21h6M4 4l16 16" />
    </svg>
  )
}

export function CameraOffIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M10.5 6H13.5A2.5 2.5 0 0 1 16 8.5v2.3" />
      <path d="M16 10l5-3v10l-3.2-1.9" />
      <path d="M15.2 17.8A2.4 2.4 0 0 1 13.5 18h-8A2.5 2.5 0 0 1 3 15.5v-7c0-.7.3-1.4.8-1.8" />
      <path d="M4 4l16 16" />
    </svg>
  )
}

export function ScreenShareIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3" y="4.5" width="18" height="12.5" rx="2" />
      <path d="M8.5 20h7M12 17v3" />
      <path d="M12 13.5V8.5m0 0-2.5 2.5M12 8.5l2.5 2.5" />
    </svg>
  )
}

export function UsersIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <circle cx="16.5" cy="9.5" r="2.3" />
      <path d="M16.5 14a4.2 4.2 0 0 1 4 4.5" />
    </svg>
  )
}

export function ChatBubbleIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.5 6.5A2.5 2.5 0 0 1 7 4h10a2.5 2.5 0 0 1 2.5 2.5v7A2.5 2.5 0 0 1 17 16H10l-4.5 3.5V16A2.5 2.5 0 0 1 4.5 13.5v-7Z" />
      <path d="M8.5 9h7M8.5 12h4.5" />
    </svg>
  )
}

export function HandRaiseIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M8.5 12V5.5a1.25 1.25 0 0 1 2.5 0V11" />
      <path d="M11 11V4.5a1.25 1.25 0 0 1 2.5 0V11" />
      <path d="M13.5 11V5.8a1.25 1.25 0 0 1 2.5 0V13a5.5 5.5 0 0 1-5.5 5.5h-.8A4.2 4.2 0 0 1 5.5 14.3v-3.5a1.25 1.25 0 0 1 2.5 0V12" />
    </svg>
  )
}

export function PhoneOffIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.5 14.5c2.2-2.2 5-3.3 7.5-3.3s5.3 1.1 7.5 3.3l-1.9 2.4a1.5 1.5 0 0 1-1.9.3l-1.9-1.1a1.4 1.4 0 0 1-.7-1.2v-1c-.7-.1-1.5-.1-2.2 0v1a1.4 1.4 0 0 1-.7 1.2l-1.9 1.1a1.5 1.5 0 0 1-1.9-.3l-1.9-2.4Z" />
    </svg>
  )
}

export function CopyIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" />
    </svg>
  )
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9" />
      <path d="M19.5 4.5V9H15" />
    </svg>
  )
}

export function MaximizeIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4.5 9.5V5a.5.5 0 0 1 .5-.5h4.5M19.5 9.5V5a.5.5 0 0 0-.5-.5h-4.5M4.5 14.5V19a.5.5 0 0 0 .5.5h4.5M19.5 14.5V19a.5.5 0 0 1-.5.5h-4.5" />
    </svg>
  )
}

export function VolumeOnIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M11 5.5 6.5 9H3.5v6h3L11 18.5v-13Z" />
      <path d="M15 9.2a4 4 0 0 1 0 5.6" />
      <path d="M17.8 6.8a7.5 7.5 0 0 1 0 10.4" />
    </svg>
  )
}

export function VolumeOffIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M11 5.5 6.5 9H3.5v6h3L11 18.5v-13Z" />
      <path d="m15.5 9.5 5 5M20.5 9.5l-5 5" />
    </svg>
  )
}
