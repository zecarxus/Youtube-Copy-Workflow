import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Edit2,
  Edit3,
  Globe,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Shuffle,
  TrendingUp,
  Upload,
  X,
  Youtube,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  formatTimeInputValue,
  getLocalDateKey,
  getNextScheduleCountdown,
  parseTimeInputValue,
  type UploadTimingAdvice,
} from '../lib/scheduleAdvisor';
import { parseSeriesInfo } from '../lib/seriesOrdering';
import { VideoThumbnail } from './VideoThumbnail';
import type {
  ArchivedVideo,
  InstagramProfile,
  LiveDiscoveredReel,
  PrivacyStatus,
  SessionVideoOutcome,
  UserAccount,
  YouTubeChannelInfo,
} from '../types/archive';

export type PreviewTransferItem = ArchivedVideo & { isLiveRemote?: boolean };

interface ActiveUploadProgress {
  videoId: string;
  profileUsername: string;
  title: string;
  uploadedBytes: number;
  totalBytes: number;
}

interface DashboardViewProps {
  userAccount: UserAccount;
  profiles: InstagramProfile[];
  videos: ArchivedVideo[];
  liveReels: LiveDiscoveredReel[];
  storedHashSet: Set<string>;
  youtubeChannel: YouTubeChannelInfo | null;
  hasYouTubeToken: boolean;
  isConnectingYouTube: boolean;
  isReconcilingYouTube?: boolean;
  youtubeSyncNotice?: string | null;
  isTransferring: boolean;
  isSyncingLive: boolean;
  canRescoutLive?: boolean;
  batchMode: 'single_alternating' | 'pair';
  selectionMode: 'oldest' | 'random';
  nextBatchVideos: PreviewTransferItem[];
  activeUpload: ActiveUploadProgress | null;
  lastSessionOutcomes: SessionVideoOutcome[] | null;
  transferBannerError: string | null;
  onDismissTransferError?: () => void;
  onConnectYouTube: (forceAccountSelect?: boolean) => void;
  onReconcileYouTube?: () => void;
  onMarkNextUploaded?: (item: PreviewTransferItem) => Promise<void>;
  onContinueTransfer: () => void;
  onRescoutLive?: () => void;
  onChangeBatchMode: (mode: 'single_alternating' | 'pair') => void;
  onChangeSelectionMode: (mode: 'oldest' | 'random') => void;
  onShuffleRandom: () => void;
  onTogglePause: () => void;
  onChangeDefaultPrivacy: (privacy: PrivacyStatus) => void;
  onAddProfile: (username: string) => Promise<void>;
  onRenameProfile: (profileId: string, newUsername: string) => Promise<void>;
  onOpenSyncModal: (profileId?: string) => void;
  onEditVideo: (video: ArchivedVideo) => void;
  onNavigateTab: (tab: 'archives' | 'queue' | 'logs') => void;
  scheduleMinute: number;
  lastAutoRunDate: string;
  timingAdvice: UploadTimingAdvice;
  isAnalyzingTiming?: boolean;
  onChangeDailySchedule: (enabled: boolean, hour: number, minute: number) => void;
  onAnalyzeBestTime?: () => void;
}

function getNextVideoForProfile(videos: ArchivedVideo[], profileId: string): ArchivedVideo | null {
  const candidates = videos.filter(
    (v) =>
      v.profileId === profileId &&
      (v.status === 'failed' || v.status === 'queued' || v.status === 'uploading'),
  );
  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      a.originalTimestampMs - b.originalTimestampMs ||
      a.originalFilename.localeCompare(b.originalFilename),
  );
  return candidates[0];
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  userAccount,
  profiles,
  videos,
  liveReels,
  storedHashSet,
  youtubeChannel,
  hasYouTubeToken,
  isConnectingYouTube,
  isReconcilingYouTube = false,
  youtubeSyncNotice = null,
  isTransferring,
  isSyncingLive,
  canRescoutLive = false,
  batchMode,
  selectionMode,
  nextBatchVideos,
  activeUpload,
  lastSessionOutcomes,
  transferBannerError,
  onDismissTransferError,
  onConnectYouTube,
  onReconcileYouTube,
  onMarkNextUploaded,
  onContinueTransfer,
  onRescoutLive,
  onChangeBatchMode,
  onChangeSelectionMode,
  onShuffleRandom,
  onTogglePause,
  onChangeDefaultPrivacy,
  onAddProfile,
  onRenameProfile,
  onOpenSyncModal,
  onEditVideo,
  onNavigateTab,
  scheduleMinute,
  lastAutoRunDate,
  timingAdvice,
  isAnalyzingTiming = false,
  onChangeDailySchedule,
  onAnalyzeBestTime,
}) => {
  const [showAddChannel, setShowAddChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [isAddingChannel, setIsAddingChannel] = useState(false);
  const [channelActionError, setChannelActionError] = useState<string | null>(null);

  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [draftUsername, setDraftUsername] = useState('');
  const [savingProfileId, setSavingProfileId] = useState<string | null>(null);
  const [isMarkingNext, setIsMarkingNext] = useState(false);

  const activeVideos = videos.filter((v) => v.status !== 'skipped_duplicate');
  const knownSourceIds = new Set(videos.map((v) => v.sourceId));
  const freshLiveReels = liveReels.filter((r) => !knownSourceIds.has(r.sourceId));

  const totalDiscovered = activeVideos.length + freshLiveReels.length;
  const totalUploaded = activeVideos.filter((v) => v.status === 'uploaded').length;
  const totalRemaining =
    activeVideos.filter(
      (v) => v.status === 'queued' || v.status === 'uploading' || v.status === 'failed',
    ).length + freshLiveReels.length;
  const overallPercent =
    totalDiscovered > 0 ? Math.round((totalUploaded / totalDiscovered) * 100) : 0;

  const readyToTransferCount = nextBatchVideos.length;
  const primaryNext = nextBatchVideos[0] ?? null;
  const primarySeriesInfo = primaryNext
    ? parseSeriesInfo(
        `${primaryNext.caption || ''}\n${primaryNext.youtubeTitle || ''}\n${primaryNext.originalFilename}`,
      )
    : null;
  const anyNextIsPublic = nextBatchVideos.some((v) => v.privacyStatus === 'public');
  const missingLocalFilesForNext = nextBatchVideos
    .filter((v) => !v.isLiveRemote && !storedHashSet.has(v.fileHash))
    .map((v) => v);

  const canRunContinue =
    !isTransferring &&
    !isSyncingLive &&
    !isConnectingYouTube &&
    !userAccount.isPaused &&
    missingLocalFilesForNext.length === 0 &&
    (readyToTransferCount > 0 || profiles.length > 0);

  const handleMarkPrimaryUploaded = async () => {
    if (!primaryNext || !onMarkNextUploaded || isMarkingNext) return;
    setIsMarkingNext(true);
    try {
      await onMarkNextUploaded(primaryNext);
    } finally {
      setIsMarkingNext(false);
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newChannelName.replace(/^@+/, '').trim();
    if (!clean) return;
    setIsAddingChannel(true);
    setChannelActionError(null);
    try {
      await onAddProfile(clean);
      setNewChannelName('');
      setShowAddChannel(false);
    } catch (err: unknown) {
      setChannelActionError(
        err instanceof Error ? err.message : 'Could not add channel.',
      );
    } finally {
      setIsAddingChannel(false);
    }
  };

  const handleSaveRename = async (profileId: string) => {
    if (!draftUsername.trim()) return;
    setSavingProfileId(profileId);
    setChannelActionError(null);
    try {
      await onRenameProfile(profileId, draftUsername);
      setEditingProfileId(null);
    } catch (err: unknown) {
      setChannelActionError(
        err instanceof Error ? err.message : 'Could not rename channel.',
      );
    } finally {
      setSavingProfileId(null);
    }
  };

  const unlinkedCount =
    youtubeChannel && youtubeChannel.videoCount > totalUploaded
      ? youtubeChannel.videoCount - totalUploaded
      : 0;

  return (
    <div className="space-y-8">
      {/* Primary Focal Anchor: Studio Transfer Deck */}
      <section className="bg-[#0F1623] border border-slate-800/90 rounded-2xl p-5 sm:p-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span>{selectionMode === 'random' ? 'Random (Part-Safe)' : 'Oldest First'}</span>
              <span aria-hidden="true">·</span>
              <span>
                {totalUploaded} of {totalDiscovered} uploaded ({overallPercent}%)
              </span>
              {freshLiveReels.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-400 font-medium">
                    {freshLiveReels.length} ready
                  </span>
                </>
              )}
              {userAccount.isPaused && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-400 font-medium">Paused</span>
                </>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50 [text-wrap:balance]">
              {readyToTransferCount > 0
                ? batchMode === 'single_alternating'
                  ? `Ready to upload 1 reel from @${primaryNext.profileUsername}`
                  : `Ready to upload ${readyToTransferCount} reel${readyToTransferCount === 1 ? '' : 's'}`
                : totalDiscovered > 0
                  ? 'All synced reels are uploaded'
                  : 'Sync Instagram reels to begin'}
            </h1>
          </div>

          {/* Primary Actions */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenSyncModal()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-100 bg-slate-800/80 hover:bg-slate-800 border border-slate-700/80 rounded-xl transition-colors whitespace-nowrap cursor-pointer active:scale-[0.98]"
            >
              <Plus className="w-4 h-4 text-rose-400" />
              <span>Sync IG Reels</span>
            </button>

            <button
              type="button"
              onClick={onTogglePause}
              disabled={isTransferring}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-300 bg-[#090D16] hover:bg-slate-800/80 border border-slate-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
              title={userAccount.isPaused ? 'Resume transfer queue' : 'Pause transfer queue'}
            >
              {userAccount.isPaused ? (
                <>
                  <Play className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Resume</span>
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 text-slate-400" />
                  <span>Pause</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onContinueTransfer}
              disabled={!canRunContinue}
              className="min-h-[48px] inline-flex items-center justify-center gap-2.5 px-7 py-3 text-sm font-bold tracking-wide text-white bg-rose-600 hover:bg-rose-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed rounded-xl transition-all whitespace-nowrap cursor-pointer active:scale-[0.98]"
            >
              {isTransferring ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>UPLOADING...</span>
                </>
              ) : isSyncingLive ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>SYNCING REELS...</span>
                </>
              ) : isConnectingYouTube ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>CONNECTING YOUTUBE...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  <span>CONTINUE TRANSFER</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Progress Track */}
        <div className="space-y-2">
          <div className="h-2 w-full bg-[#090D16] rounded-full overflow-hidden">
            <div
              className="h-full bg-rose-500 transition-all duration-300 rounded-full"
              style={{ width: `${overallPercent}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
            <span>{totalUploaded} uploaded to YouTube</span>
            <span>
              {totalRemaining} remaining across {profiles.length} channel{profiles.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {transferBannerError && (
          <div className="p-3.5 rounded-xl bg-rose-950/55 border border-rose-800/80 flex items-start justify-between gap-3 text-xs text-rose-100 leading-relaxed">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-2 min-w-0">
                <span className="block break-words">{transferBannerError}</span>
                {transferBannerError.includes('YouTube Data API v3') && (
                  <a
                    href={
                      transferBannerError.match(
                        /https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s)]+/,
                      )?.[0] ??
                      `https://console.cloud.google.com/apis/api/youtube.googleapis.com/overview?project=${encodeURIComponent(firebaseConfig.projectId)}`
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-lg transition-colors"
                  >
                    <span>Enable YouTube Data API v3</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
            </div>
            {onDismissTransferError && (
              <button
                type="button"
                onClick={onDismissTransferError}
                className="p-1 text-rose-300 hover:text-white rounded-md shrink-0 cursor-pointer"
                aria-label="Dismiss alert"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {activeUpload && (
          <div className="pt-4 border-t border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between gap-4 text-xs">
              <span className="font-medium text-slate-100 truncate">
                {activeUpload.totalBytes > 0
                  ? `Uploading @${activeUpload.profileUsername}: ${activeUpload.title}`
                  : activeUpload.title}
              </span>
              {activeUpload.totalBytes > 0 && (
                <span className="font-mono text-slate-300 tabular-nums shrink-0">
                  {formatBytes(activeUpload.uploadedBytes)} / {formatBytes(activeUpload.totalBytes)}
                </span>
              )}
            </div>
            <div className="h-2 w-full bg-[#090D16] rounded-full overflow-hidden">
              <div
                className={`h-full bg-emerald-500 transition-all duration-200 ${
                  activeUpload.totalBytes === 0 ? 'animate-pulse w-1/3' : ''
                }`}
                style={
                  activeUpload.totalBytes > 0
                    ? {
                        width: `${Math.min(100, Math.round((activeUpload.uploadedBytes / activeUpload.totalBytes) * 100))}%`,
                      }
                    : undefined
                }
              />
            </div>
          </div>
        )}

        {/* Next Up Stage */}
        {primaryNext && (
          <div className="pt-5 border-t border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-4 min-w-0">
              <VideoThumbnail
                thumbnailUrl={primaryNext.thumbnailUrl}
                youtubeVideoId={primaryNext.youtubeVideoId}
                fileHash={primaryNext.fileHash}
                hasLocalBlob={!primaryNext.isLiveRemote && storedHashSet.has(primaryNext.fileHash)}
                alt={primaryNext.youtubeTitle}
                className="w-16 h-24 rounded-xl shrink-0"
              />
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
                  <span className="font-semibold text-slate-200">
                    Next Up · @{primaryNext.profileUsername}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{primaryNext.originalUploadDate.slice(0, 10)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {primaryNext.isLiveRemote
                      ? 'Synced via Apify'
                      : formatBytes(primaryNext.fileSize)}
                  </span>
                  {primarySeriesInfo && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-sky-400 font-medium">
                        Part {primarySeriesInfo.partNumber}
                      </span>
                    </>
                  )}
                </div>
                <p className="text-sm sm:text-base font-semibold text-slate-100 line-clamp-1">
                  {primaryNext.youtubeTitle}
                </p>
                {(primaryNext.youtubeDescription || primaryNext.caption) && (
                  <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                    {primaryNext.youtubeDescription || primaryNext.caption}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {selectionMode === 'random' && readyToTransferCount > 0 && (
                <button
                  type="button"
                  onClick={onShuffleRandom}
                  disabled={isTransferring}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800/70 hover:bg-slate-800 border border-slate-700/80 rounded-lg transition-colors whitespace-nowrap cursor-pointer active:scale-[0.97]"
                >
                  <Shuffle className="w-3.5 h-3.5 text-rose-400" />
                  <span>Shuffle</span>
                </button>
              )}

              {onMarkNextUploaded && (
                <button
                  type="button"
                  disabled={isTransferring || isMarkingNext}
                  onClick={() => void handleMarkPrimaryUploaded()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-200 bg-emerald-950/50 hover:bg-emerald-900/60 border border-emerald-800/70 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                  title="Mark this reel as already uploaded on YouTube so it won't upload again"
                >
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{isMarkingNext ? 'Saving...' : 'Already on YT'}</span>
                </button>
              )}

              {canRescoutLive && onRescoutLive && (
                <button
                  type="button"
                  onClick={onRescoutLive}
                  disabled={isTransferring || isSyncingLive}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800/70 hover:bg-slate-800 disabled:opacity-50 border border-slate-700/80 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-slate-300 ${isSyncingLive ? 'animate-spin' : ''}`} />
                  <span>{isSyncingLive ? 'Syncing...' : 'Refresh Reels'}</span>
                </button>
              )}

              {!primaryNext.isLiveRemote && (
                <button
                  type="button"
                  onClick={() => onEditVideo(primaryNext)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800/70 hover:bg-slate-800 border border-slate-700/80 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5 text-slate-400" />
                  <span>Edit</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Destination YouTube & Upload Preferences */}
        <div className="pt-5 border-t border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between sm:justify-start gap-3 min-w-0">
            <div className="flex items-center gap-3 min-w-0">
              {youtubeChannel?.thumbnailUrl || userAccount.youtubeChannelThumb ? (
                <img
                  src={youtubeChannel?.thumbnailUrl || userAccount.youtubeChannelThumb}
                  alt={youtubeChannel?.title || userAccount.youtubeChannelTitle || 'YouTube channel'}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full object-cover border border-slate-700 shrink-0"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center shrink-0">
                  <Youtube className="w-4 h-4 text-rose-400" />
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-100 truncate">
                  {youtubeChannel?.title ||
                    userAccount.youtubeChannelTitle ||
                    'YouTube Channel'}
                </p>
                <p className="text-[11px] text-slate-400 truncate tabular-nums">
                  {hasYouTubeToken
                    ? youtubeChannel
                      ? `Connected · ${youtubeChannel.videoCount} channel videos`
                      : 'YouTube connected'
                    : 'Tap Sync YT or Connect before uploading'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {onReconcileYouTube && (
                <button
                  type="button"
                  disabled={isReconcilingYouTube || isTransferring || isConnectingYouTube}
                  onClick={onReconcileYouTube}
                  className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                    unlinkedCount > 0
                      ? 'bg-emerald-950/60 hover:bg-emerald-900/70 border-emerald-700/80 text-emerald-200'
                      : 'bg-slate-800/80 hover:bg-slate-700 border-slate-700/80 text-slate-200'
                  }`}
                  title="Sync uploaded video count with your YouTube channel"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isReconcilingYouTube ? 'animate-spin' : ''}`} />
                  <span>
                    {isReconcilingYouTube
                      ? 'Syncing YT...'
                      : unlinkedCount > 0
                        ? `Sync YT (${unlinkedCount} unlinked)`
                        : 'Sync YT'}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={isConnectingYouTube || isTransferring}
                onClick={() => onConnectYouTube(!hasYouTubeToken ? false : true)}
                className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700 border border-slate-700/80 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isConnectingYouTube
                  ? 'Connecting...'
                  : hasYouTubeToken
                    ? 'Switch'
                    : 'Connect YouTube'}
              </button>
            </div>
          </div>

          {/* Mode & Visibility Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => onChangeSelectionMode('random')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  selectionMode === 'random'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Random
              </button>
              <button
                type="button"
                onClick={() => onChangeSelectionMode('oldest')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  selectionMode === 'oldest'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Oldest
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => onChangeBatchMode('single_alternating')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  batchMode === 'single_alternating'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                1 Video
              </button>
              <button
                type="button"
                onClick={() => onChangeBatchMode('pair')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  batchMode === 'pair'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                2 / Day
              </button>
            </div>

            <select
              aria-label="Default YouTube upload visibility"
              value={userAccount.defaultPrivacy}
              onChange={(e) => onChangeDefaultPrivacy(e.target.value as PrivacyStatus)}
              className="min-h-[34px] px-2.5 py-1 bg-[#090D16] border border-slate-800 rounded-lg text-xs font-medium text-slate-200 focus:outline-none focus:border-rose-500 cursor-pointer"
            >
              <option value="private">Private</option>
              <option value="unlisted">Unlisted</option>
              <option value="public">Public</option>
            </select>
          </div>
        </div>

        {/* Contextual Alerts & Live Upload Progress */}
        {anyNextIsPublic && (
          <div className="p-3 rounded-xl bg-amber-950/35 border border-amber-800/60 flex items-center gap-2.5 text-xs text-amber-200">
            <Globe className="w-4 h-4 text-amber-400 shrink-0" />
            <span>Next video visibility is set to Public on YouTube.</span>
          </div>
        )}

        {missingLocalFilesForNext.length > 0 && (
          <div className="p-3.5 rounded-xl bg-amber-950/35 border border-amber-800/60 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                {missingLocalFilesForNext.length} queued file(s) need re-attaching on this device.
              </span>
            </div>
            <button
              type="button"
              onClick={() => onEditVideo(missingLocalFilesForNext[0])}
              className="px-3 py-1.5 bg-amber-900/60 hover:bg-amber-900 text-amber-100 rounded-lg border border-amber-700 cursor-pointer"
            >
              Attach File
            </button>
          </div>
        )}

        {youtubeSyncNotice && (
          <div className="p-3 rounded-xl bg-emerald-950/35 border border-emerald-800/60 flex items-center gap-2.5 text-xs text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{youtubeSyncNotice}</span>
          </div>
        )}

        {/* Daily Auto-Upload Schedule & Best-Time Analysis */}
        <div className="pt-5 border-t border-slate-800/80 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <Clock className="w-4 h-4 text-rose-400 shrink-0" />
                <span className="text-xs font-semibold text-slate-100">
                  Daily Auto-Upload Schedule
                </span>
                {userAccount.dailyScheduleEnabled && (
                  <span className="text-xs text-emerald-400 font-medium tabular-nums">
                    {getNextScheduleCountdown(
                      userAccount.dailyScheduleHour,
                      scheduleMinute,
                      lastAutoRunDate === getLocalDateKey(),
                    )}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Automatically uploads your next queued reel at the time you set while this app stays open.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <input
                type="time"
                aria-label="Daily auto-upload time"
                value={formatTimeInputValue(userAccount.dailyScheduleHour, scheduleMinute)}
                onChange={(e) => {
                  const parsed = parseTimeInputValue(e.target.value);
                  onChangeDailySchedule(userAccount.dailyScheduleEnabled, parsed.hour, parsed.minute);
                }}
                className="min-h-[38px] px-3 py-1.5 bg-[#090D16] border border-slate-700 rounded-lg text-xs font-mono text-slate-100 focus:outline-none focus:border-rose-500 cursor-pointer tabular-nums"
              />

              <button
                type="button"
                onClick={() =>
                  onChangeDailySchedule(
                    !userAccount.dailyScheduleEnabled,
                    userAccount.dailyScheduleHour,
                    scheduleMinute,
                  )
                }
                className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                  userAccount.dailyScheduleEnabled
                    ? 'bg-emerald-950/60 hover:bg-emerald-900/70 border-emerald-700/80 text-emerald-200'
                    : 'bg-slate-800/80 hover:bg-slate-700 border-slate-700/80 text-slate-200'
                }`}
              >
                {userAccount.dailyScheduleEnabled ? 'Auto-Upload: ON' : 'Auto-Upload: OFF'}
              </button>
            </div>
          </div>

          {/* Best Time Recommendation */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-3 border-t border-slate-800/50">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-xs">
                <TrendingUp className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="font-semibold text-slate-200">{timingAdvice.headline}</span>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                {timingAdvice.summary}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {timingAdvice.topSlots.map((slot) => {
                const isSelected =
                  userAccount.dailyScheduleHour === slot.hour && scheduleMinute === slot.minute;
                return (
                  <button
                    key={`${slot.hour}:${slot.minute}`}
                    type="button"
                    onClick={() => onChangeDailySchedule(true, slot.hour, slot.minute)}
                    className={`min-h-[34px] px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                      isSelected && userAccount.dailyScheduleEnabled
                        ? 'bg-rose-600/20 border-rose-500/80 text-rose-200'
                        : 'bg-[#090D16] hover:bg-slate-800 border-slate-800 text-slate-300'
                    }`}
                    title={`Set daily auto-upload to ${slot.label} (${slot.tag})`}
                  >
                    {slot.label} · {slot.tag}
                  </button>
                );
              })}

              {onAnalyzeBestTime && (
                <button
                  type="button"
                  disabled={isAnalyzingTiming || isConnectingYouTube}
                  onClick={onAnalyzeBestTime}
                  className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-sky-200 bg-sky-950/40 hover:bg-sky-900/50 border border-sky-800/70 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${isAnalyzingTiming ? 'animate-spin' : ''}`} />
                  <span>{isAnalyzingTiming ? 'Analyzing...' : 'Analyze YT Views'}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Latest Upload Outcomes */}

        {lastSessionOutcomes && lastSessionOutcomes.length > 0 && (
          <div className="pt-4 border-t border-slate-800/80 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">Latest Upload Result</span>
              <button
                type="button"
                onClick={() => onNavigateTab('logs')}
                className="text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Full Logs
              </button>
            </div>
            <div className="divide-y divide-slate-800/70">
              {lastSessionOutcomes.map((item) => (
                <div
                  key={item.videoId}
                  className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <VideoThumbnail
                      youtubeVideoId={item.youtubeVideoId}
                      alt={item.title}
                      className="w-8 h-11 rounded-lg shrink-0"
                      iconClassName="w-3.5 h-3.5 text-slate-400"
                    />
                    {item.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                    )}
                    <span className="font-medium text-slate-200 shrink-0">
                      @{item.profileUsername}
                    </span>
                    <span className="text-slate-400 truncate">{item.title}</span>
                  </div>

                  {item.success && item.youtubeUrl ? (
                    <a
                      href={item.youtubeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-medium shrink-0"
                    >
                      <span>Watch on YouTube</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </a>
                  ) : (
                    <span className="text-rose-300 truncate max-w-md">
                      Saved for retry: {item.error}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Clean Source Channels Grid */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-200">
            Instagram Source Channels ({profiles.length})
          </h2>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAddChannel((v) => !v);
                setChannelActionError(null);
              }}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-200 bg-[#0F1623] hover:bg-slate-800 border border-slate-800 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-rose-400" />
              <span>Add Channel</span>
            </button>
          </div>
        </div>

        {/* Inline Quick-Add Channel Bar */}
        {showAddChannel && (
          <form
            onSubmit={handleCreateChannel}
            className="bg-[#0F1623] border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <input
              type="text"
              value={newChannelName}
              onChange={(e) => setNewChannelName(e.target.value)}
              placeholder="Enter Instagram username (e.g. @my_other_page)"
              className="flex-1 min-h-[42px] px-3.5 py-2 bg-[#090D16] border border-slate-700 rounded-xl text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
              autoFocus
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isAddingChannel || !newChannelName.trim()}
                className="min-h-[42px] flex-1 sm:flex-initial px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl whitespace-nowrap cursor-pointer"
              >
                {isAddingChannel ? 'Adding...' : 'Save Channel'}
              </button>
              <button
                type="button"
                onClick={() => setShowAddChannel(false)}
                className="min-h-[42px] px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-xl cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {channelActionError && (
          <div className="p-3 rounded-xl bg-rose-950/45 border border-rose-800/70 text-xs text-rose-200">
            {channelActionError}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
          {profiles.map((profile) => {
            const profileVideos = activeVideos.filter((v) => v.profileId === profile.id);
            const liveForProfile = freshLiveReels.filter((r) => r.profileId === profile.id);
            const uploadedCount = profileVideos.filter((v) => v.status === 'uploaded').length;
            const remainingCount =
              profileVideos.filter(
                (v) => v.status === 'queued' || v.status === 'uploading' || v.status === 'failed',
              ).length + liveForProfile.length;
            const totalCount = profileVideos.length + liveForProfile.length;
            const pct = totalCount > 0 ? Math.round((uploadedCount / totalCount) * 100) : 0;

            const scheduledNext =
              nextBatchVideos.find((v) => v.profileId === profile.id) ??
              getNextVideoForProfile(videos, profile.id);
            const isEditingName = editingProfileId === profile.id;

            return (
              <div
                key={profile.id}
                className="bg-[#0F1623] border border-slate-800/90 rounded-2xl p-6 flex flex-col justify-between gap-5"
              >
                <div className="space-y-5">
                  {/* Card Header with inline username edit */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      {isEditingName ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={draftUsername}
                            onChange={(e) => setDraftUsername(e.target.value)}
                            className="w-44 px-2.5 py-1 bg-[#090D16] border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-rose-500"
                            autoFocus
                          />
                          <button
                            type="button"
                            disabled={savingProfileId === profile.id}
                            onClick={() => void handleSaveRename(profile.id)}
                            className="p-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg cursor-pointer"
                            aria-label="Save username"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingProfileId(null)}
                            className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg cursor-pointer"
                            aria-label="Cancel rename"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <h3 className="text-lg font-bold text-slate-100 truncate">
                            {profile.displayLabel}
                          </h3>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProfileId(profile.id);
                              setDraftUsername(profile.username);
                            }}
                            className="p-1.5 text-slate-500 hover:text-slate-200 rounded-lg transition-colors cursor-pointer"
                            aria-label={`Edit ${profile.displayLabel}`}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                        {liveForProfile.length > 0
                          ? `${liveForProfile.length} live reels synced`
                          : totalCount > 0
                            ? `${pct}% complete`
                            : 'Ready for videos'}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenSyncModal(profile.id)}
                      className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-slate-100 bg-slate-800/80 hover:bg-slate-700 border border-slate-700/80 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Sync IG
                    </button>
                  </div>

                  {/* Clean 3-column metrics */}
                  <div className="grid grid-cols-3 gap-4 py-3.5 border-y border-slate-800/70 tabular-nums">
                    <div>
                      <p className="text-xs text-slate-400">Discovered</p>
                      <p className="text-xl font-semibold text-slate-100 mt-0.5">{totalCount}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-400">Uploaded</p>
                      <p className="text-xl font-semibold text-emerald-400 mt-0.5">{uploadedCount}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-400">Remaining</p>
                      <p className="text-xl font-semibold text-slate-100 mt-0.5">{remainingCount}</p>
                    </div>
                  </div>

                  {/* Slim Channel Progress */}
                  <div className="h-1.5 w-full bg-[#090D16] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-300 rounded-full"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                {/* Single-line Next Reel Footer (no nested box) */}
                <div className="pt-1 flex items-center justify-between gap-3 text-xs">
                  {scheduledNext ? (
                    <div className="flex items-center gap-2 min-w-0 text-slate-300">
                      {scheduledNext.privacyStatus === 'public' ? (
                        <Globe className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                      <span className="truncate">{scheduledNext.youtubeTitle}</span>
                    </div>
                  ) : (
                    <span className="text-slate-500 truncate">
                      {totalCount === 0
                        ? 'No videos queued yet'
                        : 'All videos uploaded'}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => onNavigateTab('queue')}
                    className="text-slate-400 hover:text-slate-100 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Queue
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
