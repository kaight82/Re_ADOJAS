"use client"
import { createContext, useContext, useState, useEffect, type ReactNode } from "react"
import type { Locale } from "./config"
import { defaultLocale } from "./config"
import { translations } from "./translations"
import { translateToKorean } from "./koMap"
import { isKoreanOverlayEnabled, IPAD_SETTINGS_EVENT } from "../ipadConfig"

interface I18nContextType {
  locale: Locale
  setLocale: (locale: Locale) => void
  t: (key: string) => string
  mounted: boolean
}

const I18nContext = createContext<I18nContextType | undefined>(undefined)

function lookupPath(dict: any, key: string): string | undefined {
  const keys = key.split(".")
  let value: any = dict
  for (const k of keys) {
    if (value && typeof value === "object" && k in value) {
      value = value[k]
    } else {
      return undefined
    }
  }
  return typeof value === "string" ? value : undefined
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(defaultLocale)
  const [koreanMode, setKoreanMode] = useState<boolean>(() => isKoreanOverlayEnabled())
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    try {
      const savedLocale = localStorage.getItem("locale") as Locale
      if (savedLocale && savedLocale in translations) {
        setLocaleState(savedLocale)
      }
    } catch (error) {
      console.warn("Failed to read locale from localStorage:", error)
    }
    setKoreanMode(isKoreanOverlayEnabled())
    setMounted(true)

    const onSettingsChanged = () => {
      setKoreanMode(isKoreanOverlayEnabled())
    }
    window.addEventListener(IPAD_SETTINGS_EVENT, onSettingsChanged)
    return () => window.removeEventListener(IPAD_SETTINGS_EVENT, onSettingsChanged)
  }, [])

  const setLocale = (newLocale: Locale) => {
    setLocaleState(newLocale)
    try {
      localStorage.setItem("locale", newLocale)
    } catch (error) {
      console.warn("Failed to save locale to localStorage:", error)
    }
  }

  const t = (key: string): string => {
    if (!mounted) return key

    if (koreanMode) {
      const zhText = lookupPath(translations["zh-CN"], key)
      const enText = lookupPath(translations["en-US"], key)
      const ko = translateToKorean(key, zhText, enText)
      if (ko !== null) return ko
    }

    const localized = lookupPath(translations[locale], key)
    if (localized !== undefined) return localized

    const fallback = lookupPath(translations[defaultLocale], key)
    return fallback !== undefined ? fallback : key
  }

  return <I18nContext.Provider value={{ locale, setLocale, t, mounted }}>{children}</I18nContext.Provider>
}

export function useI18n() {
  const context = useContext(I18nContext)
  if (context === undefined) {
    throw new Error("useI18n must be used within an I18nProvider")
  }
  return context
}

export function useSafeI18n() {
  const context = useContext(I18nContext)

  if (context === undefined) {
    return {
      locale: defaultLocale,
      setLocale: () => {},
      t: (key: string) => key,
      mounted: false,
    }
  }

  return context
}
