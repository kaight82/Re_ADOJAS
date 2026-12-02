import { OggVorbisDecoder } from "@wasm-audio-decoders/ogg-vorbis"
import { IMusic } from "./types"

let sharedAudioContext: AudioContext | null = null

export function getSharedAudioContext(): AudioContext {
  if (!sharedAudioContext) {
    sharedAudioContext = new (window.AudioContext || (window as any).webkitAudioContext)()
  }
  return sharedAudioContext
}

export class HTMLAudioMusic implements IMusic {
  public audio: HTMLAudioElement
  private _isPlaying: boolean = false
  private _isPaused: boolean = false
  private _volume: number = 1
  private _pitch: number = 1
  private _src: string = ""
  private _fallbackHtmlMode: boolean = false

  private audioContext: AudioContext | null = null
  private gainNode: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private sourceNode: AudioBufferSourceNode | null = null
  private audioBuffer: AudioBuffer | null = null
  private dataArray: Uint8Array | null = null

  private contextStartTime: number = 0
  private audioStartOffset: number = 0
  private loadGeneration: number = 0
  private loadPromise: Promise<void> | null = null
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null

  constructor() {
    this.audio = new Audio()
    this.audio.preload = "auto"
    this.audio.crossOrigin = "anonymous"
  }

  private ensureAudioContext(): AudioContext {
    this.audioContext = getSharedAudioContext()
    if (this.audioContext.state === "suspended") {
      this.audioContext.resume().catch(() => {})
    }
    if (!this.gainNode) {
      this.gainNode = this.audioContext.createGain()
      this.gainNode.gain.value = this._volume
      this.analyser = this.audioContext.createAnalyser()
      this.analyser.fftSize = 256
      this.dataArray = new Uint8Array(this.analyser.frequencyBinCount)
      this.gainNode.connect(this.analyser)
      this.analyser.connect(this.audioContext.destination)
    }
    return this.audioContext
  }

  private stopSourceNode(): void {
    if (this.fallbackTimer !== null) {
      clearTimeout(this.fallbackTimer)
      this.fallbackTimer = null
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.onended = null
        this.sourceNode.stop()
        this.sourceNode.disconnect()
      } catch {
        // ignore already stopped node
      }
      this.sourceNode = null
    }
    if (this._fallbackHtmlMode) {
      this.audio.pause()
    }
  }

  private async decodeWithOggFallback(ctx: AudioContext, arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
    try {
      return await ctx.decodeAudioData(arrayBuffer.slice(0))
    } catch {
      const decoder = new OggVorbisDecoder()
      try {
        await decoder.ready
        const decoded = await decoder.decodeFile(new Uint8Array(arrayBuffer))
        const channels = Math.max(1, decoded.channelData.length)
        const frameCount = decoded.samplesDecoded || decoded.channelData[0]?.length || 0
        const sampleRate = decoded.sampleRate || ctx.sampleRate
        const outBuffer = ctx.createBuffer(channels, Math.max(1, frameCount), sampleRate)
        for (let ch = 0; ch < channels; ch++) {
          const srcCh = decoded.channelData[ch]
          if (srcCh) {
            const copy = new Float32Array(srcCh.length)
            copy.set(srcCh)
            outBuffer.copyToChannel(copy, ch)
          }
        }
        return outBuffer
      } finally {
        try {
          decoder.free()
        } catch {
          // ignore cleanup error
        }
      }
    }
  }

  load(src: string): void {
    this.stop()
    this._src = src
    this.audioBuffer = null
    this._fallbackHtmlMode = false

    if (!src) {
      this.loadPromise = null
      return
    }

    const gen = ++this.loadGeneration
    const ctx = this.ensureAudioContext()

    this.loadPromise = (async () => {
      try {
        const response = await fetch(src)
        const arrayBuffer = await response.arrayBuffer()
        if (gen !== this.loadGeneration) return
        const buffer = await this.decodeWithOggFallback(ctx, arrayBuffer)
        if (gen !== this.loadGeneration) return
        this.audioBuffer = buffer
      } catch (e) {
        console.warn("[HTMLAudioMusic] WebAudio/OGG decode failed, falling back to HTMLAudioElement:", e)
        if (gen !== this.loadGeneration) return
        this._fallbackHtmlMode = true
        this.audio.src = src
        this.audio.load()
      }
    })()
  }

  private startBufferPlayback(delaySec: number, offsetSec: number): void {
    const ctx = this.ensureAudioContext()
    if (this._fallbackHtmlMode) {
      this.stopSourceNode()
      const safeDelay = Math.max(0, delaySec)
      this.audio.currentTime = Math.max(0, offsetSec)
      this.audio.volume = this._volume
      this.audio.playbackRate = this._pitch
      this.audioStartOffset = Math.max(0, offsetSec)
      this.contextStartTime = ctx.currentTime + safeDelay
      this._isPlaying = true
      this._isPaused = false
      const startHtml = () => {
        if (!this._isPlaying || this._isPaused) return
        this.contextStartTime = ctx.currentTime
        this.audio.play().catch((err) => console.error("Audio play failed", err))
      }
      if (safeDelay <= 0.005) {
        startHtml()
      } else {
        this.fallbackTimer = setTimeout(startHtml, safeDelay * 1000)
      }
      return
    }

    if (!this.audioBuffer || !this.gainNode) return

    this.stopSourceNode()

    const safeDelay = Math.max(0, delaySec)
    const clampedOffset = Math.max(0, Math.min(offsetSec, Math.max(0, this.audioBuffer.duration - 0.001)))

    const node = ctx.createBufferSource()
    node.buffer = this.audioBuffer
    node.playbackRate.value = this._pitch
    node.connect(this.gainNode)

    const startAt = ctx.currentTime + safeDelay
    this.contextStartTime = startAt
    this.audioStartOffset = clampedOffset

    node.onended = () => {
      if (this.sourceNode === node && this._isPlaying) {
        this._isPlaying = false
        this._isPaused = false
      }
    }

    node.start(startAt, clampedOffset)
    this.sourceNode = node
    this._isPlaying = true
    this._isPaused = false
  }

  play(): void {
    this.playScheduled(0, this.audioStartOffset)
  }

  playScheduled(delay: number, offset: number = 0): void {
    this.ensureAudioContext()
    const safeDelay = Math.max(0, delay)
    this.audioStartOffset = Math.max(0, offset)
    this._isPlaying = true
    this._isPaused = false

    if (this.audioBuffer || this._fallbackHtmlMode) {
      this.startBufferPlayback(safeDelay, this.audioStartOffset)
      return
    }

    if (this.loadPromise) {
      const requestedAt = performance.now()
      const gen = this.loadGeneration
      this.loadPromise.then(() => {
        if (gen !== this.loadGeneration || !this._isPlaying || this._isPaused) return
        const elapsedSec = (performance.now() - requestedAt) / 1000
        const remainingDelay = safeDelay - elapsedSec
        if (remainingDelay >= 0) {
          this.startBufferPlayback(remainingDelay, this.audioStartOffset)
        } else {
          this.startBufferPlayback(0, this.audioStartOffset + (-remainingDelay) * this._pitch)
        }
      })
    }
  }

  pause(): void {
    if (this._isPlaying) {
      this.audioStartOffset = this.getAudioTime()
    }
    this.stopSourceNode()
    this._isPlaying = false
    this._isPaused = true
  }

  stop(): void {
    this.stopSourceNode()
    if (this._fallbackHtmlMode) {
      this.audio.currentTime = 0
    }
    this._isPlaying = false
    this._isPaused = false
    this.contextStartTime = 0
    this.audioStartOffset = 0
  }

  resume(): void {
    if (this._isPaused) {
      this.playScheduled(0, this.audioStartOffset)
    }
  }

  seek(position: number): void {
    const clamped = Math.max(0, position)
    this.audioStartOffset = clamped
    if (this._fallbackHtmlMode) {
      this.audio.currentTime = clamped
    }
    if (this._isPlaying && !this._isPaused) {
      this.startBufferPlayback(0, clamped)
    }
  }

  get position(): number {
    return this.getAudioTime()
  }

  getAudioTime(): number {
    if (this._fallbackHtmlMode && !this._isPlaying) {
      return this.audio.currentTime
    }
    if (!this.audioContext || !this._isPlaying || this._isPaused) {
      return this.audioStartOffset
    }
    const elapsed = this.audioContext.currentTime - this.contextStartTime
    if (elapsed <= 0) {
      return this.audioStartOffset
    }
    const calculated = this.audioStartOffset + elapsed * this._pitch
    const dur = this.duration
    if (dur > 0 && calculated > dur) {
      return dur
    }
    return Math.max(0, calculated)
  }

  get contextTime(): number {
    return this.audioContext?.currentTime ?? 0
  }

  get duration(): number {
    if (this.audioBuffer) return this.audioBuffer.duration
    return Number.isFinite(this.audio.duration) ? this.audio.duration : 0
  }

  get volume(): number {
    return this._volume
  }

  set volume(v: number) {
    this._volume = Math.max(0, Math.min(1, v))
    this.audio.volume = this._volume
    if (this.gainNode) {
      this.gainNode.gain.value = this._volume
    }
  }

  get pitch(): number {
    return this._pitch
  }

  set pitch(v: number) {
    if (this._isPlaying && !this._isPaused) {
      this.audioStartOffset = this.getAudioTime()
      this.contextStartTime = this.audioContext?.currentTime ?? this.contextStartTime
    }
    this._pitch = v
    this.audio.playbackRate = v
    if (this.sourceNode) {
      this.sourceNode.playbackRate.value = v
    }
  }

  get isPlaying(): boolean {
    return this._isPlaying && !this._isPaused
  }

  get isPaused(): boolean {
    return this._isPaused
  }

  get hasAudio(): boolean {
    return !!this._src
  }

  get amplitude(): number {
    if (!this.analyser || !this.dataArray || !this.isPlaying) return 0
    this.analyser.getByteTimeDomainData(this.dataArray as any)
    let sum = 0
    for (let i = 0; i < this.dataArray.length; i++) {
      const v = (this.dataArray[i] - 128) / 128
      sum += v * v
    }
    return Math.sqrt(sum / this.dataArray.length)
  }

  dispose(): void {
    this.stop()
    this.audioBuffer = null
    this._src = ""
    this.audio.src = ""
    this.audio.remove()
    if (this.gainNode) {
      try {
        this.gainNode.disconnect()
      } catch {
        // ignore
      }
      this.gainNode = null
    }
    if (this.analyser) {
      try {
        this.analyser.disconnect()
      } catch {
        // ignore
      }
      this.analyser = null
    }
  }
}
