import { Sprite, SpriteMaterial, CanvasTexture, Mesh, Scene } from "three"
import { HitMargin } from "./Judge"
import { isKoreanOverlayEnabled } from "../ipadConfig"

const TEXT_KO: Record<number, string> = {
  [HitMargin.TooEarly]: "너무 빠름!!",
  [HitMargin.VeryEarly]: "빠름!",
  [HitMargin.EarlyPerfect]: "조금 빠름!",
  [HitMargin.Perfect]: "정확!",
  [HitMargin.LatePerfect]: "조금 느림!",
  [HitMargin.VeryLate]: "느림!",
  [HitMargin.TooLate]: "너무 느림!!",
  [HitMargin.Multipress]: "중복 입력",
  [HitMargin.FailMiss]: "놓침",
  [HitMargin.FailOverload]: "과입력",
  [HitMargin.Auto]: "정확!",
  [HitMargin.OverPress]: "미리 누름",
}

const COLOR: Record<number, string> = {
  [HitMargin.TooEarly]: "#cf3030",
  [HitMargin.VeryEarly]: "#ff4545",
  [HitMargin.EarlyPerfect]: "#d4d648",
  [HitMargin.Perfect]: "#5dde5d",
  [HitMargin.LatePerfect]: "#d4d648",
  [HitMargin.VeryLate]: "#ff4545",
  [HitMargin.TooLate]: "#cf3030",
  [HitMargin.Multipress]: "#b77ef2",
  [HitMargin.FailMiss]: "#b77ef2",
  [HitMargin.FailOverload]: "#b77ef2",
  [HitMargin.Auto]: "#5dde5d",
  [HitMargin.OverPress]: "#b77ef2",
}

interface ActiveSprite {
  sprite: Sprite
  material: SpriteMaterial
  life: number
  maxLife: number
}

const CANVAS_W = 256
const CANVAS_H = 96
const LIFETIME = 0.7
const OFFSET_Y = 0.5
const SCALE = 1.6
const BASE_W = 0.9
const BASE_H = 0.34

export class JudgmentDisplay {
  private scene: Scene | null = null
  private pool: ActiveSprite[] = []
  private freeList: ActiveSprite[] = []
  private active: ActiveSprite[] = []
  private textureCache: Map<number, CanvasTexture> = new Map()
  private i18n: any = null
  private recordingMode: boolean = false

  public setScene(scene: Scene): void {
    this.scene = scene
  }

  public setRecordingMode(enabled: boolean): void {
    this.recordingMode = enabled
    if (enabled) this.clear()
  }

  public setI18n(i18n: any): void {
    this.i18n = i18n
    for (const tex of this.textureCache.values()) tex.dispose()
    this.textureCache.clear()
  }

  public show(tileMesh: Mesh | null, margin: HitMargin): void {
    if (this.recordingMode || !tileMesh || !this.scene) return

    let entry = this.freeList.pop()
    if (!entry) {
      const material = new SpriteMaterial({ transparent: true, depthTest: false })
      const sprite = new Sprite(material)
      sprite.visible = false
      sprite.renderOrder = 9999
      entry = { sprite, material, life: 0, maxLife: LIFETIME }
      this.pool.push(entry)
    }

    const texture = this.getTexture(margin)
    entry.material.map = texture
    entry.material.color.set(COLOR[margin] ?? "#ffffff")
    entry.material.rotation = 0
    entry.material.needsUpdate = true
    entry.life = LIFETIME
    entry.maxLife = LIFETIME

    const p = tileMesh.position
    entry.sprite.position.set(p.x, p.y + OFFSET_Y, p.z + 0.5)
    entry.sprite.scale.set(BASE_W * SCALE, BASE_H * SCALE, 1)
    this.scene.add(entry.sprite)
    entry.sprite.visible = true

    this.active.push(entry)
  }

  public update(delta: number): void {
    if (this.active.length === 0) return
    for (let i = this.active.length - 1; i >= 0; i--) {
      const entry = this.active[i]
      entry.life -= delta
      if (entry.life <= 0) {
        entry.sprite.visible = false
        if (entry.sprite.parent) entry.sprite.parent.remove(entry.sprite)
        this.active.splice(i, 1)
        this.freeList.push(entry)
        continue
      }
      const ratio = entry.life / entry.maxLife
      entry.material.opacity = ratio < 0.5 ? ratio / 0.5 : 1
    }
  }

  public clear(): void {
    for (const entry of this.active) {
      entry.sprite.visible = false
      if (entry.sprite.parent) entry.sprite.parent.remove(entry.sprite)
      this.freeList.push(entry)
    }
    this.active.length = 0
  }

  public dispose(): void {
    this.clear()
    for (const entry of this.pool) {
      entry.material.dispose()
    }
    for (const tex of this.textureCache.values()) {
      tex.dispose()
    }
    this.textureCache.clear()
    this.pool.length = 0
  }

  private getTexture(margin: HitMargin): CanvasTexture {
    let tex = this.textureCache.get(margin)
    if (tex) return tex

    const canvas = document.createElement("canvas")
    canvas.width = CANVAS_W
    canvas.height = CANVAS_H
    const ctx = canvas.getContext("2d")!

    let text = TEXT_KO[margin] ?? "정확!"
    if (!isKoreanOverlayEnabled() && this.i18n) {
      try {
        const key = `HitMargin.${HitMargin[margin]}`
        const translated = this.i18n.t?.(key)
        if (translated && translated !== key) text = translated.toUpperCase()
      } catch {
        // keep fallback
      }
    }
    const color = COLOR[margin] ?? "#ffffff"

    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H)
    ctx.font = '600 38px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Google Sans Code", sans-serif'
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.shadowColor = "rgba(0,0,0,0.5)"
    ctx.shadowBlur = 4
    ctx.shadowOffsetY = 1.5
    ctx.fillStyle = color
    ctx.fillText(text, CANVAS_W / 2, CANVAS_H / 2, CANVAS_W - 16)

    tex = new CanvasTexture(canvas)
    tex.needsUpdate = true
    this.textureCache.set(margin, tex)
    return tex
  }
}
