import { getBoundariesInDeg, JudgeConfig } from "./Judge"
import { recordHitErrorMs, resetSyncStats } from "../ipadConfig"

interface Tick {
  angle: number
  color: string
  life: number
  maxLife: number
}

const TICK_LIFE = 3.0
const SENSITIVITY = 0.2
const MAX_TICKS = 60
const MAX_MS_HISTORY = 25

const SEG_FRACS = [12, 60, 65, 240, 65, 60, 12]
const SEG_COLORS = ["#ff0000", "#fca15d", "#ffff00", "#00ff00", "#ffff00", "#fca15d", "#ff0000"]
const BAR_TOTAL = 520

export class HitErrorMeter {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private container: HTMLElement
  private dpr: number = 1
  private visible: boolean = false
  private enabled: boolean = true

  private averageAngle: number = 0
  private ticks: Tick[] = []

  private lastErrorMs: number | null = null
  private lastErrorColor: string = "#5dde5d"
  private recentErrorsMs: number[] = []

  private cx: number = 0
  private barW: number = 520
  private barH: number = 20
  private barY: number = 0

  constructor(container: HTMLElement) {
    this.container = container
    this.canvas = document.createElement("canvas")
    this.canvas.style.position = "absolute"
    this.canvas.style.bottom = "0"
    this.canvas.style.left = "0"
    this.canvas.style.width = "100%"
    this.canvas.style.height = "100%"
    this.canvas.style.pointerEvents = "none"
    this.canvas.style.zIndex = "9998"
    container.appendChild(this.canvas)
    this.ctx = this.canvas.getContext("2d")!
    this.resize()
  }

  resize(): void {
    this.dpr = window.devicePixelRatio || 1
    const w = this.container.clientWidth
    const h = this.container.clientHeight
    if (w === 0 || h === 0) return
    this.canvas.width = Math.ceil(w * this.dpr)
    this.canvas.height = Math.ceil(h * this.dpr)
    this.cx = w / 2
    this.barW = Math.min(w * 0.44, 380)
    this.barH = 14
    this.barY = h - 85
  }

  setVisible(v: boolean): void {
    this.visible = v
  }

  setEnabled(v: boolean): void {
    this.enabled = v
    if (!v) this.clear()
  }

  addHit(errorAngleDeg: number, bpmTimesSpeed: number, pitch: number, marginScale: number, config: JudgeConfig = {}): void {
    if (!this.enabled) return
    const bounds = getBoundariesInDeg(bpmTimesSpeed, pitch, marginScale, config)
    if (bounds.countedDeg <= 0) return

    // 각도 오차 -> 밀리초(ms) 환산 (음수 = 빠름, 양수 = 느림)
    const rate = 3 * bpmTimesSpeed * pitch
    const errorMs = rate > 0 ? (errorAngleDeg * 1000) / rate : 0
    this.lastErrorMs = errorMs
    if (Math.abs(errorMs) <= 250) {
      if (this.recentErrorsMs.length >= MAX_MS_HISTORY) {
        this.recentErrorsMs.shift()
      }
      this.recentErrorsMs.push(errorMs)
    }
    recordHitErrorMs(errorMs)

    let angle = errorAngleDeg * (60 / bounds.countedDeg)
    if (angle < -60) angle = -60.0001 - Math.random() * 3
    if (angle > 60) angle = 60.0001 + Math.random() * 3

    if (angle >= -60 && angle <= 60) {
      this.averageAngle += (angle - this.averageAngle) * SENSITIVITY
    }

    const color = this.calcTickColor(angle, bounds)
    this.lastErrorColor = color

    const tick: Tick = { angle, color, life: TICK_LIFE, maxLife: TICK_LIFE }
    if (this.ticks.length >= MAX_TICKS) {
      this.ticks.shift()
    }
    this.ticks.push(tick)
    this.visible = true
  }

  private calcTickColor(angle: number, bounds: { countedDeg: number; perfectDeg: number; pureDeg: number }): string {
    const perfectN = 60 * (bounds.perfectDeg / bounds.countedDeg)
    const pureN = 60 * (bounds.pureDeg / bounds.countedDeg)
    if (angle < -60) return "#cf3030"
    if (angle < -perfectN) return "#ff4545"
    if (angle < -pureN) return "#d4d648"
    if (angle <= pureN) return "#5dde5d"
    if (angle <= perfectN) return "#d4d648"
    if (angle <= 60) return "#ff4545"
    return "#cf3030"
  }

  private angleToX(angle: number): number {
    const clamped = Math.max(-60, Math.min(60, angle))
    return this.cx + (clamped / 60) * (this.barW / 2 - 4)
  }

  update(delta: number): void {
    if (!this.enabled) return
    if (!this.visible && this.ticks.length === 0 && Math.abs(this.averageAngle) < 0.1) return

    for (let i = this.ticks.length - 1; i >= 0; i--) {
      const t = this.ticks[i]
      t.life -= delta
      if (t.life <= 0) this.ticks.splice(i, 1)
    }

    this.draw()
    if (this.ticks.length === 0 && Math.abs(this.averageAngle) < 0.05) {
      this.visible = false
    }
  }

  private roundRectPath(x: number, y: number, w: number, h: number, r: number): void {
    const ctx = this.ctx
    const rr = Math.min(r, w / 2, h / 2)
    ctx.beginPath()
    ctx.moveTo(x + rr, y)
    ctx.lineTo(x + w - rr, y)
    ctx.arcTo(x + w, y, x + w, y + rr, rr)
    ctx.lineTo(x + w, y + h - rr)
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr)
    ctx.lineTo(x + rr, y + h)
    ctx.arcTo(x, y + h, x, y + h - rr, rr)
    ctx.lineTo(x, y + rr)
    ctx.arcTo(x, y, x + rr, y, rr)
    ctx.closePath()
  }

  private draw(): void {
    const ctx = this.ctx
    const w = this.container.clientWidth
    const h = this.container.clientHeight
    if (w === 0 || h === 0) return

    ctx.save()
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    const barX = this.cx - this.barW / 2
    const barY = this.barY

    // 실시간 ms 오차 & 최근 평균 밀림 표시
    if (this.lastErrorMs !== null && this.ticks.length > 0) {
      const roundedLast = Math.round(this.lastErrorMs)
      const lastLabel =
        roundedLast === 0
          ? "0ms 정확"
          : roundedLast < 0
            ? `${roundedLast}ms 빠름`
            : `+${roundedLast}ms 느림`

      let avgLabel = ""
      if (this.recentErrorsMs.length >= 3) {
        const avg = Math.round(this.recentErrorsMs.reduce((a, b) => a + b, 0) / this.recentErrorsMs.length)
        avgLabel = avg === 0 ? "  |  평균 0ms" : avg < 0 ? `  |  평균 ${avg}ms` : `  |  평균 +${avg}ms`
      }

      ctx.font = '600 13px "Google Sans Code", -apple-system, BlinkMacSystemFont, sans-serif'
      ctx.textAlign = "center"
      ctx.textBaseline = "bottom"
      ctx.shadowColor = "rgba(0, 0, 0, 0.85)"
      ctx.shadowBlur = 4
      ctx.fillStyle = this.lastErrorColor
      ctx.fillText(`${lastLabel}${avgLabel}`, this.cx, barY - 36)
      ctx.shadowBlur = 0
    }

    let x = barX
    for (let i = 0; i < SEG_FRACS.length; i++) {
      const segW = (SEG_FRACS[i] / BAR_TOTAL) * this.barW
      ctx.fillStyle = SEG_COLORS[i]
      ctx.fillRect(x, barY, segW, this.barH)
      x += segW
    }

    for (const t of this.ticks) {
      const alpha = Math.max(0, t.life / t.maxLife)
      const tx = this.angleToX(t.angle)
      ctx.fillStyle = t.color
      ctx.globalAlpha = alpha
      this.roundRectPath(tx - 4.5, barY - 30, 9, 20, 4.5)
      ctx.fill()
    }
    ctx.globalAlpha = 1

    const pointerX = this.angleToX(this.averageAngle)
    const apexY = barY + this.barH + 8
    const baseY = barY + this.barH + 19
    ctx.strokeStyle = "#ffffff"
    ctx.lineWidth = 5
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    ctx.beginPath()
    ctx.moveTo(pointerX - 11, baseY)
    ctx.lineTo(pointerX, apexY)
    ctx.lineTo(pointerX + 11, baseY)
    ctx.stroke()

    ctx.restore()
  }

  clear(): void {
    this.ticks.length = 0
    this.averageAngle = 0
    this.lastErrorMs = null
    this.recentErrorsMs.length = 0
    resetSyncStats()
    this.visible = false
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }

  dispose(): void {
    if (this.canvas.parentNode) {
      this.canvas.parentNode.removeChild(this.canvas)
    }
  }
}
