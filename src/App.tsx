import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { AuthGate } from './components/AuthGate';
import { ArchivesView } from './components/ArchivesView';
import { DashboardView, type PreviewTransferItem } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FirstUploadConfirmModal } from './components/FirstUploadConfirmModal';
import { LogsView } from './components/LogsView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { QueueView } from './components/QueueView';
import { SyncSourceModal } from './components/SyncSourceModal';
import { TopBar, type NavTab } from './components/TopBar';
import { VideoEditorModal } from './components/VideoEditorModal';
import {
  computeSha256Hex,
  formatYouTubeDescription,
  formatYouTubeTitle,
  probeVideoDimensions,
  type ParsedArchiveVideo,
} from './lib/archiveParser';
import { filterPartSafeCandidates, parseSeriesInfo } from './lib/seriesOrdering';
import {
  clearCachedYouTubeAccessToken,
  connectOrRefreshYouTubeToken,
  getCachedYouTubeAccessToken,
  getYouTubeTokenExpiresInMinutes,
  signInWithGoogleAndYouTube,
  signOutAccount,
  subscribeAuth,
} from './lib/firebase';
import {
  addTransferLog,
  createArchivedVideoRecord,
  createInstagramProfile,
  createTransferSession,
  deleteInstagramProfile,
  ensureUserWorkspace,
  loadWorkspaceSnapshot,
  recalculateProfileStats,
  removeQueuedVideo,
  updateProfileUsername,
  updateTransferSession,
  updateUserSettings,
  updateUserYouTubeChannel,
  updateVideoMetadata,
  updateVideoTransferState,
} from './lib/firestoreRepo';
import {
  getLocalMediaStats,
  getStoredHashSet,
  getVideoBlob,
  saveVideoBlob,
} from './lib/videoStore';
import { analyzeBestUploadTime, getLocalDateKey } from './lib/scheduleAdvisor';
import {
  checkResumableUploadStatus,
  fetchYouTubeChannel,
  fetchYouTubeMyUploads,
  uploadVideoResumable,
  YouTubeApiError,
  type YouTubeUploadedSummary,
} from './lib/youtubeTransfer';
import type {
  ArchivedVideo,
  InstagramProfile,
  LiveDiscoveredReel,
  PrivacyStatus,
  SessionStatus,
  SessionVideoOutcome,
  TransferLog,
  TransferSession,
  UserAccount,
  YouTubeChannelInfo,
} from './types/archive';

type TransferCandidate =
  | {
      id: string;
      profileId: string;
      profileUsername: string;
      timestampMs: number;
      filename: string;
      kind: 'local';
      video: ArchivedVideo;
    }
  | {
      id: string;
      profileId: string;
      profileUsername: string;
      timestampMs: number;
      filename: string;
      kind: 'live';
      reel: LiveDiscoveredReel;
    };

function AppWorkspace() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [profiles, setProfiles] = useState<InstagramProfile[]>([]);
  const [videos, setVideos] = useState<ArchivedVideo[]>([]);
  const [logs, setLogs] = useState<TransferLog[]>([]);
  const [sessions, setSessions] = useState<TransferSession[]>([]);

  const [storedHashSet, setStoredHashSet] = useState<Set<string>>(new Set());
  const [localMediaStats, setLocalMediaStats] = useState({ count: 0, totalBytes: 0 });

  const [youtubeToken, setYoutubeToken] = useState<string | null>(() =>
    getCachedYouTubeAccessToken(),
  );
  const [youtubeChannel, setYoutubeChannel] = useState<YouTubeChannelInfo | null>(null);
  const [isConnectingYouTube, setIsConnectingYouTube] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [queueFilterRequest, setQueueFilterRequest] = useState<{
    status: string;
    nonce: number;
  } | null>(null);
  const [lastManualUndo, setLastManualUndo] = useState<{
    videoId: string;
    sourceId: string;
    title: string;
  } | null>(null);
  const [syncModalProfileId, setSyncModalProfileId] = useState<string | null>(null);
  const [editingVideo, setEditingVideo] = useState<ArchivedVideo | null>(null);
  const [pendingConfirmBatch, setPendingConfirmBatch] = useState<TransferCandidate[] | null>(null);

  const [igApifyToken, setIgApifyToken] = useState(() => {
    try {
      return window.localStorage.getItem('chroniclevault_apify_token') ?? '';
    } catch {
      return '';
    }
  });
  const [serverApifyConfigured, setServerApifyConfigured] = useState(false);
  const [liveReels, setLiveReels] = useState<LiveDiscoveredReel[]>([]);
  const [thumbBySourceId, setThumbBySourceId] = useState<Record<string, string>>({});
  const [isSyncingLive, setIsSyncingLive] = useState(false);
  const [liveSyncNote, setLiveSyncNote] = useState<string | null>(null);
  const [liveSyncError, setLiveSyncError] = useState<string | null>(null);
  const [isReconcilingYouTube, setIsReconcilingYouTube] = useState(false);
  const [youtubeSyncNotice, setYoutubeSyncNotice] = useState<string | null>(null);
  const [ytUploadStats, setYtUploadStats] = useState<YouTubeUploadedSummary[]>([]);
  const [isAnalyzingTiming, setIsAnalyzingTiming] = useState(false);
  const [scheduleMinute, setScheduleMinute] = useState<number>(0);
  const [lastAutoRunDate, setLastAutoRunDate] = useState<string>('');
  const [lastAutoRunSummary, setLastAutoRunSummary] = useState<string>('');
  const [lastAutoRunAt, setLastAutoRunAt] = useState<string>('');
  const [autoAlertsEnabled, setAutoAlertsEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('chroniclevault_auto_alerts') === '1';
    } catch {
      return false;
    }
  });
  const [keepAwakeEnabled, setKeepAwakeEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('chroniclevault_keep_awake') === '1';
    } catch {
      return false;
    }
  });
  const [autoRetryInfo, setAutoRetryInfo] = useState<{
    attempt: number;
    nextRetryAtMs: number;
    reason: string;
  } | null>(null);
  const preAlertSentDateRef = useRef<string>('');
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const [isTransferring, setIsTransferring] = useState(false);
  const [activeUpload, setActiveUpload] = useState<{
    videoId: string;
    profileUsername: string;
    title: string;
    uploadedBytes: number;
    totalBytes: number;
  } | null>(null);
  const [lastSessionOutcomes, setLastSessionOutcomes] = useState<
    SessionVideoOutcome[] | null
  >(null);
  const [transferBannerError, setTransferBannerError] = useState<string | null>(null);
  const [batchMode, setBatchMode] = useState<'single_alternating' | 'pair'>(() => {
    try {
      const saved = window.localStorage.getItem('chroniclevault_batch_mode');
      return saved === 'single_alternating' ? 'single_alternating' : 'pair';
    } catch {
      return 'pair';
    }
  });
  const [selectionMode, setSelectionMode] = useState<'oldest' | 'random'>(() => {
    try {
      const saved = window.localStorage.getItem('chroniclevault_selection_mode');
      return saved === 'oldest' ? 'oldest' : 'random';
    } catch {
      return 'random';
    }
  });
  const [randomCandidateId, setRandomCandidateId] = useState<string | null>(null);
  const [randomPairByProfile, setRandomPairByProfile] = useState<Record<string, string>>({});
  const [randomExtraCandidateId, setRandomExtraCandidateId] = useState<string | null>(null);

  const mergeThumbnails = useCallback(
    (entries: Array<{ sourceId: string; thumbnailUrl?: string }>) => {
      const additions: Record<string, string> = {};
      for (const entry of entries) {
        if (entry.sourceId && entry.thumbnailUrl) {
          additions[entry.sourceId] = entry.thumbnailUrl;
        }
      }
      if (Object.keys(additions).length === 0) return;
      setThumbBySourceId((prev) => {
        const merged = { ...prev, ...additions };
        const keys = Object.keys(merged);
        if (keys.length > 500) {
          const trimmed: Record<string, string> = {};
          for (const k of keys.slice(keys.length - 500)) {
            trimmed[k] = merged[k];
          }
          return trimmed;
        }
        return merged;
      });
    },
    [],
  );

  const enrichedVideos = useMemo(
    () =>
      videos.map((v) => {
        const thumb = v.thumbnailUrl || thumbBySourceId[v.sourceId];
        return thumb ? { ...v, thumbnailUrl: thumb } : v;
      }),
    [videos, thumbBySourceId],
  );

  const eligibleVideos = useMemo(
    () =>
      enrichedVideos.filter(
        (v) =>
          v.status === 'queued' ||
          v.status === 'failed' ||
          v.status === 'uploading',
      ),
    [enrichedVideos],
  );

  const freshLiveReels = useMemo(() => {
    const knownSourceIds = new Set(videos.map((v) => v.sourceId));
    return liveReels.filter((r) => !knownSourceIds.has(r.sourceId));
  }, [liveReels, videos]);

  const buildCandidateList = useCallback(
    (localList: ArchivedVideo[], liveList: LiveDiscoveredReel[]): TransferCandidate[] => {
      const knownIds = new Set(videos.map((v) => v.sourceId));
      const locals: TransferCandidate[] = localList.map((v) => ({
        id: v.id,
        profileId: v.profileId,
        profileUsername: v.profileUsername,
        timestampMs: v.originalTimestampMs,
        filename: v.originalFilename,
        kind: 'local',
        video: v,
      }));
      const remotes: TransferCandidate[] = liveList
        .filter((r) => !knownIds.has(r.sourceId))
        .map((r) => ({
          id: r.id,
          profileId: r.profileId,
          profileUsername: r.profileUsername,
          timestampMs: r.originalTimestampMs,
          filename: `ig_${r.mediaId}.mp4`,
          kind: 'live',
          reel: r,
        }));
      return [...locals, ...remotes];
    },
    [videos],
  );

  const allEligibleCandidates = useMemo(
    () => buildCandidateList(eligibleVideos, freshLiveReels),
    [buildCandidateList, eligibleVideos, freshLiveReels],
  );

  const getCandidateSeriesMeta = useCallback((c: TransferCandidate) => {
    const text =
      c.kind === 'local'
        ? `${c.video.caption || ''}\n${c.video.youtubeTitle || ''}\n${c.filename}`
        : `${c.reel.caption || ''}\n${c.reel.youtubeTitle || ''}\n${c.filename}`;
    return {
      id: c.id,
      profileId: c.profileId,
      text,
      timestampMs: c.timestampMs,
    };
  }, []);

  const partSafeRandomPool = useMemo(
    () => filterPartSafeCandidates(allEligibleCandidates, getCandidateSeriesMeta),
    [allEligibleCandidates, getCandidateSeriesMeta],
  );

  const pickRandomCandidate = useCallback(
    (pool: TransferCandidate[], excludeId?: string | null): TransferCandidate | null => {
      if (pool.length === 0) return null;
      const filtered =
        excludeId && pool.length > 1
          ? pool.filter((v) => v.id !== excludeId)
          : pool;
      const idx = Math.floor(Math.random() * filtered.length);
      return filtered[idx] ?? pool[0];
    },
    [],
  );

  useEffect(() => {
    if (partSafeRandomPool.length === 0) {
      setRandomCandidateId((prev) => (prev === null ? prev : null));
      setRandomPairByProfile((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      return;
    }

    setRandomCandidateId((prev) => {
      if (prev && partSafeRandomPool.some((v) => v.id === prev)) return prev;
      return pickRandomCandidate(partSafeRandomPool)?.id ?? null;
    });

    setRandomPairByProfile((prev) => {
      const next: Record<string, string> = {};
      let changed = false;
      for (const profile of profiles) {
        const pPool = partSafeRandomPool.filter((v) => v.profileId === profile.id);
        if (pPool.length === 0) {
          if (prev[profile.id]) changed = true;
          continue;
        }
        const existingId = prev[profile.id];
        if (existingId && pPool.some((v) => v.id === existingId)) {
          next[profile.id] = existingId;
        } else {
          next[profile.id] = pickRandomCandidate(pPool)!.id;
          changed = true;
        }
      }
      if (!changed && Object.keys(prev).length === Object.keys(next).length) {
        return prev;
      }
      return next;
    });
  }, [partSafeRandomPool, profiles, pickRandomCandidate]);

  useEffect(() => {
    if (partSafeRandomPool.length === 0) {
      setRandomExtraCandidateId((prev) => (prev === null ? prev : null));
      return;
    }
    const pairSelectedIds = new Set(Object.values(randomPairByProfile));
    const remainingForExtra = partSafeRandomPool.filter((v) => !pairSelectedIds.has(v.id));
    setRandomExtraCandidateId((prev) => {
      if (prev && remainingForExtra.some((v) => v.id === prev)) return prev;
      return pickRandomCandidate(remainingForExtra)?.id ?? null;
    });
  }, [partSafeRandomPool, randomPairByProfile, pickRandomCandidate]);

  const handleChangeBatchMode = (mode: 'single_alternating' | 'pair') => {
    setBatchMode(mode);
    try {
      window.localStorage.setItem('chroniclevault_batch_mode', mode);
    } catch {
      // ignore storage errors
    }
  };

  const handleChangeSelectionMode = (mode: 'oldest' | 'random') => {
    setSelectionMode(mode);
    try {
      window.localStorage.setItem('chroniclevault_selection_mode', mode);
    } catch {
      // ignore storage errors
    }
  };

  const handleChangeIgApifyToken = useCallback(
    (val: string) => {
      setIgApifyToken(val);
      try {
        const trimmed = val.trim();
        if (trimmed) {
          window.localStorage.setItem('chroniclevault_apify_token', trimmed);
          if (firebaseUser) {
            window.localStorage.setItem(
              `chroniclevault_apify_token_${firebaseUser.uid}`,
              trimmed,
            );
          }
        } else {
          window.localStorage.removeItem('chroniclevault_apify_token');
          if (firebaseUser) {
            window.localStorage.removeItem(
              `chroniclevault_apify_token_${firebaseUser.uid}`,
            );
          }
        }
      } catch {
        // ignore storage errors
      }
    },
    [firebaseUser],
  );

  const handleShuffleRandom = () => {
    if (partSafeRandomPool.length === 0) return;
    setRandomCandidateId((prev) => pickRandomCandidate(partSafeRandomPool, prev)?.id ?? null);
    const nextPair: Record<string, string> = {};
    for (const profile of profiles) {
      const pPool = partSafeRandomPool.filter((v) => v.profileId === profile.id);
      if (pPool.length > 0) {
        nextPair[profile.id] = pickRandomCandidate(pPool, randomPairByProfile[profile.id])!.id;
      }
    }
    setRandomPairByProfile(nextPair);
    const pairSelectedIds = new Set(Object.values(nextPair));
    const remainingForExtra = partSafeRandomPool.filter((v) => !pairSelectedIds.has(v.id));
    setRandomExtraCandidateId((prev) => pickRandomCandidate(remainingForExtra, prev)?.id ?? null);
  };

  const refreshLocalMediaIndex = useCallback(async () => {
    try {
      const [hashes, stats] = await Promise.all([
        getStoredHashSet(),
        getLocalMediaStats(),
      ]);
      setStoredHashSet(hashes);
      setLocalMediaStats(stats);
    } catch (err) {
      console.error('Failed to read IndexedDB media stats:', err);
    }
  }, []);

  const refreshWorkspace = useCallback(
    async (uid: string) => {
      const snapshot = await loadWorkspaceSnapshot(uid);
      setProfiles(snapshot.profiles);
      setVideos(snapshot.videos);
      setLogs(snapshot.logs);
      setSessions(snapshot.sessions);
      await refreshLocalMediaIndex();
      return snapshot;
    },
    [refreshLocalMediaIndex],
  );

  const syncYouTubeChannelWithToken = useCallback(
    async (uid: string, token: string) => {
      const info = await fetchYouTubeChannel(token);
      setYoutubeChannel(info);
      await updateUserYouTubeChannel(uid, {
        channelId: info.channelId,
        title: info.title,
        thumbnailUrl: info.thumbnailUrl,
      });
      setUserAccount((prev) =>
        prev
          ? {
              ...prev,
              youtubeChannelId: info.channelId,
              youtubeChannelTitle: info.title,
              youtubeChannelThumb: info.thumbnailUrl,
            }
          : prev,
      );
      return info;
    },
    [],
  );

  const reconcileWithYouTube = useCallback(
    async (
      uid: string,
      token: string,
      currentVideos: ArchivedVideo[],
      currentLiveReels: LiveDiscoveredReel[],
      silent = false,
    ): Promise<number> => {
      setIsReconcilingYouTube(true);
      if (!silent) setYoutubeSyncNotice(null);

      let reconciledCount = 0;
      const matchedLiveSourceIds = new Set<string>();
      const usedYtIds = new Set(
        currentVideos
          .filter((v) => v.status === 'uploaded' && v.youtubeVideoId)
          .map((v) => v.youtubeVideoId),
      );

      try {
        // 1) Probe any incomplete/failed uploads that still have a YouTube resumableUri
        for (const vid of currentVideos) {
          if (
            (vid.status === 'failed' || vid.status === 'uploading') &&
            vid.resumableUri &&
            vid.fileSize > 0
          ) {
            try {
              const checked = await checkResumableUploadStatus(
                token,
                vid.resumableUri,
                vid.fileSize,
              );
              if (checked.status === 'completed') {
                await updateVideoTransferState(uid, vid.id, {
                  status: 'uploaded',
                  retryCount: vid.retryCount,
                  lastError: '',
                  resumableUri: '',
                  uploadedBytes: vid.fileSize,
                  youtubeVideoId: checked.youtubeVideoId,
                  youtubeUrl: checked.youtubeUrl,
                });
                usedYtIds.add(checked.youtubeVideoId);
                reconciledCount++;
              }
            } catch {
              // ignore per-item check failure
            }
          }
        }

        // 2) Match unrecorded videos live on the connected YouTube channel against local/live queues
        const ytUploads = await fetchYouTubeMyUploads(token);
        setYtUploadStats(ytUploads);
        try {
          window.localStorage.setItem(
            `chroniclevault_yt_stats_${uid}`,
            JSON.stringify(ytUploads),
          );
        } catch {
          // ignore localStorage write errors
        }
        const unrecordedYt = ytUploads.filter((yt) => !usedYtIds.has(yt.videoId));

        if (unrecordedYt.length > 0) {
          const norm = (s: string) =>
            s
              .toLowerCase()
              .replace(/#[\p{L}\p{N}_]+/gu, ' ')
              .replace(/[^\p{L}\p{N}\s]/gu, ' ')
              .replace(/\s+/g, ' ')
              .trim();
          const wordsOf = (s: string) =>
            norm(s)
              .split(' ')
              .filter((w) => w.length >= 3);
          const matchesYt = (
            titleCandidate: string,
            captionCandidate: string,
            yt: (typeof unrecordedYt)[number],
          ) => {
            const ytTitle = norm(yt.title);
            const ytDesc = norm(yt.description);
            const cTitle = norm(titleCandidate);
            const cCap = norm(captionCandidate);
            if (ytTitle && cTitle && ytTitle === cTitle) return true;
            if (ytTitle.length >= 5 && cTitle && (cTitle.includes(ytTitle) || ytTitle.includes(cTitle))) {
              return true;
            }
            if (
              ytTitle.length >= 5 &&
              cCap &&
              (cCap === ytTitle || cCap.startsWith(ytTitle) || cCap.includes(ytTitle))
            ) {
              return true;
            }
            if (
              ytDesc.length >= 10 &&
              cCap &&
              (ytDesc === cCap || cCap.includes(ytDesc) || ytDesc.includes(cCap))
            ) {
              return true;
            }
            const ytWords = wordsOf(yt.title);
            const candWords = new Set(wordsOf(`${titleCandidate} ${captionCandidate}`));
            if (ytWords.length > 0 && candWords.size > 0) {
              const overlap = ytWords.filter((w) => candWords.has(w)).length;
              if (ytWords.length >= 2 && overlap / ytWords.length >= 0.7) {
                return true;
              }
              if (ytWords.length === 1 && ytWords[0].length >= 5 && candWords.has(ytWords[0])) {
                return true;
              }
            }
            return false;
          };

          const remainingYt = [...unrecordedYt];

          // Prefer matching failed/uploading/queued local records first
          const pendingLocal = [...currentVideos]
            .filter(
              (v) =>
                v.status === 'failed' ||
                v.status === 'uploading' ||
                v.status === 'queued',
            )
            .sort((a, b) => (a.status === 'failed' ? -1 : b.status === 'failed' ? 1 : 0));

          for (const vid of pendingLocal) {
            const matchIdx = remainingYt.findIndex((yt) =>
              matchesYt(vid.youtubeTitle, vid.caption, yt),
            );
            if (matchIdx === -1) continue;
            const [yt] = remainingYt.splice(matchIdx, 1);
            await updateVideoTransferState(uid, vid.id, {
              status: 'uploaded',
              retryCount: vid.retryCount,
              lastError: '',
              resumableUri: '',
              uploadedBytes: vid.fileSize,
              youtubeVideoId: yt.videoId,
              youtubeUrl: `https://www.youtube.com/watch?v=${yt.videoId}`,
            });
            usedYtIds.add(yt.videoId);
            reconciledCount++;
          }

          // Then match any unrecorded live IG reels (e.g. if upload finished on YT right as network dropped)
          for (const reel of currentLiveReels) {
            if (remainingYt.length === 0) break;
            if (currentVideos.some((v) => v.sourceId === reel.sourceId)) continue;
            const matchIdx = remainingYt.findIndex((yt) =>
              matchesYt(reel.youtubeTitle, reel.caption, yt),
            );
            if (matchIdx === -1) continue;
            const [yt] = remainingYt.splice(matchIdx, 1);
            const ytUrl = `https://www.youtube.com/watch?v=${yt.videoId}`;
            const createdId = await createArchivedVideoRecord(uid, {
              profileId: reel.profileId,
              profileUsername: reel.profileUsername,
              sourceId: reel.sourceId,
              fileHash: `yt_${yt.videoId}`,
              originalFilename: `ig_${reel.mediaId}.mp4`,
              mimeType: 'video/mp4',
              fileSize: 0,
              durationSec: 0,
              width: 1080,
              height: 1920,
              isShort: reel.mediaProductType === 'REELS',
              originalUploadDate: reel.originalUploadDate,
              originalTimestampMs: reel.originalTimestampMs,
              dateSource: 'instagram_json',
              metadataComplete: true,
              caption: reel.caption,
              youtubeTitle: reel.youtubeTitle,
              youtubeDescription: formatYouTubeDescription(reel.caption || ''),
              privacyStatus: userAccount?.defaultPrivacy ?? reel.privacyStatus,
            });
            await updateVideoTransferState(uid, createdId, {
              status: 'uploaded',
              retryCount: 0,
              lastError: '',
              resumableUri: '',
              uploadedBytes: 0,
              youtubeVideoId: yt.videoId,
              youtubeUrl: ytUrl,
            });
            matchedLiveSourceIds.add(reel.sourceId);
            usedYtIds.add(yt.videoId);
            reconciledCount++;
          }
        }

        if (matchedLiveSourceIds.size > 0) {
          setLiveReels((prev) => prev.filter((r) => !matchedLiveSourceIds.has(r.sourceId)));
        }

        if (reconciledCount > 0) {
          const snap = await refreshWorkspace(uid);
          for (const prof of snap.profiles) {
            await recalculateProfileStats(
              uid,
              prof.id,
              snap.videos.filter((v) => v.profileId === prof.id),
              undefined,
              prof.lastImportSummary,
            );
          }
          await addTransferLog(uid, {
            level: 'info',
            eventType: 'youtube_reconciled',
            message: `Synced ${reconciledCount} uploaded video(s) from your YouTube channel`,
          });
          await refreshWorkspace(uid);
          setYoutubeSyncNotice(
            `Synced ${reconciledCount} uploaded video${reconciledCount === 1 ? '' : 's'} from your YouTube channel so counts match.`,
          );
        } else if (!silent) {
          setYoutubeSyncNotice('Your ChronicleVault upload count matches your YouTube channel.');
        }

        return reconciledCount;
      } catch (err: unknown) {
        if (!silent) {
          setTransferBannerError(
            err instanceof Error ? err.message : 'Could not sync with YouTube channel uploads.',
          );
        }
        return reconciledCount;
      } finally {
        setIsReconcilingYouTube(false);
      }
    },
    [refreshWorkspace, userAccount?.defaultPrivacy],
  );

  useEffect(() => {
    fetch('/api/instagram/status')
      .then((r) => r.json())
      .then((d) => {
        if (typeof d?.serverApifyConfigured === 'boolean') {
          setServerApifyConfigured(d.serverApifyConfigured);
        }
      })
      .catch(() => {
        // ignore status check error
      });
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeAuth(async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setUserAccount(null);
        setProfiles([]);
        setVideos([]);
        setLogs([]);
        setSessions([]);
        setLiveReels([]);
        setYoutubeToken(null);
        setYoutubeChannel(null);
        setIsCheckingAuth(false);
        return;
      }

      setIsLoadingWorkspace(true);
      setWorkspaceError(null);
      try {
        const account = await ensureUserWorkspace(
          user.uid,
          user.email ?? '',
          user.displayName ?? '',
        );
        setUserAccount(account);
        try {
          const userApify =
            window.localStorage.getItem(`chroniclevault_apify_token_${user.uid}`) ||
            window.localStorage.getItem('chroniclevault_apify_token') ||
            '';
          if (userApify) {
            setIgApifyToken(userApify);
          }
        } catch {
          // ignore localStorage read errors
        }
        try {
          const cachedThumbs = window.localStorage.getItem(`chroniclevault_thumbs_${user.uid}`);
          if (cachedThumbs) {
            const parsedThumbs = JSON.parse(cachedThumbs) as Record<string, string>;
            if (parsedThumbs && typeof parsedThumbs === 'object') {
              setThumbBySourceId(parsedThumbs);
            }
          }
        } catch {
          // ignore localStorage parse errors
        }
        try {
          const cachedYtStats = window.localStorage.getItem(`chroniclevault_yt_stats_${user.uid}`);
          if (cachedYtStats) {
            const parsedStats = JSON.parse(cachedYtStats) as YouTubeUploadedSummary[];
            if (Array.isArray(parsedStats)) {
              setYtUploadStats(parsedStats);
            }
          }
          const schedRaw = window.localStorage.getItem(`chroniclevault_schedule_meta_${user.uid}`);
          if (schedRaw) {
            const parsedSched = JSON.parse(schedRaw) as {
              minute?: number;
              lastRunDate?: string;
              lastRunSummary?: string;
              lastRunAt?: string;
            };
            if (typeof parsedSched.minute === 'number') {
              setScheduleMinute(parsedSched.minute);
            }
            if (typeof parsedSched.lastRunDate === 'string') {
              setLastAutoRunDate(parsedSched.lastRunDate);
            }
            if (typeof parsedSched.lastRunSummary === 'string') {
              setLastAutoRunSummary(parsedSched.lastRunSummary);
            }
            if (typeof parsedSched.lastRunAt === 'string') {
              setLastAutoRunAt(parsedSched.lastRunAt);
            }
          }
        } catch {
          // ignore localStorage parse errors
        }
        let loadedLive: LiveDiscoveredReel[] = [];
        try {
          const cached = window.localStorage.getItem(`chroniclevault_live_reels_${user.uid}`);
          if (cached) {
            const parsed = JSON.parse(cached) as LiveDiscoveredReel[];
            if (Array.isArray(parsed) && parsed.length > 0) {
              const normalized = parsed.map((r) =>
                r.youtubeDescription &&
                r.youtubeDescription.includes('Archived from Instagram @') &&
                r.youtubeDescription.includes('Source file:')
                  ? {
                      ...r,
                      youtubeDescription: formatYouTubeDescription(r.caption || ''),
                    }
                  : r,
              );
              loadedLive = normalized;
              setLiveReels(normalized);
              mergeThumbnails(normalized);
            }
          }
        } catch {
          // ignore localStorage parse errors
        }
        const snap = await refreshWorkspace(user.uid);

        const memToken = getCachedYouTubeAccessToken();
        if (memToken) {
          setYoutubeToken(memToken);
          try {
            const info = await syncYouTubeChannelWithToken(user.uid, memToken);
            const appUploadedCount = snap.videos.filter((v) => v.status === 'uploaded').length;
            const hasPendingOrFailed = snap.videos.some(
              (v) => v.status === 'failed' || v.status === 'uploading',
            );
            if (info.videoCount > appUploadedCount || hasPendingOrFailed) {
              void reconcileWithYouTube(user.uid, memToken, snap.videos, loadedLive, true);
            }
          } catch {
            // Token may lack YouTube scope or expired; user can reconnect seamlessly
          }
        }
      } catch (err: unknown) {
        setWorkspaceError(
          err instanceof Error ? err.message : 'Failed to load workspace data.',
        );
      } finally {
        setIsLoadingWorkspace(false);
        setIsCheckingAuth(false);
      }
    });

    return unsubscribe;
  }, [refreshWorkspace, syncYouTubeChannelWithToken, mergeThumbnails, reconcileWithYouTube]);

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      const { user, accessToken } = await signInWithGoogleAndYouTube(false);
      if (accessToken) {
        setYoutubeToken(accessToken);
        try {
          await syncYouTubeChannelWithToken(user.uid, accessToken);
        } catch {
          // Non-fatal on initial login; user can connect channel inside dashboard
        }
      }
    } catch (err: unknown) {
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'Google sign-in was cancelled or blocked. Please allow pop-ups and try again.',
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutAccount();
    setLastSessionOutcomes(null);
    setTransferBannerError(null);
    setYoutubeSyncNotice(null);
  };

  const handleConnectYouTube = async (forceAccountSelect = false): Promise<string | null> => {
    if (!firebaseUser) return null;
    setIsConnectingYouTube(true);
    setTransferBannerError(null);
    try {
      const token = await connectOrRefreshYouTubeToken(forceAccountSelect);
      try {
        const ch = await syncYouTubeChannelWithToken(firebaseUser.uid, token);
        setYoutubeToken(token);
        await addTransferLog(firebaseUser.uid, {
          level: 'info',
          eventType: 'youtube_connected',
          message: `Connected YouTube channel "${ch.title}"`,
          details: `Channel ID: ${ch.channelId}`,
        });
        const snap = await refreshWorkspace(firebaseUser.uid);
        const appUploadedCount = snap.videos.filter((v) => v.status === 'uploaded').length;
        if (
          ch.videoCount > appUploadedCount ||
          snap.videos.some((v) => v.status === 'failed' || v.status === 'uploading')
        ) {
          void reconcileWithYouTube(firebaseUser.uid, token, snap.videos, liveReels, true);
        }
        return token;
      } catch (channelErr: unknown) {
        clearCachedYouTubeAccessToken();
        setYoutubeToken(null);
        throw channelErr;
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to connect YouTube channel.';
      setTransferBannerError(msg);
      return null;
    } finally {
      setIsConnectingYouTube(false);
    }
  };

  const handleImportParsedVideos = async (
    profileId: string,
    parsed: ParsedArchiveVideo[],
    warnings: string[],
    sourceSummary: string,
  ): Promise<{ added: number; skippedDuplicates: number; missingMetadata: number }> => {
    if (!firebaseUser) {
      throw new Error('You must be signed in to import archives.');
    }
    const profile = profiles.find((p) => p.id === profileId);
    if (!profile) {
      throw new Error('Target Instagram profile not found.');
    }

    const existingHashes = new Set(
      videos.filter((v) => v.profileId === profileId).map((v) => v.fileHash),
    );
    const existingSourceIds = new Set(
      videos.filter((v) => v.profileId === profileId).map((v) => v.sourceId),
    );

    let added = 0;
    let skippedDuplicates = 0;
    let missingMetadata = 0;

    for (const item of parsed) {
      if (existingHashes.has(item.fileHash) || existingSourceIds.has(item.sourceId)) {
        skippedDuplicates++;
        continue;
      }

      await saveVideoBlob(item.fileHash, item.blob, item.originalFilename, item.mimeType);
      await createArchivedVideoRecord(firebaseUser.uid, {
        profileId: profile.id,
        profileUsername: profile.username,
        sourceId: item.sourceId,
        fileHash: item.fileHash,
        originalFilename: item.originalFilename,
        mimeType: item.mimeType,
        fileSize: item.fileSize,
        durationSec: item.durationSec,
        width: item.width,
        height: item.height,
        isShort: item.isShort,
        originalUploadDate: item.originalUploadDate,
        originalTimestampMs: item.originalTimestampMs,
        dateSource: item.dateSource,
        metadataComplete: item.metadataComplete,
        caption: item.caption,
        youtubeTitle: item.youtubeTitle,
        youtubeDescription: item.youtubeDescription,
        privacyStatus: item.privacyStatus,
      });

      existingHashes.add(item.fileHash);
      existingSourceIds.add(item.sourceId);
      added++;
      if (!item.metadataComplete) missingMetadata++;
    }

    const updatedSnapshot = await refreshWorkspace(firebaseUser.uid);
    const profileVideos = updatedSnapshot.videos.filter((v) => v.profileId === profile.id);
    await recalculateProfileStats(
      firebaseUser.uid,
      profile.id,
      profileVideos,
      `${sourceSummary} (${added} added, ${skippedDuplicates} duplicates skipped)`,
      profile.lastImportSummary,
    );

    await addTransferLog(firebaseUser.uid, {
      profileUsername: profile.username,
      level: warnings.length > 0 || missingMetadata > 0 ? 'warning' : 'info',
      eventType: 'archive_import',
      message: `Imported ${added} video(s) for @${profile.username} (${skippedDuplicates} duplicate(s) skipped)`,
      details: warnings.join(' ') || sourceSummary,
    });

    await refreshWorkspace(firebaseUser.uid);
    return { added, skippedDuplicates, missingMetadata };
  };


  useEffect(() => {
    if (!firebaseUser) return;
    try {
      window.localStorage.setItem(
        `chroniclevault_live_reels_${firebaseUser.uid}`,
        JSON.stringify(liveReels),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [firebaseUser, liveReels]);

  useEffect(() => {
    if (!firebaseUser) return;
    try {
      window.localStorage.setItem(
        `chroniclevault_thumbs_${firebaseUser.uid}`,
        JSON.stringify(thumbBySourceId),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [firebaseUser, thumbBySourceId]);


  const syncLiveInstagramProfiles = useCallback(async (limitPerChannel = 20): Promise<{
    freshReels: LiveDiscoveredReel[];
    errors: string[];
  }> => {
    if (!userAccount || profiles.length === 0) {
      return { freshReels: [], errors: [] };
    }

    const safeLimit = Math.min(150, Math.max(1, Math.round(limitPerChannel)));
    setIsSyncingLive(true);
    setLiveSyncError(null);

    const knownSourceIds = new Set(videos.map((v) => v.sourceId));
    const discovered: LiveDiscoveredReel[] = [];
    const thumbEntries: Array<{ sourceId: string; thumbnailUrl?: string }> = [];
    const errors: string[] = [];
    const perChannelSummaries: string[] = [];
    const trimmedApify = igApifyToken.trim();

    for (const profile of profiles) {
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (trimmedApify) {
          headers['x-apify-token'] = trimmedApify;
        }

        const res = await fetch('/api/instagram/discover-profile', {
          method: 'POST',
          headers,
          body: JSON.stringify({ username: profile.username, resultsLimit: safeLimit }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          source?: 'instagram_graph_me' | 'meta_business_discovery' | 'public_web' | 'apify_connector' | 'instagram_session';
          videos?: Array<{
            id: string;
            caption: string;
            mediaProductType: string;
            mediaUrl: string;
            thumbnailUrl?: string;
            permalink: string;
            timestamp: string;
          }>;
          error?: string;
        };

        if (!res.ok) {
          errors.push(`@${profile.username}: ${data.error || `HTTP ${res.status}`}`);
          continue;
        }

        const items = Array.isArray(data.videos) ? data.videos : [];
        let newForChannel = 0;
        let alreadyTrackedForChannel = 0;
        for (const item of items) {
          const sourceId = `${profile.username}:ig:${item.id}`;
          if (item.thumbnailUrl) {
            thumbEntries.push({ sourceId, thumbnailUrl: item.thumbnailUrl });
          }
          if (knownSourceIds.has(sourceId)) {
            alreadyTrackedForChannel++;
            continue;
          }

          const filename = `ig_${item.id}.mp4`;
          const tsMs = item.timestamp ? Date.parse(item.timestamp) : Date.now();
          const safeTsMs = Number.isNaN(tsMs) ? Date.now() : tsMs;
          const isoDate = new Date(safeTsMs).toISOString();
          const isShort = item.mediaProductType === 'REELS';

          discovered.push({
            id: `live_${profile.id}_${item.id}`,
            profileId: profile.id,
            profileUsername: profile.username,
            sourceId,
            mediaId: item.id,
            mediaUrl: item.mediaUrl,
            thumbnailUrl: item.thumbnailUrl,
            permalink: item.permalink,
            caption: item.caption || '',
            originalUploadDate: isoDate,
            originalTimestampMs: safeTsMs,
            mediaProductType: item.mediaProductType || 'REELS',
            youtubeTitle: formatYouTubeTitle(
              item.caption || '',
              filename,
              isoDate,
              profile.username,
            ),
            youtubeDescription: formatYouTubeDescription(
              item.caption || '',
              profile.username,
              isoDate,
              filename,
              isShort,
            ),
            privacyStatus: userAccount.defaultPrivacy,
            source: data.source ?? 'meta_business_discovery',
          });
          newForChannel++;
        }
        perChannelSummaries.push(
          alreadyTrackedForChannel > 0
            ? `@${profile.username}: ${newForChannel} new (${alreadyTrackedForChannel} already uploaded/queued)`
            : `@${profile.username}: ${newForChannel} new`,
        );
      } catch (err: unknown) {
        errors.push(
          `@${profile.username}: ${err instanceof Error ? err.message : 'Network error'}`,
        );
      }
    }

    discovered.sort(
      (a, b) =>
        a.originalTimestampMs - b.originalTimestampMs ||
        a.mediaId.localeCompare(b.mediaId),
    );
    mergeThumbnails(thumbEntries);

    const bySourceId = new Map<string, LiveDiscoveredReel>();
    for (const existing of liveReels) {
      if (!knownSourceIds.has(existing.sourceId)) {
        bySourceId.set(existing.sourceId, existing);
      }
    }
    for (const fresh of discovered) {
      bySourceId.set(fresh.sourceId, fresh);
    }
    const mergedReels = Array.from(bySourceId.values()).sort(
      (a, b) =>
        a.originalTimestampMs - b.originalTimestampMs ||
        a.mediaId.localeCompare(b.mediaId),
    );

    if (discovered.length > 0 || errors.length === 0) {
      setLiveReels(mergedReels);
    }

    if (perChannelSummaries.length > 0) {
      setLiveSyncNote(
        `Synced ${safeLimit}/ch (${perChannelSummaries.join(' · ')}) — ${mergedReels.length} un-uploaded cached.`,
      );
    }
    if (errors.length > 0) {
      setLiveSyncError(errors.join(' | '));
    }
    setIsSyncingLive(false);
    return { freshReels: mergedReels, errors };
  }, [userAccount, profiles, videos, liveReels, igApifyToken, mergeThumbnails]);

  const candidateToPreviewItem = useCallback(
    (c: TransferCandidate): PreviewTransferItem => {
      if (c.kind === 'local') {
        const v = c.video;
        const cleanDesc =
          v.youtubeDescription.includes('Archived from Instagram @') &&
          v.youtubeDescription.includes('Source file:')
            ? formatYouTubeDescription(v.caption || '')
            : v.youtubeDescription;
        return {
          ...v,
          youtubeDescription: cleanDesc,
          thumbnailUrl: v.thumbnailUrl || thumbBySourceId[v.sourceId],
        };
      }
      const r = c.reel;
      return {
        id: r.id,
        ownerId: userAccount?.uid ?? '',
        profileId: r.profileId,
        profileUsername: r.profileUsername,
        sourceId: r.sourceId,
        fileHash: '',
        originalFilename: `ig_${r.mediaId}.mp4`,
        mimeType: 'video/mp4',
        fileSize: 0,
        durationSec: 0,
        width: 1080,
        height: 1920,
        isShort: r.mediaProductType === 'REELS',
        originalUploadDate: r.originalUploadDate,
        originalTimestampMs: r.originalTimestampMs,
        dateSource: 'instagram_json',
        metadataComplete: true,
        caption: r.caption,
        youtubeTitle: r.youtubeTitle,
        youtubeDescription: formatYouTubeDescription(r.caption || r.youtubeDescription || ''),
        thumbnailUrl: r.thumbnailUrl || thumbBySourceId[r.sourceId],
        privacyStatus: r.privacyStatus,
        status: 'queued',
        retryCount: 0,
        lastError: '',
        resumableUri: '',
        uploadedBytes: 0,
        youtubeVideoId: '',
        youtubeUrl: '',
        createdAtMs: r.originalTimestampMs,
        updatedAtMs: r.originalTimestampMs,
        isLiveRemote: true,
      };
    },
    [userAccount?.uid, thumbBySourceId],
  );

  const selectNextTransferBatch = useCallback(
    (overrideLiveReels?: LiveDiscoveredReel[]): TransferCandidate[] => {
      const candidatePool = overrideLiveReels
        ? buildCandidateList(eligibleVideos, overrideLiveReels)
        : allEligibleCandidates;

      if (candidatePool.length === 0) return [];

      const safePool = overrideLiveReels
        ? filterPartSafeCandidates(candidatePool, getCandidateSeriesMeta)
        : partSafeRandomPool;

      if (selectionMode === 'random') {
        if (batchMode === 'single_alternating') {
          const chosen =
            (!overrideLiveReels &&
              safePool.find((v) => v.id === randomCandidateId)) ||
            pickRandomCandidate(safePool);
          return chosen ? [chosen] : [];
        }

        const randomBatch: TransferCandidate[] = [];
        for (const profile of profiles) {
          const pPool = safePool.filter((v) => v.profileId === profile.id);
          if (pPool.length === 0) continue;
          const picked =
            (!overrideLiveReels &&
              pPool.find((v) => v.id === randomPairByProfile[profile.id])) ||
            pickRandomCandidate(pPool);
          if (picked) randomBatch.push(picked);
        }
        // Always ensure at least 2 videos/day when available even if only 1 channel has remaining reels
        if (randomBatch.length < 2 && safePool.length > randomBatch.length) {
          const chosenIds = new Set(randomBatch.map((b) => b.id));
          const remainingPool = safePool.filter((v) => !chosenIds.has(v.id));
          const stableExtra =
            (!overrideLiveReels &&
              remainingPool.find((v) => v.id === randomExtraCandidateId)) ||
            remainingPool[0] ||
            null;
          if (stableExtra) {
            randomBatch.push(stableExtra);
          }
        }
        return randomBatch;
      }

      const perProfileNext: {
        profile: InstagramProfile;
        candidate: TransferCandidate;
        uploadedCount: number;
      }[] = [];
      for (const profile of profiles) {
        const candidates = safePool.filter((v) => v.profileId === profile.id);
        candidates.sort((a, b) => {
          const partA = parseSeriesInfo(getCandidateSeriesMeta(a).text)?.partNumber ?? Number.MAX_SAFE_INTEGER;
          const partB = parseSeriesInfo(getCandidateSeriesMeta(b).text)?.partNumber ?? Number.MAX_SAFE_INTEGER;
          return (
            a.timestampMs - b.timestampMs ||
            partA - partB ||
            a.filename.localeCompare(b.filename)
          );
        });
        if (candidates[0]) {
          const uploadedCount = videos.filter(
            (v) => v.profileId === profile.id && v.status === 'uploaded',
          ).length;
          perProfileNext.push({ profile, candidate: candidates[0], uploadedCount });
        }
      }

      if (perProfileNext.length === 0) return [];
      if (batchMode === 'pair') {
        const oldestBatch = perProfileNext.map((p) => p.candidate);
        if (oldestBatch.length < 2 && safePool.length > oldestBatch.length) {
          const chosenIds = new Set(oldestBatch.map((b) => b.id));
          const remainingPool = safePool
            .filter((v) => !chosenIds.has(v.id))
            .sort((a, b) => {
              const partA = parseSeriesInfo(getCandidateSeriesMeta(a).text)?.partNumber ?? Number.MAX_SAFE_INTEGER;
              const partB = parseSeriesInfo(getCandidateSeriesMeta(b).text)?.partNumber ?? Number.MAX_SAFE_INTEGER;
              return (
                a.timestampMs - b.timestampMs ||
                partA - partB ||
                a.filename.localeCompare(b.filename)
              );
            });
          while (oldestBatch.length < 2 && remainingPool.length > 0) {
            const extra = remainingPool.shift();
            if (extra) oldestBatch.push(extra);
          }
        }
        return oldestBatch;
      }

      perProfileNext.sort(
        (a, b) =>
          a.uploadedCount - b.uploadedCount ||
          a.candidate.timestampMs - b.candidate.timestampMs,
      );
      return [perProfileNext[0].candidate];
    },
    [
      buildCandidateList,
      eligibleVideos,
      allEligibleCandidates,
      partSafeRandomPool,
      getCandidateSeriesMeta,
      selectionMode,
      batchMode,
      randomCandidateId,
      randomPairByProfile,
      randomExtraCandidateId,
      pickRandomCandidate,
      profiles,
      videos,
    ],
  );

  const downloadAndMaterializeLiveReel = async (
    reel: LiveDiscoveredReel,
  ): Promise<ArchivedVideo | null> => {
    if (!firebaseUser) throw new Error('Not signed in.');

    setActiveUpload({
      videoId: reel.id,
      profileUsername: reel.profileUsername,
      title: `Downloading reel from @${reel.profileUsername}...`,
      uploadedBytes: 0,
      totalBytes: 0,
    });

    let activeMediaUrl = reel.mediaUrl;
    let dlRes: Response | null = null;
    let lastDlErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        dlRes = await fetch('/api/instagram/graph-download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mediaUrl: activeMediaUrl }),
        });
        if (dlRes.ok || dlRes.status < 500) break;
      } catch (err) {
        lastDlErr = err;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 900));
      }
    }

    // If cached Meta CDN signature expired (403/410/404), refresh ONLY this 1 reel via Apify (~1 credit item)
    if (
      dlRes &&
      (dlRes.status === 403 || dlRes.status === 410 || dlRes.status === 404) &&
      reel.permalink &&
      (igApifyToken.trim() || serverApifyConfigured)
    ) {
      setActiveUpload({
        videoId: reel.id,
        profileUsername: reel.profileUsername,
        title: `Refreshing link for @${reel.profileUsername}...`,
        uploadedBytes: 0,
        totalBytes: 0,
      });
      try {
        const refreshHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        if (igApifyToken.trim()) {
          refreshHeaders['x-apify-token'] = igApifyToken.trim();
        }
        const refreshRes = await fetch('/api/instagram/refresh-reel', {
          method: 'POST',
          headers: refreshHeaders,
          body: JSON.stringify({ permalink: reel.permalink }),
        });
        const refreshed = (await refreshRes.json().catch(() => ({}))) as {
          mediaUrl?: string;
          thumbnailUrl?: string;
        };
        if (refreshRes.ok && refreshed.mediaUrl) {
          activeMediaUrl = refreshed.mediaUrl;
          setLiveReels((prev) =>
            prev.map((item) =>
              item.sourceId === reel.sourceId
                ? {
                    ...item,
                    mediaUrl: refreshed.mediaUrl ?? item.mediaUrl,
                    thumbnailUrl: refreshed.thumbnailUrl ?? item.thumbnailUrl,
                  }
                : item,
            ),
          );
          if (refreshed.thumbnailUrl) {
            mergeThumbnails([{ sourceId: reel.sourceId, thumbnailUrl: refreshed.thumbnailUrl }]);
          }
          dlRes = await fetch('/api/instagram/graph-download', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mediaUrl: activeMediaUrl }),
          });
        }
      } catch {
        // fall through to standard error handling below
      }
    }

    if (!dlRes) {
      const reason =
        lastDlErr instanceof Error ? lastDlErr.message : 'Network connection dropped';
      throw new Error(
        `Could not download reel from @${reel.profileUsername} (${reason}). Tap Continue to retry.`,
      );
    }

    if (!dlRes.ok) {
      const errJson = await dlRes.json().catch(() => ({}));
      throw new Error(
        errJson.error || `Failed downloading reel ${reel.mediaId} (HTTP ${dlRes.status}).`,
      );
    }

    const mimeType = dlRes.headers.get('content-type') || 'video/mp4';
    const blob = await dlRes.blob();
    const filename = `ig_${reel.mediaId}.mp4`;
    const fileHash = await computeSha256Hex(blob);

    // Prevent duplicate content uploads by SHA-256 even if IG assigned a new ID
    const existingDuplicate = videos.find(
      (v) =>
        v.fileHash === fileHash &&
        (v.status === 'uploaded' || v.status === 'skipped_duplicate'),
    );
    if (existingDuplicate) {
      setLiveReels((prev) => prev.filter((r) => r.sourceId !== reel.sourceId));
      await addTransferLog(firebaseUser.uid, {
        profileUsername: reel.profileUsername,
        level: 'warning',
        eventType: 'duplicate_skipped',
        message: `Skipped duplicate live reel ${filename} (matches already uploaded SHA-256)`,
      });
      return null;
    }

    const dims = await probeVideoDimensions(blob);
    const isShort =
      reel.mediaProductType === 'REELS' ||
      (dims.height > 0 && dims.width > 0 && dims.height >= dims.width);

    await saveVideoBlob(fileHash, blob, filename, mimeType);
    const createdId = await createArchivedVideoRecord(firebaseUser.uid, {
      profileId: reel.profileId,
      profileUsername: reel.profileUsername,
      sourceId: reel.sourceId,
      fileHash,
      originalFilename: filename,
      mimeType,
      fileSize: blob.size,
      durationSec: dims.durationSec,
      width: dims.width,
      height: dims.height,
      isShort,
      originalUploadDate: reel.originalUploadDate,
      originalTimestampMs: reel.originalTimestampMs,
      dateSource: 'instagram_json',
      metadataComplete: true,
      caption: reel.caption,
      youtubeTitle: reel.youtubeTitle,
      youtubeDescription: formatYouTubeDescription(reel.caption || ''),
      privacyStatus: userAccount?.defaultPrivacy ?? reel.privacyStatus,
    });

    setLiveReels((prev) => prev.filter((r) => r.sourceId !== reel.sourceId));
    const snap = await refreshWorkspace(firebaseUser.uid);
    const targetProf = snap.profiles.find((p) => p.id === reel.profileId);
    if (targetProf) {
      await recalculateProfileStats(
        firebaseUser.uid,
        targetProf.id,
        snap.videos.filter((v) => v.profileId === targetProf.id),
        `Live IG reel fetched (${filename})`,
        targetProf.lastImportSummary,
      );
    }

    const createdVideo = snap.videos.find((v) => v.id === createdId);
    if (!createdVideo) {
      throw new Error('Downloaded reel could not be loaded from workspace queue.');
    }
    return createdVideo;
  };

  const executeTransferBatch = async (
    batch: TransferCandidate[],
    overrideToken?: string,
  ): Promise<{
    successCount: number;
    failureCount: number;
    authFailed: boolean;
    quotaHit: boolean;
  }> => {
    if (!firebaseUser || !userAccount || batch.length === 0) {
      return { successCount: 0, failureCount: 0, authFailed: false, quotaHit: false };
    }

    setTransferBannerError(null);
    setLastSessionOutcomes(null);

    // Ensure valid YouTube OAuth access token in memory/cache
    let token = overrideToken ?? youtubeToken ?? getCachedYouTubeAccessToken();
    if (!token) {
      token = await handleConnectYouTube(false);
      if (!token) {
        return { successCount: 0, failureCount: 0, authFailed: true, quotaHit: false };
      }
    }

    // Verify YouTube channel if not loaded yet
    if (!youtubeChannel) {
      try {
        await syncYouTubeChannelWithToken(firebaseUser.uid, token);
      } catch (err: unknown) {
        if (err instanceof YouTubeApiError && err.status === 401) {
          clearCachedYouTubeAccessToken();
          setYoutubeToken(null);
          if (overrideToken) {
            return { successCount: 0, failureCount: 1, authFailed: true, quotaHit: false };
          }
          token = await handleConnectYouTube(false);
          if (!token) {
            return { successCount: 0, failureCount: 0, authFailed: true, quotaHit: false };
          }
        } else {
          setTransferBannerError(
            err instanceof Error ? err.message : 'Could not verify connected YouTube channel.',
          );
          return { successCount: 0, failureCount: 1, authFailed: false, quotaHit: false };
        }
      }
    }

    setIsTransferring(true);
    const sessionId = await createTransferSession(
      firebaseUser.uid,
      batch.map((v) => v.id),
    );

    const outcomes: SessionVideoOutcome[] = [];
    const processedVideoIds: string[] = [];
    let successCount = 0;
    let failureCount = 0;
    let authFailed = false;
    let quotaHit = false;

    for (const candidate of batch) {
      let video: ArchivedVideo | null = null;
      let latestSessionUri = '';
      let lastSavedCheckpoint = 0;
      try {
        if (candidate.kind === 'live') {
          video = await downloadAndMaterializeLiveReel(candidate.reel);
          if (!video) {
            continue;
          }
        } else {
          video = candidate.video;
        }

        processedVideoIds.push(video.id);

        const blob = await getVideoBlob(video.fileHash);
        if (!blob) {
          throw new Error(
            `Video file "${video.originalFilename}" is missing from browser storage. Open Edit to re-attach it.`,
          );
        }

        await updateVideoTransferState(firebaseUser.uid, video.id, {
          status: 'uploading',
          retryCount: video.retryCount,
          lastError: '',
          resumableUri: video.resumableUri,
          uploadedBytes: video.uploadedBytes,
          youtubeVideoId: '',
          youtubeUrl: '',
        });

        setActiveUpload({
          videoId: video.id,
          profileUsername: video.profileUsername,
          title: video.youtubeTitle,
          uploadedBytes: video.uploadedBytes,
          totalBytes: blob.size,
        });

        latestSessionUri = video.resumableUri;
        lastSavedCheckpoint = video.uploadedBytes;

        const uploadVideoPayload =
          video.youtubeDescription.includes('Archived from Instagram @') &&
          video.youtubeDescription.includes('Source file:')
            ? { ...video, youtubeDescription: formatYouTubeDescription(video.caption || '') }
            : video;

        const result = await uploadVideoResumable(token, uploadVideoPayload, blob, {
          onSessionUri: async (uri) => {
            latestSessionUri = uri;
            await updateVideoTransferState(firebaseUser.uid, video!.id, {
              status: 'uploading',
              retryCount: video!.retryCount,
              lastError: '',
              resumableUri: uri,
              uploadedBytes: lastSavedCheckpoint,
              youtubeVideoId: '',
              youtubeUrl: '',
            });
          },
          onProgress: async (uploadedBytes, totalBytes) => {
            setActiveUpload({
              videoId: video!.id,
              profileUsername: video!.profileUsername,
              title: video!.youtubeTitle,
              uploadedBytes,
              totalBytes,
            });
            if (uploadedBytes - lastSavedCheckpoint >= 2 * 1024 * 1024 || uploadedBytes === totalBytes) {
              lastSavedCheckpoint = uploadedBytes;
              await updateVideoTransferState(firebaseUser.uid, video!.id, {
                status: 'uploading',
                retryCount: video!.retryCount,
                lastError: '',
                resumableUri: latestSessionUri,
                uploadedBytes,
                youtubeVideoId: '',
                youtubeUrl: '',
              });
            }
          },
        });

        // Mark permanently uploaded ONLY after YouTube confirms video ID
        await updateVideoTransferState(firebaseUser.uid, video.id, {
          status: 'uploaded',
          retryCount: video.retryCount,
          lastError: '',
          resumableUri: '',
          uploadedBytes: blob.size,
          youtubeVideoId: result.youtubeVideoId,
          youtubeUrl: result.youtubeUrl,
        });

        await addTransferLog(firebaseUser.uid, {
          sessionId,
          videoId: video.id,
          profileUsername: video.profileUsername,
          level: 'success',
          eventType: 'youtube_upload_success',
          message: `Uploaded "${video.youtubeTitle}" (${video.privacyStatus})`,
          details: `YouTube Video ID: ${result.youtubeVideoId} · ${result.youtubeUrl}`,
        });

        successCount++;
        outcomes.push({
          videoId: video.id,
          profileUsername: video.profileUsername,
          filename: video.originalFilename,
          title: video.youtubeTitle,
          privacyStatus: video.privacyStatus,
          success: true,
          youtubeVideoId: result.youtubeVideoId,
          youtubeUrl: result.youtubeUrl,
        });
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : 'Upload failed unexpectedly.';
        const isQuota =
          err instanceof YouTubeApiError &&
          (err.reason === 'quotaExceeded' || err.reason === 'uploadLimitExceeded');
        const isAuth = err instanceof YouTubeApiError && err.status === 401;

        if (isAuth) {
          authFailed = true;
          clearCachedYouTubeAccessToken();
          setYoutubeToken(null);
        }
        if (isQuota) {
          quotaHit = true;
        }

        if (video) {
          await updateVideoTransferState(firebaseUser.uid, video.id, {
            status: 'failed',
            retryCount: video.retryCount + 1,
            lastError: message,
            resumableUri: latestSessionUri || video.resumableUri,
            uploadedBytes: lastSavedCheckpoint || video.uploadedBytes,
            youtubeVideoId: '',
            youtubeUrl: '',
          });
        }

        await addTransferLog(firebaseUser.uid, {
          sessionId,
          videoId: video?.id ?? candidate.id,
          profileUsername: candidate.profileUsername,
          level: 'error',
          eventType: isQuota ? 'youtube_quota_exceeded' : 'youtube_upload_failed',
          message: `Upload failed for "${candidate.kind === 'local' ? candidate.video.youtubeTitle : candidate.reel.youtubeTitle}" (saved for retry)`,
          details: message,
        });

        failureCount++;
        outcomes.push({
          videoId: video?.id ?? candidate.id,
          profileUsername: candidate.profileUsername,
          filename: candidate.filename,
          title:
            candidate.kind === 'local'
              ? candidate.video.youtubeTitle
              : candidate.reel.youtubeTitle,
          privacyStatus:
            candidate.kind === 'local'
              ? candidate.video.privacyStatus
              : candidate.reel.privacyStatus,
          success: false,
          error: message,
          retryable: !isAuth,
        });

        if (isQuota) {
          setTransferBannerError(
            'YouTube daily upload quota or rate limit reached. Any completed upload was saved safely; failed items remain queued to resume tomorrow.',
          );
          break;
        }
      } finally {
        setActiveUpload(null);
      }
    }

    // Recalculate profile stats & finalize session
    const latestSnapshot = await refreshWorkspace(firebaseUser.uid);
    for (const prof of latestSnapshot.profiles) {
      const pVids = latestSnapshot.videos.filter((v) => v.profileId === prof.id);
      await recalculateProfileStats(
        firebaseUser.uid,
        prof.id,
        pVids,
        undefined,
        prof.lastImportSummary,
      );
    }

    let finalSessionStatus: SessionStatus = 'completed';
    if (successCount > 0 && failureCount > 0) finalSessionStatus = 'partial';
    else if (successCount === 0 && failureCount > 0) finalSessionStatus = 'failed';

    const summaryText =
      outcomes.length > 0
        ? outcomes
            .map((o) =>
              o.success
                ? `@${o.profileUsername}: uploaded (${o.youtubeVideoId})`
                : `@${o.profileUsername}: failed (${o.error})`,
            )
            .join(' | ')
        : 'Skipped duplicate reel';

    await updateTransferSession(firebaseUser.uid, sessionId, {
      status: finalSessionStatus,
      resultsSummary: summaryText,
      videoIds: processedVideoIds.length > 0 ? processedVideoIds : batch.map((v) => v.id),
      successCount,
      failureCount,
    });

    await refreshWorkspace(firebaseUser.uid);
    setLastSessionOutcomes(outcomes);
    if (successCount === 0 && failureCount > 0 && outcomes[0]?.error) {
      setTransferBannerError(outcomes[0].error);
    }
    setIsTransferring(false);
    return { successCount, failureCount, authFailed, quotaHit };
  };

  const handleContinueTransfer = async () => {
    if (!userAccount || isTransferring || isSyncingLive) return;
    if (userAccount.isPaused) {
      setTransferBannerError('Transfers are currently paused. Click Resume first.');
      return;
    }

    setTransferBannerError(null);

    // Acquire YouTube OAuth immediately on user tap before any async scouting
    // so mobile browsers never block the Google sign-in pop-up.
    let token = youtubeToken ?? getCachedYouTubeAccessToken();
    if (!token) {
      token = await handleConnectYouTube(false);
      if (!token) return;
    }

    let overrideFreshLive: LiveDiscoveredReel[] | undefined;
    let latestSyncErrors: string[] = [];

    // Scout live Instagram profiles only when queue is completely empty (lightweight 20/channel)
    if (allEligibleCandidates.length === 0) {
      const syncResult = await syncLiveInstagramProfiles(20);
      if (syncResult.freshReels.length > 0) {
        overrideFreshLive = syncResult.freshReels;
      }
      latestSyncErrors = syncResult.errors;
    }

    const batch = selectNextTransferBatch(overrideFreshLive);
    if (batch.length === 0) {
      setTransferBannerError(
        latestSyncErrors.join(' | ') ||
          liveSyncError ||
          'No un-uploaded reels were found yet. Open Add / Sync Videos to scout channels with Apify or select videos from your device.',
      );
      return;
    }

    if (!userAccount.confirmedFirstUpload) {
      setPendingConfirmBatch(batch);
      return;
    }

    await executeTransferBatch(batch, token);
  };

  const handleConfirmFirstUpload = async () => {
    if (!firebaseUser || !userAccount || !pendingConfirmBatch) return;
    const batchToRun = pendingConfirmBatch;
    setPendingConfirmBatch(null);

    await updateUserSettings(firebaseUser.uid, {
      defaultPrivacy: userAccount.defaultPrivacy,
      confirmedFirstUpload: true,
      isPaused: userAccount.isPaused,
      dailyScheduleEnabled: userAccount.dailyScheduleEnabled,
      dailyScheduleHour: userAccount.dailyScheduleHour,
    });
    setUserAccount((prev) => (prev ? { ...prev, confirmedFirstUpload: true } : prev));
    await executeTransferBatch(batchToRun);
  };

  const handleTogglePause = async () => {
    if (!firebaseUser || !userAccount) return;
    const nextPaused = !userAccount.isPaused;
    await updateUserSettings(firebaseUser.uid, {
      defaultPrivacy: userAccount.defaultPrivacy,
      confirmedFirstUpload: userAccount.confirmedFirstUpload,
      isPaused: nextPaused,
      dailyScheduleEnabled: userAccount.dailyScheduleEnabled,
      dailyScheduleHour: userAccount.dailyScheduleHour,
    });
    setUserAccount((prev) => (prev ? { ...prev, isPaused: nextPaused } : prev));
  };

  const handleChangeDefaultPrivacy = async (privacy: PrivacyStatus) => {
    if (!firebaseUser || !userAccount) return;
    await updateUserSettings(firebaseUser.uid, {
      defaultPrivacy: privacy,
      confirmedFirstUpload: userAccount.confirmedFirstUpload,
      isPaused: userAccount.isPaused,
      dailyScheduleEnabled: userAccount.dailyScheduleEnabled,
      dailyScheduleHour: userAccount.dailyScheduleHour,
    });
    setUserAccount((prev) => (prev ? { ...prev, defaultPrivacy: privacy } : prev));
  };

  const handleSaveVideoMetadata = async (
    videoId: string,
    updates: Parameters<typeof updateVideoMetadata>[2],
  ) => {
    if (!firebaseUser) return;
    await updateVideoMetadata(firebaseUser.uid, videoId, updates);
    const snap = await refreshWorkspace(firebaseUser.uid);
    const edited = snap.videos.find((v) => v.id === videoId);
    if (edited) {
      const prof = snap.profiles.find((p) => p.id === edited.profileId);
      if (prof) {
        await recalculateProfileStats(
          firebaseUser.uid,
          prof.id,
          snap.videos.filter((v) => v.profileId === prof.id),
          undefined,
          prof.lastImportSummary,
        );
        await refreshWorkspace(firebaseUser.uid);
      }
    }
  };

  const handleDeleteVideo = async (video: ArchivedVideo) => {
    if (!firebaseUser) return;
    await removeQueuedVideo(firebaseUser.uid, video.id);
    const snap = await refreshWorkspace(firebaseUser.uid);
    const prof = snap.profiles.find((p) => p.id === video.profileId);
    if (prof) {
      await recalculateProfileStats(
        firebaseUser.uid,
        prof.id,
        snap.videos.filter((v) => v.profileId === prof.id),
        undefined,
        prof.lastImportSummary,
      );
      await refreshWorkspace(firebaseUser.uid);
    }
  };

  const handleMarkAsUploaded = async (
    target:
      | { kind: 'local'; video: ArchivedVideo }
      | { kind: 'live'; reel: LiveDiscoveredReel },
  ) => {
    if (!firebaseUser) return;
    if (target.kind === 'local') {
      const { video } = target;
      await updateVideoTransferState(firebaseUser.uid, video.id, {
        status: 'uploaded',
        retryCount: video.retryCount,
        lastError: '',
        resumableUri: '',
        uploadedBytes: video.fileSize,
        youtubeVideoId: video.youtubeVideoId || '',
        youtubeUrl: video.youtubeUrl || '',
      });
      await addTransferLog(firebaseUser.uid, {
        profileUsername: video.profileUsername,
        videoId: video.id,
        level: 'info',
        eventType: 'marked_uploaded_manually',
        message: `Marked "${video.youtubeTitle}" as already uploaded on YouTube`,
      });
      const snap = await refreshWorkspace(firebaseUser.uid);
      const prof = snap.profiles.find((p) => p.id === video.profileId);
      if (prof) {
        await recalculateProfileStats(
          firebaseUser.uid,
          prof.id,
          snap.videos.filter((v) => v.profileId === prof.id),
          undefined,
          prof.lastImportSummary,
        );
        await refreshWorkspace(firebaseUser.uid);
      }
      setLastManualUndo({
        videoId: video.id,
        sourceId: video.sourceId,
        title: video.youtubeTitle,
      });
      setYoutubeSyncNotice(`Marked "${video.youtubeTitle}" as already uploaded.`);
      return;
    }

    const { reel } = target;
    try {
      const undoKey = `chroniclevault_manual_undo_${firebaseUser.uid}`;
      const existingRaw = window.localStorage.getItem(undoKey);
      const parsed = existingRaw
        ? (JSON.parse(existingRaw) as Record<string, LiveDiscoveredReel>)
        : {};
      parsed[reel.sourceId] = reel;
      const keys = Object.keys(parsed);
      if (keys.length > 100) {
        const trimmed: Record<string, LiveDiscoveredReel> = {};
        for (const k of keys.slice(keys.length - 100)) {
          trimmed[k] = parsed[k];
        }
        window.localStorage.setItem(undoKey, JSON.stringify(trimmed));
      } else {
        window.localStorage.setItem(undoKey, JSON.stringify(parsed));
      }
    } catch {
      // ignore localStorage quota errors
    }

    const createdId = await createArchivedVideoRecord(firebaseUser.uid, {
      profileId: reel.profileId,
      profileUsername: reel.profileUsername,
      sourceId: reel.sourceId,
      fileHash: `manual_${reel.mediaId}`,
      originalFilename: `ig_${reel.mediaId}.mp4`,
      mimeType: 'video/mp4',
      fileSize: 0,
      durationSec: 0,
      width: 1080,
      height: 1920,
      isShort: reel.mediaProductType === 'REELS',
      originalUploadDate: reel.originalUploadDate,
      originalTimestampMs: reel.originalTimestampMs,
      dateSource: 'instagram_json',
      metadataComplete: true,
      caption: reel.caption,
      youtubeTitle: reel.youtubeTitle,
      youtubeDescription: formatYouTubeDescription(reel.caption || ''),
      privacyStatus: userAccount?.defaultPrivacy ?? reel.privacyStatus,
    });
    await updateVideoTransferState(firebaseUser.uid, createdId, {
      status: 'uploaded',
      retryCount: 0,
      lastError: '',
      resumableUri: '',
      uploadedBytes: 0,
      youtubeVideoId: '',
      youtubeUrl: '',
    });
    setLiveReels((prev) => prev.filter((r) => r.sourceId !== reel.sourceId));
    await addTransferLog(firebaseUser.uid, {
      profileUsername: reel.profileUsername,
      videoId: createdId,
      level: 'info',
      eventType: 'marked_uploaded_manually',
      message: `Marked synced reel "${reel.youtubeTitle}" as already uploaded on YouTube`,
    });
    const snap = await refreshWorkspace(firebaseUser.uid);
    const prof = snap.profiles.find((p) => p.id === reel.profileId);
    if (prof) {
      await recalculateProfileStats(
        firebaseUser.uid,
        prof.id,
        snap.videos.filter((v) => v.profileId === prof.id),
        undefined,
        prof.lastImportSummary,
      );
      await refreshWorkspace(firebaseUser.uid);
    }
    setLastManualUndo({
      videoId: createdId,
      sourceId: reel.sourceId,
      title: reel.youtubeTitle,
    });
    setYoutubeSyncNotice(`Marked "${reel.youtubeTitle}" as already uploaded.`);
  };

  const handleRestoreFromUploaded = async (video: ArchivedVideo) => {
    if (!firebaseUser) return;
    if (video.youtubeVideoId || video.youtubeUrl) {
      throw new Error('This video was actually uploaded to YouTube and cannot be reverted.');
    }

    const isManualLiveMark = video.fileHash.startsWith('manual_');
    let restoredToLive = false;

    if (isManualLiveMark) {
      await removeQueuedVideo(firebaseUser.uid, video.id);
      let backupReel: LiveDiscoveredReel | null = null;
      try {
        const undoKey = `chroniclevault_manual_undo_${firebaseUser.uid}`;
        const existingRaw = window.localStorage.getItem(undoKey);
        if (existingRaw) {
          const parsed = JSON.parse(existingRaw) as Record<string, LiveDiscoveredReel>;
          if (parsed[video.sourceId]) {
            backupReel = parsed[video.sourceId];
            delete parsed[video.sourceId];
            window.localStorage.setItem(undoKey, JSON.stringify(parsed));
          }
        }
      } catch {
        // ignore localStorage read errors
      }
      if (backupReel) {
        setLiveReels((prev) => {
          if (prev.some((r) => r.sourceId === backupReel!.sourceId)) return prev;
          return [...prev, backupReel!].sort(
            (a, b) =>
              a.originalTimestampMs - b.originalTimestampMs ||
              a.mediaId.localeCompare(b.mediaId),
          );
        });
        restoredToLive = true;
      }
    } else {
      await updateVideoTransferState(firebaseUser.uid, video.id, {
        status: 'queued',
        retryCount: 0,
        lastError: '',
        resumableUri: '',
        uploadedBytes: 0,
        youtubeVideoId: '',
        youtubeUrl: '',
      });
    }

    await addTransferLog(firebaseUser.uid, {
      profileUsername: video.profileUsername,
      videoId: video.id,
      level: 'info',
      eventType: 'restored_to_queue',
      message: isManualLiveMark && !restoredToLive
        ? `Removed "${video.youtubeTitle}" from Already Uploaded`
        : `Moved "${video.youtubeTitle}" back to Queue`,
    });

    const snap = await refreshWorkspace(firebaseUser.uid);
    const prof = snap.profiles.find((p) => p.id === video.profileId);
    if (prof) {
      await recalculateProfileStats(
        firebaseUser.uid,
        prof.id,
        snap.videos.filter((v) => v.profileId === prof.id),
        undefined,
        prof.lastImportSummary,
      );
      await refreshWorkspace(firebaseUser.uid);
    }

    setLastManualUndo((prev) => (prev?.videoId === video.id ? null : prev));
    setYoutubeSyncNotice(
      isManualLiveMark && !restoredToLive
        ? `Removed "${video.youtubeTitle}" from Already Uploaded. Run Sync Reels to add it back to your Queue.`
        : `Moved "${video.youtubeTitle}" back to your Queue.`,
    );
  };

  const handleUndoLastManualMark = async () => {
    if (!lastManualUndo) return;
    const match = videos.find(
      (v) => v.id === lastManualUndo.videoId || v.sourceId === lastManualUndo.sourceId,
    );
    if (!match) {
      setLastManualUndo(null);
      return;
    }
    await handleRestoreFromUploaded(match);
  };

  const handleMarkNextUploaded = async (item: PreviewTransferItem) => {
    if (item.isLiveRemote) {
      const reel =
        freshLiveReels.find((r) => r.id === item.id || r.sourceId === item.sourceId) ??
        liveReels.find((r) => r.id === item.id || r.sourceId === item.sourceId);
      if (reel) {
        await handleMarkAsUploaded({ kind: 'live', reel });
      }
      return;
    }
    await handleMarkAsUploaded({ kind: 'local', video: item });
  };

  const handleAddProfile = async (username: string) => {
    if (!firebaseUser) return;
    const clean = username.replace(/^@+/, '').trim().toLowerCase();
    if (profiles.some((p) => p.username.toLowerCase() === clean)) {
      throw new Error(`@${clean} is already in your channels list.`);
    }
    await createInstagramProfile(firebaseUser.uid, username);
    await addTransferLog(firebaseUser.uid, {
      profileUsername: clean,
      level: 'info',
      eventType: 'profile_added',
      message: `Added Instagram source channel @${clean}`,
    });
    await refreshWorkspace(firebaseUser.uid);
  };

  const handleRenameProfile = async (profileId: string, newUsername: string) => {
    if (!firebaseUser) return;
    await updateProfileUsername(firebaseUser.uid, profileId, newUsername);
    await refreshWorkspace(firebaseUser.uid);
  };

  const handleDeleteProfile = async (profile: InstagramProfile) => {
    if (!firebaseUser) return;
    const profileVideos = videos.filter((v) => v.profileId === profile.id);
    await deleteInstagramProfile(firebaseUser.uid, profile.id, profileVideos);
    await addTransferLog(firebaseUser.uid, {
      profileUsername: profile.username,
      level: 'info',
      eventType: 'profile_removed',
      message: `Removed Instagram source channel ${profile.displayLabel}`,
    });
    await refreshWorkspace(firebaseUser.uid);
  };

  const timingAdvice = useMemo(
    () => analyzeBestUploadTime(ytUploadStats, videos, freshLiveReels),
    [ytUploadStats, videos, freshLiveReels],
  );

  const persistScheduleMeta = useCallback(
    (
      uid: string,
      minute: number,
      lastRunDate: string,
      summary?: string,
      runAt?: string,
    ) => {
      try {
        window.localStorage.setItem(
          `chroniclevault_schedule_meta_${uid}`,
          JSON.stringify({
            minute,
            lastRunDate,
            lastRunSummary: summary ?? lastAutoRunSummary,
            lastRunAt: runAt ?? lastAutoRunAt,
          }),
        );
      } catch {
        // ignore storage errors
      }
    },
    [lastAutoRunSummary, lastAutoRunAt],
  );

  const sendBrowserAlert = useCallback(
    (title: string, body: string) => {
      if (!autoAlertsEnabled) return;
      try {
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          new Notification(title, { body });
        }
      } catch {
        // ignore notification errors on unsupported mobile contexts
      }
    },
    [autoAlertsEnabled],
  );

  const handleToggleAutoAlerts = useCallback(async () => {
    if (autoAlertsEnabled) {
      setAutoAlertsEnabled(false);
      try {
        window.localStorage.setItem('chroniclevault_auto_alerts', '0');
      } catch {
        // ignore
      }
      return;
    }
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setTransferBannerError('This browser does not support desktop/mobile alerts.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        setAutoAlertsEnabled(true);
        window.localStorage.setItem('chroniclevault_auto_alerts', '1');
        new Notification('ChronicleVault Alerts Active', {
          body: 'You’ll be alerted before your scheduled upload if YouTube needs reconnecting, and when reels finish.',
        });
      } else {
        setTransferBannerError('Notifications were blocked. Allow notifications in browser site settings to receive upload alerts.');
      }
    } catch {
      setTransferBannerError('Could not enable notifications in this browser.');
    }
  }, [autoAlertsEnabled]);

  const handleToggleKeepAwake = useCallback(() => {
    const next = !keepAwakeEnabled;
    setKeepAwakeEnabled(next);
    try {
      window.localStorage.setItem('chroniclevault_keep_awake', next ? '1' : '0');
    } catch {
      // ignore
    }
  }, [keepAwakeEnabled]);

  useEffect(() => {
    const shouldHold =
      keepAwakeEnabled && Boolean(userAccount?.dailyScheduleEnabled);
    if (!shouldHold || typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const acquire = async () => {
      try {
        const wl = (navigator as Navigator & {
          wakeLock: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        }).wakeLock;
        const sentinel = await wl.request('screen');
        if (cancelled) {
          void sentinel.release().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
      } catch {
        // ignore wake lock rejection (e.g., low battery mode or hidden tab)
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !cancelled) {
        void acquire();
      }
    };
    void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [keepAwakeEnabled, userAccount?.dailyScheduleEnabled]);

  const uploadedTodayCount = useMemo(() => {
    const todayKey = getLocalDateKey();
    return sessions
      .filter((s) => getLocalDateKey(new Date(s.createdAtMs)) === todayKey)
      .reduce((acc, s) => acc + (s.successCount ?? 0), 0);
  }, [sessions]);

  const handleToggleSkipToday = useCallback(() => {
    if (!firebaseUser) return;
    const todayKey = getLocalDateKey();
    const nextRunDate = lastAutoRunDate === todayKey ? '' : todayKey;
    setAutoRetryInfo(null);
    setLastAutoRunDate(nextRunDate);
    persistScheduleMeta(firebaseUser.uid, scheduleMinute, nextRunDate);
  }, [firebaseUser, lastAutoRunDate, scheduleMinute, persistScheduleMeta]);

  const handleChangeDailySchedule = useCallback(
    async (enabled: boolean, hour: number, minute: number, confirmChannel = false) => {
      if (!firebaseUser || !userAccount) return;
      const safeHour = Math.min(23, Math.max(0, Math.floor(hour)));
      const safeMinute = Math.min(59, Math.max(0, Math.floor(minute)));
      const nextConfirmed = confirmChannel ? true : userAccount.confirmedFirstUpload;
      setScheduleMinute(safeMinute);
      if (!enabled) {
        setAutoRetryInfo(null);
      }
      persistScheduleMeta(firebaseUser.uid, safeMinute, lastAutoRunDate);
      setUserAccount((prev) =>
        prev
          ? {
              ...prev,
              dailyScheduleEnabled: enabled,
              dailyScheduleHour: safeHour,
              confirmedFirstUpload: nextConfirmed,
            }
          : prev,
      );
      await updateUserSettings(firebaseUser.uid, {
        defaultPrivacy: userAccount.defaultPrivacy,
        confirmedFirstUpload: nextConfirmed,
        isPaused: userAccount.isPaused,
        dailyScheduleEnabled: enabled,
        dailyScheduleHour: safeHour,
      });
    },
    [firebaseUser, userAccount, lastAutoRunDate, persistScheduleMeta],
  );

  const handleAnalyzeBestTime = useCallback(async () => {
    if (!firebaseUser) return;
    setIsAnalyzingTiming(true);
    try {
      let tok = youtubeToken ?? getCachedYouTubeAccessToken();
      if (!tok) {
        tok = await handleConnectYouTube(false);
      }
      if (!tok) return;
      const stats = await fetchYouTubeMyUploads(tok);
      setYtUploadStats(stats);
      try {
        window.localStorage.setItem(
          `chroniclevault_yt_stats_${firebaseUser.uid}`,
          JSON.stringify(stats),
        );
      } catch {
        // ignore storage errors
      }
      const advice = analyzeBestUploadTime(stats, videos, freshLiveReels);
      setYoutubeSyncNotice(
        `Analyzed ${advice.videosAnalyzed} YouTube video${advice.videosAnalyzed === 1 ? '' : 's'} — best time is ${advice.recommendedLabel}.`,
      );
    } catch (err: unknown) {
      setTransferBannerError(
        err instanceof Error ? err.message : 'Could not analyze YouTube upload stats.',
      );
    } finally {
      setIsAnalyzingTiming(false);
    }
  }, [firebaseUser, youtubeToken, videos, freshLiveReels]);

  const runAutoUploadPipeline = useCallback(
    async (
      reason: 'scheduled' | 'retry' | 'manual',
      attemptNumber = 1,
    ) => {
      if (!firebaseUser || !userAccount) return;
      if (!navigator.onLine) {
        if (reason === 'manual') {
          setTransferBannerError('You appear to be offline. Reconnect and try again.');
        }
        return;
      }
      if (isTransferring || isSyncingLive || isConnectingYouTube) return;

      let tok = youtubeToken ?? getCachedYouTubeAccessToken();
      if (!tok && reason === 'manual') {
        tok = await handleConnectYouTube(false);
      }
      if (!tok) {
        if (reason !== 'manual') {
          sendBrowserAlert(
            'Auto-upload needs YouTube sign-in',
            'Open ChronicleVault and tap Connect YouTube so today’s reels can upload.',
          );
        }
        return;
      }

      const todayKey = getLocalDateKey();
      const nowStamp = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });

      let overrideFresh: LiveDiscoveredReel[] | undefined;
      if (allEligibleCandidates.length === 0) {
        if (!igApifyToken.trim() && !serverApifyConfigured) {
          const msg = 'No queued reels and no Apify key saved.';
          setLastAutoRunSummary(msg);
          setLastAutoRunAt(nowStamp);
          persistScheduleMeta(firebaseUser.uid, scheduleMinute, lastAutoRunDate, msg, nowStamp);
          return;
        }
        const syncRes = await syncLiveInstagramProfiles(20);
        if (syncRes.freshReels.length === 0) {
          const msg = 'Auto-sync found 0 new reels.';
          setLastAutoRunSummary(msg);
          setLastAutoRunAt(nowStamp);
          persistScheduleMeta(firebaseUser.uid, scheduleMinute, todayKey, msg, nowStamp);
          return;
        }
        overrideFresh = syncRes.freshReels;
      }

      const batch = selectNextTransferBatch(overrideFresh);
      if (batch.length === 0) return;

      await addTransferLog(firebaseUser.uid, {
        level: 'info',
        eventType: 'auto_schedule_triggered',
        message:
          reason === 'retry'
            ? `Auto-upload retry #${attemptNumber} started (${batch.length} reel${batch.length === 1 ? '' : 's'})`
            : reason === 'manual'
              ? `Manual auto-upload run started (${batch.length} reel${batch.length === 1 ? '' : 's'})`
              : `Auto-upload started for scheduled daily window (${String(userAccount.dailyScheduleHour).padStart(2, '0')}:${String(scheduleMinute).padStart(2, '0')})`,
      });

      const outcome = await executeTransferBatch(batch, tok);
      if (outcome.successCount > 0) {
        const msg =
          outcome.failureCount > 0
            ? `Uploaded ${outcome.successCount} reel(s), ${outcome.failureCount} failed (queued for next run).`
            : `Uploaded ${outcome.successCount} reel${outcome.successCount === 1 ? '' : 's'} automatically.`;
        setAutoRetryInfo(null);
        setLastAutoRunDate(todayKey);
        setLastAutoRunSummary(msg);
        setLastAutoRunAt(nowStamp);
        persistScheduleMeta(firebaseUser.uid, scheduleMinute, todayKey, msg, nowStamp);
        sendBrowserAlert('ChronicleVault Auto-Upload Complete', msg);
        return;
      }

      if (outcome.authFailed || outcome.quotaHit) {
        const msg = outcome.authFailed
          ? 'Paused — YouTube login expired. Reconnect to upload.'
          : 'Paused — YouTube daily upload limit reached.';
        setAutoRetryInfo(null);
        setLastAutoRunDate(outcome.quotaHit ? todayKey : lastAutoRunDate);
        setLastAutoRunSummary(msg);
        setLastAutoRunAt(nowStamp);
        persistScheduleMeta(
          firebaseUser.uid,
          scheduleMinute,
          outcome.quotaHit ? todayKey : lastAutoRunDate,
          msg,
          nowStamp,
        );
        sendBrowserAlert('Auto-Upload Needs Attention', msg);
        return;
      }

      if (attemptNumber < 3 && reason !== 'manual') {
        const delayMinutes = attemptNumber === 1 ? 2 : attemptNumber === 2 ? 5 : 10;
        const nextRetryAtMs = Date.now() + delayMinutes * 60_000;
        const msg = `Upload failed — retrying automatically in ${delayMinutes}m (${attemptNumber}/3).`;
        setAutoRetryInfo({
          attempt: attemptNumber + 1,
          nextRetryAtMs,
          reason: msg,
        });
        setLastAutoRunSummary(msg);
        setLastAutoRunAt(nowStamp);
        persistScheduleMeta(firebaseUser.uid, scheduleMinute, lastAutoRunDate, msg, nowStamp);
        return;
      }

      const msg = 'Auto-upload failed after 3 attempts — saved in Queue for retry.';
      setAutoRetryInfo(null);
      setLastAutoRunDate(todayKey);
      setLastAutoRunSummary(msg);
      setLastAutoRunAt(nowStamp);
      persistScheduleMeta(firebaseUser.uid, scheduleMinute, todayKey, msg, nowStamp);
      sendBrowserAlert('Auto-Upload Failed', msg);
    },
    [
      firebaseUser,
      userAccount,
      isTransferring,
      isSyncingLive,
      isConnectingYouTube,
      youtubeToken,
      allEligibleCandidates.length,
      igApifyToken,
      serverApifyConfigured,
      scheduleMinute,
      lastAutoRunDate,
      persistScheduleMeta,
      selectNextTransferBatch,
      syncLiveInstagramProfiles,
      sendBrowserAlert,
    ],
  );

  // Capture unexpected background errors cleanly so nothing fails silently
  useEffect(() => {
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : '';
      if (!msg) return;
      if (
        msg.includes('ResizeObserver') ||
        msg.includes('WebSocket') ||
        msg.includes('AbortError') ||
        msg.includes('popup-closed-by-user')
      ) {
        return;
      }
      setTransferBannerError(msg);
    };
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    return () => window.removeEventListener('unhandledrejection', onUnhandledRejection);
  }, []);

  useEffect(() => {
    if (!firebaseUser || !userAccount?.dailyScheduleEnabled) return;
    const checkSchedule = () => {
      if (
        !navigator.onLine ||
        userAccount.isPaused ||
        isTransferring ||
        isSyncingLive ||
        isConnectingYouTube ||
        !userAccount.confirmedFirstUpload
      ) {
        return;
      }

      const now = new Date();
      const todayKey = getLocalDateKey(now);
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const targetMinutes = userAccount.dailyScheduleHour * 60 + scheduleMinute;

      // 10-minute heads-up if YouTube token is missing or expiring soon
      if (
        lastAutoRunDate !== todayKey &&
        preAlertSentDateRef.current !== todayKey &&
        nowMinutes >= targetMinutes - 10 &&
        nowMinutes < targetMinutes
      ) {
        const minsLeft = getYouTubeTokenExpiresInMinutes();
        if (minsLeft <= 12) {
          preAlertSentDateRef.current = todayKey;
          sendBrowserAlert(
            'Reconnect YouTube soon',
            minsLeft === 0
              ? 'Your scheduled upload is in under 10 minutes, but YouTube is disconnected.'
              : `Your YouTube login expires in ~${minsLeft}m — tap Switch before your scheduled upload.`,
          );
        }
      }

      // Automatic retry queue when a transient failure occurred earlier
      if (autoRetryInfo && Date.now() >= autoRetryInfo.nextRetryAtMs) {
        const attempt = autoRetryInfo.attempt;
        setAutoRetryInfo(null);
        void runAutoUploadPipeline('retry', attempt);
        return;
      }

      if (lastAutoRunDate === todayKey || autoRetryInfo) return;
      if (nowMinutes < targetMinutes) return;

      const tok = youtubeToken ?? getCachedYouTubeAccessToken();
      if (!tok) return;

      void runAutoUploadPipeline('scheduled', 1);
    };

    checkSchedule();
    const timer = window.setInterval(checkSchedule, 15_000);
    window.addEventListener('online', checkSchedule);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', checkSchedule);
    };
  }, [
    firebaseUser,
    userAccount,
    isTransferring,
    isSyncingLive,
    isConnectingYouTube,
    youtubeToken,
    lastAutoRunDate,
    scheduleMinute,
    autoRetryInfo,
    runAutoUploadPipeline,
    sendBrowserAlert,
  ]);

  if (isCheckingAuth || !firebaseUser) {
    return (
      <AuthGate
        isChecking={isCheckingAuth}
        isSigningIn={isSigningIn}
        notice={authNotice}
        onSignIn={handleSignIn}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#080C14] text-slate-100 flex flex-col">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        userEmail={firebaseUser.email ?? userAccount?.email ?? ''}
        onSignOut={handleSignOut}
      />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-8 pb-24 md:pb-10">
        {workspaceError && (
          <div className="mb-6 p-4 rounded-xl bg-rose-950/50 border border-rose-800/70 text-xs text-rose-200">
            {workspaceError}
          </div>
        )}

        {isLoadingWorkspace && !userAccount ? (
          <div className="space-y-6">
            <div className="h-56 w-full bg-[#0F1623] border border-slate-800 rounded-2xl animate-pulse" />
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="h-64 bg-[#0F1623] border border-slate-800 rounded-2xl animate-pulse" />
              <div className="h-64 bg-[#0F1623] border border-slate-800 rounded-2xl animate-pulse" />
            </div>
          </div>
        ) : userAccount ? (
          <>
            {activeTab === 'dashboard' && (
              <DashboardView
                userAccount={userAccount}
                profiles={profiles}
                videos={enrichedVideos}
                liveReels={freshLiveReels}
                storedHashSet={storedHashSet}
                youtubeChannel={youtubeChannel}
                hasYouTubeToken={Boolean(youtubeToken)}
                youtubeTokenExpiresInMin={getYouTubeTokenExpiresInMinutes()}
                isConnectingYouTube={isConnectingYouTube}
                isReconcilingYouTube={isReconcilingYouTube}
                youtubeSyncNotice={youtubeSyncNotice}
                isTransferring={isTransferring}
                isSyncingLive={isSyncingLive}
                canRescoutLive={Boolean(igApifyToken.trim() || serverApifyConfigured)}
                batchMode={batchMode}
                selectionMode={selectionMode}
                nextBatchVideos={selectNextTransferBatch().map(candidateToPreviewItem)}
                activeUpload={activeUpload}
                lastSessionOutcomes={lastSessionOutcomes}
                transferBannerError={transferBannerError}
                onDismissTransferError={() => setTransferBannerError(null)}
                onConnectYouTube={handleConnectYouTube}
                onReconcileYouTube={() => {
                  if (!firebaseUser) return;
                  void (async () => {
                    let tok = youtubeToken ?? getCachedYouTubeAccessToken();
                    if (!tok) {
                      tok = await handleConnectYouTube(false);
                    }
                    if (tok) {
                      await reconcileWithYouTube(
                        firebaseUser.uid,
                        tok,
                        videos,
                        liveReels,
                        false,
                      );
                    }
                  })();
                }}
                onMarkNextUploaded={handleMarkNextUploaded}
                manualMarkedCount={
                  videos.filter(
                    (v) => v.status === 'uploaded' && !v.youtubeVideoId && !v.youtubeUrl,
                  ).length
                }
                hasLastManualUndo={Boolean(lastManualUndo)}
                onUndoLastManualMark={() => {
                  void handleUndoLastManualMark();
                }}
                onReviewManualUploads={() => {
                  setQueueFilterRequest({ status: 'manual', nonce: Date.now() });
                  setActiveTab('queue');
                }}
                onContinueTransfer={handleContinueTransfer}
                onRescoutLive={() => {
                  void syncLiveInstagramProfiles(20);
                }}
                onChangeBatchMode={handleChangeBatchMode}
                onChangeSelectionMode={handleChangeSelectionMode}
                onShuffleRandom={handleShuffleRandom}
                onTogglePause={handleTogglePause}
                onChangeDefaultPrivacy={handleChangeDefaultPrivacy}
                onAddProfile={handleAddProfile}
                onRenameProfile={handleRenameProfile}
                onOpenSyncModal={(profileId) =>
                  setSyncModalProfileId(profileId ?? profiles[0]?.id ?? '')
                }
                onEditVideo={(video) => setEditingVideo(video)}
                onNavigateTab={(tab) => setActiveTab(tab)}
                scheduleMinute={scheduleMinute}
                lastAutoRunDate={lastAutoRunDate}
                lastAutoRunSummary={lastAutoRunSummary}
                lastAutoRunAt={lastAutoRunAt}
                autoRetryInfo={autoRetryInfo}
                autoAlertsEnabled={autoAlertsEnabled}
                keepAwakeEnabled={keepAwakeEnabled}
                uploadedTodayCount={uploadedTodayCount}
                timingAdvice={timingAdvice}
                isAnalyzingTiming={isAnalyzingTiming}
                onChangeDailySchedule={(enabled, hour, minute, confirmChannel) => {
                  void handleChangeDailySchedule(enabled, hour, minute, confirmChannel);
                }}
                onToggleSkipToday={handleToggleSkipToday}
                onToggleAutoAlerts={() => {
                  void handleToggleAutoAlerts();
                }}
                onToggleKeepAwake={handleToggleKeepAwake}
                onRunAutoNow={() => {
                  void runAutoUploadPipeline('manual', 1);
                }}
                onAnalyzeBestTime={() => {
                  void handleAnalyzeBestTime();
                }}
              />
            )}

            {activeTab === 'archives' && (
              <ArchivesView
                profiles={profiles}
                videos={enrichedVideos}
                localMediaStats={localMediaStats}
                onAddProfile={handleAddProfile}
                onRenameProfile={handleRenameProfile}
                onDeleteProfile={handleDeleteProfile}
                onOpenImport={(profileId) => setSyncModalProfileId(profileId)}
              />
            )}

            {activeTab === 'queue' && (
              <QueueView
                profiles={profiles}
                videos={enrichedVideos}
                liveReels={freshLiveReels}
                storedHashSet={storedHashSet}
                filterRequest={queueFilterRequest}
                onEditVideo={(video) => setEditingVideo(video)}
                onDeleteVideo={handleDeleteVideo}
                onMarkUploaded={handleMarkAsUploaded}
                onRestoreUploaded={handleRestoreFromUploaded}
                onOpenImport={(profileId) => setSyncModalProfileId(profileId)}
              />
            )}

            {activeTab === 'logs' && <LogsView sessions={sessions} logs={logs} />}
          </>
        ) : null}
      </main>

      {syncModalProfileId !== null && userAccount && (
        <SyncSourceModal
          profiles={profiles}
          initialProfileId={syncModalProfileId}
          defaultPrivacy={userAccount.defaultPrivacy}
          igApifyToken={igApifyToken}
          serverApifyConfigured={serverApifyConfigured}
          isSyncingLive={isSyncingLive}
          liveSyncNote={liveSyncNote}
          liveSyncError={liveSyncError}
          onChangeIgApifyToken={handleChangeIgApifyToken}
          onSyncLiveProfiles={(limitPerChannel) => {
            void syncLiveInstagramProfiles(limitPerChannel);
          }}
          onImportParsedVideos={handleImportParsedVideos}
          onClose={() => setSyncModalProfileId(null)}
        />
      )}


      {editingVideo && (
        <VideoEditorModal
          video={editingVideo}
          onSave={handleSaveVideoMetadata}
          onClose={() => setEditingVideo(null)}
        />
      )}

      {pendingConfirmBatch && (
        <FirstUploadConfirmModal
          videosToUpload={pendingConfirmBatch.map(candidateToPreviewItem)}
          channelTitle={
            youtubeChannel?.title ||
            userAccount?.youtubeChannelTitle ||
            'Your Connected YouTube Channel'
          }
          onConfirm={handleConfirmFirstUpload}
          onCancel={() => setPendingConfirmBatch(null)}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppWorkspace />
    </ErrorBoundary>
  );
}
