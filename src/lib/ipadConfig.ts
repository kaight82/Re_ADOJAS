import { getSharedAudioContext } from "./Player/HTMLAudioMusic"

export interface IpadConfig {
  koreanOverlay: boolean
  noVfx: boolean
  instantHitsound: boolean
  instantHitsoundVolume: number
  eyeComfortMode: boolean
}

export interface SyncStats {
  lastMs: number | null
  avgMs: number
  hitCount: number
  earlyCount: number
  perfectCount: number
  lateCount: number
}

const STORAGE_KEY = "adojas-ipad-config"
const APP_SETTINGS_KEY = "app-settings"

export const IPAD_SETTINGS_EVENT = "adojas-ipad-settings-changed"
export const IPAD_DELAY_EVENT = "adojas-ipad-music-delay-changed"
export const IPAD_SYNC_EVENT = "adojas-ipad-sync-updated"

const DEFAULT_CONFIG: IpadConfig = {
  koreanOverlay: true,
  noVfx: true,
  instantHitsound: true,
  instantHitsoundVolume: 0.65,
  eyeComfortMode: false,
}

let cachedConfig: IpadConfig | null = null

export function getIpadConfig(): IpadConfig {
  if (cachedConfig) return cachedConfig
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      cachedConfig = { ...DEFAULT_CONFIG, ...JSON.parse(raw) }
      return cachedConfig!
    }
  } catch {
    // ignore storage errors
  }
  cachedConfig = { ...DEFAULT_CONFIG }
  return cachedConfig
}

export function updateIpadConfig(partial: Partial<IpadConfig>): IpadConfig {
  const next = { ...getIpadConfig(), ...partial }
  cachedConfig = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(IPAD_SETTINGS_EVENT, { detail: next }))
  }
  return next
}

export function isKoreanOverlayEnabled(): boolean {
  return getIpadConfig().koreanOverlay
}

export function isNoVfxEnabled(): boolean {
  return getIpadConfig().noVfx
}

export function getStoredMusicDelayMs(): number {
  try {
    const raw = localStorage.getItem(APP_SETTINGS_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw)
    return typeof parsed.musicDelayMs === "number" ? parsed.musicDelayMs : 0
  } catch {
    return 0
  }
}

export function setStoredMusicDelayMs(delayMs: number): number {
  const clamped = Math.max(-500, Math.min(500, Math.round(delayMs)))
  try {
    const raw = localStorage.getItem(APP_SETTINGS_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    parsed.musicDelayMs = clamped
    localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(parsed))
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(IPAD_DELAY_EVENT, { detail: clamped }))
  }
  return clamped
}

// ── 실시간 노래-터치 싱크 오차 추적 ──
const RECENT_LIMIT = 25
const recentErrors: number[] = []
const syncStats: SyncStats = {
  lastMs: null,
  avgMs: 0,
  hitCount: 0,
  earlyCount: 0,
  perfectCount: 0,
  lateCount: 0,
}

export function recordHitErrorMs(errorMs: number): void {
  syncStats.lastMs = errorMs
  if (Math.abs(errorMs) <= 250) {
    if (recentErrors.length >= RECENT_LIMIT) {
      recentErrors.shift()
    }
    recentErrors.push(errorMs)
    const sum = recentErrors.reduce((acc, v) => acc + v, 0)
    syncStats.avgMs = Math.round(sum / recentErrors.length)
    syncStats.hitCount += 1

    if (errorMs < -25) {
      syncStats.earlyCount += 1
    } else if (errorMs > 25) {
      syncStats.lateCount += 1
    } else {
      syncStats.perfectCount += 1
    }
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(IPAD_SYNC_EVENT, { detail: { ...syncStats } }))
  }
}

export function getSyncStats(): SyncStats {
  return { ...syncStats }
}

export function resetSyncStats(): void {
  recentErrors.length = 0
  syncStats.lastMs = null
  syncStats.avgMs = 0
  syncStats.hitCount = 0
  syncStats.earlyCount = 0
  syncStats.perfectCount = 0
  syncStats.lateCount = 0
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(IPAD_SYNC_EVENT, { detail: { ...syncStats } }))
  }
}

// ── 초저지연 웹 오디오 즉시 타격음 (pointerdown 직결) ──
let cachedHitBuffer: AudioBuffer | null = null
let cachedHitSampleRate = 0

function getInstantHitBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedHitBuffer && cachedHitSampleRate === ctx.sampleRate) {
    return cachedHitBuffer
  }
  const sr = ctx.sampleRate
  const durationSec = 0.045
  const length = Math.max(1, Math.floor(sr * durationSec))
  const buffer = ctx.createBuffer(1, length, sr)
  const data = buffer.getChannelData(0)

  // 짧고 선명한 리듬게임 킥+틱 타격 파형 사전 합성
  for (let i = 0; i < length; i++) {
    const t = i / sr
    const env = Math.exp(-t * 95)
    const freq = 180 + 780 * Math.exp(-t * 140)
    const tone = Math.sin(2 * Math.PI * freq * t)
    const click = i < sr * 0.003 ? (1 - i / (sr * 0.003)) * 0.55 : 0
    data[i] = Math.max(-1, Math.min(1, (tone * 0.85 + click) * env))
  }

  cachedHitBuffer = buffer
  cachedHitSampleRate = sr
  return buffer
}

export function playInstantTouchHitsound(): void {
  const cfg = getIpadConfig()
  if (!cfg.instantHitsound || cfg.instantHitsoundVolume <= 0) return

  try {
    const ctx = getSharedAudioContext()
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {})
    }
    const src = ctx.createBufferSource()
    const gain = ctx.createGain()
    src.buffer = getInstantHitBuffer(ctx)
    gain.gain.value = cfg.instantHitsoundVolume
    src.connect(gain)
    gain.connect(ctx.destination)
    src.start(ctx.currentTime)
  } catch {
    // ignore audio errors
  }
}

// ── 자동 박자(오프셋) 보정 테스트용 메트로놈 사운드 ──
export function scheduleCalibrationBeat(ctx: AudioContext, audioTime: number, isAccent: boolean): void {
  try {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = "triangle"
    osc.frequency.setValueAtTime(isAccent ? 1046.5 : 783.99, audioTime)
    gain.gain.setValueAtTime(0.0001, audioTime)
    gain.gain.linearRampToValueAtTime(isAccent ? 0.55 : 0.35, audioTime + 0.004)
    gain.gain.exponentialRampToValueAtTime(0.0001, audioTime + 0.065)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(audioTime)
    osc.stop(audioTime + 0.075)
  } catch {
    // ignore audio errors
  }
}
