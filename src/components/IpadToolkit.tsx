import { useState, useEffect, useRef, useCallback } from "react"
import {
  getIpadConfig,
  updateIpadConfig,
  getSyncStats,
  resetSyncStats,
  getStoredMusicDelayMs,
  setStoredMusicDelayMs,
  scheduleCalibrationBeat,
  playInstantTouchHitsound,
  IPAD_SETTINGS_EVENT,
  IPAD_DELAY_EVENT,
  IPAD_SYNC_EVENT,
  type IpadConfig,
  type SyncStats,
} from "../lib/ipadConfig"
import { getSharedAudioContext } from "../lib/Player/HTMLAudioMusic"

type TabId = "sync" | "calibrate" | "options"

interface ToolkitPosition {
  x: number
  y: number
}

const BEAT_INTERVAL_SEC = 0.5 // 120 BPM
const WARMUP_TAPS = 2
const TARGET_TAPS = 10

const POS_STORAGE_KEY = "re_adojas_toolkit_pos_v1"
const HIDDEN_STORAGE_KEY = "re_adojas_toolkit_hidden_v1"

function getInitialPosition(): ToolkitPosition {
  if (typeof window === "undefined") return { x: 16, y: 12 }
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ToolkitPosition>
      if (typeof parsed.x === "number" && typeof parsed.y === "number") {
        return {
          x: Math.max(8, Math.min(window.innerWidth - 140, parsed.x)),
          y: Math.max(8, Math.min(window.innerHeight - 48, parsed.y)),
        }
      }
    }
  } catch {
    // 스토리지 접근 실패 시 기본 위치 사용
  }
  return { x: Math.max(12, window.innerWidth - 210), y: 12 }
}

function getInitialHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

function getVfxGuardApi() {
  return (window as unknown as {
    __RE_ADOJAS_IPAD__?: {
      getSettings?: () => {
        disableVfx: boolean
        liteBloom: boolean
        preventWhiteout: boolean
        hitsoundEnabled: boolean
        maxDpr: number
      }
      updateSettings?: (patch: Record<string, unknown>) => unknown
      resetVfx?: () => number
    }
  }).__RE_ADOJAS_IPAD__
}

export default function IpadToolkit() {
  const [open, setOpen] = useState(false)
  const [hidden, setHidden] = useState<boolean>(() => getInitialHidden())
  const [pos, setPos] = useState<ToolkitPosition>(() => getInitialPosition())
  const [tab, setTab] = useState<TabId>("sync")
  const [config, setConfig] = useState<IpadConfig>(() => getIpadConfig())
  const [delayMs, setDelayMs] = useState<number>(() => getStoredMusicDelayMs())
  const [stats, setStats] = useState<SyncStats>(() => getSyncStats())
  const [toast, setToast] = useState<string>("")
  const [maxDpr, setMaxDpr] = useState<number>(() => getVfxGuardApi()?.getSettings?.()?.maxDpr ?? 2)

  // ── 드래그 이동 상태 ──
  const dragRef = useRef<{
    active: boolean
    moved: boolean
    startX: number
    startY: number
    origX: number
    origY: number
  }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  })

  // ── 자동 박자 보정 테스트 상태 ──
  const [calibrating, setCalibrating] = useState(false)
  const [pulseActive, setPulseActive] = useState(false)
  const [tapCount, setTapCount] = useState(0)
  const [lastTapMs, setLastTapMs] = useState<number | null>(null)
  const [measuredOffsetMs, setMeasuredOffsetMs] = useState<number | null>(null)

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const nextBeatTimeRef = useRef<number>(0)
  const beatIndexRef = useRef<number>(0)
  const scheduledBeatsRef = useRef<number[]>([])
  const validOffsetsRef = useRef<number[]>([])
  const totalTapsRef = useRef<number>(0)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(""), 2400)
  }, [])

  // 화면 회전·크기 변경 시 도구가 화면 밖으로 나가지 않도록 자동 보정
  useEffect(() => {
    const handleResize = () => {
      setPos((prev) => ({
        x: Math.max(8, Math.min(window.innerWidth - 130, prev.x)),
        y: Math.max(8, Math.min(window.innerHeight - 48, prev.y)),
      }))
    }
    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  }, [])

  useEffect(() => {
    const onCfg = () => setConfig(getIpadConfig())
    const onDelay = () => setDelayMs(getStoredMusicDelayMs())
    const onSync = () => setStats(getSyncStats())

    window.addEventListener(IPAD_SETTINGS_EVENT, onCfg)
    window.addEventListener(IPAD_DELAY_EVENT, onDelay)
    window.addEventListener(IPAD_SYNC_EVENT, onSync)
    return () => {
      window.removeEventListener(IPAD_SETTINGS_EVENT, onCfg)
      window.removeEventListener(IPAD_DELAY_EVENT, onDelay)
      window.removeEventListener(IPAD_SYNC_EVENT, onSync)
    }
  }, [])

  // 눈부심 완화 필터 적용
  useEffect(() => {
    const root = document.getElementById("root")
    if (!root) return
    root.style.filter = config.eyeComfortMode ? "brightness(0.86) contrast(0.95)" : ""
    return () => {
      root.style.filter = ""
    }
  }, [config.eyeComfortMode])

  const updateHidden = useCallback((nextHidden: boolean) => {
    setHidden(nextHidden)
    if (nextHidden) setOpen(false)
    try {
      localStorage.setItem(HIDDEN_STORAGE_KEY, nextHidden ? "1" : "0")
    } catch {
      // 무시
    }
  }, [])

  // 드래그 시작
  const handleDragStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('[data-no-drag="true"]')) return

      e.currentTarget.setPointerCapture(e.pointerId)
      dragRef.current = {
        active: true,
        moved: false,
        startX: e.clientX,
        startY: e.clientY,
        origX: pos.x,
        origY: pos.y,
      }
    },
    [pos.x, pos.y],
  )

  // 드래그 중 이동
  const handleDragMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return
    const dx = e.clientX - dragRef.current.startX
    const dy = e.clientY - dragRef.current.startY
    if (Math.hypot(dx, dy) > 6) {
      dragRef.current.moved = true
    }
    if (!dragRef.current.moved) return

    const nextX = Math.max(8, Math.min(window.innerWidth - 130, dragRef.current.origX + dx))
    const nextY = Math.max(8, Math.min(window.innerHeight - 48, dragRef.current.origY + dy))
    setPos({ x: nextX, y: nextY })
  }, [])

  // 드래그 종료 (움직이지 않았으면 열기 토글)
  const handleDragEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, toggleOnTap: boolean) => {
      if (!dragRef.current.active) return
      const wasMoved = dragRef.current.moved
      dragRef.current.active = false
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // 무시
      }

      if (wasMoved) {
        try {
          localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(pos))
        } catch {
          // 무시
        }
      } else if (toggleOnTap) {
        setOpen(true)
      }
    },
    [pos],
  )

  // 빠른 다시 시작 트리거
  const triggerQuickRestart = useCallback(() => {
    const globalRetry = (window as unknown as { __RE_ADOJAS_RETRY__?: () => void }).__RE_ADOJAS_RETRY__
    if (typeof globalRetry === "function") {
      globalRetry()
      showToast("처음부터 다시 시작합니다")
      return
    }
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", code: "KeyR", keyCode: 82, bubbles: true }))
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "r", code: "KeyR", keyCode: 82, bubbles: true }))
    showToast("다시 시작 실행됨")
  }, [showToast])

  const stopCalibration = useCallback(() => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (pulseTimerRef.current !== null) {
      clearTimeout(pulseTimerRef.current)
      pulseTimerRef.current = null
    }
    setCalibrating(false)
    setPulseActive(false)
  }, [])

  useEffect(() => {
    if (!open && calibrating) {
      stopCalibration()
    }
  }, [open, calibrating, stopCalibration])

  useEffect(() => {
    return () => stopCalibration()
  }, [stopCalibration])

  const startCalibration = useCallback(() => {
    const ctx = getSharedAudioContext()
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {})
    }

    stopCalibration()
    scheduledBeatsRef.current = []
    validOffsetsRef.current = []
    totalTapsRef.current = 0
    beatIndexRef.current = 0
    setTapCount(0)
    setLastTapMs(null)
    setMeasuredOffsetMs(null)
    setCalibrating(true)

    nextBeatTimeRef.current = ctx.currentTime + 0.25

    const scheduler = () => {
      const lookaheadSec = 0.16
      while (nextBeatTimeRef.current < ctx.currentTime + lookaheadSec) {
        const beatTime = nextBeatTimeRef.current
        const isAccent = beatIndexRef.current % 4 === 0
        scheduleCalibrationBeat(ctx, beatTime, isAccent)
        scheduledBeatsRef.current.push(beatTime)
        if (scheduledBeatsRef.current.length > 40) {
          scheduledBeatsRef.current.shift()
        }

        const delayUntilVisualMs = Math.max(0, (beatTime - ctx.currentTime) * 1000)
        setTimeout(() => {
          setPulseActive(true)
          if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current)
          pulseTimerRef.current = setTimeout(() => setPulseActive(false), 110)
        }, delayUntilVisualMs)

        beatIndexRef.current += 1
        nextBeatTimeRef.current += BEAT_INTERVAL_SEC
      }
    }

    scheduler()
    timerRef.current = setInterval(scheduler, 40)
  }, [stopCalibration])

  const handleCalibrationTap = useCallback(
    (e: React.PointerEvent) => {
      e.stopPropagation()
      if (!calibrating) return

      playInstantTouchHitsound()

      const ctx = getSharedAudioContext()
      const eventLagSec =
        typeof e.timeStamp === "number" && e.timeStamp > 0
          ? Math.max(0, Math.min(0.15, (performance.now() - e.timeStamp) / 1000))
          : 0
      const tapAudioTime = ctx.currentTime - eventLagSec

      const beats = scheduledBeatsRef.current
      if (beats.length === 0) return

      let nearest = beats[0]
      let minDist = Math.abs(tapAudioTime - nearest)
      for (let i = 1; i < beats.length; i++) {
        const d = Math.abs(tapAudioTime - beats[i])
        if (d < minDist) {
          minDist = d
          nearest = beats[i]
        }
      }

      const diffMs = Math.round((tapAudioTime - nearest) * 1000)
      if (Math.abs(diffMs) > 240) return

      totalTapsRef.current += 1
      setLastTapMs(diffMs)

      if (totalTapsRef.current <= WARMUP_TAPS) {
        return
      }

      validOffsetsRef.current.push(diffMs)
      const count = validOffsetsRef.current.length
      setTapCount(count)

      if (count >= TARGET_TAPS) {
        const sorted = [...validOffsetsRef.current].sort((a, b) => a - b)
        const trimmed = sorted.length >= 6 ? sorted.slice(2, sorted.length - 2) : sorted
        const avg = Math.round(trimmed.reduce((a, b) => a + b, 0) / trimmed.length)
        setMeasuredOffsetMs(avg)
        stopCalibration()
      }
    },
    [calibrating, stopCalibration],
  )

  const adjustDelay = (delta: number) => {
    const next = setStoredMusicDelayMs(delayMs + delta)
    setDelayMs(next)
    showToast(`오프셋 ${next >= 0 ? `+${next}` : next}ms 저장됨`)
  }

  const applyAverageSync = () => {
    if (stats.hitCount < 3) {
      showToast("최소 3타 이상 플레이 후 눌러주세요.")
      return
    }
    const next = setStoredMusicDelayMs(delayMs + stats.avgMs)
    setDelayMs(next)
    resetSyncStats()
    showToast(`평균 오차 반영 완료! (오프셋 ${next >= 0 ? `+${next}` : next}ms)`)
  }

  const applyMeasuredOffset = () => {
    if (measuredOffsetMs === null) return
    const next = setStoredMusicDelayMs(measuredOffsetMs)
    setDelayMs(next)
    showToast(`측정된 오프셋(${next >= 0 ? `+${next}` : next}ms) 적용 완료!`)
  }

  const toggleConfig = (key: keyof IpadConfig) => {
    const nextVal = !config[key]
    const next = updateIpadConfig({ [key]: nextVal } as Partial<IpadConfig>)
    setConfig(next)

    // Player.ts의 VFX 가드 설정과 실시간 동기화
    const guard = getVfxGuardApi()
    if (guard?.updateSettings) {
      if (key === "noVfx") {
        guard.updateSettings({ disableVfx: nextVal })
      } else if (key === "eyeComfortMode") {
        guard.updateSettings({ preventWhiteout: nextVal })
      } else if (key === "instantHitsound") {
        guard.updateSettings({ hitsoundEnabled: nextVal })
      }
    }
  }

  const changeDprPreset = (dpr: number) => {
    setMaxDpr(dpr)
    getVfxGuardApi()?.updateSettings?.({ maxDpr: dpr })
    window.dispatchEvent(new Event("resize"))
    showToast(`화면 화질 배율 ${dpr}x 적용됨`)
  }

  const syncVerdict =
    stats.hitCount < 3
      ? "플레이하면 실시간 박자 오차를 분석합니다."
      : Math.abs(stats.avgMs) <= 12
        ? "노래와 터치 박자가 아주 잘 맞고 있습니다!"
        : stats.avgMs > 0
          ? `평균 +${stats.avgMs}ms 느리게 입력 중 (아래 자동 보정 추천)`
          : `평균 ${stats.avgMs}ms 빠르게 입력 중 (아래 자동 보정 추천)`

  // 1. 숨기기 상태: 화면 오른쪽 가장자리에 방해 안 되는 초소형 반투명 핸들만 표시
  if (hidden) {
    return (
      <button
        type="button"
        onClick={() => updateHidden(false)}
        aria-label="iPad 도구 다시 보이기"
        style={{ top: `${Math.max(48, Math.min(typeof window !== "undefined" ? window.innerHeight - 80 : 300, pos.y))}px` }}
        className="fixed right-0 z-[10050] flex h-11 w-6 items-center justify-center rounded-l-xl border border-r-0 border-white/20 bg-zinc-900/45 text-xs font-bold text-white/75 backdrop-blur-sm transition active:scale-95 active:bg-zinc-800/80"
      >
        ‹
      </button>
    )
  }

  // 확장 패널이 화면 밖으로 잘리지 않도록 좌표 보정
  const panelLeft =
    typeof window !== "undefined" ? Math.max(8, Math.min(window.innerWidth - 348, pos.x)) : pos.x
  const panelTop =
    typeof window !== "undefined" ? Math.max(8, Math.min(window.innerHeight - 420, pos.y)) : pos.y

  return (
    <div
      data-ipad-toolkit="true"
      style={{
        left: `${open ? panelLeft : pos.x}px`,
        top: `${open ? panelTop : pos.y}px`,
      }}
      className="fixed z-[10050] select-none font-sans"
    >
      {/* 2. 닫혀 있는 플로팅 바 (손가락 드래그 이동 + 빠른 재시작 + 숨기기) */}
      {!open && (
        <div
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={(e) => handleDragEnd(e, true)}
          onPointerCancel={(e) => handleDragEnd(e, false)}
          className="flex touch-none items-center gap-1 rounded-full border border-white/20 bg-zinc-900/80 p-1 text-xs font-semibold text-white shadow-lg backdrop-blur-md"
        >
          <div className="flex cursor-grab items-center gap-1.5 px-2 py-1 active:cursor-grabbing">
            <span className="text-[11px] text-zinc-400">⠿</span>
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
            <span>iPad 도구</span>
            {stats.hitCount >= 3 && (
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                {stats.avgMs >= 0 ? `+${stats.avgMs}` : stats.avgMs}ms
              </span>
            )}
          </div>

          <button
            type="button"
            data-no-drag="true"
            onClick={(e) => {
              e.stopPropagation()
              triggerQuickRestart()
            }}
            title="처음부터 다시 시작"
            className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-500/85 text-xs font-extrabold text-white active:scale-90"
          >
            ↻
          </button>

          <button
            type="button"
            data-no-drag="true"
            onClick={(e) => {
              e.stopPropagation()
              updateHidden(true)
            }}
            title="도구 숨기기"
            className="flex h-7 items-center justify-center rounded-full bg-white/10 px-2 text-[11px] text-zinc-300 active:scale-90"
          >
            숨김
          </button>
        </div>
      )}

      {/* 3. 확장 패널 */}
      {open && (
        <div className="w-[340px] max-w-[94vw] overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/94 text-zinc-100 shadow-2xl backdrop-blur-xl">
          {/* 드래그 가능한 헤더 */}
          <div
            onPointerDown={handleDragStart}
            onPointerMove={handleDragMove}
            onPointerUp={(e) => handleDragEnd(e, false)}
            onPointerCancel={(e) => handleDragEnd(e, false)}
            className="flex touch-none cursor-grab items-center justify-between border-b border-white/10 px-3.5 py-2.5 active:cursor-grabbing"
          >
            <div>
              <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                <span className="text-zinc-400">⠿</span>
                <span>ADOJAS iPad 도구</span>
              </div>
              <div className="text-[11px] text-zinc-400">
                현재 오프셋:{" "}
                <span className="font-semibold text-emerald-400">{delayMs >= 0 ? `+${delayMs}` : delayMs}ms</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5" data-no-drag="true">
              <button
                type="button"
                onClick={triggerQuickRestart}
                className="rounded-lg bg-blue-500 px-2.5 py-1.5 text-xs font-bold text-white active:scale-95"
              >
                ↻ 재시작
              </button>
              <button
                type="button"
                onClick={() => updateHidden(true)}
                className="rounded-lg bg-white/10 px-2 py-1.5 text-xs font-medium text-zinc-300 active:bg-white/20"
              >
                숨기기
              </button>
              <button
                type="button"
                onClick={() => {
                  stopCalibration()
                  setOpen(false)
                }}
                className="rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white active:bg-white/25"
              >
                닫기
              </button>
            </div>
          </div>

          {/* 탭 */}
          <div className="grid grid-cols-3 gap-1 border-b border-white/10 bg-zinc-900/70 p-1.5 text-xs">
            {(
              [
                ["sync", "실시간 싱크"],
                ["calibrate", "자동 보정"],
                ["options", "아이패드 설정"],
              ] as Array<[TabId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (id !== "calibrate") stopCalibration()
                  setTab(id)
                }}
                className={`rounded-lg py-1.5 font-semibold transition ${
                  tab === id ? "bg-emerald-500 text-zinc-950" : "text-zinc-300 active:bg-white/10"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* 토스트 메시지 */}
          {toast && (
            <div className="bg-emerald-500/20 px-4 py-2 text-center text-xs font-medium text-emerald-300">{toast}</div>
          )}

          {/* 탭 1: 실시간 싱크 & 원터치 오프셋 */}
          {tab === "sync" && (
            <div className="space-y-3 p-4 text-xs">
              <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>실시간 노래-터치 싱크 분석</span>
                  <span>{stats.hitCount}타 기록</span>
                </div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <div className="text-2xl font-bold text-white">
                    {stats.hitCount > 0 ? `${stats.avgMs >= 0 ? `+${stats.avgMs}` : stats.avgMs}ms` : "--"}
                  </div>
                  <div className="text-[11px] text-zinc-300">
                    빠름 {stats.earlyCount} · 정확 {stats.perfectCount} · 느림 {stats.lateCount}
                  </div>
                </div>
                <div className="mt-2 text-[11px] text-emerald-300">{syncVerdict}</div>
              </div>

              <button
                type="button"
                onClick={applyAverageSync}
                className="w-full rounded-xl bg-emerald-500 py-2.5 text-xs font-bold text-zinc-950 active:scale-[0.99]"
              >
                평균 오차만큼 오프셋 자동 보정
              </button>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>수동 미세 조절 (ms)</span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = setStoredMusicDelayMs(0)
                      setDelayMs(next)
                      showToast("오프셋 0ms로 초기화됨")
                    }}
                    className="text-zinc-400 underline"
                  >
                    0ms 초기화
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[-10, -5, 5, 10].map((step) => (
                    <button
                      key={step}
                      type="button"
                      onClick={() => adjustDelay(step)}
                      className="rounded-lg border border-white/10 bg-white/5 py-2 font-semibold text-white active:bg-white/15"
                    >
                      {step > 0 ? `+${step}` : step}ms
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 탭 2: 정식판 방식 자동 박자 보정 테스트 */}
          {tab === "calibrate" && (
            <div className="space-y-3 p-4 text-xs">
              <div className="text-[11px] leading-relaxed text-zinc-300">
                스팀 정식판 방식입니다. 시작을 누르고 <b>일정한 박자음(120 BPM)</b>에 맞춰 아래 패드를{" "}
                <b>{TARGET_TAPS + WARMUP_TAPS}번</b> 두드리면 기기/이어폰 지연을 자동 계산합니다.
              </div>

              {!calibrating ? (
                <button
                  type="button"
                  onClick={startCalibration}
                  className="w-full rounded-xl bg-sky-500 py-3 text-sm font-bold text-zinc-950 active:scale-[0.99]"
                >
                  {measuredOffsetMs !== null ? "다시 측정하기" : "박자 보정 테스트 시작"}
                </button>
              ) : (
                <button
                  type="button"
                  onPointerDown={handleCalibrationTap}
                  className={`flex h-28 w-full flex-col items-center justify-center rounded-2xl border-2 transition ${
                    pulseActive
                      ? "border-emerald-300 bg-emerald-500/30 scale-[0.98]"
                      : "border-white/20 bg-white/10"
                  }`}
                >
                  <div className="text-base font-extrabold text-white">박자에 맞춰 여기를 탭!</div>
                  <div className="mt-1 text-xs text-emerald-300">
                    {tapCount === 0
                      ? "박자 감 잡는 중... (계속 두드리세요)"
                      : `측정 진행: ${tapCount} / ${TARGET_TAPS}`}
                  </div>
                  {lastTapMs !== null && (
                    <div className="mt-1 text-[11px] text-zinc-300">
                      직전 탭: {lastTapMs >= 0 ? `+${lastTapMs}` : lastTapMs}ms
                    </div>
                  )}
                </button>
              )}

              {measuredOffsetMs !== null && (
                <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3 text-center">
                  <div className="text-[11px] text-zinc-300">측정된 기기/오디오 평균 지연</div>
                  <div className="my-1 text-2xl font-extrabold text-emerald-300">
                    {measuredOffsetMs >= 0 ? `+${measuredOffsetMs}` : measuredOffsetMs}ms
                  </div>
                  <button
                    type="button"
                    onClick={applyMeasuredOffset}
                    className="mt-1 w-full rounded-lg bg-emerald-500 py-2 text-xs font-bold text-zinc-950"
                  >
                    이 값으로 오프셋 바로 저장
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 탭 3: 아이패드 편의 설정 */}
          {tab === "options" && (
            <div className="max-h-[62vh] space-y-2.5 overflow-y-auto p-4 text-xs">
              {/* 화면 해상도 배율 선택 */}
              <div className="rounded-xl bg-white/5 px-3 py-2.5">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-semibold text-white">화면 화질 배율 (선명도)</span>
                  <span className="text-[10px] text-emerald-300">{maxDpr}x</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { val: 2, label: "2.0x 선명" },
                    { val: 1.5, label: "1.5x 균형" },
                    { val: 1.25, label: "1.25x 가벼움" },
                  ].map((item) => (
                    <button
                      key={item.val}
                      type="button"
                      onClick={() => changeDprPreset(item.val)}
                      className={`rounded-lg py-1.5 text-[11px] font-bold transition ${
                        maxDpr === item.val
                          ? "bg-emerald-500 text-zinc-950"
                          : "bg-white/10 text-zinc-200 active:bg-white/20"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2.5">
                <div>
                  <div className="font-semibold text-white">한국어 메뉴 적용</div>
                  <div className="text-[10px] text-zinc-400">전체 메뉴 및 판정 텍스트 한국어화</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.koreanOverlay}
                  onChange={() => toggleConfig("koreanOverlay")}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>

              <div className="rounded-xl bg-white/5 px-3 py-2.5">
                <label className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-white">초저지연 터치 타격음</div>
                    <div className="text-[10px] text-zinc-400">터치 즉시 소리 출력 (싱크 확인용)</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.instantHitsound}
                    onChange={() => toggleConfig("instantHitsound")}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
                {config.instantHitsound && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-[10px] text-zinc-400">음량</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(config.instantHitsoundVolume * 100)}
                      onChange={(e) => {
                        const vol = Number(e.target.value) / 100
                        setConfig(updateIpadConfig({ instantHitsoundVolume: vol }))
                      }}
                      className="flex-1 accent-emerald-500"
                    />
                    <span className="w-8 text-right text-[10px] text-zinc-300">
                      {Math.round(config.instantHitsoundVolume * 100)}%
                    </span>
                  </div>
                )}
              </div>

              <label className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2.5">
                <div>
                  <div className="font-semibold text-white">눈부심·섬광 완화 모드</div>
                  <div className="text-[10px] text-zinc-400">하얀 섬광 이펙트 눈부심 줄이기</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.eyeComfortMode}
                  onChange={() => toggleConfig("eyeComfortMode")}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>

              <label className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2.5">
                <div>
                  <div className="font-semibold text-white">화면 왜곡(VFX) 차단</div>
                  <div className="text-[10px] text-zinc-400">필터·거울·섬광 셰이더 차단</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.noVfx}
                  onChange={() => toggleConfig("noVfx")}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>

              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  triggerQuickRestart()
                }}
                className="w-full rounded-xl bg-blue-500 py-2.5 text-xs font-extrabold text-white active:scale-[0.99]"
              >
                ↻ 처음부터 다시 시작
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
