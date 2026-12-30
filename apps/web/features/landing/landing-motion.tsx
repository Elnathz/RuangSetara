"use client"

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react"

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return true
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

export interface ParallaxLayerProps {
  speed?: number
  maxOffset?: number
  className?: string
  children: ReactNode
}

/**
 * Smooth GPU-accelerated scroll parallax layer.
 * Automatically becomes static under prefers-reduced-motion.
 */
export function ParallaxLayer({
  speed = 0.14,
  maxOffset = 72,
  className = "",
  children,
}: ParallaxLayerProps) {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (prefersReducedMotion()) return
    const el = ref.current
    if (!el) return

    let rafId: number | null = null

    const update = () => {
      rafId = null
      const rect = el.getBoundingClientRect()
      const viewportCenter = window.innerHeight * 0.5
      const elementCenter = rect.top + rect.height * 0.5
      const delta = (elementCenter - viewportCenter) * speed
      const clamped = Math.max(-maxOffset, Math.min(maxOffset, delta))
      el.style.transform = `translate3d(0, ${clamped.toFixed(1)}px, 0)`
    }

    const onScroll = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(update)
      }
    }

    update()
    window.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", onScroll, { passive: true })
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      window.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", onScroll)
      el.style.transform = ""
    }
  }, [speed, maxOffset])

  return (
    <div ref={ref} className={`will-change-transform ${className}`.trim()}>
      {children}
    </div>
  )
}

export interface PointerTiltCardProps {
  maxTiltDeg?: number
  className?: string
  children: ReactNode
}

/**
 * Interactive pointer-follow 3D tilt wrapper for featured visuals.
 * Falls back cleanly to static on touch devices and prefers-reduced-motion.
 */
export function PointerTiltCard({
  maxTiltDeg = 3.2,
  className = "",
  children,
}: PointerTiltCardProps) {
  const [transform, setTransform] = useState<string>("")

  const handleMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    if (prefersReducedMotion()) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return
    const relX = (event.clientX - rect.left) / rect.width - 0.5
    const relY = (event.clientY - rect.top) / rect.height - 0.5
    const rotateY = (relX * maxTiltDeg * 2).toFixed(2)
    const rotateX = (-relY * maxTiltDeg * 2).toFixed(2)
    setTransform(
      `perspective(900px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) translate3d(0, -3px, 0)`
    )
  }

  const handleMouseLeave = () => {
    setTransform("")
  }

  return (
    <div
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={transform ? ({ transform } as CSSProperties) : undefined}
      className={`transition-transform duration-300 ease-out will-change-transform ${className}`.trim()}
    >
      {children}
    </div>
  )
}

export interface RevealOnScrollProps {
  delayMs?: number
  className?: string
  children: ReactNode
}

/**
 * Progressive scroll-triggered reveal. Visible immediately if above the fold
 * or under prefers-reduced-motion.
 */
export function RevealOnScroll({
  delayMs = 0,
  className = "",
  children,
}: RevealOnScrollProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    if (prefersReducedMotion()) {
      return
    }
    const el = ref.current
    if (!el || typeof IntersectionObserver === "undefined") {
      return
    }

    const rect = el.getBoundingClientRect()
    if (rect.top < window.innerHeight * 1.05) {
      return
    }

    let revealed = false
    let frameId: number | null = null

    const revealNow = () => {
      if (revealed) return
      revealed = true
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId)
        frameId = null
      }
      setVisible(true)
      observer.disconnect()
      window.removeEventListener("hashchange", revealNow)
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            revealNow()
            break
          }
        }
      },
      { threshold: 0.01, rootMargin: "0px 0px 120px 0px" }
    )

    // Defer hiding off-screen sections cleanly while preventing race when observer reveals first
    frameId = window.requestAnimationFrame(() => {
      frameId = null
      if (!revealed) {
        setVisible(false)
      }
    })

    window.addEventListener("hashchange", revealNow)
    observer.observe(el)
    return () => {
      revealed = true
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId)
      }
      window.removeEventListener("hashchange", revealNow)
      observer.disconnect()
    }
  }, [])

  return (
    <div
      ref={ref}
      style={
        delayMs > 0
          ? ({ transitionDelay: `${delayMs}ms` } as CSSProperties)
          : undefined
      }
      className={[
        "transition-all duration-300 ease-out will-change-transform",
        visible ? "translate-y-0 opacity-100" : "translate-y-3 opacity-0",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </div>
  )
}
