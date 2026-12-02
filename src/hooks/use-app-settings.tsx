"use client"

import { useState, useEffect } from "react"
import { IPAD_DELAY_EVENT } from "../lib/ipadConfig"

export type RendererType = "webgl" | "webgpu"
export type RenderMethodType = "sync" | "async"
export type LoadMethodType = "sync" | "async" | "worker"
export type TargetFramerateType = "auto" | "30" | "60" | "120" | "144" | "165" | "240" | "unlimited"
export type RenderScaleType = "0.75" | "1" | "1.5" | "native"
export type AntialiasModeType = "auto" | "on" | "off"
export type InputMethodType = "sync" | "worker"
export type TrailSampleModeType = "fixed" | "bpm"

interface AppSettings {
  renderer: RendererType
  renderMethod: RenderMethodType
  showTrail: boolean
  trailSampleMode: TrailSampleModeType
  targetFramerate: TargetFramerateType
  renderScale: RenderScaleType
  antialias: AntialiasModeType
  loadMethod: LoadMethodType
  inputMethod: InputMethodType
  hitsoundEnabled: boolean
  showStats: boolean
  useOGGCompression: boolean
  disableTrackTexture: boolean
  musicDelayMs: number
  showHitErrorMeter: boolean
  showPlanetRing: boolean
  recordingMode: boolean
}

const DEFAULT_SETTINGS: AppSettings = {
  renderer: "webgl",
  renderMethod: "sync",
  showTrail: false,
  trailSampleMode: "bpm",
  targetFramerate: "auto",
  renderScale: "1",
  antialias: "auto",
  loadMethod: "async",
  inputMethod: "sync",
  hitsoundEnabled: true,
  showStats: false,
  useOGGCompression: false,
  disableTrackTexture: false,
  musicDelayMs: 0,
  showHitErrorMeter: true,
  showPlanetRing: true,
  recordingMode: false,
}

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
    const storedSettings = localStorage.getItem("app-settings")
    if (storedSettings) {
      try {
        setSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(storedSettings) })
      } catch (e) {
        console.error("Failed to parse app settings", e)
      }
    }

    const onDelayChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<number>).detail
      if (typeof detail === "number") {
        setSettings((prev) => ({ ...prev, musicDelayMs: detail }))
      }
    }
    window.addEventListener(IPAD_DELAY_EVENT, onDelayChanged)
    return () => window.removeEventListener(IPAD_DELAY_EVENT, onDelayChanged)
  }, [])

  const updateSettings = (newSettings: Partial<AppSettings>) => {
    setSettings((prev) => {
      const updated = { ...prev, ...newSettings }
      localStorage.setItem("app-settings", JSON.stringify(updated))
      return updated
    })
  }

  return {
    settings,
    updateSettings,
    mounted,
  }
}
