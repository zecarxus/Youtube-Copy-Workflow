import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  CalendarOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  Copy,
  Edit2,
  Edit3,
  Globe,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Shuffle,
  Sun,
  TrendingUp,
  Upload,
  X,
  Youtube,
  Zap,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  formatHourMinute,
  formatTimeInputValue,
  getLocalDateKey,
  getNextScheduleCountdown,
  parseTimeInputValue,
  type HourlyEngagementPoint,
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
  youtubeTokenExpiresInMin?: number;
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
  manualMarkedCount?: number;
  hasLastManualUndo?: boolean;
  onUndoLastManualMark?: () => void;
  onReviewManualUploads?: () => void;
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
  lastAutoRunSummary?: string;
  lastAutoRunAt?: string;
  autoRetryInfo?: { attempt: number; nextRetryAtMs: number; reason: string } | null;
  autoAlertsEnabled?: boolean;
  keepAwakeEnabled?: boolean;
  uploadedTodayCount?: number;
  timingAdvice: UploadTimingAdvice;
  isAnalyzingTiming?: boolean;
  onChangeDailySchedule: (
    enabled: boolean,
    hour: number,
    minute: number,
    confirmChannel?: boolean,
  ) => void;
  onToggleSkipToday?: () => void;
  onToggleAutoAlerts?: () => void;
  onToggleKeepAwake?: () => void;
  onRunAutoNow?: () => void;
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
  youtubeTokenExpiresInMin = 0,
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
  manualMarkedCount = 0,
  hasLastManualUndo = false,
  onUndoLastManualMark,
  onReviewManualUploads,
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
  lastAutoRunSummary = '',
  lastAutoRunAt = '',
  autoRetryInfo = null,
  autoAlertsEnabled = false,
  keepAwakeEnabled = false,
  uploadedTodayCount = 0,
  timingAdvice,
  isAnalyzingTiming = false,
  onChangeDailySchedule,
  onToggleSkipToday,
  onToggleAutoAlerts,
  onToggleKeepAwake,
  onRunAutoNow,
  onAnalyzeBestTime,
}) => {
  const [showAddChannel, setShowAddChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [isAddingChannel, setIsAddingChannel] = useState(false);
  const [channelActionError, setChannelActionError] = useState<string | null>(null);

  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [draftUsername, setDraftUsername] = useState('');
  const [savingProfileId, setSavingProfileId] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [confirmMarkItem, setConfirmMarkItem] = useState<PreviewTransferItem | null>(null);
  const [previewItem, setPreviewItem] = useState<PreviewTransferItem | null>(null);
  const [hoveredHour, setHoveredHour] = useState<HourlyEngagementPoint | null>(null);
  const [showCloudGuide, setShowCloudGuide] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [shuffleTick, setShuffleTick] = useState(false);
  const [, setClockTick] = useState(0);

  // Keep live auto-upload countdown fresh every 30 seconds
  useEffect(() => {
    const id = window.setInterval(() => setClockTick((t) => t + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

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
  const dailyGoal = batchMode === 'pair' ? 2 : 1;
  const alreadyRanToday = lastAutoRunDate === getLocalDateKey();
  const anyNextIsPublic = nextBatchVideos.some((v) => v.privacyStatus === 'public');
  const missingLocalFilesForNext = nextBatchVideos.filter(
    (v) => !v.isLiveRemote && !storedHashSet.has(v.fileHash),
  );

  const canRunContinue =
    !isTransferring &&
    !isSyncingLive &&
    !isConnectingYouTube &&
    !userAccount.isPaused &&
    missingLocalFilesForNext.length === 0 &&
    (readyToTransferCount > 0 || profiles.length > 0);

  const unlinkedCount =
    youtubeChannel && youtubeChannel.videoCount > totalUploaded
      ? youtubeChannel.videoCount - totalUploaded
      : 0;

  const handleMarkItemUploaded = async (item: PreviewTransferItem) => {
    if (!onMarkNextUploaded || markingId) return;
    setMarkingId(item.id);
    try {
      await onMarkNextUploaded(item);
      setConfirmMarkItem(null);
      if (previewItem?.id === item.id) {
        setPreviewItem(null);
      }
    } finally {
      setMarkingId(null);
    }
  };

  const handleShuffleClick = () => {
    setShuffleTick(true);
    onShuffleRandom();
    window.setTimeout(() => setShuffleTick(false), 320);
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

  const selectedHour = userAccount.dailyScheduleHour;
  const countdownText = getNextScheduleCountdown(
    selectedHour,
    scheduleMinute,
    alreadyRanToday,
  );
  const autoReadyWarning =
    userAccount.dailyScheduleEnabled && !userAccount.confirmedFirstUpload
      ? 'Tap Upload Now once to confirm your YouTube channel — daily auto-upload stays paused until your first upload is confirmed.'
      : userAccount.dailyScheduleEnabled && !hasYouTubeToken
        ? 'Connect YouTube so today’s scheduled upload can run automatically.'
        : userAccount.dailyScheduleEnabled && youtubeTokenExpiresInMin > 0 && youtubeTokenExpiresInMin <= 10
          ? `YouTube login expires in ~${youtubeTokenExpiresInMin}m — tap Switch or reconnect before your upload window.`
          : userAccount.dailyScheduleEnabled && userAccount.isPaused
            ? 'Queue is paused — resume transfers to allow auto-upload.'
            : userAccount.dailyScheduleEnabled && totalRemaining === 0 && !canRescoutLive
              ? 'Queue is empty — add an Apify key or select videos from your device.'
              : null;

  return (
    <div className="space-y-8">
      {/* Primary Command Deck */}
      <section className="bg-[#0E1420] border border-slate-800/80 rounded-2xl p-5 sm:p-7 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2.5 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span>
                {selectionMode === 'random' ? 'Random (Part-Safe)' : 'Oldest First'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {totalUploaded} of {totalDiscovered} uploaded ({overallPercent}%)
              </span>
              <span aria-hidden="true">·</span>
              <span className={uploadedTodayCount >= dailyGoal ? 'text-emerald-400 font-medium' : ''}>
                {uploadedTodayCount}/{dailyGoal} today
              </span>
              {userAccount.isPaused && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-400 font-medium">Paused</span>
                </>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-50 [text-wrap:balance]">
              {readyToTransferCount > 0
                ? readyToTransferCount === 1
                  ? `Ready to upload 1 reel from @${nextBatchVideos[0].profileUsername}`
                  : `Ready to upload ${readyToTransferCount} reels today`
                : totalDiscovered > 0
                  ? 'All synced reels are uploaded'
                  : 'Sync Instagram reels to begin'}
            </h1>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenSyncModal()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-slate-100 bg-slate-900 hover:bg-slate-800 border border-slate-700/80 rounded-xl transition-colors whitespace-nowrap cursor-pointer active:scale-[0.98]"
            >
              <Plus className="w-4 h-4 text-rose-400" />
              <span>Sync Reels</span>
            </button>

            <button
              type="button"
              onClick={onTogglePause}
              disabled={isTransferring}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-300 bg-[#080C14] hover:bg-slate-800/80 border border-slate-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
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
              className="min-h-[46px] inline-flex items-center justify-center gap-2.5 px-6 py-2.5 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed rounded-xl transition-all whitespace-nowrap cursor-pointer active:scale-[0.98]"
            >
              {isTransferring ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Uploading...</span>
                </>
              ) : isSyncingLive ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Syncing...</span>
                </>
              ) : isConnectingYouTube ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Connecting...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  <span>
                    {readyToTransferCount > 1
                      ? `Upload ${readyToTransferCount} Reels`
                      : 'Upload Now'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Slim Progress Track */}
        <div className="space-y-2">
          <div className="h-1.5 w-full bg-[#080C14] rounded-full overflow-hidden">
            <div
              className="h-full bg-rose-500 transition-all duration-300 rounded-full"
              style={{ width: `${overallPercent}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
            <div className="flex flex-wrap items-center gap-2">
              <span>{totalUploaded} uploaded to YouTube</span>
              {manualMarkedCount > 0 && onReviewManualUploads && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onReviewManualUploads}
                    className="text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
                  >
                    {manualMarkedCount} marked manually (Review / Undo)
                  </button>
                </>
              )}
            </div>
            <span>
              {totalRemaining} remaining across {profiles.length} channel
              {profiles.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {/* YouTube Account & Quick Controls Row */}
        <div className="pt-5 border-t border-slate-800/75 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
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
                  {youtubeChannel?.title || userAccount.youtubeChannelTitle || 'YouTube Channel'}
                </p>
                <p className="text-[11px] text-slate-400 truncate tabular-nums">
                  {hasYouTubeToken
                    ? youtubeChannel
                      ? `Connected · ${youtubeChannel.videoCount} channel videos${
                          youtubeTokenExpiresInMin > 0 ? ` · ~${youtubeTokenExpiresInMin}m left` : ''
                        }`
                      : `Connected${youtubeTokenExpiresInMin > 0 ? ` · ~${youtubeTokenExpiresInMin}m left` : ''}`
                    : 'Not connected yet'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {onReconcileYouTube && (
                <button
                  type="button"
                  disabled={isReconcilingYouTube || isTransferring || isConnectingYouTube}
                  onClick={onReconcileYouTube}
                  className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                    unlinkedCount > 0
                      ? 'bg-emerald-950/60 hover:bg-emerald-900/70 border-emerald-700/80 text-emerald-200'
                      : 'bg-[#080C14] hover:bg-slate-800 border-slate-800 text-slate-200'
                  }`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isReconcilingYouTube ? 'animate-spin' : ''}`} />
                  <span>
                    {isReconcilingYouTube
                      ? 'Syncing...'
                      : unlinkedCount > 0
                        ? `Sync YT (${unlinkedCount})`
                        : 'Sync YT'}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={isConnectingYouTube || isTransferring}
                onClick={() => onConnectYouTube(hasYouTubeToken)}
                className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#080C14] hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {isConnectingYouTube
                  ? 'Connecting...'
                  : hasYouTubeToken
                    ? 'Switch'
                    : 'Connect YouTube'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#080C14] border border-slate-800 rounded-lg">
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

            <div className="flex items-center gap-1 p-1 bg-[#080C14] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => onChangeBatchMode('single_alternating')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  batchMode === 'single_alternating'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                1 / Day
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
              className="min-h-[34px] px-2.5 py-1 bg-[#080C14] border border-slate-800 rounded-lg text-xs font-medium text-slate-200 focus:outline-none focus:border-rose-500 cursor-pointer"
            >
              <option value="private">Private</option>
              <option value="unlisted">Unlisted</option>
              <option value="public">Public</option>
            </select>
          </div>
        </div>

        {/* Contextual Status / Alerts */}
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

        {anyNextIsPublic && (
          <div className="flex items-center gap-2 text-xs text-amber-300">
            <Globe className="w-3.5 h-3.5 shrink-0" />
            <span>Next batch will publish as Public on YouTube.</span>
          </div>
        )}

        {missingLocalFilesForNext.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-950/35 border border-amber-800/60 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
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
          <div className="p-3 rounded-xl bg-emerald-950/35 border border-emerald-800/60 flex flex-wrap items-center justify-between gap-2.5 text-xs text-emerald-200">
            <div className="flex items-center gap-2.5 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="break-words">{youtubeSyncNotice}</span>
            </div>
            {hasLastManualUndo && onUndoLastManualMark && (
              <button
                type="button"
                onClick={onUndoLastManualMark}
                className="px-3 py-1 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-100 font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer shrink-0"
              >
                Undo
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
            <div className="h-2 w-full bg-[#080C14] rounded-full overflow-hidden">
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

        {lastSessionOutcomes && lastSessionOutcomes.length > 0 && (
          <div className="pt-4 border-t border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">Latest Upload Result</span>
              <button
                type="button"
                onClick={() => onNavigateTab('logs')}
                className="text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                View Logs
              </button>
            </div>
            <div className="divide-y divide-slate-800/60">
              {lastSessionOutcomes.map((item) => (
                <div
                  key={item.videoId}
                  className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <VideoThumbnail
                      youtubeVideoId={item.youtubeVideoId}
                      alt={item.title}
                      className="w-8 h-11 rounded-md shrink-0"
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
                      <span>Watch</span>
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

      {/* Up Next Batch — Interactive Side-by-Side Preview */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-slate-100">
              Up Next ({readyToTransferCount})
            </h2>
            <p className="text-xs text-slate-400">
              Click any reel to read its full caption before uploading.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {selectionMode === 'random' && readyToTransferCount > 0 && (
              <button
                type="button"
                onClick={handleShuffleClick}
                disabled={isTransferring}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0E1420] hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <Shuffle
                  className={`w-3.5 h-3.5 text-rose-400 transition-transform duration-300 ${
                    shuffleTick ? 'rotate-180' : ''
                  }`}
                />
                <span>Shuffle</span>
              </button>
            )}

            {canRescoutLive && onRescoutLive && (
              <button
                type="button"
                onClick={onRescoutLive}
                disabled={isTransferring || isSyncingLive}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0E1420] hover:bg-slate-800 border border-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingLive ? 'animate-spin' : ''}`} />
                <span>{isSyncingLive ? 'Syncing...' : 'Quick Sync (20/ch)'}</span>
              </button>
            )}
          </div>
        </div>

        {nextBatchVideos.length === 0 ? (
          <div className="bg-[#0E1420] border border-slate-800/80 rounded-2xl p-8 text-center space-y-3">
            <p className="text-sm font-medium text-slate-200">
              No reels queued right now
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Pull fresh reels with your Apify key or pick video files from your device.
            </p>
            <button
              type="button"
              onClick={() => onOpenSyncModal()}
              className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Sync Instagram Reels</span>
            </button>
          </div>
        ) : (
          <div
            className={`grid grid-cols-1 gap-5 items-stretch ${
              nextBatchVideos.length > 1 ? 'md:grid-cols-2' : ''
            }`}
          >
            {nextBatchVideos.map((item, idx) => {
              const series = parseSeriesInfo(
                `${item.caption || ''}\n${item.youtubeTitle || ''}\n${item.originalFilename}`,
              );
              const isMarkingThis = markingId === item.id;
              return (
                <article
                  key={item.id}
                  className="bg-[#0E1420] border border-slate-800/80 hover:border-slate-700/90 rounded-2xl p-5 flex flex-col justify-between gap-4 transition-colors duration-150"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewItem(item)}
                    className="flex items-start gap-4 text-left min-w-0 cursor-pointer group focus-visible:outline-none"
                  >
                    <VideoThumbnail
                      thumbnailUrl={item.thumbnailUrl}
                      youtubeVideoId={item.youtubeVideoId}
                      fileHash={item.fileHash}
                      hasLocalBlob={!item.isLiveRemote && storedHashSet.has(item.fileHash)}
                      alt={item.youtubeTitle}
                      className="w-20 h-28 rounded-xl shrink-0 transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
                        <span className="font-semibold text-slate-200">
                          {idx + 1}. @{item.profileUsername}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.originalUploadDate.slice(0, 10)}</span>
                        {series && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-sky-400 font-medium">
                              Part {series.partNumber}
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="text-sm sm:text-base font-semibold text-slate-100 line-clamp-2 group-hover:text-white transition-colors">
                        {item.youtubeTitle}
                      </h3>
                      {(item.youtubeDescription || item.caption) && (
                        <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                          {item.youtubeDescription || item.caption}
                        </p>
                      )}
                    </div>
                  </button>

                  <div className="pt-3 border-t border-slate-800/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-400 tabular-nums">
                      {item.isLiveRemote ? 'Apify cached · auto-refresh on upload' : formatBytes(item.fileSize)}
                    </span>

                    <div className="flex items-center gap-2">
                      {onMarkNextUploaded && (
                        <button
                          type="button"
                          disabled={isTransferring || isMarkingThis}
                          onClick={() => setConfirmMarkItem(item)}
                          className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-emerald-200 bg-emerald-950/50 hover:bg-emerald-900/60 border border-emerald-800/70 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span>{isMarkingThis ? 'Saving...' : 'Already on YT'}</span>
                        </button>
                      )}

                      {!item.isLiveRemote && (
                        <button
                          type="button"
                          onClick={() => onEditVideo(item)}
                          className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700 border border-slate-700/80 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-slate-400" />
                          <span>Edit</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Auto-Upload Schedule & Interactive 24-Hour Best-Time Chart */}
      <section className="bg-[#0E1420] border border-slate-800/80 rounded-2xl p-5 sm:p-7 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <Clock className="w-4 h-4 text-rose-400 shrink-0" />
              <h2 className="text-base font-semibold text-slate-100">
                Daily Auto-Upload
              </h2>
              {userAccount.dailyScheduleEnabled && (
                <>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="text-xs font-medium text-emerald-400 tabular-nums">
                    {countdownText}
                  </span>
                </>
              )}
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Uploads {dailyGoal} reel{dailyGoal === 1 ? '' : 's'} daily with automatic retry (up to 3 attempts).
              {alreadyRanToday ? ' Done or skipped for today — resumes tomorrow.' : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              type="time"
              aria-label="Daily auto-upload time"
              value={formatTimeInputValue(selectedHour, scheduleMinute)}
              onChange={(e) => {
                const parsed = parseTimeInputValue(e.target.value);
                onChangeDailySchedule(
                  userAccount.dailyScheduleEnabled,
                  parsed.hour,
                  parsed.minute,
                );
              }}
              className="min-h-[38px] px-3 py-1.5 bg-[#080C14] border border-slate-700 rounded-lg text-xs font-mono text-slate-100 focus:outline-none focus:border-rose-500 cursor-pointer tabular-nums"
            />

            {onRunAutoNow && (
              <button
                type="button"
                disabled={isTransferring || isSyncingLive || isConnectingYouTube}
                onClick={onRunAutoNow}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-200 bg-rose-950/50 hover:bg-rose-900/60 border border-rose-800/70 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5 text-rose-400" />
                <span>Run Now</span>
              </button>
            )}

            {onToggleSkipToday && userAccount.dailyScheduleEnabled && (
              <button
                type="button"
                onClick={onToggleSkipToday}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#080C14] hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <CalendarOff className="w-3.5 h-3.5 text-slate-400" />
                <span>{alreadyRanToday ? 'Resume Today' : 'Skip Today'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onChangeDailySchedule(
                  !userAccount.dailyScheduleEnabled,
                  selectedHour,
                  scheduleMinute,
                  !userAccount.dailyScheduleEnabled && hasYouTubeToken && !userAccount.confirmedFirstUpload,
                )
              }
              className={`min-h-[38px] px-4 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                userAccount.dailyScheduleEnabled
                  ? 'bg-emerald-950/60 hover:bg-emerald-900/70 border-emerald-700/80 text-emerald-200'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              {userAccount.dailyScheduleEnabled ? 'Auto: ON' : 'Auto: OFF'}
            </button>
          </div>
        </div>

        {/* Readiness Checklist & Browser Reliability Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-800/70 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 tabular-nums">
            <span className={`inline-flex items-center gap-1.5 ${hasYouTubeToken ? 'text-emerald-300' : 'text-amber-300'}`}>
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                {hasYouTubeToken
                  ? `YouTube (~${youtubeTokenExpiresInMin}m left)`
                  : 'YouTube sign-in needed'}
              </span>
            </span>
            <span className={`inline-flex items-center gap-1.5 ${totalRemaining > 0 || canRescoutLive ? 'text-emerald-300' : 'text-amber-300'}`}>
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                {totalRemaining > 0
                  ? `${totalRemaining} reels cached`
                  : canRescoutLive
                    ? 'Auto-sync ready'
                    : 'Queue empty'}
              </span>
            </span>
            <span className={`inline-flex items-center gap-1.5 ${userAccount.confirmedFirstUpload ? 'text-emerald-300' : 'text-amber-300'}`}>
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                {userAccount.confirmedFirstUpload ? 'Channel confirmed' : 'Confirm channel'}
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onToggleAutoAlerts && (
              <button
                type="button"
                onClick={onToggleAutoAlerts}
                className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                  autoAlertsEnabled
                    ? 'bg-sky-950/50 border-sky-700/80 text-sky-200'
                    : 'bg-[#080C14] hover:bg-slate-800 border-slate-800 text-slate-300'
                }`}
              >
                <Bell className="w-3 h-3" />
                <span>{autoAlertsEnabled ? 'Alerts: ON' : 'Alerts: OFF'}</span>
              </button>
            )}

            {onToggleKeepAwake && (
              <button
                type="button"
                onClick={onToggleKeepAwake}
                className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                  keepAwakeEnabled
                    ? 'bg-emerald-950/50 border-emerald-700/80 text-emerald-200'
                    : 'bg-[#080C14] hover:bg-slate-800 border-slate-800 text-slate-300'
                }`}
              >
                <Sun className="w-3 h-3" />
                <span>{keepAwakeEnabled ? 'Keep Awake: ON' : 'Keep Awake'}</span>
              </button>
            )}
          </div>
        </div>

        {autoRetryInfo && (
          <div className="p-3 rounded-xl bg-sky-950/35 border border-sky-800/60 flex items-center gap-2 text-xs text-sky-200">
            <RefreshCw className="w-4 h-4 text-sky-400 shrink-0 animate-spin" />
            <span>{autoRetryInfo.reason}</span>
          </div>
        )}

        {lastAutoRunSummary && !autoRetryInfo && (
          <div className="text-[11px] text-slate-400 tabular-nums">
            Last run{lastAutoRunAt ? ` (${lastAutoRunAt})` : ''}:{' '}
            <span className="text-slate-200">{lastAutoRunSummary}</span>
          </div>
        )}

        {autoReadyWarning && (
          <div className="p-3 rounded-xl bg-amber-950/35 border border-amber-800/60 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{autoReadyWarning}</span>
            </div>
            <div className="flex items-center gap-2">
              {!userAccount.confirmedFirstUpload && hasYouTubeToken && (
                <button
                  type="button"
                  onClick={() => onChangeDailySchedule(true, selectedHour, scheduleMinute, true)}
                  className="px-3 py-1 bg-emerald-700 hover:bg-emerald-600 rounded-lg font-medium text-white cursor-pointer"
                >
                  Confirm &amp; Enable
                </button>
              )}
              {!hasYouTubeToken && (
                <button
                  type="button"
                  onClick={() => onConnectYouTube(false)}
                  className="px-3 py-1 bg-amber-900/60 hover:bg-amber-900 border border-amber-700 rounded-lg font-medium text-amber-100 cursor-pointer"
                >
                  Connect Now
                </button>
              )}
            </div>
          </div>
        )}

        {/* Collapsible 24/7 Cloud Mode (GitHub Actions) */}
        <div className="rounded-xl bg-[#080C14] border border-slate-800/80 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowCloudGuide((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-900/60 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Cloud className="w-4 h-4 text-sky-400 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-100">
                  Want 100% hands-free uploads even when your phone is closed?
                </p>
                <p className="text-[11px] text-slate-400 truncate">
                  Free 24/7 GitHub Actions cloud scheduler is built into your repo — no tab or sign-in refresh needed.
                </p>
              </div>
            </div>
            {showCloudGuide ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>

          {showCloudGuide && (
            <div className="px-4 pb-4 pt-2 border-t border-slate-800/70 space-y-3 text-xs text-slate-300 leading-relaxed">
              <p className="text-slate-400">
                Browser auto-upload can only run while a tab stays open (and Google browser logins expire after ~60 minutes). Your repo includes a free cloud runner (<span className="font-mono text-slate-200">daily-auto-upload.yml</span>) that runs every day on GitHub’s servers even when you’re completely offline.
              </p>

              <div className="space-y-1.5">
                <p className="font-semibold text-slate-200">Add these 5 secrets in GitHub → Settings → Secrets and variables → Actions:</p>
                <div className="flex flex-wrap items-center gap-2">
                  {['APIFY_API_TOKEN', 'IG_CHANNELS', 'YT_CLIENT_ID', 'YT_CLIENT_SECRET', 'YT_REFRESH_TOKEN'].map((name) => (
                    <code
                      key={name}
                      className="px-2 py-1 bg-[#0E1420] border border-slate-800 rounded-md font-mono text-[11px] text-sky-300"
                    >
                      {name}
                    </code>
                  ))}
                </div>
              </div>

              {profiles.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-[#0E1420] border border-slate-800 rounded-lg">
                  <div className="min-w-0 text-[11px]">
                    <span className="text-slate-400">Your </span>
                    <span className="font-mono text-slate-200">IG_CHANNELS</span>
                    <span className="text-slate-400"> value: </span>
                    <code className="font-mono text-emerald-300 break-all">
                      {profiles.map((p) => p.username).join(',')}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const val = profiles.map((p) => p.username).join(',');
                      void navigator.clipboard?.writeText(val);
                      setCopiedKey('ig_channels');
                      window.setTimeout(() => setCopiedKey(null), 1500);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md cursor-pointer shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedKey === 'ig_channels' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              )}

              <p className="text-[11px] text-slate-400">
                It caches reels between days (uses zero extra Apify credits until your pool runs low), skips duplicates automatically, refreshes expired links 1-by-1, and stays safely paused until you add those 5 secrets. Once added, trigger a test from GitHub → <span className="text-slate-200 font-medium">Actions → Daily Auto-Upload to YouTube → Run workflow</span>.
              </p>
            </div>
          )}
        </div>

        {/* Interactive 24-Hour Best-Time Bar Chart */}
        <div className="pt-5 border-t border-slate-800/75 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2 text-xs">
                <TrendingUp className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="font-semibold text-slate-100">
                  {hoveredHour
                    ? `${hoveredHour.label} — Activity score ${hoveredHour.score}%${
                        hoveredHour.ytCount > 0 ? ` · ${hoveredHour.ytCount} YT video(s)` : ''
                      }${hoveredHour.igCount > 0 ? ` · ${hoveredHour.igCount} IG reel(s)` : ''}`
                    : timingAdvice.headline}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">{timingAdvice.summary}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {timingAdvice.topSlots.map((slot) => {
                const isSelected = selectedHour === slot.hour && scheduleMinute === slot.minute;
                return (
                  <button
                    key={`${slot.hour}:${slot.minute}`}
                    type="button"
                    onClick={() => onChangeDailySchedule(true, slot.hour, slot.minute)}
                    className={`min-h-[34px] px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                      isSelected && userAccount.dailyScheduleEnabled
                        ? 'bg-rose-600/20 border-rose-500/80 text-rose-200'
                        : 'bg-[#080C14] hover:bg-slate-800 border-slate-800 text-slate-300'
                    }`}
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
                  <span>{isAnalyzingTiming ? 'Analyzing...' : 'Analyze Views'}</span>
                </button>
              )}
            </div>
          </div>

          <div
            className="grid grid-cols-12 sm:grid-cols-24 gap-1 items-end h-24 pt-2"
            onMouseLeave={() => setHoveredHour(null)}
          >
            {timingAdvice.hourlyScores.map((pt) => {
              const isSelected = pt.hour === selectedHour;
              const isRecommended = pt.hour === timingAdvice.recommendedHour;
              const barHeight = Math.max(12, pt.score);
              return (
                <button
                  key={pt.hour}
                  type="button"
                  onMouseEnter={() => setHoveredHour(pt)}
                  onFocus={() => setHoveredHour(pt)}
                  onClick={() => onChangeDailySchedule(true, pt.hour, 0)}
                  aria-label={`Set daily upload time to ${formatHourMinute(pt.hour, 0)} (score ${pt.score}%)`}
                  title={`${pt.label} · Score ${pt.score}%`}
                  className="group flex flex-col items-center justify-end h-full gap-1 cursor-pointer focus-visible:outline-none"
                >
                  <div className="w-full flex-1 flex items-end">
                    <div
                      style={{ height: `${barHeight}%` }}
                      className={`w-full rounded-t-sm transition-all duration-150 ${
                        isSelected
                          ? 'bg-rose-500'
                          : isRecommended
                            ? 'bg-sky-500/80 group-hover:bg-sky-400'
                            : 'bg-slate-700/70 group-hover:bg-slate-500'
                      }`}
                    />
                  </div>
                  <span
                    className={`text-[9px] font-mono tabular-nums leading-none ${
                      isSelected
                        ? 'text-rose-300 font-semibold'
                        : pt.hour % 3 === 0
                          ? 'text-slate-500'
                          : 'text-transparent sm:text-slate-600/0 sm:group-hover:text-slate-300'
                    }`}
                  >
                    {pt.shortLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Source Channels */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-100">
            Instagram Channels ({profiles.length})
          </h2>

          <button
            type="button"
            onClick={() => {
              setShowAddChannel((v) => !v);
              setChannelActionError(null);
            }}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-200 bg-[#0E1420] hover:bg-slate-800 border border-slate-800 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-rose-400" />
            <span>Add Channel</span>
          </button>
        </div>

        {showAddChannel && (
          <form
            onSubmit={handleCreateChannel}
            className="bg-[#0E1420] border border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <input
              type="text"
              value={newChannelName}
              onChange={(e) => setNewChannelName(e.target.value)}
              placeholder="Enter Instagram username (e.g. @my_other_page)"
              className="flex-1 min-h-[42px] px-3.5 py-2 bg-[#080C14] border border-slate-700 rounded-xl text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
              autoFocus
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={isAddingChannel || !newChannelName.trim()}
                className="min-h-[42px] flex-1 sm:flex-initial px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl whitespace-nowrap cursor-pointer"
              >
                {isAddingChannel ? 'Adding...' : 'Save'}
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

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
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
                className="bg-[#0E1420] border border-slate-800/80 rounded-2xl p-6 flex flex-col justify-between gap-5"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      {isEditingName ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={draftUsername}
                            onChange={(e) => setDraftUsername(e.target.value)}
                            className="w-44 px-2.5 py-1 bg-[#080C14] border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-rose-500"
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
                          <h3 className="text-base font-bold text-slate-100 truncate">
                            {profile.displayLabel}
                          </h3>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProfileId(profile.id);
                              setDraftUsername(profile.username);
                            }}
                            className="p-1 text-slate-500 hover:text-slate-200 rounded-md transition-colors cursor-pointer"
                            aria-label={`Edit ${profile.displayLabel}`}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                        {uploadedCount} uploaded · {remainingCount} remaining
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenSyncModal(profile.id)}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-medium text-slate-100 bg-slate-900 hover:bg-slate-800 border border-slate-700/80 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Sync
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="h-1.5 w-full bg-[#080C14] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-300 rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                      <span>{totalCount} total reels</span>
                      <span>{pct}% done</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-800/70 flex items-center justify-between gap-3 text-xs">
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
                      {totalCount === 0 ? 'No reels synced yet' : 'All uploaded'}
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

      {/* Lightweight Caption Preview Modal */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="w-full max-w-lg bg-[#0E1420] border border-slate-800 rounded-2xl overflow-hidden max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-slate-400 tabular-nums">
                  @{previewItem.profileUsername} · {previewItem.originalUploadDate.slice(0, 10)}
                </p>
                <h3 className="text-sm font-semibold text-slate-100 truncate">
                  {previewItem.youtubeTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                aria-label="Close preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="flex items-start gap-4">
                <VideoThumbnail
                  thumbnailUrl={previewItem.thumbnailUrl}
                  youtubeVideoId={previewItem.youtubeVideoId}
                  fileHash={previewItem.fileHash}
                  hasLocalBlob={!previewItem.isLiveRemote && storedHashSet.has(previewItem.fileHash)}
                  alt={previewItem.youtubeTitle}
                  className="w-24 h-36 rounded-xl shrink-0"
                />
                <div className="space-y-2 min-w-0 flex-1 text-xs">
                  <p className="font-semibold text-slate-200">YouTube Description / IG Caption</p>
                  <p className="text-slate-300 whitespace-pre-wrap leading-relaxed break-words">
                    {previewItem.youtubeDescription || previewItem.caption || 'No caption included.'}
                  </p>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-800 flex flex-wrap items-center justify-end gap-2">
              {onMarkNextUploaded && (
                <button
                  type="button"
                  disabled={markingId === previewItem.id}
                  onClick={() => setConfirmMarkItem(previewItem)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-emerald-200 bg-emerald-950/50 hover:bg-emerald-900/60 border border-emerald-800/70 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{markingId === previewItem.id ? 'Saving...' : 'Already on YT'}</span>
                </button>
              )}
              {!previewItem.isLiveRemote && (
                <button
                  type="button"
                  onClick={() => {
                    const target = previewItem;
                    setPreviewItem(null);
                    onEditVideo(target);
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-lg cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit Metadata</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirm "Already on YT" Modal */}
      {confirmMarkItem && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            if (!markingId) setConfirmMarkItem(null);
          }}
        >
          <div
            className="w-full max-w-md bg-[#0E1420] border border-slate-700 rounded-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-50">
                Mark as Already on YouTube?
              </h3>
              <button
                type="button"
                disabled={Boolean(markingId)}
                onClick={() => setConfirmMarkItem(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
                aria-label="Cancel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="flex items-start gap-3">
                <VideoThumbnail
                  thumbnailUrl={confirmMarkItem.thumbnailUrl}
                  youtubeVideoId={confirmMarkItem.youtubeVideoId}
                  fileHash={confirmMarkItem.fileHash}
                  hasLocalBlob={!confirmMarkItem.isLiveRemote && storedHashSet.has(confirmMarkItem.fileHash)}
                  alt={confirmMarkItem.youtubeTitle}
                  className="w-16 h-24 rounded-lg shrink-0"
                />
                <div className="min-w-0 space-y-1">
                  <p className="text-xs text-slate-400 tabular-nums">
                    @{confirmMarkItem.profileUsername} · {confirmMarkItem.originalUploadDate.slice(0, 10)}
                  </p>
                  <p className="text-sm font-semibold text-slate-100 line-clamp-2">
                    {confirmMarkItem.youtubeTitle}
                  </p>
                  {(confirmMarkItem.caption || confirmMarkItem.youtubeDescription) && (
                    <p className="text-xs text-slate-400 line-clamp-2">
                      {confirmMarkItem.caption || confirmMarkItem.youtubeDescription}
                    </p>
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                This moves the reel out of your Queue so it won’t upload automatically. If you tap this by mistake, you can move it back anytime from <span className="text-slate-200 font-medium">Queue → Manual</span>.
              </p>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(markingId)}
                onClick={() => setConfirmMarkItem(null)}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(markingId)}
                onClick={() => void handleMarkItemUploaded(confirmMarkItem)}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{markingId === confirmMarkItem.id ? 'Saving...' : 'Confirm Already on YT'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
