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

const BEAT_INTERVAL_SEC = 0.5 // 120 BPM
const WARMUP_TAPS = 2
const TARGET_TAPS = 10

export default function IpadToolkit() {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<TabId>("sync")
  const [config, setConfig] = useState<IpadConfig>(() => getIpadConfig())
  const [delayMs, setDelayMs] = useState<number>(() => getStoredMusicDelayMs())
  const [stats, setStats] = useState<SyncStats>(() => getSyncStats())
  const [toast, setToast] = useState<string>("")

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

  // 눈부심 완화 필터 적용 (과도한 하얀 섬광 보호)
  useEffect(() => {
    const root = document.getElementById("root")
    if (!root) return
    root.style.filter = config.eyeComfortMode ? "brightness(0.86) contrast(0.95)" : ""
    return () => {
      root.style.filter = ""
    }
  }, [config.eyeComfortMode])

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
        // 상·하위 극단값 2개씩 제거 후 평균 산출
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
    const next = updateIpadConfig({ [key]: !config[key] } as Partial<IpadConfig>)
    setConfig(next)
  }

  const syncVerdict =
    stats.hitCount < 3
      ? "플레이하면 실시간 박자 오차를 분석합니다."
      : Math.abs(stats.avgMs) <= 12
        ? "노래와 터치 박자가 아주 잘 맞고 있습니다!"
        : stats.avgMs > 0
          ? `평균 +${stats.avgMs}ms 느리게 입력 중 (아래 자동 보정 추천)`
          : `평균 ${stats.avgMs}ms 빠르게 입력 중 (아래 자동 보정 추천)`

  return (
    <div data-ipad-toolkit="true" className="fixed top-2 right-2 z-[10050] select-none font-sans">
      {/* 초소형 플로팅 버튼 */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center gap-1.5 rounded-full border border-white/20 bg-zinc-900/75 px-3 py-1.5 text-xs font-semibold text-white shadow-lg backdrop-blur-md active:scale-95"
        >
          <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
          <span>iPad 도구</span>
          {stats.hitCount >= 3 && (
            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
              {stats.avgMs >= 0 ? `+${stats.avgMs}` : stats.avgMs}ms
            </span>
          )}
        </button>
      )}

      {/* 확장 패널 */}
      {open && (
        <div className="w-[330px] max-w-[92vw] overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/92 text-zinc-100 shadow-2xl backdrop-blur-xl">
          {/* 헤더 */}
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <div className="text-sm font-bold text-white">ADOJAS iPad 도구</div>
              <div className="text-[11px] text-zinc-400">
                현재 오프셋: <span className="font-semibold text-emerald-400">{delayMs >= 0 ? `+${delayMs}` : delayMs}ms</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                stopCalibration()
                setOpen(false)
              }}
              className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-zinc-200 active:bg-white/20"
            >
              닫기
            </button>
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
            <div className="space-y-2.5 p-4 text-xs">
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
                  <div className="text-[10px] text-zinc-400">5단계 1줄 패치 적용 시 셰이더 차단</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.noVfx}
                  onChange={() => toggleConfig("noVfx")}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
