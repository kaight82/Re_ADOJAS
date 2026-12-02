// src/lib/ipadVfxGuard.ts
export interface IpadVfxGuardSettings {
  disableVfx: boolean;        // 화면 왜곡(VFX) 셰이더 차단
  preventWhiteout: boolean;   // 하얀 섬광/블룸으로 배경 날아감 방지
  autoResetOnRestart: boolean;// 재시작 시 셰이더 잔상 자동 초기화
  maxDpr: number;             // iPad 해상도 배율 상한 (1.25 ~ 2.0)
}

interface TrackedUniform {
  gl: WebGLRenderingContext | WebGL2RenderingContext;
  program: WebGLProgram;
  location: WebGLUniformLocation;
  name: string;
  kind: 'vfx' | 'flash';
}

const STORAGE_KEY = 're_adojas_ipad_vfx_guard_v1';

const DEFAULT_SETTINGS: IpadVfxGuardSettings = {
  disableVfx: false,
  preventWhiteout: true,
  autoResetOnRestart: true,
  maxDpr: 1.5,
};

// 후처리 왜곡 셰이더 판별 키워드 (일반 타일/행성 셰이더 오작동 방지)
const POST_SHADER_SOURCE_REGEX =
  /(tDiffuse|glitch|aberration|chromatic|fisheye|hallOfMirrors|mosaic|pixelate|scanline|vhs|radialBlur|gaussian|posterize|bloom|sepia|invert|screenScroll|waveDistort|vignette)/i;

// 차단 대상 왜곡 유니폼 이름
const VFX_UNIFORM_REGEX =
  /^(u_?)?(glitch|aberration|chromatic|fisheye|distortion|distort|hall|mirror|mosaic|pixelate|pixelSize|invert|sepia|grayscale|greyscale|blur|radialBlur|gaussian|wave|ripple|scanline|vhs|led|posterize|funk|tunnel|filterIntensity|effectIntensity|vfxIntensity|aberrationAmount|glitchAmount)$/i;

// 하얀 섬광/과노출 제한 대상 유니폼 이름
const FLASH_UNIFORM_REGEX =
  /^(u_?)?(flash|flashAlpha|flashOpacity|flashIntensity|bloomStrength|bloomIntensity|whiteout|exposure|overexpose)$/i;

// 일반 강도 이름 (후처리 프로그램으로 판별된 경우에만 적용)
const GENERIC_POST_INTENSITY_REGEX = /^(u_?)?(intensity|amount|strength|factor|power|mixAmount)$/i;

let currentSettings: IpadVfxGuardSettings = loadSettings();
let installed = false;

const programKindCache = new WeakMap<WebGLProgram, 'postprocess' | 'scene'>();
const uniformMetaMap = new WeakMap<
  WebGLUniformLocation,
  { program: WebGLProgram; name: string }
>();
const trackedUniforms = new Map<string, TrackedUniform>();
const activeContexts = new Set<WebGLRenderingContext | WebGL2RenderingContext>();

function loadSettings(): IpadVfxGuardSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<IpadVfxGuardSettings>;
    return {
      disableVfx: Boolean(parsed.disableVfx ?? DEFAULT_SETTINGS.disableVfx),
      preventWhiteout: Boolean(parsed.preventWhiteout ?? DEFAULT_SETTINGS.preventWhiteout),
      autoResetOnRestart: Boolean(parsed.autoResetOnRestart ?? DEFAULT_SETTINGS.autoResetOnRestart),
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
    // Safari 개인정보 보호 모드 등 무시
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

/**
 * 현재 활성화된 모든 WebGL 컨텍스트의 후처리/플래시 유니폼을 즉시 0으로 초기화
 */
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
      // 이미 삭제된 프로그램은 건너뜀
    }
  });

  // 화면 위 2D Flash 오버레이 캔버스가 남아 있는 경우 투명하게 초기화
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
    activeContexts.add(this);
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
        if (kind === 'flash' && currentSettings.preventWhiteout) {
          // 하얀 섬광으로 배경이 통째로 날아가는 현상 차단 (최대 0.45)
          const clamped = Math.min(Math.max(x, 0), 0.45);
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
      if (meta && /^(u_?)?(enableFilter|useFilter|vfxEnabled|invertEnabled|glitchEnabled)$/i.test(meta.name)) {
        origUniform1i.call(this, location, 0);
        return;
      }
    }
    origUniform1i.call(this, location, x);
  };
}

/**
 * iPad에서 오디오/재생 위치가 처음으로 돌아갈 때(재시작) 자동 감지하여 셰이더 잔상 제거
 */
function installAutoRestartDetector(): void {
  const lastTimeMap = new WeakMap<HTMLMediaElement, number>();

  const handleTimeCheck = (el: HTMLMediaElement) => {
    if (!currentSettings.autoResetOnRestart) return;
    const prev = lastTimeMap.get(el) ?? 0;
    const now = el.currentTime;
    lastTimeMap.set(el, now);

    // 1.5초 이상 재생하다가 0.35초 이전으로 되감겼으면 재시작으로 판단
    if (prev > 1.5 && now < 0.35) {
      resetAllVfxState();
    }
  };

  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    if (currentSettings.autoResetOnRestart && this.currentTime < 0.25) {
      resetAllVfxState();
    }
    this.addEventListener('timeupdate', () => handleTimeCheck(this), { passive: true });
    this.addEventListener('seeked', () => handleTimeCheck(this), { passive: true });
    return origPlay.call(this);
  };
}

/**
 * iPad Retina DPR 상한 적용 (575개 에셋 맵의 중간 프레임 드랍 완화)
 */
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
    // 브라우저가 재정의를 막는 경우 무시
  }
}

declare global {
  interface Window {
    __RE_ADOJAS_IPAD__?: {
      getSettings: typeof getVfxGuardSettings;
      updateSettings: typeof updateVfxGuardSettings;
      resetVfx: typeof resetAllVfxState;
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
  installAutoRestartDetector();

  window.__RE_ADOJAS_IPAD__ = {
    getSettings: getVfxGuardSettings,
    updateSettings: updateVfxGuardSettings,
    resetVfx: resetAllVfxState,
  };
}
