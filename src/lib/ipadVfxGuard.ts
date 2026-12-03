```typescript
// src/lib/ipadVfxGuard.ts
// iPad Safari 최적화, 선명한 레티나 화질(2.0x), 얼불춤 스타일 타건음(킥+클랩), VFX/글로우 설정 관리

export interface IpadVfxGuardSettings {
  disableVfx: boolean;         // 화면 왜곡·거울·섬광(VFX) 차단 (기본 true)
  liteBloom: boolean;          // disableVfx 상태에서도 은은한 네온 블룸(35% 상한)은 유지
  preventWhiteout: boolean;    // 하얀 섬광/과노출 차단
  autoResetOnRestart: boolean; // 재시작 시 셰이더 잔상 자동 초기화
  hitsoundEnabled: boolean;    // 초저지연 타건음 켜기
  maxDpr: number;              // iPad 해상도 배율 상한 (2 = 레티나 원본 선명 화질)
}

// v3로 변경하여 이전 1.25 화질 제한 캐시를 초기화하고 선명 화질(2)을 즉시 적용
const STORAGE_KEY = 're_adojas_ipad_vfx_guard_v3';

const DEFAULT_SETTINGS: IpadVfxGuardSettings = {
  disableVfx: true,
  liteBloom: true,
  preventWhiteout: true,
  autoResetOnRestart: true,
  hitsoundEnabled: true,
  maxDpr: 2,
};

let currentSettings: IpadVfxGuardSettings = loadSettings();
let installed = false;

// 초저지연 WebAudio 타건음 엔진 (미리 생성한 노이즈 버퍼 재사용 → 고속 연타 시 렉 0)
let hitAudioCtx: AudioContext | null = null;
let clapNoiseBuffer: AudioBuffer | null = null;
let lastHitsoundAt = 0;

/**
 * AudioContext 초기화 및 박수(Clap)용 화이트 노이즈 버퍼 1회 선생성
 */
function ensureHitAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;

  try {
    if (!hitAudioCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        hitAudioCtx = new AudioCtx({ latencyHint: 'interactive' });
      }
    }

    if (hitAudioCtx && !clapNoiseBuffer) {
      const sampleRate = hitAudioCtx.sampleRate;
      const length = Math.max(1, Math.floor(sampleRate * 0.045)); // 45ms 짧은 클랩 버스트
      const buffer = hitAudioCtx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);

      for (let i = 0; i < length; i++) {
        // 지수 감쇠 엔벨로프를 미리 적용해 연타 시 CPU 연산 최소화
        const decay = Math.pow(1 - i / length, 2.3);
        data[i] = (Math.random() * 2 - 1) * decay;
      }
      clapNoiseBuffer = buffer;
    }

    if (hitAudioCtx && hitAudioCtx.state === 'suspended') {
      hitAudioCtx.resume().catch(() => {});
    }
  } catch {
    return null;
  }

  return hitAudioCtx;
}

/**
 * 얼불춤 특유의 묵직한 킥(Kick) + 찰진 클랩(Clap) + 클릭 어택 3단 합성 타건음
 */
export function playIpadHitsound(): void {
  if (!currentSettings.hitsoundEnabled) return;

  const nowPerf = performance.now();
  // 터치 직후 판정 호출 시 이중 재생 방지 (20ms 쿨다운)
  if (nowPerf - lastHitsoundAt < 20) return;
  lastHitsoundAt = nowPerf;

  const ctx = ensureHitAudioContext();
  if (!ctx) return;

  try {
    const t = ctx.currentTime;

    // 1. 묵직한 저음 킥 바디 (165Hz → 48Hz)
    const kickOsc = ctx.createOscillator();
    const kickGain = ctx.createGain();
    kickOsc.type = 'sine';
    kickOsc.frequency.setValueAtTime(165, t);
    kickOsc.frequency.exponentialRampToValueAtTime(48, t + 0.048);

    kickGain.gain.setValueAtTime(0.52, t);
    kickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.058);

    kickOsc.connect(kickGain);
    kickGain.connect(ctx.destination);
    kickOsc.start(t);
    kickOsc.stop(t + 0.062);

    // 2. 찰진 클랩/스네어 노이즈 (1850Hz 밴드패스 필터)
    if (clapNoiseBuffer) {
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = clapNoiseBuffer;

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.setValueAtTime(1850, t);
      bandpass.Q.setValueAtTime(1.15, t);

      const clapGain = ctx.createGain();
      clapGain.gain.setValueAtTime(0.36, t);
      clapGain.gain.exponentialRampToValueAtTime(0.001, t + 0.042);

      noiseSrc.connect(bandpass);
      bandpass.connect(clapGain);
      clapGain.connect(ctx.destination);
      noiseSrc.start(t);
      noiseSrc.stop(t + 0.046);
    }

    // 3. 정확한 박자감을 주는 고음 어택 클릭 (1150Hz → 360Hz)
    const clickOsc = ctx.createOscillator();
    const clickGain = ctx.createGain();
    clickOsc.type = 'triangle';
    clickOsc.frequency.setValueAtTime(1150, t);
    clickOsc.frequency.exponentialRampToValueAtTime(360, t + 0.014);

    clickGain.gain.setValueAtTime(0.22, t);
    clickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.018);

    clickOsc.connect(clickGain);
    clickGain.connect(ctx.destination);
    clickOsc.start(t);
    clickOsc.stop(t + 0.02);
  } catch {
    // 오디오 컨텍스트 일시 오류 무시
  }
}

function loadSettings(): IpadVfxGuardSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<IpadVfxGuardSettings>;
    return {
      disableVfx: Boolean(parsed.disableVfx ?? DEFAULT_SETTINGS.disableVfx),
      liteBloom: Boolean(parsed.liteBloom ?? DEFAULT_SETTINGS.liteBloom),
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
    // 스토리지 접근 불가 시 무시
  }
  if (patch.disableVfx) {
    resetAllVfxState();
  }
  return getVfxGuardSettings();
}

/**
 * 재시작·되감기 시 캔버스 CSS 필터 잔상 제거 및 리셋 이벤트 전파
 */
export function resetAllVfxState(): number {
  let resetCount = 0;

  try {
    document.querySelectorAll('canvas').forEach((canvas) => {
      const style = window.getComputedStyle(canvas);
      if (style.filter && style.filter !== 'none') {
        canvas.style.filter = 'none';
        resetCount++;
      }
    });

    window.dispatchEvent(new CustomEvent('re-adojas:vfx-reset', { detail: { resetCount } }));
  } catch {
    // 무시
  }

  return resetCount;
}

function installTouchAndFullscreenLock(): void {
  // 첫 터치 시 오디오 컨텍스트 잠금 해제 + 게임 캔버스 터치 시 즉각 타건음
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
      banner.setAttribute('role', 'status');
      banner.style.cssText =
        'position:fixed;bottom:14px;left:50%;transform:translateX(-50%);z-index:99999;' +
        'background:rgba(15,23,42,0.94);color:#fff;padding:8px 14px;border-radius:999px;' +
        'font-size:13px;display:flex;align-items:center;gap:12px;border:1px solid rgba(255,255,255,0.22);' +
        'backdrop-filter:blur(8px);box-shadow:0 4px 18px rgba(0,0,0,0.45);max-width:92vw;';
      banner.innerHTML =
        '<span>전체화면 유지: 상단 공유(□↑) → <b>홈 화면에 추가</b>로 실행</span>' +
        '<button type="button" aria-label="안내 닫기" style="background:#2563eb;color:#fff;border:none;border-radius:999px;min-height:36px;min-width:52px;padding:6px 14px;font-size:12px;font-weight:700;cursor:pointer;">닫기</button>';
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
  // 일반 타일·행성까지 검게 덮어쓰는 버그 방지를 위해 WebGL 프로토타입 후킹은 사용하지 않고,
  // Player.ts 내부에서 disableVfx / liteBloom / preventWhiteout을 직접 제어합니다.
  installTouchAndFullscreenLock();

  window.__RE_ADOJAS_IPAD__ = {
    getSettings: getVfxGuardSettings,
    updateSettings: updateVfxGuardSettings,
    resetVfx: resetAllVfxState,
    playHitsound: playIpadHitsound,
  };
}
```
