// src/lib/ipadVfxGuard.ts
// Re_ADOJAS iPad 통합 제어 모듈
// 1) 화질(Retina DPR) & 얼불춤 블룸/이펙트 활성화 (WebGL 전역 후킹 제거로 검은 트랙 버그 차단)
// 2) 아이패드 4:3·10:7 화면에서 16:9 가로 시야 자동 보정 + 시야 배율(fovScale) 조절
// 3) 터치 반응 타이밍(-ms 빠르게 / +ms 늦게) 실시간 조절 HUD + 초저지연 타건음

export interface IpadVfxGuardSettings {
  disableVfx: boolean;         // true: 화면 왜곡/블룸 차단, false: 얼불춤 기본 이펙트·블룸 유지
  preventWhiteout: boolean;    // 극단적인 하얀 섬광만 완화하여 배경/조명 애니메이션 보호
  autoResetOnRestart: boolean; // 재시작 시 CSS 필터·셰이더 잔상 자동 초기화
  hitsoundEnabled: boolean;    // 초저지연 WebAudio 타건음
  maxDpr: number;              // iPad Retina 해상도 배율 상한 (1.0 ~ 2.0)
  fit16x9OnIpad: boolean;      // 아이패드에서 16:9 PC 기준 가로 시야 자동 확보
  fovScale: number;            // 채보 시야 배율 (0.70 ~ 1.30, 낮을수록 더 넓게 보임)
  touchOffsetMs: number;       // 터치 반응 보정 (음수: 반응 빠르게, 양수: 반응 늦게)
}

// v5 키로 갱신하여 과거 저화질/VFX차단 캐시를 초기화하고 새 통합 기본값 적용
const STORAGE_KEY = 're_adojas_ipad_vfx_guard_v5';

const DEFAULT_SETTINGS: IpadVfxGuardSettings = {
  disableVfx: false,          // 얼불춤 특유의 블룸·반짝임 이펙트 기본 ON
  preventWhiteout: true,      // 배경이 하얗게 날아가는 과노출만 완화
  autoResetOnRestart: true,   // 재시작 시 잔상 자동 초기화
  hitsoundEnabled: false,     // 플레이어 기본 타건음과 중복 방지를 위해 기본 OFF (HUD에서 ON 가능)
  maxDpr: 2.0,                // iPad Retina 선명한 화질 유지
  fit16x9OnIpad: true,        // 아이패드 채보 좌우 잘림 방지 기본 ON
  fovScale: 1.0,              // 기본 시야 배율
  touchOffsetMs: -15,         // iPad Safari 기본 터치 스캔 지연(-15ms) 보정
};

let currentSettings: IpadVfxGuardSettings = loadSettings();
let installed = false;
let lastReportedHitErrorMs: number | null = null;
let hudUpdateCallback: (() => void) | null = null;

// 초저지연 WebAudio 보조 타건음 상태
let hitAudioCtx: AudioContext | null = null;
let lastHitsoundAt = 0;

function clampNumber(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function clampTouchOffset(val: number): number {
  return Math.round(clampNumber(val, -250, 250));
}

function clampFovScale(val: number): number {
  return Math.round(clampNumber(val, 0.7, 1.3) * 100) / 100;
}

function isIpadDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ||
    (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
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
        typeof parsed.maxDpr === 'number'
          ? clampNumber(parsed.maxDpr, 1.0, 2.5)
          : DEFAULT_SETTINGS.maxDpr,
      fit16x9OnIpad: Boolean(parsed.fit16x9OnIpad ?? DEFAULT_SETTINGS.fit16x9OnIpad),
      fovScale:
        typeof parsed.fovScale === 'number'
          ? clampFovScale(parsed.fovScale)
          : DEFAULT_SETTINGS.fovScale,
      touchOffsetMs:
        typeof parsed.touchOffsetMs === 'number'
          ? clampTouchOffset(parsed.touchOffsetMs)
          : DEFAULT_SETTINGS.touchOffsetMs,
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
  const nextPatch = { ...patch };
  if (typeof nextPatch.touchOffsetMs === 'number') {
    nextPatch.touchOffsetMs = clampTouchOffset(nextPatch.touchOffsetMs);
  }
  if (typeof nextPatch.fovScale === 'number') {
    nextPatch.fovScale = clampFovScale(nextPatch.fovScale);
  }
  if (typeof nextPatch.maxDpr === 'number') {
    nextPatch.maxDpr = clampNumber(nextPatch.maxDpr, 1.0, 2.5);
  }

  currentSettings = { ...currentSettings, ...nextPatch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(currentSettings));
  } catch {
    // Safari 개인정보 보호 모드 등 저장 불가 환경 무시
  }

  if (nextPatch.disableVfx) {
    resetAllVfxState();
  }
  if (
    nextPatch.fit16x9OnIpad !== undefined ||
    nextPatch.fovScale !== undefined ||
    nextPatch.maxDpr !== undefined
  ) {
    try {
      window.__RE_ADOJAS_RESIZE__?.();
    } catch {
      // 리사이즈 훅 미연결 시 무시
    }
  }

  hudUpdateCallback?.();
  return getVfxGuardSettings();
}

export function setTouchOffsetMs(ms: number): number {
  return updateVfxGuardSettings({ touchOffsetMs: ms }).touchOffsetMs;
}

export function adjustTouchOffsetMs(deltaMs: number): number {
  return setTouchOffsetMs(currentSettings.touchOffsetMs + deltaMs);
}

export function reportTouchHitError(errorMs: number): void {
  if (!Number.isFinite(errorMs)) return;
  lastReportedHitErrorMs = Math.round(errorMs);
  hudUpdateCallback?.();
}

/**
 * 재시작/정지 시 남은 CSS 필터 잔상을 초기화하고 플레이어에 리셋 이벤트 통지
 * (검은 트랙 버그를 유발하던 WebGL 전역 uniform 가로채기는 사용하지 않음)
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
    // DOM 접근 실패 무시
  }
  return resetCount;
}

/**
 * 초저지연 WebAudio 보조 타건음 (얼불춤 킥 + 스냅 사운드)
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
    if (hitAudioCtx && hitAudioCtx.state === 'suspended') {
      hitAudioCtx.resume().catch(() => {});
    }
    return hitAudioCtx;
  } catch {
    return null;
  }
}

export function playIpadHitsound(): void {
  if (!currentSettings.hitsoundEnabled) return;
  const nowPerf = performance.now();
  if (nowPerf - lastHitsoundAt < 20) return;
  lastHitsoundAt = nowPerf;

  const ctx = ensureHitAudioContext();
  if (!ctx) return;

  try {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(215, t);
    osc.frequency.exponentialRampToValueAtTime(54, t + 0.045);
    gain.gain.setValueAtTime(0.38, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.06);

    const snap = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snap.type = 'sine';
    snap.frequency.setValueAtTime(1450, t);
    snap.frequency.exponentialRampToValueAtTime(420, t + 0.018);
    snapGain.gain.setValueAtTime(0.2, t);
    snapGain.gain.exponentialRampToValueAtTime(0.001, t + 0.022);
    snap.connect(snapGain);
    snapGain.connect(ctx.destination);
    snap.start(t);
    snap.stop(t + 0.025);
  } catch {
    // 오디오 노드 생성 실패 무시
  }
}

/**
 * 오디오 되감기/재시작 감지 시 CSS 필터 잔상 자동 초기화
 */
function installAutoRestartDetector(): void {
  if (typeof HTMLMediaElement === 'undefined') return;
  const lastTimeMap = new WeakMap<HTMLMediaElement, number>();
  const boundElements = new WeakSet<HTMLMediaElement>();

  const handleTimeCheck = (el: HTMLMediaElement) => {
    if (!currentSettings.autoResetOnRestart) return;
    const prev = lastTimeMap.get(el) ?? 0;
    const now = el.currentTime;
    lastTimeMap.set(el, now);
    if (prev > 1.5 && now < 0.35) {
      resetAllVfxState();
    }
  };

  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    if (currentSettings.autoResetOnRestart && this.currentTime < 0.25) {
      resetAllVfxState();
    }
    if (!boundElements.has(this)) {
      boundElements.add(this);
      this.addEventListener('timeupdate', () => handleTimeCheck(this), { passive: true });
      this.addEventListener('seeked', () => handleTimeCheck(this), { passive: true });
    }
    return origPlay.call(this);
  };
}

/**
 * iPad Retina 해상도(DPR) 상한 제어
 */
function installIpadDprCap(): void {
  if (!isIpadDevice()) return;
  const nativeDpr = window.devicePixelRatio || 1;
  try {
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      get() {
        return Math.min(nativeDpr, currentSettings.maxDpr);
      },
    });
  } catch {
    // 브라우저가 재정의를 제한하는 경우 무시
  }
}

/**
 * iPad Safari 주소창 높이·회전 시 캔버스 실제 높이 및 16:9 비율 재동기화
 */
function installIpadViewportFix(): void {
  if (!isIpadDevice()) return;

  const syncHeight = () => {
    try {
      const h = window.visualViewport?.height || window.innerHeight;
      if (h > 0) {
        document.documentElement.style.height = `${h}px`;
        if (document.body) document.body.style.height = `${h}px`;
        const root = document.getElementById('root');
        if (root) root.style.height = `${h}px`;
      }
      window.__RE_ADOJAS_RESIZE__?.();
    } catch {
      // 무시
    }
  };

  window.addEventListener('resize', syncHeight, { passive: true });
  window.addEventListener(
    'orientationchange',
    () => {
      window.setTimeout(syncHeight, 140);
    },
    { passive: true }
  );
  window.visualViewport?.addEventListener('resize', syncHeight, { passive: true });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncHeight, { once: true });
  } else {
    syncHeight();
  }
}

/**
 * 캔버스 터치 시 보조 타건음(켜져 있을 때) 및 오디오 잠금 해제
 */
function installTouchAudioUnlock(): void {
  window.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      if (currentSettings.hitsoundEnabled) {
        ensureHitAudioContext();
        const target = e.target as HTMLElement | null;
        if (target && target.tagName === 'CANVAS') {
          playIpadHitsound();
        }
      }
    },
    { capture: true, passive: true }
  );
}

/**
 * 좌측 하단 통합 접이식 HUD:
 * - 터치 반응 타이밍 (-ms 빠르게 ↔ +ms 늦게)
 * - 아이패드 16:9 화면 비율 보정 & 채보 시야 배율(fovScale)
 * - 얼불춤 블룸/이펙트 ON/OFF & 화이트아웃 완화 & 보조 타건음
 * - 즉시 재시작 버튼
 */
function installIntegratedQuickHUD(): void {
  if (typeof document === 'undefined') return;

  const mount = () => {
    if (document.getElementById('adojas-ipad-quick-hud')) return;

    let expanded = false;

    const root = document.createElement('div');
    root.id = 'adojas-ipad-quick-hud';
    root.style.cssText =
      'position:fixed;left:12px;bottom:14px;z-index:99990;' +
      'font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",sans-serif;' +
      'user-select:none;-webkit-user-select:none;touch-action:manipulation;';

    // HUD 터치가 게임 캔버스 판정으로 전달되지 않도록 차단
    const blockGameTouch = (e: Event) => e.stopPropagation();
    root.addEventListener('pointerdown', blockGameTouch);
    root.addEventListener('pointerup', blockGameTouch);
    root.addEventListener('touchstart', blockGameTouch, { passive: true });
    root.addEventListener('click', blockGameTouch);

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.style.cssText =
      'background:rgba(15,23,42,0.84);color:#f8fafc;border:1px solid rgba(255,255,255,0.22);' +
      'border-radius:999px;padding:6px 12px;font-size:12px;font-weight:700;' +
      'backdrop-filter:blur(8px);box-shadow:0 4px 12px rgba(0,0,0,0.35);cursor:pointer;';

    const panel = document.createElement('div');
    panel.style.cssText =
      'display:none;background:rgba(15,23,42,0.95);color:#f8fafc;' +
      'border:1px solid rgba(255,255,255,0.22);border-radius:14px;padding:12px;' +
      'width:288px;backdrop-filter:blur(12px);box-shadow:0 10px 28px rgba(0,0,0,0.55);';

    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <span style="font-size:12px;font-weight:800;color:#93c5fd;">iPad 타이밍 · 화면 · 이펙트</span>
        <div style="display:flex;gap:6px;align-items:center;">
          <button id="aiq-retry" type="button" style="background:#2563eb;border:none;color:#fff;border-radius:7px;padding:3px 8px;font-size:11px;font-weight:700;cursor:pointer;">↻ 재시작</button>
          <button id="aiq-close" type="button" style="background:none;border:none;color:#94a3b8;font-size:13px;font-weight:700;cursor:pointer;">✕</button>
        </div>
      </div>

      <!-- 1. 터치 반응 타이밍 조절 -->
      <div style="background:rgba(30,41,59,0.75);border-radius:10px;padding:8px 10px;margin-bottom:8px;">
        <div id="aiq-touch-status" style="font-size:12px;font-weight:800;text-align:center;color:#fff;margin-bottom:2px;"></div>
        <div id="aiq-last-err" style="font-size:10px;text-align:center;color:#cbd5e1;margin-bottom:6px;">음수(-): 반응 빠르게 · 양수(+): 반응 늦게</div>
        <input id="aiq-touch-slider" type="range" min="-150" max="150" step="1" style="width:100%;margin-bottom:6px;accent-color:#3b82f6;" />
        <div style="display:flex;gap:4px;">
          <button data-tdelta="-10" type="button" style="flex:1;padding:5px 0;border-radius:7px;border:1px solid rgba(255,255,255,0.16);background:#0f172a;color:#93c5fd;font-size:11px;font-weight:700;">-10</button>
          <button data-tdelta="-2" type="button" style="flex:1;padding:5px 0;border-radius:7px;border:1px solid rgba(255,255,255,0.16);background:#0f172a;color:#93c5fd;font-size:11px;font-weight:700;">-2</button>
          <button id="aiq-touch-reset" type="button" style="flex:1;padding:5px 0;border-radius:7px;border:1px solid rgba(255,255,255,0.16);background:#334155;color:#fff;font-size:11px;font-weight:700;">0ms</button>
          <button data-tdelta="2" type="button" style="flex:1;padding:5px 0;border-radius:7px;border:1px solid rgba(255,255,255,0.16);background:#0f172a;color:#fca5a5;font-size:11px;font-weight:700;">+2</button>
          <button data-tdelta="10" type="button" style="flex:1;padding:5px 0;border-radius:7px;border:1px solid rgba(255,255,255,0.16);background:#0f172a;color:#fca5a5;font-size:11px;font-weight:700;">+10</button>
        </div>
      </div>

      <!-- 2. 화면 비율 및 시야 배율 -->
      <div style="background:rgba(30,41,59,0.75);border-radius:10px;padding:8px 10px;margin-bottom:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
          <span id="aiq-fov-label" style="font-size:11px;font-weight:700;color:#e2e8f0;">채보 시야 배율: 100%</span>
          <button id="aiq-fov-reset" type="button" style="background:#334155;border:none;color:#fff;border-radius:6px;padding:2px 7px;font-size:10px;font-weight:700;">기본</button>
        </div>
        <input id="aiq-fov-slider" type="range" min="0.70" max="1.30" step="0.05" style="width:100%;margin-bottom:4px;accent-color:#10b981;" />
        <div style="display:flex;justify-content:space-between;font-size:10px;color:#94a3b8;">
          <span>◀ 넓게 보기 (잘림 방지)</span>
          <span>크게 보기 ▶</span>
        </div>
      </div>

      <!-- 3. 토글 스위치들 -->
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        <button id="aiq-toggle-ratio" type="button" style="padding:6px 8px;border-radius:8px;border:1px solid rgba(255,255,255,0.16);font-size:11px;font-weight:700;cursor:pointer;"></button>
        <button id="aiq-toggle-vfx" type="button" style="padding:6px 8px;border-radius:8px;border:1px solid rgba(255,255,255,0.16);font-size:11px;font-weight:700;cursor:pointer;"></button>
        <button id="aiq-toggle-white" type="button" style="padding:6px 8px;border-radius:8px;border:1px solid rgba(255,255,255,0.16);font-size:11px;font-weight:700;cursor:pointer;"></button>
        <button id="aiq-toggle-hit" type="button" style="padding:6px 8px;border-radius:8px;border:1px solid rgba(255,255,255,0.16);font-size:11px;font-weight:700;cursor:pointer;"></button>
      </div>
    `;

    const touchStatusEl = panel.querySelector('#aiq-touch-status') as HTMLDivElement;
    const lastErrEl = panel.querySelector('#aiq-last-err') as HTMLDivElement;
    const touchSliderEl = panel.querySelector('#aiq-touch-slider') as HTMLInputElement;
    const fovLabelEl = panel.querySelector('#aiq-fov-label') as HTMLSpanElement;
    const fovSliderEl = panel.querySelector('#aiq-fov-slider') as HTMLInputElement;
    const btnRatio = panel.querySelector('#aiq-toggle-ratio') as HTMLButtonElement;
    const btnVfx = panel.querySelector('#aiq-toggle-vfx') as HTMLButtonElement;
    const btnWhite = panel.querySelector('#aiq-toggle-white') as HTMLButtonElement;
    const btnHit = panel.querySelector('#aiq-toggle-hit') as HTMLButtonElement;

    const styleToggle = (btn: HTMLButtonElement, active: boolean, text: string) => {
      btn.textContent = text;
      btn.style.background = active ? '#1d4ed8' : '#1e293b';
      btn.style.color = active ? '#ffffff' : '#94a3b8';
    };

    const refresh = () => {
      const ms = currentSettings.touchOffsetMs;
      const sign = ms > 0 ? `+${ms}` : `${ms}`;
      const label = ms < 0 ? '빠르게' : ms > 0 ? '늦게' : '기본';

      pill.textContent = `터치 ${sign}ms · 시야 ${Math.round(currentSettings.fovScale * 100)}%`;
      touchStatusEl.textContent = `터치 반응 보정: ${sign}ms (${label})`;
      touchSliderEl.value = String(ms);

      if (lastReportedHitErrorMs !== null) {
        const eSign =
          lastReportedHitErrorMs > 0 ? `+${lastReportedHitErrorMs}` : `${lastReportedHitErrorMs}`;
        const guide =
          Math.abs(lastReportedHitErrorMs) <= 8
            ? '정확함!'
            : lastReportedHitErrorMs > 0
              ? '느림 → (-) 버튼'
              : '빠름 → (+) 버튼';
        lastErrEl.textContent = `직전 판정 오차: ${eSign}ms (${guide})`;
      }

      fovLabelEl.textContent = `채보 시야 배율: ${Math.round(currentSettings.fovScale * 100)}%`;
      fovSliderEl.value = String(currentSettings.fovScale);

      styleToggle(
        btnRatio,
        currentSettings.fit16x9OnIpad,
        `16:9 비율 ${currentSettings.fit16x9OnIpad ? 'ON' : 'OFF'}`
      );
      styleToggle(
        btnVfx,
        !currentSettings.disableVfx,
        `블룸/이펙트 ${!currentSettings.disableVfx ? 'ON' : 'OFF'}`
      );
      styleToggle(
        btnWhite,
        currentSettings.preventWhiteout,
        `섬광 완화 ${currentSettings.preventWhiteout ? 'ON' : 'OFF'}`
      );
      styleToggle(
        btnHit,
        currentSettings.hitsoundEnabled,
        `보조 타건음 ${currentSettings.hitsoundEnabled ? 'ON' : 'OFF'}`
      );
    };

    hudUpdateCallback = refresh;

    pill.addEventListener('click', () => {
      expanded = true;
      panel.style.display = 'block';
      pill.style.display = 'none';
      refresh();
    });

    panel.querySelector('#aiq-close')?.addEventListener('click', () => {
      expanded = false;
      panel.style.display = 'none';
      pill.style.display = 'inline-block';
    });

    panel.querySelector('#aiq-retry')?.addEventListener('click', () => {
      try {
        window.__RE_ADOJAS_RETRY__?.();
      } catch {
        // 무시
      }
    });

    panel.querySelector('#aiq-touch-reset')?.addEventListener('click', () => {
      setTouchOffsetMs(0);
    });

    touchSliderEl.addEventListener('input', () => {
      setTouchOffsetMs(Number(touchSliderEl.value));
    });

    panel.querySelectorAll('button[data-tdelta]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number((btn as HTMLElement).dataset.tdelta || '0');
        adjustTouchOffsetMs(delta);
      });
    });

    fovSliderEl.addEventListener('input', () => {
      updateVfxGuardSettings({ fovScale: Number(fovSliderEl.value) });
    });

    panel.querySelector('#aiq-fov-reset')?.addEventListener('click', () => {
      updateVfxGuardSettings({ fovScale: 1.0 });
    });

    btnRatio.addEventListener('click', () => {
      updateVfxGuardSettings({ fit16x9OnIpad: !currentSettings.fit16x9OnIpad });
    });

    btnVfx.addEventListener('click', () => {
      updateVfxGuardSettings({ disableVfx: !currentSettings.disableVfx });
    });

    btnWhite.addEventListener('click', () => {
      updateVfxGuardSettings({ preventWhiteout: !currentSettings.preventWhiteout });
    });

    btnHit.addEventListener('click', () => {
      updateVfxGuardSettings({ hitsoundEnabled: !currentSettings.hitsoundEnabled });
    });

    root.appendChild(pill);
    root.appendChild(panel);
    document.body.appendChild(root);
    refresh();
  };

  if (document.body) {
    mount();
  } else {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  }
}

declare global {
  interface Window {
    __RE_ADOJAS_IPAD__?: {
      getSettings: typeof getVfxGuardSettings;
      updateSettings: typeof updateVfxGuardSettings;
      resetVfx: typeof resetAllVfxState;
      playHitsound: typeof playIpadHitsound;
      setTouchOffsetMs: typeof setTouchOffsetMs;
      adjustTouchOffsetMs: typeof adjustTouchOffsetMs;
      reportHitError: typeof reportTouchHitError;
    };
    __RE_ADOJAS_RESIZE__?: () => void;
    __RE_ADOJAS_RETRY__?: () => void;
  }
}

export function installIpadVfxGuard(): void {
  if (installed) return;
  installed = true;

  installIpadDprCap();
  installIpadViewportFix();
  installTouchAudioUnlock();
  installAutoRestartDetector();
  installIntegratedQuickHUD();

  window.__RE_ADOJAS_IPAD__ = {
    getSettings: getVfxGuardSettings,
    updateSettings: updateVfxGuardSettings,
    resetVfx: resetAllVfxState,
    playHitsound: playIpadHitsound,
    setTouchOffsetMs,
    adjustTouchOffsetMs,
    reportHitError: reportTouchHitError,
  };
}
