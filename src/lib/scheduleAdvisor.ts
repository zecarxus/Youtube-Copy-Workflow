import type { ArchivedVideo, LiveDiscoveredReel } from '../types/archive';
import type { YouTubeUploadedSummary } from './youtubeTransfer';

export interface RecommendedTimeSlot {
  hour: number;
  minute: number;
  label: string;
  tag: string;
}

export interface HourlyEngagementPoint {
  hour: number;
  label: string;
  shortLabel: string;
  score: number; // 0..100 normalized
  ytCount: number;
  ytAvgViews: number;
  igCount: number;
}

export interface UploadTimingAdvice {
  recommendedHour: number;
  recommendedMinute: number;
  recommendedLabel: string;
  sourceMode: 'channel_analytics' | 'shorts_benchmark';
  headline: string;
  summary: string;
  totalViewsAnalyzed: number;
  videosAnalyzed: number;
  topSlots: RecommendedTimeSlot[];
  hourlyScores: HourlyEngagementPoint[];
}

export function formatHourMinute(hour: number, minute = 0): string {
  const safeH = ((Math.floor(hour) % 24) + 24) % 24;
  const safeM = ((Math.floor(minute) % 60) + 60) % 60;
  const period = safeH >= 12 ? 'PM' : 'AM';
  const h12 = safeH % 12 === 0 ? 12 : safeH % 12;
  return `${h12}:${String(safeM).padStart(2, '0')} ${period}`;
}

export function formatTimeInputValue(hour: number, minute = 0): string {
  const safeH = ((Math.floor(hour) % 24) + 24) % 24;
  const safeM = ((Math.floor(minute) % 60) + 60) % 60;
  return `${String(safeH).padStart(2, '0')}:${String(safeM).padStart(2, '0')}`;
}

export function parseTimeInputValue(value: string): { hour: number; minute: number } {
  const [hRaw, mRaw] = value.split(':');
  const h = Number(hRaw);
  const m = Number(mRaw);
  return {
    hour: Number.isFinite(h) ? Math.min(23, Math.max(0, Math.floor(h))) : 18,
    minute: Number.isFinite(m) ? Math.min(59, Math.max(0, Math.floor(m))) : 0,
  };
}

// Baseline YouTube Shorts engagement weights by local hour (0-23)
const SHORTS_HOURLY_BASE_WEIGHTS: Record<number, number> = {
  0: 0.25,
  1: 0.15,
  2: 0.1,
  3: 0.08,
  4: 0.08,
  5: 0.12,
  6: 0.22,
  7: 0.35,
  8: 0.48,
  9: 0.52,
  10: 0.55,
  11: 0.62,
  12: 0.78, // Lunch scroll peak
  13: 0.68,
  14: 0.58,
  15: 0.65,
  16: 0.72,
  17: 0.84,
  18: 0.96, // Primary evening Shorts peak
  19: 0.92,
  20: 0.88, // Night wind-down peak
  21: 0.76,
  22: 0.56,
  23: 0.38,
};

export function analyzeBestUploadTime(
  ytUploads: YouTubeUploadedSummary[],
  localVideos: ArchivedVideo[],
  liveReels: LiveDiscoveredReel[],
): UploadTimingAdvice {
  const totalViews = ytUploads.reduce((acc, v) => acc + (v.viewCount ?? 0), 0);
  const hasRealChannelStats = ytUploads.length >= 3 && totalViews > 0;

  // Aggregate views per local publish hour from connected YouTube channel
  const ytHourBuckets = new Map<number, { count: number; totalScore: number }>();
  for (const yt of ytUploads) {
    if (!yt.publishedAt) continue;
    const d = new Date(yt.publishedAt);
    if (Number.isNaN(d.getTime())) continue;
    const hr = d.getHours();
    const score = (yt.viewCount ?? 0) + (yt.likeCount ?? 0) * 8 + 10;
    const prev = ytHourBuckets.get(hr) ?? { count: 0, totalScore: 0 };
    ytHourBuckets.set(hr, {
      count: prev.count + 1,
      totalScore: prev.totalScore + score,
    });
  }

  // Also observe when original Instagram reels were posted (creator cadence signal)
  const igHourCounts = new Map<number, number>();
  for (const v of localVideos) {
    if (v.originalTimestampMs > 0) {
      const hr = new Date(v.originalTimestampMs).getHours();
      igHourCounts.set(hr, (igHourCounts.get(hr) ?? 0) + 1);
    }
  }
  for (const r of liveReels) {
    if (r.originalTimestampMs > 0) {
      const hr = new Date(r.originalTimestampMs).getHours();
      igHourCounts.set(hr, (igHourCounts.get(hr) ?? 0) + 1);
    }
  }

  // Score every hour 0..23 by blending real channel view averages + Shorts curve + IG cadence
  const maxAvgYtScore = Math.max(
    1,
    ...Array.from(ytHourBuckets.values()).map((b) => b.totalScore / b.count),
  );
  const maxIgCount = Math.max(1, ...Array.from(igHourCounts.values()), 1);

  const scoredHours = Array.from({ length: 24 }, (_, hour) => {
    const base = SHORTS_HOURLY_BASE_WEIGHTS[hour] ?? 0.3;
    const ytBucket = ytHourBuckets.get(hour);
    const ytAvgNorm = ytBucket ? ytBucket.totalScore / ytBucket.count / maxAvgYtScore : 0;
    const igNorm = (igHourCounts.get(hour) ?? 0) / maxIgCount;

    const combined = hasRealChannelStats
      ? ytAvgNorm * 0.65 + base * 0.25 + igNorm * 0.1
      : base * 0.8 + igNorm * 0.2;

    return {
      hour,
      score: combined,
      ytAvgViews: ytBucket ? Math.round(ytBucket.totalScore / ytBucket.count) : 0,
      ytCount: ytBucket?.count ?? 0,
    };
  });

  const maxCombined = Math.max(0.01, ...scoredHours.map((s) => s.score));
  const hourlyScores: HourlyEngagementPoint[] = scoredHours.map((slot) => {
    const h12 = slot.hour % 12 === 0 ? 12 : slot.hour % 12;
    const suffix = slot.hour >= 12 ? 'p' : 'a';
    return {
      hour: slot.hour,
      label: formatHourMinute(slot.hour, 0),
      shortLabel: `${h12}${suffix}`,
      score: Math.round((slot.score / maxCombined) * 100),
      ytCount: slot.ytCount,
      ytAvgViews: slot.ytAvgViews,
      igCount: igHourCounts.get(slot.hour) ?? 0,
    };
  });

  scoredHours.sort((a, b) => b.score - a.score);

  const best = scoredHours[0];
  // Space top 3 recommendations across distinct parts of the day if possible (>= 2h apart)
  const topDistinct: typeof scoredHours = [];
  for (const cand of scoredHours) {
    if (topDistinct.every((picked) => Math.abs(picked.hour - cand.hour) >= 2)) {
      topDistinct.push(cand);
    }
    if (topDistinct.length >= 3) break;
  }

  const topSlots: RecommendedTimeSlot[] = topDistinct.map((slot, idx) => {
    let tag = 'Shorts Peak';
    if (hasRealChannelStats && slot.ytCount > 0) {
      tag = idx === 0 ? 'Top Channel Views' : `${slot.ytCount} YT upload${slot.ytCount === 1 ? '' : 's'}`;
    } else if (slot.hour >= 17 && slot.hour <= 20) {
      tag = idx === 0 ? 'Peak Evening' : 'Evening Scroll';
    } else if (slot.hour >= 11 && slot.hour <= 13) {
      tag = 'Midday Break';
    }
    return {
      hour: slot.hour,
      minute: 0,
      label: formatHourMinute(slot.hour, 0),
      tag,
    };
  });

  const bestLabel = formatHourMinute(best.hour, 0);

  if (hasRealChannelStats) {
    return {
      recommendedHour: best.hour,
      recommendedMinute: 0,
      recommendedLabel: bestLabel,
      sourceMode: 'channel_analytics',
      headline: `Best time: ${bestLabel} from your channel views`,
      summary: `Based on ${ytUploads.length} YouTube videos (${totalViews.toLocaleString()} total views) blended with peak Shorts traffic.`,
      totalViewsAnalyzed: totalViews,
      videosAnalyzed: ytUploads.length,
      topSlots,
      hourlyScores,
    };
  }

  return {
    recommendedHour: best.hour,
    recommendedMinute: 0,
    recommendedLabel: bestLabel,
    sourceMode: 'shorts_benchmark',
    headline: `Best time: ${bestLabel} (Shorts prime window)`,
    summary: `Still building channel view history (${ytUploads.length} video${ytUploads.length === 1 ? '' : 's'}). Click any bar below to change your daily upload time.`,
    totalViewsAnalyzed: totalViews,
    videosAnalyzed: ytUploads.length,
    topSlots,
    hourlyScores,
  };
}

export function getNextScheduleCountdown(
  hour: number,
  minute: number,
  alreadyRanToday: boolean,
): string {
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);

  if (alreadyRanToday || target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }

  const diffMs = Math.max(0, target.getTime() - now.getTime());
  const totalMin = Math.floor(diffMs / 60_000);
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  const dayLabel = target.getDate() === now.getDate() ? 'today' : 'tomorrow';
  const timeStr = formatHourMinute(hour, minute);

  if (hrs === 0) {
    return `Next upload ${dayLabel} at ${timeStr} (in ${Math.max(1, mins)}m)`;
  }
  return `Next upload ${dayLabel} at ${timeStr} (in ${hrs}h ${mins}m)`;
}

export function getLocalDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
