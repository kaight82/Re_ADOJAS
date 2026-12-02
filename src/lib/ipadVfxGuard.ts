// src/lib/ipadVfxGuard.ts
export interface IpadVfxGuardSettings {
  disableVfx: boolean;         // 블룸·왜곡(VFX) 셰이더 강제 차단 (기본 true)
  preventWhiteout: boolean;    // 하얀 섬광/과노출 차단
  autoResetOnRestart: boolean; // 재시작 시 셰이더 잔상 자동 초기화
  hitsoundEnabled: boolean;    // 초저지연 타건음 켜기
  maxDpr: number;              // iPad 해상도 배율 상한 (GPU 부하·음 끊김 방지)
}

interface TrackedUniform {
  gl: WebGLRenderingContext | WebGL2RenderingContext;
  program: WebGLProgram;
  location: WebGLUniformLocation;
  name: string;
  kind: 'vfx' | 'flash';
}

// v2로 키를 변경해 기존 false 캐시를 초기화하고 기본 차단 상태로 즉시 적용
const STORAGE_KEY = 're_adojas_ipad_vfx_guard_v2';

const DEFAULT_SETTINGS: IpadVfxGuardSettings = {
  disableVfx: true,
  preventWhiteout: true,
  autoResetOnRestart: true,
  hitsoundEnabled: true,
  maxDpr: 1.25,
};

const POST_SHADER_SOURCE_REGEX =
  /(tDiffuse|glitch|aberration|chromatic|fisheye|hallOfMirrors|mosaic|pixelate|scanline|vhs|radialBlur|gaussian|posterize|bloom|sepia|invert|screenScroll|waveDistort|vignette)/i;

const VFX_UNIFORM_REGEX =
  /^(u_?)?(glitch|aberration|chromatic|fisheye|distortion|distort|hall|mirror|mosaic|pixelate|pixelSize|invert|sepia|grayscale|greyscale|blur|radialBlur|gaussian|wave|ripple|scanline|vhs|led|posterize|funk|tunnel|filterIntensity|effectIntensity|vfxIntensity|aberrationAmount|glitchAmount|bloomStrength|bloomIntensity|bloomThreshold)$/i;

const FLASH_UNIFORM_REGEX =
  /^(u_?)?(flash|flashAlpha|flashOpacity|flashIntensity|whiteout|exposure|overexpose)$/i;

const GENERIC_POST_INTENSITY_REGEX = /^(u_?)?(intensity|amount|strength|factor|power|mixAmount)$/i;

let currentSettings: IpadVfxGuardSettings = loadSettings();
let installed = false;

const programKindCache = new WeakMap<WebGLProgram, 'postprocess' | 'scene'>();
const uniformMetaMap = new WeakMap<
  WebGLUniformLocation,
  { program: WebGLProgram; name: string }
>();
const trackedUniforms = new Map<string, TrackedUniform>();

// 초저지연 WebAudio 타건음 엔진 (외부 WAV 로딩 실패 없이 0ms 즉시 반응)
let hitAudioCtx: AudioContext | null = null;
let lastHitsoundAt = 0;

function ensureHitAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!hitAudioCtx) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      hitAudioCtx = new AudioCtx({ latencyHint: 'interactive' });
    }
  }
  if (hitAudioCtx && hitAudioCtx.state === 'suspended') {
    hitAudioCtx.resume().catch(() => {});
  }
  return hitAudioCtx;
}

export function playIpadHitsound(): void {
  if (!currentSettings.hitsoundEnabled) return;
  const nowPerf = performance.now();
  // 터치 직후 판정 호출 시 이중 재생 방지 (22ms 쿨다운)
  if (nowPerf - lastHitsoundAt < 22) return;
  lastHitsoundAt = nowPerf;

  const ctx = ensureHitAudioContext();
  if (!ctx) return;

  const t = ctx.currentTime;

  // 1. 어택 클릭감 (얼불춤 기본 킥/클랩 타격감)
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(210, t);
  osc.frequency.exponentialRampToValueAtTime(52, t + 0.045);

  gain.gain.setValueAtTime(0.42, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.06);

  // 2. 고음역 타건 스냅
  const snapOsc = ctx.createOscillator();
  const snapGain = ctx.createGain();
  snapOsc.type = 'sine';
  snapOsc.frequency.setValueAtTime(1450, t);
  snapOsc.frequency.exponentialRampToValueAtTime(420, t + 0.018);

  snapGain.gain.setValueAtTime(0.22, t);
  snapGain.gain.exponentialRampToValueAtTime(0.001, t + 0.022);

  snapOsc.connect(snapGain);
  snapGain.connect(ctx.destination);
  snapOsc.start(t);
  snapOsc.stop(t + 0.025);
}

function loadSettings(): IpadVfxGuardSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<IpadVfxGuardSettings>;
    return {
      disableVfx: Boolean(parsed.disableVfx ?? DEFAULT_SETTINGS.disableVfx),
      preventWhiteout: Boolean(parsed.preventWhiteout ?? DEFAULT_SETTINGS.preventWhiteout),
      autoResetOnRestart: Boolean(parsed.autoResetOnRestart ?? DEFAULT_SETTINGS.autoResetOnRestart),
      hitsoundEnabled: Boolean(parsed.hitsoundEnabled ?? DEFAULT_SETTINGS.hitsoundEnabled),
      maxDpr:
        typeof parsed.maxDpr === 'number' && parsed.maxDpr >= 1 && parsed.maxDpr <= 2
          ? parsed.maxDpr
          : DEFAULT_SETTINGS.maxDpr,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function getVfxGuardSettings(): IpadVfxGuardSettings {
  return { ...currentSettings };
}

export function updateVfxGuardSettings(
  patch: Partial<IpadVfxGuardSettings>
): IpadVfxGuardSettings {
  currentSettings = { ...currentSettings, ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentSettings));
  } catch {
    // 무시
  }
  if (patch.disableVfx) {
    resetAllVfxState();
  }
  return getVfxGuardSettings();
}

function classifyProgram(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  program: WebGLProgram
): 'postprocess' | 'scene' {
  const cached = programKindCache.get(program);
  if (cached) return cached;

  let kind: 'postprocess' | 'scene' = 'scene';
  try {
    const shaders = gl.getAttachedShaders(program);
    if (shaders) {
      for (const sh of shaders) {
        const src = gl.getShaderSource(sh) ?? '';
        if (POST_SHADER_SOURCE_REGEX.test(src)) {
          kind = 'postprocess';
          break;
        }
      }
    }
  } catch {
    kind = 'scene';
  }
  programKindCache.set(program, kind);
  return kind;
}

function resolveUniformKind(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  program: WebGLProgram,
  name: string
): 'vfx' | 'flash' | null {
  if (FLASH_UNIFORM_REGEX.test(name)) return 'flash';
  if (VFX_UNIFORM_REGEX.test(name)) return 'vfx';
  if (GENERIC_POST_INTENSITY_REGEX.test(name)) {
    return classifyProgram(gl, program) === 'postprocess' ? 'vfx' : null;
  }
  return null;
}

export function resetAllVfxState(): number {
  let resetCount = 0;

  trackedUniforms.forEach((entry) => {
    try {
      const { gl, program, location } = entry;
      if (gl.isContextLost()) return;
      const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
      gl.useProgram(program);
      gl.uniform1f(location, 0);
      if (prevProgram && prevProgram !== program) {
        gl.useProgram(prevProgram);
      }
      resetCount++;
    } catch {
      // 무시
    }
  });

  document.querySelectorAll('canvas').forEach((canvas) => {
    const style = window.getComputedStyle(canvas);
    if (style.filter && style.filter !== 'none') {
      canvas.style.filter = 'none';
    }
  });

  window.dispatchEvent(new CustomEvent('re-adojas:vfx-reset', { detail: { resetCount } }));
  return resetCount;
}

function patchWebGLPrototype(
  proto: WebGLRenderingContext | WebGL2RenderingContext | undefined
): void {
  if (!proto) return;

  const origGetUniformLocation = proto.getUniformLocation;
  const origUniform1f = proto.uniform1f;
  const origUniform1i = proto.uniform1i;

  proto.getUniformLocation = function (
    this: WebGLRenderingContext | WebGL2RenderingContext,
    program: WebGLProgram,
    name: string
  ): WebGLUniformLocation | null {
    const loc = origGetUniformLocation.call(this, program, name);
    if (loc) {
      uniformMetaMap.set(loc, { program, name });
    }
    return loc;
  };

  proto.uniform1f = function (
    this: WebGLRenderingContext | WebGL2RenderingContext,
    location: WebGLUniformLocation | null,
    x: number
  ): void {
    if (!location) {
      origUniform1f.call(this, location, x);
      return;
    }

    const meta = uniformMetaMap.get(location);
    if (meta) {
      const kind = resolveUniformKind(this, meta.program, meta.name);
      if (kind) {
        const key = `${meta.name}::${kind}`;
        trackedUniforms.set(key, {
          gl: this,
          program: meta.program,
          location,
          name: meta.name,
          kind,
        });

        if (kind === 'vfx' && currentSettings.disableVfx) {
          origUniform1f.call(this, location, 0);
          return;
        }
        if (kind === 'flash' && (currentSettings.disableVfx || currentSettings.preventWhiteout)) {
          const clamped = currentSettings.disableVfx ? 0 : Math.min(Math.max(x, 0), 0.35);
          origUniform1f.call(this, location, clamped);
          return;
        }
      }
    }

    origUniform1f.call(this, location, x);
  };

  proto.uniform1i = function (
    this: WebGLRenderingContext | WebGL2RenderingContext,
    location: WebGLUniformLocation | null,
    x: number
  ): void {
    if (location && currentSettings.disableVfx) {
      const meta = uniformMetaMap.get(location);
      if (
        meta &&
        /^(u_?)?(enableFilter|useFilter|vfxEnabled|invertEnabled|glitchEnabled|bloomEnabled)$/i.test(
          meta.name
        )
      ) {
        origUniform1i.call(this, location, 0);
        return;
      }
    }
    origUniform1i.call(this, location, x);
  };
}

function installTouchAndFullscreenLock(): void {
  // 첫 터치 시 오디오 컨텍스트 잠금 해제 + 캔버스 터치 시 즉각 타건음
  window.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      ensureHitAudioContext();
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'CANVAS') {
        playIpadHitsound();
      }
    },
    { capture: true, passive: true }
  );

  // 화면 회전 잠금 시도 (PWA 모드에서 가로 고정)
  try {
    const orient = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    };
    orient?.lock?.('landscape').catch(() => {});
  } catch {
    // Safari 미지원 시 무시
  }

  // 일반 Safari 탭에서 열렸을 때만 홈 화면 추가(진짜 전체화면) 안내 표시
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: fullscreen)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;

  const isIpad =
    /iPad|Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1;

  if (isIpad && !isStandalone && !sessionStorage.getItem('adojas_pwa_tip_dismissed')) {
    window.addEventListener('DOMContentLoaded', () => {
      const banner = document.createElement('div');
      banner.style.cssText =
        'position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:99999;' +
        'background:rgba(15,23,42,0.92);color:#fff;padding:8px 14px;border-radius:999px;' +
        'font-size:12px;display:flex;align-items:center;gap:10px;border:1px solid rgba(255,255,255,0.2);' +
        'backdrop-filter:blur(8px);box-shadow:0 4px 16px rgba(0,0,0,0.4);';
      banner.innerHTML =
        '<span>아래로 내려도 전체화면 유지: 상단 공유(□↑) → <b>홈 화면에 추가</b>로 실행</span>' +
        '<button style="background:#3b82f6;color:#fff;border:none;border-radius:999px;padding:3px 9px;font-size:11px;font-weight:700;">닫기</button>';
      banner.querySelector('button')?.addEventListener('click', () => {
        sessionStorage.setItem('adojas_pwa_tip_dismissed', '1');
        banner.remove();
      });
      document.body.appendChild(banner);
    });
  }
}

function installIpadDprCap(): void {
  const isIpad =
    /iPad|Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  if (!isIpad) return;

  const nativeDpr = window.devicePixelRatio || 1;
  try {
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      get() {
        return Math.min(nativeDpr, currentSettings.maxDpr);
      },
    });
  } catch {
    // 무시
  }
}

declare global {
  interface Window {
    __RE_ADOJAS_IPAD__?: {
      getSettings: typeof getVfxGuardSettings;
      updateSettings: typeof updateVfxGuardSettings;
      resetVfx: typeof resetAllVfxState;
      playHitsound: typeof playIpadHitsound;
    };
  }
}

export function installIpadVfxGuard(): void {
  if (installed) return;
  installed = true;

  installIpadDprCap();
  patchWebGLPrototype(
    typeof WebGLRenderingContext !== 'undefined' ? WebGLRenderingContext.prototype : undefined
  );
  patchWebGLPrototype(
    typeof WebGL2RenderingContext !== 'undefined' ? WebGL2RenderingContext.prototype : undefined
  );
  installTouchAndFullscreenLock();

  window.__RE_ADOJAS_IPAD__ = {
    getSettings: getVfxGuardSettings,
    updateSettings: updateVfxGuardSettings,
    resetVfx: resetAllVfxState,
    playHitsound: playIpadHitsound,
  };
}
