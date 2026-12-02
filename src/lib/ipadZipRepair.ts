// src/lib/ipadZipRepair.ts
import JSZip from 'jszip';

export interface ZipRepairOptions {
  resizeLargeImages?: boolean; // 1.2MB 이상 초대형 PNG 자동 리사이즈
  maxImageDimension?: number;  // 기본 1280px (iPad WebGL 안전선)
  largeImageBytes?: number;    // 기본 1.2MB
}

export interface ZipRepairReport {
  chosenChart: string | null;
  removedBackups: string[];
  fixedPathCount: number;
  resizedImages: string[];
  missingAssets: string[];
  audioFiles: string[];
  totalEntries: number;
  repairedFile: File;
}

const ASSET_KEYS = [
  'bgImage',
  'decorationImage',
  'songFilename',
  'bgVideo',
  'previewImage',
  'previewIcon',
  'image',
  'filename',
];

function normalizeKey(rawPath: string): string {
  return rawPath
    .normalize('NFC')
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '')
    .trim()
    .toLowerCase();
}

function basename(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] ?? path;
}

/**
 * 초대형 PNG를 iPad WebGL 안전 해상도로 리사이즈 (투명도 유지)
 */
async function resizeImageBlobIfNeeded(
  blob: Blob,
  maxDim: number
): Promise<Blob | null> {
  if (typeof createImageBitmap === 'undefined') return null;
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;

  if (width <= maxDim && height <= maxDim) {
    bitmap.close();
    return null;
  }

  const ratio = Math.min(maxDim / width, maxDim / height);
  const targetW = Math.max(1, Math.round(width * ratio));
  const targetH = Math.max(1, Math.round(height * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return null;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, targetW, targetH);
  bitmap.close();

  return await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((out) => resolve(out), 'image/png');
  });
}

/**
 * ADOFAI .zip 파일을 아이패드 최적화 + 누락 요소 자동 복구 상태로 수리
 */
export async function repairAdofaiZipForIpad(
  inputFile: File,
  options: ZipRepairOptions = {}
): Promise<ZipRepairReport> {
  const {
    resizeLargeImages = true,
    maxImageDimension = 1280,
    largeImageBytes = 1_200_000,
  } = options;

  const srcZip = await JSZip.loadAsync(inputFile);
  const outZip = new JSZip();

  const allEntries = Object.values(srcZip.files).filter((f) => !f.dir);
  const adofaiFiles = allEntries.filter((f) => /\.adofai$/i.test(f.name));

  // 1. main.adofai 최우선 선택, backup.adofai 제거
  const nonBackups = adofaiFiles.filter((f) => !/backup/i.test(basename(f.name)));
  const mainCandidate =
    nonBackups.find((f) => /^main\.adofai$/i.test(basename(f.name))) ??
    nonBackups[0] ??
    adofaiFiles[0] ??
    null;

  const removedBackups: string[] = [];
  const audioFiles: string[] = [];
  const resizedImages: string[] = [];

  // 2. 실제 파일 경로 룩업 테이블 생성 (전체 경로 + 파일명 기준, NFC/소문자 정규화)
  const exactLookup = new Map<string, string>();
  const baseLookup = new Map<string, string>();

  for (const entry of allEntries) {
    if (mainCandidate && entry.name !== mainCandidate.name && /\.adofai$/i.test(entry.name)) {
      removedBackups.push(entry.name);
      continue;
    }

    const cleanName = entry.name.normalize('NFC');
    exactLookup.set(normalizeKey(cleanName), cleanName);
    baseLookup.set(normalizeKey(basename(cleanName)), cleanName);

    if (/\.(ogg|mp3|wav|m4a)$/i.test(cleanName)) {
      audioFiles.push(cleanName);
    }

    if (entry.name === mainCandidate?.name) continue;

    // 3. 초대형 PNG 경량화 (iPad 메모리 초과 및 중간 끊김 방지)
    if (resizeLargeImages && /\.png$/i.test(cleanName)) {
      const rawBytes = await entry.async('uint8array');
      if (rawBytes.byteLength >= largeImageBytes) {
        try {
          const resized = await resizeImageBlobIfNeeded(
            new Blob([rawBytes], { type: 'image/png' }),
            maxImageDimension
          );
          if (resized && resized.size < rawBytes.byteLength) {
            outZip.file(cleanName, resized);
            resizedImages.push(cleanName);
            continue;
          }
        } catch {
          // 디코딩 실패 시 원본 그대로 유지
        }
      }
      outZip.file(cleanName, rawBytes);
    } else {
      const rawBytes = await entry.async('uint8array');
      outZip.file(cleanName, rawBytes);
    }
  }

  // 4. 선택된 .adofai 내부 이미지·오디오 경로를 실제 파일명과 1:1 교정
  //    (ADOFAI 특유의 비표준 JSON 쉼표에도 깨지지 않도록 키 기반 안전 치환)
  let fixedPathCount = 0;
  const missingSet = new Set<string>();

  if (mainCandidate) {
    let chartText = await mainCandidate.async('string');
    // UTF-8 BOM 제거
    chartText = chartText.replace(/^\uFEFF/, '');

    const keyGroup = ASSET_KEYS.join('|');
    const regex = new RegExp(`("(${keyGroup})"\\s*:\\s*")([^"\\r\\n]+)(")`, 'g');

    chartText = chartText.replace(
      regex,
      (fullMatch, prefix: string, _key: string, rawVal: string, suffix: string) => {
        if (!rawVal || rawVal.startsWith('#') || /^https?:\/\//i.test(rawVal)) {
          return fullMatch;
        }
        const norm = normalizeKey(rawVal);
        const normBase = normalizeKey(basename(rawVal));
        const matched = exactLookup.get(norm) ?? baseLookup.get(normBase);

        if (!matched) {
          missingSet.add(rawVal);
          return fullMatch;
        }

        const matchedFileName = basename(matched);
        if (matchedFileName !== rawVal) {
          fixedPathCount++;
          return `${prefix}${matchedFileName}${suffix}`;
        }
        return fullMatch;
      }
    );

    outZip.file(mainCandidate.name.normalize('NFC'), chartText);
  }

  // 5. iPad Safari에서 빠르게 생성되도록 STORE(무압축) 또는 레벨 1 압축 사용
  const repairedBlob = await outZip.generateAsync({
    type: 'blob',
    compression: 'STORE',
  });

  const baseName = inputFile.name.replace(/\.zip$/i, '');
  const repairedFile = new File([repairedBlob], `${baseName}_ipad_fixed.zip`, {
    type: 'application/zip',
    lastModified: Date.now(),
  });

  return {
    chosenChart: mainCandidate ? mainCandidate.name.normalize('NFC') : null,
    removedBackups,
    fixedPathCount,
    resizedImages,
    missingAssets: Array.from(missingSet),
    audioFiles,
    totalEntries: allEntries.length,
    repairedFile,
  };
}

/**
 * iPad Safari 안전 내보내기 (Export)
 * - 즉시 revokeObjectURL 호출 시 다운로드 실패하는 Safari 버그 방지
 */
export async function exportBlobForIpad(blob: Blob, filename: string): Promise<void> {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });

  // 1순위: 일반 앵커 다운로드 (60초 지연 해제로 Safari 다운로드 누락 방지)
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);

  // 2순위: 사용자가 Safari 팝업 차단을 켜둔 경우를 대비해 공유 시트 보조 제공은 옵션
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    // 앵커 다운로드와 중복 실행되지 않도록 에러 시에만 share 폴백으로 쓸 수 있게 유지
    return;
  }
}

/**
 * 수리된 .zip 파일을 현재 화면의 플레이어에 즉시 적용 (Apply)
 */
export function applyFileToPlayer(file: File): boolean {
  // 1. 페이지 내 파일 입력창(<input type="file">) 탐색
  const inputs = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type="file"]')
  );
  const targetInput =
    inputs.find((el) => /zip|adofai/i.test(el.accept || '')) ?? inputs[0];

  if (targetInput && typeof DataTransfer !== 'undefined') {
    const dt = new DataTransfer();
    dt.items.add(file);
    targetInput.files = dt.files;
    targetInput.dispatchEvent(new Event('input', { bubbles: true }));
    targetInput.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  // 2. 파일 입력창이 숨겨져 있거나 드래그&드롭 전용인 경우 Drop 이벤트 시뮬레이션
  const dropZone = document.querySelector<HTMLElement>('main, #root, body');
  if (dropZone && typeof DataTransfer !== 'undefined') {
    const dt = new DataTransfer();
    dt.items.add(file);
    const dropEvt = new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      dataTransfer: dt,
    });
    dropZone.dispatchEvent(dropEvt);
    return true;
  }

  return false;
}
