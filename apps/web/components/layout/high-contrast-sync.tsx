"use client"

import { useEffect, useSyncExternalStore } from "react"
import {
  getHighContrastSnapshot,
  getServerHighContrastSnapshot,
  subscribeHighContrast,
} from "@/features/auth/accessibility-preferences"

export function HighContrastSync() {
  const highContrast = useSyncExternalStore(
    subscribeHighContrast,
    getHighContrastSnapshot,
    getServerHighContrastSnapshot
  )

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.highContrast = highContrast
        ? "true"
        : "false"
    }
  }, [highContrast])

  return null
}
