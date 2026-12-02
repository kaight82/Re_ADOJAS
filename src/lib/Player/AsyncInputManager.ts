import type { InputQueue } from "./types"
import { playInstantTouchHitsound } from "../ipadConfig"

export type AsyncInputType = "down" | "up"

export interface AsyncInputEvent {
  type: AsyncInputType
  perfTime: number
}

function isToolkitTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-ipad-toolkit]") !== null
}

export class AsyncInputManager implements InputQueue {
  private queue: AsyncInputEvent[] = []
  private attached: boolean = false
  private heldKeys: Set<string> = new Set()
  private heldPointers: Set<number> = new Set()

  private push(type: AsyncInputType, stamp: number): void {
    this.queue.push({ type, perfTime: stamp })
  }

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat) return
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
    if (isToolkitTarget(e.target)) return
    this.heldKeys.add(e.code)
    playInstantTouchHitsound()
    this.push("down", eventStamp(e))
  }

  private readonly onKeyUp = (e: KeyboardEvent) => {
    if (!this.heldKeys.delete(e.code)) return
    this.push("up", eventStamp(e))
  }

  private readonly onPointerDown = (e: PointerEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
    if (isToolkitTarget(e.target)) return
    this.heldPointers.add(e.pointerId)
    playInstantTouchHitsound()
    this.push("down", eventStamp(e))
  }

  private readonly onPointerUp = (e: PointerEvent) => {
    if (!this.heldPointers.delete(e.pointerId)) return
    this.push("up", eventStamp(e))
  }

  private readonly onPointerCancel = (e: PointerEvent) => {
    if (!this.heldPointers.delete(e.pointerId)) return
    this.push("up", eventStamp(e))
  }

  private readonly releaseAllHeld = () => {
    const count = this.heldKeys.size + this.heldPointers.size
    if (count === 0) return
    this.heldKeys.clear()
    this.heldPointers.clear()
    const now = performance.now()
    for (let i = 0; i < count; i++) this.push("up", now)
  }

  private readonly onWindowBlur = () => {
    this.releaseAllHeld()
  }

  private readonly onVisibilityChange = () => {
    if (document.visibilityState === "hidden") this.releaseAllHeld()
  }

  public attach(): void {
    if (this.attached) return
    this.attached = true
    window.addEventListener("keydown", this.onKeyDown, { capture: true })
    window.addEventListener("keyup", this.onKeyUp, { capture: true })
    window.addEventListener("pointerdown", this.onPointerDown, { capture: true })
    window.addEventListener("pointerup", this.onPointerUp, { capture: true })
    window.addEventListener("pointercancel", this.onPointerCancel, { capture: true })
    window.addEventListener("blur", this.onWindowBlur)
    document.addEventListener("visibilitychange", this.onVisibilityChange)
  }

  public detach(): void {
    if (!this.attached) return
    this.attached = false
    window.removeEventListener("keydown", this.onKeyDown, { capture: true })
    window.removeEventListener("keyup", this.onKeyUp, { capture: true })
    window.removeEventListener("pointerdown", this.onPointerDown, { capture: true })
    window.removeEventListener("pointerup", this.onPointerUp, { capture: true })
    window.removeEventListener("pointercancel", this.onPointerCancel, { capture: true })
    window.removeEventListener("blur", this.onWindowBlur)
    document.removeEventListener("visibilitychange", this.onVisibilityChange)
    this.heldKeys.clear()
    this.heldPointers.clear()
  }

  public drain(): AsyncInputEvent[] {
    if (this.queue.length === 0) return EMPTY
    const q = this.queue
    this.queue = []
    return q
  }

  public get pendingCount(): number {
    return this.queue.length
  }

  public shiftPendingTime(deltaMs: number): void {
    if (deltaMs === 0 || this.queue.length === 0) return
    for (let i = 0; i < this.queue.length; i++) this.queue[i].perfTime += deltaMs
  }

  public clear(): void {
    this.queue.length = 0
    this.heldKeys.clear()
    this.heldPointers.clear()
  }
}

const EMPTY: AsyncInputEvent[] = []

function eventStamp(e: Event): number {
  const ts = e.timeStamp
  if (typeof ts === "number" && ts > 0 && ts <= performance.now() + 500) return ts
  return performance.now()
}
