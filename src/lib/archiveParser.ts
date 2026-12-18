import JSZip from 'jszip';
import type { DateSource, PrivacyStatus } from '../types/archive';

export interface ParsedArchiveVideo {
  sourceId: string;
  fileHash: string;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  durationSec: number;
  width: number;
  height: number;
  isShort: boolean;
  originalUploadDate: string;
  originalTimestampMs: number;
  dateSource: DateSource;
  metadataComplete: boolean;
  caption: string;
  youtubeTitle: string;
  youtubeDescription: string;
  privacyStatus: PrivacyStatus;
  blob: Blob;
}

interface IgJsonMediaEntry {
  uri: string;
  basename: string;
  creationTimestampSec: number | null;
  caption: string;
  sourceId: string;
}

const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.webm', '.avi', '.mkv'];

function isVideoFilename(name: string): boolean {
  const lower = name.toLowerCase();
  return VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function guessMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.m4v')) return 'video/x-m4v';
  if (lower.endsWith('.avi')) return 'video/x-msvideo';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  return 'video/mp4';
}

// Instagram JSON exports encode UTF-8 bytes as Latin-1 escape sequences (\u00f0\u009f...)
export function decodeInstagramText(raw: string): string {
  if (!raw) return '';
  try {
    const bytes = new Uint8Array(raw.length);
    let hasHighLatin1 = false;
    for (let i = 0; i < raw.length; i++) {
      const code = raw.charCodeAt(i);
      if (code > 255) {
        return raw;
      }
      if (code >= 0x80) hasHighLatin1 = true;
      bytes[i] = code;
    }
    if (!hasHighLatin1) return raw;
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return raw;
  }
}

export async function computeSha256Hex(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function probeVideoDimensions(
  blob: Blob,
): Promise<{ durationSec: number; width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;

    const finish = (durationSec: number, width: number, height: number) => {
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      resolve({ durationSec, width, height });
    };

    const timeout = window.setTimeout(() => finish(0, 0, 0), 3500);

    video.onloadedmetadata = () => {
      window.clearTimeout(timeout);
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      finish(duration, video.videoWidth || 0, video.videoHeight || 0);
    };

    video.onerror = () => {
      window.clearTimeout(timeout);
      finish(0, 0, 0);
    };

    video.src = url;
  });
}

export async function extractVideoFrameThumbnail(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    const finish = (dataUrl: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      video.removeAttribute('src');
      resolve(dataUrl);
    };

    const captureFrame = () => {
      try {
        const vw = video.videoWidth || 180;
        const vh = video.videoHeight || 320;
        if (vw === 0 || vh === 0) return;
        const maxW = 200;
        const scale = Math.min(1, maxW / vw);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL('image/jpeg', 0.72));
      } catch {
        finish(null);
      }
    };

    const timer = window.setTimeout(() => finish(null), 4500);

    video.onloadeddata = () => {
      try {
        const targetTime =
          Number.isFinite(video.duration) && video.duration > 0.5 ? 0.25 : 0;
        if (targetTime === 0) {
          captureFrame();
        } else {
          video.currentTime = targetTime;
        }
      } catch {
        captureFrame();
      }
    };

    video.onseeked = captureFrame;
    video.onerror = () => finish(null);
    video.src = url;
    video.load();
  });
}

function parseTimestampFromFilename(filename: string): number | null {
  // Matches YYYY-MM-DD or YYYYMMDD_HHMMSS patterns common in saved reels/posts
  const isoMatch = filename.match(/(20\d{2})[-_](\d{2})[-_](\d{2})(?:[-_T](\d{2})[-_]?(\d{2})[-_]?(\d{2}))?/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const hour = Number(isoMatch[4] ?? 12);
    const min = Number(isoMatch[5] ?? 0);
    const sec = Number(isoMatch[6] ?? 0);
    const ms = Date.UTC(year, month, day, hour, min, sec);
    if (!Number.isNaN(ms)) return ms;
  }

  const compactMatch = filename.match(/(20\d{2})(\d{2})(\d{2})[_-]?(\d{2})(\d{2})(\d{2})?/);
  if (compactMatch) {
    const year = Number(compactMatch[1]);
    const month = Number(compactMatch[2]) - 1;
    const day = Number(compactMatch[3]);
    const hour = Number(compactMatch[4] ?? 12);
    const min = Number(compactMatch[5] ?? 0);
    const sec = Number(compactMatch[6] ?? 0);
    const ms = Date.UTC(year, month, day, hour, min, sec);
    if (!Number.isNaN(ms)) return ms;
  }

  return null;
}

function extractIgMediaEntriesFromJson(jsonObj: unknown): IgJsonMediaEntry[] {
  const results: IgJsonMediaEntry[] = [];

  const pushMedia = (
    uri: unknown,
    ts: unknown,
    caption: unknown,
    parentTitle?: unknown,
    idHint?: unknown,
  ) => {
    if (typeof uri !== 'string' || !uri.trim()) return;
    const normalizedUri = uri.replace(/\\/g, '/').replace(/^\/+/, '');
    const basename = normalizedUri.split('/').pop() ?? normalizedUri;
    if (!isVideoFilename(basename)) return;

    const numTs = typeof ts === 'number' && ts > 0 ? ts : null;
    const rawCaption =
      typeof caption === 'string' && caption.trim()
        ? caption
        : typeof parentTitle === 'string'
          ? parentTitle
          : '';
    const decodedCaption = decodeInstagramText(rawCaption).trim();

    results.push({
      uri: normalizedUri,
      basename: basename.toLowerCase(),
      creationTimestampSec: numTs,
      caption: decodedCaption,
      sourceId:
        typeof idHint === 'string' && idHint
          ? idHint
          : normalizedUri,
    });
  };

  const walk = (node: unknown, parentCaption?: string, parentTs?: number) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, parentCaption, parentTs);
      }
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      const ownTitle = typeof obj.title === 'string' ? obj.title : parentCaption;
      const ownTs =
        typeof obj.creation_timestamp === 'number'
          ? obj.creation_timestamp
          : typeof obj.taken_at === 'number'
            ? obj.taken_at
            : parentTs;

      if (typeof obj.uri === 'string') {
        pushMedia(obj.uri, ownTs, obj.title, ownTitle, obj.id ?? obj.uri);
      }
      if (typeof obj.path === 'string' && isVideoFilename(obj.path)) {
        pushMedia(obj.path, ownTs, obj.caption ?? obj.title, ownTitle, obj.id ?? obj.path);
      }

      if (Array.isArray(obj.media)) {
        for (const m of obj.media) {
          walk(m, ownTitle, ownTs);
        }
      }

      for (const [k, v] of Object.entries(obj)) {
        if (k === 'media') continue;
        if (v && typeof v === 'object') {
          walk(v, ownTitle, ownTs);
        }
      }
    }
  };

  walk(jsonObj);
  return results;
}

export function formatYouTubeTitle(
  caption: string,
  originalFilename: string,
  isoDate: string,
  profileUsername: string,
): string {
  const firstLine = caption
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);

  if (firstLine) {
    return firstLine.slice(0, 100);
  }
  const datePart = isoDate.slice(0, 10);
  const cleanFile = originalFilename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const fallback = `${cleanFile || 'Archive Clip'} (${datePart} · @${profileUsername})`;
  return fallback.slice(0, 100);
}

export function formatYouTubeDescription(
  caption: string,
  _profileUsername?: string,
  _isoDate?: string,
  _originalFilename?: string,
  _isShort?: boolean,
): string {
  return caption.trim().slice(0, 5000);
}

function buildLookupMaps(entries: IgJsonMediaEntry[]) {
  const byUri = new Map<string, IgJsonMediaEntry>();
  const byBasename = new Map<string, IgJsonMediaEntry>();
  for (const e of entries) {
    byUri.set(e.uri.toLowerCase(), e);
    if (!byBasename.has(e.basename)) {
      byBasename.set(e.basename, e);
    }
  }
  return { byUri, byBasename };
}

function findMatchingMetadata(
  relativePath: string,
  filename: string,
  maps: ReturnType<typeof buildLookupMaps>,
): IgJsonMediaEntry | undefined {
  const normPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  if (maps.byUri.has(normPath)) return maps.byUri.get(normPath);

  // Also check suffix match in case ZIP root has an outer folder name
  for (const [uri, entry] of maps.byUri.entries()) {
    if (normPath.endsWith(uri) || uri.endsWith(normPath)) {
      return entry;
    }
  }

  return maps.byBasename.get(filename.toLowerCase());
}

export async function parseInstagramZipArchive(
  zipFile: File,
  profileUsername: string,
  defaultPrivacy: PrivacyStatus,
  onProgress?: (message: string, completed: number, total: number) => void,
): Promise<{ videos: ParsedArchiveVideo[]; jsonEntriesFound: number; warningMessages: string[] }> {
  onProgress?.(`Opening ${zipFile.name}...`, 0, 1);
  const zip = await JSZip.loadAsync(zipFile);

  const jsonEntries: IgJsonMediaEntry[] = [];
  const videoZipEntries: { path: string; entry: JSZip.JSZipObject }[] = [];
  const warningMessages: string[] = [];

  zip.forEach((relPath, zipEntry) => {
    if (zipEntry.dir) return;
    const lower = relPath.toLowerCase();
    if (lower.endsWith('.json') && !lower.includes('__macosx')) {
      // Queue json parsing below
    } else if (isVideoFilename(relPath) && !lower.includes('__macosx')) {
      videoZipEntries.push({ path: relPath, entry: zipEntry });
    }
  });

  // Parse all JSON files for metadata
  const jsonFiles: JSZip.JSZipObject[] = [];
  zip.forEach((relPath, zipEntry) => {
    if (!zipEntry.dir && relPath.toLowerCase().endsWith('.json') && !relPath.includes('__macosx')) {
      jsonFiles.push(zipEntry);
    }
  });

  for (const jf of jsonFiles) {
    try {
      const content = await jf.async('string');
      const parsed = JSON.parse(content);
      const found = extractIgMediaEntriesFromJson(parsed);
      jsonEntries.push(...found);
    } catch {
      // Ignore unrelated malformed JSON
    }
  }

  if (jsonEntries.length === 0 && videoZipEntries.length > 0) {
    warningMessages.push(
      'No Instagram JSON metadata files (posts_1.json / reels.json) matched inside the ZIP. Falling back to file timestamps.',
    );
  }

  const maps = buildLookupMaps(jsonEntries);
  const results: ParsedArchiveVideo[] = [];

  for (let i = 0; i < videoZipEntries.length; i++) {
    const { path: relPath, entry } = videoZipEntries[i];
    const filename = relPath.split('/').pop() ?? relPath;
    onProgress?.(`Inspecting ${filename}...`, i + 1, videoZipEntries.length);

    const blobRaw = await entry.async('blob');
    const mimeType = guessMimeType(filename);
    const blob = new Blob([blobRaw], { type: mimeType });
    const fileHash = await computeSha256Hex(blob);
    const dims = await probeVideoDimensions(blob);

    const matched = findMatchingMetadata(relPath, filename, maps);
    let timestampMs = 0;
    let dateSource: DateSource = 'manual_fallback';
    let metadataComplete = false;
    let caption = '';
    let sourceId = `${profileUsername}:${relPath}`;

    if (matched?.creationTimestampSec) {
      timestampMs = matched.creationTimestampSec * 1000;
      dateSource = 'instagram_json';
      metadataComplete = true;
      caption = matched.caption;
      sourceId = `${profileUsername}:${matched.sourceId}`;
    } else {
      const fromName = parseTimestampFromFilename(filename);
      if (fromName) {
        timestampMs = fromName;
        dateSource = 'filename_parsed';
      } else if (entry.date) {
        timestampMs = entry.date.getTime();
        dateSource = 'file_mtime';
      } else {
        timestampMs = Date.now();
        dateSource = 'manual_fallback';
      }
      caption = matched?.caption ?? '';
      metadataComplete = false;
    }

    const isoDate = new Date(timestampMs).toISOString();
    const isShort =
      dims.height > 0 &&
      dims.width > 0 &&
      dims.height >= dims.width &&
      (dims.durationSec === 0 || dims.durationSec <= 180);

    results.push({
      sourceId,
      fileHash,
      originalFilename: filename,
      mimeType,
      fileSize: blob.size,
      durationSec: dims.durationSec,
      width: dims.width,
      height: dims.height,
      isShort,
      originalUploadDate: isoDate,
      originalTimestampMs: timestampMs,
      dateSource,
      metadataComplete,
      caption,
      youtubeTitle: formatYouTubeTitle(caption, filename, isoDate, profileUsername),
      youtubeDescription: formatYouTubeDescription(caption, profileUsername, isoDate, filename, isShort),
      privacyStatus: defaultPrivacy,
      blob,
    });
  }

  results.sort(
    (a, b) =>
      a.originalTimestampMs - b.originalTimestampMs ||
      a.originalFilename.localeCompare(b.originalFilename),
  );

  return { videos: results, jsonEntriesFound: jsonEntries.length, warningMessages };
}

export async function parseLooseFilesAndFolders(
  files: File[],
  profileUsername: string,
  defaultPrivacy: PrivacyStatus,
  manualOverride?: { dateIso?: string; caption?: string },
  onProgress?: (message: string, completed: number, total: number) => void,
): Promise<{ videos: ParsedArchiveVideo[]; jsonEntriesFound: number; warningMessages: string[] }> {
  const jsonEntries: IgJsonMediaEntry[] = [];
  const videoFiles: File[] = [];
  const warningMessages: string[] = [];

  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (lower.endsWith('.json')) {
      try {
        const text = await f.text();
        const parsed = JSON.parse(text);
        jsonEntries.push(...extractIgMediaEntriesFromJson(parsed));
      } catch {
        // ignore invalid json
      }
    } else if (isVideoFilename(f.name)) {
      videoFiles.push(f);
    }
  }

  if (jsonEntries.length === 0 && videoFiles.length > 0 && !manualOverride?.dateIso) {
    warningMessages.push(
      'No Instagram metadata JSON found alongside these videos. Using filename/file dates and flagging metadata as incomplete.',
    );
  }

  const maps = buildLookupMaps(jsonEntries);
  const results: ParsedArchiveVideo[] = [];

  for (let i = 0; i < videoFiles.length; i++) {
    const file = videoFiles[i];
    const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    onProgress?.(`Hashing & inspecting ${file.name}...`, i + 1, videoFiles.length);

    const mimeType = file.type && file.type.startsWith('video/') ? file.type : guessMimeType(file.name);
    const fileHash = await computeSha256Hex(file);
    const dims = await probeVideoDimensions(file);

    const matched = findMatchingMetadata(relPath, file.name, maps);
    let timestampMs = 0;
    let dateSource: DateSource = 'manual_fallback';
    let metadataComplete = false;
    let caption = manualOverride?.caption ?? '';
    let sourceId = `${profileUsername}:${relPath}`;

    if (matched?.creationTimestampSec) {
      timestampMs = matched.creationTimestampSec * 1000;
      dateSource = 'instagram_json';
      metadataComplete = true;
      caption = matched.caption || caption;
      sourceId = `${profileUsername}:${matched.sourceId}`;
    } else if (manualOverride?.dateIso) {
      const parsedManual = Date.parse(manualOverride.dateIso);
      timestampMs = Number.isNaN(parsedManual) ? file.lastModified || Date.now() : parsedManual;
      dateSource = 'manual_fallback';
      metadataComplete = Boolean(manualOverride.caption?.trim());
    } else {
      const fromName = parseTimestampFromFilename(file.name);
      if (fromName) {
        timestampMs = fromName;
        dateSource = 'filename_parsed';
      } else {
        timestampMs = file.lastModified || Date.now();
        dateSource = 'file_mtime';
      }
      metadataComplete = false;
    }

    const isoDate = new Date(timestampMs).toISOString();
    const isShort =
      dims.height > 0 &&
      dims.width > 0 &&
      dims.height >= dims.width &&
      (dims.durationSec === 0 || dims.durationSec <= 180);

    results.push({
      sourceId,
      fileHash,
      originalFilename: file.name,
      mimeType,
      fileSize: file.size,
      durationSec: dims.durationSec,
      width: dims.width,
      height: dims.height,
      isShort,
      originalUploadDate: isoDate,
      originalTimestampMs: timestampMs,
      dateSource,
      metadataComplete,
      caption,
      youtubeTitle: formatYouTubeTitle(caption, file.name, isoDate, profileUsername),
      youtubeDescription: formatYouTubeDescription(caption, profileUsername, isoDate, file.name, isShort),
      privacyStatus: defaultPrivacy,
      blob: file,
    });
  }

  results.sort(
    (a, b) =>
      a.originalTimestampMs - b.originalTimestampMs ||
      a.originalFilename.localeCompare(b.originalFilename),
  );

  return { videos: results, jsonEntriesFound: jsonEntries.length, warningMessages };
}

// Creates a small, valid WebM/MP4 sample video clip on demand for end-to-end testing
export async function generateSampleClipBlob(
  label: string,
  accentHex: string,
  timestampLabel: string,
): Promise<{ blob: Blob; mimeType: string; width: number; height: number; durationSec: number }> {
  const width = 540;
  const height = 960;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for sample generation.');
  }

  const preferredMimes = [
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  const mimeType =
    preferredMimes.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ??
    'video/webm';

  const stream = canvas.captureStream(24);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 400_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const durationMs = 1400;
  const start = performance.now();

  const drawFrame = () => {
    const elapsed = performance.now() - start;
    const t = Math.min(1, elapsed / durationMs);

    ctx.fillStyle = '#0B1120';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 6;
    ctx.strokeRect(36, 36, width - 72, height - 72);

    ctx.fillStyle = accentHex;
    ctx.fillRect(72, 420, (width - 144) * t, 12);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(label, 72, 340);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '22px monospace';
    ctx.fillText(`Sample Archive · ${timestampLabel}`, 72, 385);
    ctx.fillText(`9:16 Vertical Test Clip`, 72, 480);

    if (elapsed < durationMs) {
      requestAnimationFrame(drawFrame);
    }
  };

  return new Promise((resolve, reject) => {
    recorder.onerror = () => reject(new Error('Sample clip recorder failed.'));
    recorder.onstop = () => {
      const cleanMime = mimeType.split(';')[0];
      const blob = new Blob(chunks, { type: cleanMime });
      resolve({ blob, mimeType: cleanMime, width, height, durationSec: 1.4 });
    };
    recorder.start(200);
    drawFrame();
    window.setTimeout(() => {
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    }, durationMs);
  });
}
