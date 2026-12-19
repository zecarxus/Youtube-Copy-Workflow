import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  CloudDownload,
  Edit3,
  Globe,
  Lock,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ArchivedVideo,
  InstagramProfile,
  LiveDiscoveredReel,
} from '../types/archive';
import { VideoThumbnail } from './VideoThumbnail';

export type QueueMarkUploadedTarget =
  | { kind: 'local'; video: ArchivedVideo }
  | { kind: 'live'; reel: LiveDiscoveredReel };

interface QueueViewProps {
  profiles: InstagramProfile[];
  videos: ArchivedVideo[];
  liveReels: LiveDiscoveredReel[];
  storedHashSet: Set<string>;
  filterRequest?: { status: string; nonce: number } | null;
  onEditVideo: (video: ArchivedVideo) => void;
  onDeleteVideo: (video: ArchivedVideo) => Promise<void>;
  onMarkUploaded: (target: QueueMarkUploadedTarget) => Promise<void>;
  onRestoreUploaded?: (video: ArchivedVideo) => Promise<void>;
  onOpenImport: (profileId: string) => void;
}

type UnifiedQueueItem =
  | {
      kind: 'local';
      id: string;
      profileId: string;
      profileUsername: string;
      youtubeTitle: string;
      caption: string;
      originalFilename: string;
      originalUploadDate: string;
      originalTimestampMs: number;
      fileSize: number;
      isShort: boolean;
      privacyStatus: ArchivedVideo['privacyStatus'];
      status: ArchivedVideo['status'];
      thumbnailUrl?: string;
      youtubeVideoId?: string;
      youtubeUrl?: string;
      fileHash: string;
      metadataComplete: boolean;
      lastError?: string;
      retryCount: number;
      video: ArchivedVideo;
    }
  | {
      kind: 'live';
      id: string;
      profileId: string;
      profileUsername: string;
      youtubeTitle: string;
      caption: string;
      originalFilename: string;
      originalUploadDate: string;
      originalTimestampMs: number;
      fileSize: number;
      isShort: boolean;
      privacyStatus: LiveDiscoveredReel['privacyStatus'];
      status: 'synced';
      thumbnailUrl?: string;
      youtubeVideoId?: string;
      youtubeUrl?: string;
      fileHash: string;
      metadataComplete: boolean;
      lastError?: string;
      retryCount: number;
      reel: LiveDiscoveredReel;
    };

export const QueueView: React.FC<QueueViewProps> = ({
  profiles,
  videos,
  liveReels,
  storedHashSet,
  filterRequest = null,
  onEditVideo,
  onDeleteVideo,
  onMarkUploaded,
  onRestoreUploaded,
  onOpenImport,
}) => {
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [confirmMarkItem, setConfirmMarkItem] = useState<UnifiedQueueItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  useEffect(() => {
    if (filterRequest?.status) {
      setStatusFilter(filterRequest.status);
    }
  }, [filterRequest?.nonce, filterRequest?.status]);

  const unifiedItems = useMemo<UnifiedQueueItem[]>(() => {
    const knownSourceIds = new Set(videos.map((v) => v.sourceId));
    const localItems: UnifiedQueueItem[] = videos
      .filter((v) => v.status !== 'skipped_duplicate')
      .map((v) => ({
        kind: 'local',
        id: v.id,
        profileId: v.profileId,
        profileUsername: v.profileUsername,
        youtubeTitle: v.youtubeTitle,
        caption: v.caption,
        originalFilename: v.originalFilename,
        originalUploadDate: v.originalUploadDate,
        originalTimestampMs: v.originalTimestampMs,
        fileSize: v.fileSize,
        isShort: v.isShort,
        privacyStatus: v.privacyStatus,
        status: v.status,
        thumbnailUrl: v.thumbnailUrl,
        youtubeVideoId: v.youtubeVideoId,
        youtubeUrl: v.youtubeUrl,
        fileHash: v.fileHash,
        metadataComplete: v.metadataComplete,
        lastError: v.lastError,
        retryCount: v.retryCount,
        video: v,
      }));

    const liveItems: UnifiedQueueItem[] = liveReels
      .filter((r) => !knownSourceIds.has(r.sourceId))
      .map((r) => ({
        kind: 'live',
        id: r.id,
        profileId: r.profileId,
        profileUsername: r.profileUsername,
        youtubeTitle: r.youtubeTitle,
        caption: r.caption,
        originalFilename: `ig_${r.mediaId}.mp4`,
        originalUploadDate: r.originalUploadDate,
        originalTimestampMs: r.originalTimestampMs,
        fileSize: 0,
        isShort: r.mediaProductType === 'REELS',
        privacyStatus: r.privacyStatus,
        status: 'synced',
        thumbnailUrl: r.thumbnailUrl,
        fileHash: '',
        metadataComplete: true,
        retryCount: 0,
        reel: r,
      }));

    return [...localItems, ...liveItems].sort(
      (a, b) =>
        a.originalTimestampMs - b.originalTimestampMs ||
        a.originalFilename.localeCompare(b.originalFilename),
    );
  }, [videos, liveReels]);

  const manualMarkedCount = useMemo(
    () =>
      unifiedItems.filter(
        (item) =>
          item.status === 'uploaded' && !item.youtubeVideoId && !item.youtubeUrl,
      ).length,
    [unifiedItems],
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedItems.filter((item) => {
      if (profileFilter !== 'all' && item.profileId !== profileFilter) return false;
      if (statusFilter === 'ready') {
        if (item.status !== 'queued' && item.status !== 'synced' && item.status !== 'uploading') {
          return false;
        }
      } else if (statusFilter === 'manual') {
        if (item.status !== 'uploaded' || item.youtubeVideoId || item.youtubeUrl) {
          return false;
        }
      } else if (statusFilter !== 'all' && item.status !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.youtubeTitle} ${item.originalFilename} ${item.caption} ${item.profileUsername}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [unifiedItems, profileFilter, statusFilter, searchQuery]);

  const handleDelete = async (video: ArchivedVideo) => {
    setDeletingId(video.id);
    setActionError(null);
    try {
      await onDeleteVideo(video);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Could not delete video.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleMarkItemUploaded = async (item: UnifiedQueueItem) => {
    setMarkingId(item.id);
    setActionError(null);
    try {
      if (item.kind === 'local') {
        await onMarkUploaded({ kind: 'local', video: item.video });
      } else {
        await onMarkUploaded({ kind: 'live', reel: item.reel });
      }
      setConfirmMarkItem(null);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Could not mark video as uploaded.');
    } finally {
      setMarkingId(null);
    }
  };

  const handleRestoreItem = async (video: ArchivedVideo) => {
    if (!onRestoreUploaded) return;
    setRestoringId(video.id);
    setActionError(null);
    try {
      await onRestoreUploaded(video);
    } catch (err: unknown) {
      setActionError(
        err instanceof Error ? err.message : 'Could not move video back to Queue.',
      );
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-50">
            Reels Queue ({filtered.length})
          </h1>
          <p className="text-sm text-slate-400">
            Search synced reels, edit titles or visibility, and mark any video already on YouTube as uploaded.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onOpenImport(profiles[0]?.id ?? '')}
          className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start md:self-auto"
        >
          Sync Reels
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-[#0E1420] border border-slate-800/80 rounded-2xl p-4">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          {/* Profile Segmented Filter */}
          <div className="flex items-center gap-1 p-1 bg-[#080C14] border border-slate-800 rounded-xl overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => setProfileFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                profileFilter === 'all'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              All Channels
            </button>
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setProfileFilter(p.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  profileFilter === p.id
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {p.displayLabel}
              </button>
            ))}
          </div>

          {/* Status Segmented Filter */}
          <div className="flex items-center gap-1 p-1 bg-[#080C14] border border-slate-800 rounded-xl overflow-x-auto max-w-full">
            {[
              { id: 'all', label: 'All' },
              { id: 'ready', label: 'Ready' },
              { id: 'failed', label: 'Failed' },
              { id: 'uploaded', label: 'Uploaded' },
              ...(manualMarkedCount > 0 || statusFilter === 'manual'
                ? [{ id: 'manual', label: `Manual (${manualMarkedCount})` }]
                : []),
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === st.id
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search Input */}
        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search title, caption (e.g. robot)..."
            className="w-full min-h-[40px] pl-9 pr-3 py-2 bg-[#090D16] border border-slate-800 rounded-xl text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
          />
        </div>
      </div>

      {actionError && (
        <div className="p-3.5 rounded-xl bg-rose-950/50 border border-rose-800/70 text-xs text-rose-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="break-words">{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="p-1 text-rose-300 hover:text-white rounded cursor-pointer shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {manualMarkedCount > 0 && (statusFilter === 'uploaded' || statusFilter === 'manual') && (
        <div className="p-3.5 rounded-xl bg-amber-950/35 border border-amber-800/60 text-xs text-amber-200 leading-relaxed">
          {manualMarkedCount} reel{manualMarkedCount === 1 ? ' was' : 's were'} marked <span className="font-semibold">Already on YT</span> manually (no YouTube upload link recorded). Tap <span className="font-semibold">Move Back</span> on any reel that wasn’t uploaded yet to remove it from Uploaded.
        </div>
      )}

      {/* Queue List / Table */}
      <div className="bg-[#0E1420] border border-slate-800/80 rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-200">
              No reels match your current filter
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              Sync fresh reels with your Apify key or reset the filters below.
            </p>
            {(profileFilter !== 'all' || statusFilter !== 'all' || searchQuery.trim()) && (
              <button
                type="button"
                onClick={() => {
                  setProfileFilter('all');
                  setStatusFilter('all');
                  setSearchQuery('');
                }}
                className="min-h-[38px] px-4 py-1.5 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors cursor-pointer"
              >
                Clear Filters
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Card Layout */}
            <div className="md:hidden divide-y divide-slate-800/80">
              {filtered.map((item, idx) => {
                const hasLocal = Boolean(item.fileHash && storedHashSet.has(item.fileHash));
                const isUploaded = item.status === 'uploaded';
                return (
                  <div key={item.id} className="p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <VideoThumbnail
                        thumbnailUrl={item.thumbnailUrl}
                        youtubeVideoId={item.youtubeVideoId}
                        fileHash={item.fileHash}
                        hasLocalBlob={hasLocal}
                        alt={item.youtubeTitle}
                        className="w-14 h-20 rounded-xl shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
                          <span className="font-semibold text-slate-200">
                            #{idx + 1} · @{item.profileUsername}
                          </span>
                          <span>{item.originalUploadDate.slice(0, 10)}</span>
                        </div>
                        <p className="text-sm font-semibold text-slate-100 line-clamp-2">
                          {item.youtubeTitle}
                        </p>
                        {item.caption && (
                          <p className="text-xs text-slate-400 line-clamp-2">
                            {item.caption}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[11px] tabular-nums">
                          <span className="text-slate-400">
                            {item.fileSize > 0
                              ? `${(item.fileSize / (1024 * 1024)).toFixed(1)} MB`
                              : 'Apify synced'}
                          </span>
                          <span className="text-slate-600">·</span>
                          {item.privacyStatus === 'public' ? (
                            <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                              <Globe className="w-3 h-3" />
                              Public
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-300 capitalize">
                              <Lock className="w-3 h-3 text-slate-500" />
                              {item.privacyStatus}
                            </span>
                          )}
                          <span className="text-slate-600">·</span>
                          {isUploaded ? (
                            item.youtubeUrl ? (
                              <a
                                href={item.youtubeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-emerald-400 font-medium"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                Uploaded
                                <ArrowUpRight className="w-3 h-3" />
                              </a>
                            ) : (
                                <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Marked manually
                                </span>
                              )
                          ) : item.status === 'failed' ? (
                            <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                              <AlertTriangle className="w-3 h-3" />
                              Failed ({item.retryCount})
                            </span>
                          ) : item.status === 'synced' ? (
                            <span className="inline-flex items-center gap-1 text-sky-400 font-medium">
                              <CloudDownload className="w-3 h-3" />
                              Synced
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-300 capitalize">
                              <Clock className="w-3 h-3 text-slate-500" />
                              {item.status}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {item.lastError && item.status === 'failed' && (
                      <p className="text-xs text-rose-300 bg-rose-950/40 border border-rose-900/60 rounded-lg px-2.5 py-1.5 break-words">
                        {item.lastError}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {!isUploaded && (
                        <button
                          type="button"
                          disabled={markingId === item.id}
                          onClick={() => setConfirmMarkItem(item)}
                          className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-200 bg-emerald-950/50 hover:bg-emerald-900/60 border border-emerald-800/70 rounded-xl cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{markingId === item.id ? 'Saving...' : 'Mark Uploaded'}</span>
                        </button>
                      )}
                      {isUploaded &&
                        item.kind === 'local' &&
                        !item.youtubeVideoId &&
                        !item.youtubeUrl &&
                        onRestoreUploaded && (
                          <button
                            type="button"
                            disabled={restoringId === item.id}
                            onClick={() => void handleRestoreItem(item.video)}
                            className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-200 bg-amber-950/50 hover:bg-amber-900/60 border border-amber-800/70 rounded-xl cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{restoringId === item.id ? 'Moving...' : 'Move Back'}</span>
                          </button>
                        )}
                      {item.kind === 'local' && (
                        <button
                          type="button"
                          onClick={() => onEditVideo(item.video)}
                          className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800/80 hover:bg-slate-700 rounded-xl cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>{isUploaded ? 'Details' : 'Edit'}</span>
                        </button>
                      )}
                      {item.kind === 'local' && !isUploaded && (
                        <button
                          type="button"
                          disabled={deletingId === item.id}
                          onClick={() => void handleDelete(item.video)}
                          className="min-h-[42px] min-w-[44px] inline-flex items-center justify-center px-3 py-2 text-slate-400 hover:text-rose-300 bg-slate-800/80 hover:bg-rose-950/60 rounded-xl cursor-pointer disabled:opacity-50"
                          aria-label={`Remove ${item.youtubeTitle}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-xs font-medium text-slate-400 bg-[#0B111C]">
                    <th className="py-3 px-4 w-12 tabular-nums">#</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Channel</th>
                    <th className="py-3 px-4">Reel &amp; Caption</th>
                    <th className="py-3 px-4">Visibility</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-xs">
                  {filtered.map((item, idx) => {
                    const hasLocal = Boolean(item.fileHash && storedHashSet.has(item.fileHash));
                    const isUploaded = item.status === 'uploaded';
                    const isExpanded = expandedRowId === item.id;
                    return (
                      <tr
                        key={item.id}
                        className="hover:bg-slate-800/35 transition-colors align-top"
                      >
                        <td className="py-3 px-4 font-mono text-slate-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap tabular-nums">
                          <div className="text-slate-200 font-mono">
                            {item.originalUploadDate.slice(0, 10)}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-medium text-slate-200">
                          @{item.profileUsername}
                        </td>
                        <td className="py-3 px-4 max-w-md">
                          <button
                            type="button"
                            onClick={() => setExpandedRowId(isExpanded ? null : item.id)}
                            className="flex items-start gap-3 min-w-0 w-full text-left cursor-pointer group focus-visible:outline-none"
                          >
                            <VideoThumbnail
                              thumbnailUrl={item.thumbnailUrl}
                              youtubeVideoId={item.youtubeVideoId}
                              fileHash={item.fileHash}
                              hasLocalBlob={hasLocal}
                              alt={item.youtubeTitle}
                              className="w-10 h-14 rounded-lg shrink-0"
                              iconClassName="w-3.5 h-3.5 text-rose-400"
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-100 group-hover:text-white truncate">
                                {item.youtubeTitle}
                              </p>
                              <p className="text-slate-400 truncate mt-0.5 tabular-nums">
                                {item.fileSize > 0
                                  ? `${(item.fileSize / (1024 * 1024)).toFixed(1)} MB`
                                  : 'Synced via Apify'}
                                {item.isShort ? ' · Shorts' : ''}
                                {item.caption ? (isExpanded ? ' · Hide caption' : ' · View caption') : ''}
                              </p>
                              {isExpanded && item.caption && (
                                <p className="mt-2 text-xs text-slate-300 whitespace-pre-wrap leading-relaxed break-words bg-[#080C14] border border-slate-800/80 rounded-lg p-2.5">
                                  {item.caption}
                                </p>
                              )}
                              {item.lastError && item.status === 'failed' && (
                                <p className="text-rose-300 truncate mt-0.5">
                                  {item.lastError}
                                </p>
                              )}
                            </div>
                          </button>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {item.privacyStatus === 'public' ? (
                            <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                              <Globe className="w-3.5 h-3.5" />
                              <span>Public</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-300 capitalize">
                              <Lock className="w-3.5 h-3.5 text-slate-500" />
                              <span>{item.privacyStatus}</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {isUploaded ? (
                            item.youtubeUrl ? (
                              <a
                                href={item.youtubeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-medium"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Uploaded</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </a>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Marked manually</span>
                              </span>
                            )
                          ) : item.status === 'failed' ? (
                            <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>Failed ({item.retryCount})</span>
                            </span>
                          ) : item.status === 'synced' ? (
                            <span className="inline-flex items-center gap-1 text-sky-400 font-medium">
                              <CloudDownload className="w-3.5 h-3.5" />
                              <span>Synced</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-300">
                              <Clock className="w-3.5 h-3.5 text-slate-500" />
                              <span className="capitalize">{item.status}</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {!isUploaded && (
                              <button
                                type="button"
                                disabled={markingId === item.id}
                                onClick={() => setConfirmMarkItem(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-200 bg-emerald-950/50 hover:bg-emerald-900/60 border border-emerald-800/70 rounded-lg cursor-pointer disabled:opacity-50"
                                title="Already uploaded on YouTube — mark complete so it won't re-upload"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{markingId === item.id ? 'Saving...' : 'Mark Uploaded'}</span>
                              </button>
                            )}
                            {isUploaded &&
                              item.kind === 'local' &&
                              !item.youtubeVideoId &&
                              !item.youtubeUrl &&
                              onRestoreUploaded && (
                                <button
                                  type="button"
                                  disabled={restoringId === item.id}
                                  onClick={() => void handleRestoreItem(item.video)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-200 bg-amber-950/50 hover:bg-amber-900/60 border border-amber-800/70 rounded-lg cursor-pointer disabled:opacity-50"
                                  title="Remove from Already Uploaded and move back to Queue"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>{restoringId === item.id ? 'Moving...' : 'Move Back'}</span>
                                </button>
                              )}
                            {item.kind === 'local' && (
                              <button
                                type="button"
                                onClick={() => onEditVideo(item.video)}
                                className="p-2 text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700 rounded-lg cursor-pointer"
                                aria-label={`Edit ${item.youtubeTitle}`}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {item.kind === 'local' && !isUploaded && (
                              <button
                                type="button"
                                disabled={deletingId === item.id}
                                onClick={() => void handleDelete(item.video)}
                                className="p-2 text-slate-400 hover:text-rose-300 bg-slate-800/80 hover:bg-rose-950/60 rounded-lg cursor-pointer disabled:opacity-50"
                                aria-label={`Remove ${item.youtubeTitle}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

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
                  hasLocalBlob={Boolean(confirmMarkItem.fileHash && storedHashSet.has(confirmMarkItem.fileHash))}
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
                  {confirmMarkItem.caption && (
                    <p className="text-xs text-slate-400 line-clamp-2">
                      {confirmMarkItem.caption}
                    </p>
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                This moves the reel out of your Queue so it won’t upload automatically. You can always undo this later from the <span className="text-slate-200 font-medium">Manual</span> filter in Queue.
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
