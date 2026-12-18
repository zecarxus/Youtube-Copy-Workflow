export type SeriesMarkerKind = 'part' | 'episode' | 'chapter' | 'day' | 'slash';

export interface ParsedSeriesInfo {
  partNumber: number;
  markerKind: SeriesMarkerKind;
  seriesKey: string;
  prefixKey: string;
}

const KEYWORD_PART_RE =
  /\b(part|pt|episode|ep|chapter|ch|day)\s*(?:number|no|#|:|-|\.)*\s*(\d{1,3})\b/i;

const SLASH_PART_RE = /(?:^|[\s(\[])(\d{1,2})\s*\/\s*(\d{1,2})(?=$|[\s)\],.!?:;-])/i;

function normalizeFragment(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/#\S+/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapKeywordKind(word: string): SeriesMarkerKind {
  const lower = word.toLowerCase();
  if (lower === 'episode' || lower === 'ep') return 'episode';
  if (lower === 'chapter' || lower === 'ch') return 'chapter';
  if (lower === 'day') return 'day';
  return 'part';
}

export function parseSeriesInfo(rawText: string): ParsedSeriesInfo | null {
  if (!rawText) return null;

  const firstFewLines = rawText.split(/\r?\n/).slice(0, 4).join(' ').trim();
  const kwMatch = KEYWORD_PART_RE.exec(firstFewLines);

  if (kwMatch && kwMatch.index !== undefined) {
    const partNumber = Number(kwMatch[2]);
    if (!Number.isFinite(partNumber) || partNumber < 1 || partNumber > 500) {
      return null;
    }
    const markerKind = mapKeywordKind(kwMatch[1]);
    const beforeRaw = firstFewLines.slice(0, kwMatch.index);
    const afterRaw = firstFewLines.slice(kwMatch.index + kwMatch[0].length);
    const seriesKey = normalizeFragment(`${beforeRaw} ${afterRaw}`);
    const prefixKey = normalizeFragment(beforeRaw);
    return {
      partNumber,
      markerKind,
      seriesKey,
      prefixKey,
    };
  }

  const slashMatch = SLASH_PART_RE.exec(firstFewLines);
  if (slashMatch && slashMatch.index !== undefined) {
    const num = Number(slashMatch[1]);
    const den = Number(slashMatch[2]);
    if (
      Number.isFinite(num) &&
      Number.isFinite(den) &&
      num >= 1 &&
      den >= 2 &&
      den <= 30 &&
      num <= den
    ) {
      const beforeRaw = firstFewLines.slice(0, slashMatch.index);
      const afterRaw = firstFewLines.slice(slashMatch.index + slashMatch[0].length);
      return {
        partNumber: num,
        markerKind: 'slash',
        seriesKey: normalizeFragment(`${beforeRaw} ${afterRaw}`),
        prefixKey: normalizeFragment(beforeRaw),
      };
    }
  }

  return null;
}

function keysBelongToSameSeries(
  a: ParsedSeriesInfo,
  b: ParsedSeriesInfo,
  aTimestampMs: number,
  bTimestampMs: number,
): boolean {
  if (a.markerKind !== b.markerKind) return false;

  // If both items have substantial series titles/prefixes, require them to share similarity
  if (a.seriesKey.length >= 5 && b.seriesKey.length >= 5) {
    if (a.seriesKey === b.seriesKey) return true;
    if (a.prefixKey.length >= 4 && b.prefixKey.length >= 4) {
      if (a.prefixKey === b.prefixKey) return true;
      if (a.prefixKey.startsWith(b.prefixKey) || b.prefixKey.startsWith(a.prefixKey)) {
        return true;
      }
    }
    const wordsA = new Set(a.seriesKey.split(' ').filter((w) => w.length >= 3));
    const wordsB = new Set(b.seriesKey.split(' ').filter((w) => w.length >= 3));
    if (wordsA.size >= 2 && wordsB.size >= 2) {
      let overlap = 0;
      for (const w of wordsA) {
        if (wordsB.has(w)) overlap++;
      }
      const minSize = Math.min(wordsA.size, wordsB.size);
      if (overlap / minSize >= 0.5) return true;
    }
    // If both start with no distinct prefix (e.g. "Part 1: ..." and "Part 2: ..."), fall through to date check
    if (a.prefixKey.length >= 4 && b.prefixKey.length >= 4) {
      return false;
    }
  }

  // Fallback for "Part 1: [A]" vs "Part 2: [B]" with different subtitle text:
  // Earlier part must have been posted on or before later part within a 90-day window.
  const maxGapMs = 90 * 24 * 60 * 60 * 1000;
  return aTimestampMs <= bTimestampMs && bTimestampMs - aTimestampMs <= maxGapMs;
}

export interface SeriesCandidateMeta {
  id: string;
  profileId: string;
  text: string;
  timestampMs: number;
}

/**
 * Filters a candidate pool so any "Part 2", "Part 3", "Ep 2", etc. is held back
 * whenever an earlier part from the same channel is still waiting in the un-uploaded pool.
 */
export function filterPartSafeCandidates<T>(
  pool: T[],
  getMeta: (item: T) => SeriesCandidateMeta,
): T[] {
  if (pool.length <= 1) return pool;

  const annotated = pool.map((item) => {
    const meta = getMeta(item);
    return {
      item,
      meta,
      series: parseSeriesInfo(meta.text),
    };
  });

  const unlocked = annotated.filter((entry) => {
    if (!entry.series || entry.series.partNumber <= 1) return true;

    const blockedByEarlierPart = annotated.some((other) => {
      if (other.meta.id === entry.meta.id) return false;
      if (other.meta.profileId !== entry.meta.profileId) return false;
      if (!other.series) return false;
      if (other.series.partNumber >= entry.series!.partNumber) return false;
      return keysBelongToSameSeries(
        other.series,
        entry.series!,
        other.meta.timestampMs,
        entry.meta.timestampMs,
      );
    });

    return !blockedByEarlierPart;
  });

  return unlocked.length > 0 ? unlocked.map((e) => e.item) : pool;
}
