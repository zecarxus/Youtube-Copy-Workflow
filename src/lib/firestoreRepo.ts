import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  ArchiveStatus,
  ArchivedVideo,
  InstagramProfile,
  LogLevel,
  PrivacyStatus,
  SessionStatus,
  TransferLog,
  TransferSession,
  UserAccount,
  VideoTransferStatus,
} from '../types/archive';

function tsToMs(val: unknown): number {
  if (!val) return Date.now();
  if (typeof val === 'number') return val;
  if (typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  return Date.now();
}

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

export function makeUniqueId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.slice(0, 128);
}

export async function ensureUserWorkspace(
  uid: string,
  email: string,
  displayName: string,
): Promise<UserAccount> {
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  if (!existingSnap.exists()) {
    const newUserPayload = {
      uid,
      email: email.slice(0, 256),
      displayName: (displayName || email.split('@')[0] || 'Archive Owner').slice(0, 120),
      youtubeChannelId: '',
      youtubeChannelTitle: '',
      youtubeChannelThumb: '',
      defaultPrivacy: 'private' as PrivacyStatus,
      confirmedFirstUpload: false,
      isPaused: false,
      dailyScheduleEnabled: false,
      dailyScheduleHour: 9,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(userRef, newUserPayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userPath);
    }
  } else {
    const data = existingSnap.data();
    const safeEmail = email.slice(0, 256);
    const safeName = (displayName || data.displayName || 'Archive Owner').slice(0, 120);
    if (data.email !== safeEmail || data.displayName !== safeName) {
      try {
        await updateDoc(userRef, {
          email: safeEmail,
          displayName: safeName,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, userPath);
      }
    }
  }

  // Ensure the two primary Instagram profiles exist if none are created yet
  const profilesPath = `users/${uid}/profiles`;
  let existingProfilesSnap;
  try {
    const q = query(
      collection(db, profilesPath),
      where('ownerId', '==', uid),
      limit(20),
    );
    existingProfilesSnap = await getDocs(q);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, profilesPath);
  }

  if (existingProfilesSnap.empty) {
    const defaults = [
      { id: 'ralphanimations', username: 'ralphanimations', displayLabel: '@ralphanimations' },
      { id: 'venomx_blox', username: 'venomx.blox', displayLabel: '@venomx.blox' },
    ];
    for (const def of defaults) {
      const pRef = doc(db, profilesPath, def.id);
      try {
        await setDoc(pRef, {
          ownerId: uid,
          username: def.username,
          displayLabel: def.displayLabel,
          archiveStatus: 'empty' as ArchiveStatus,
          missingMetadataCount: 0,
          totalDiscovered: 0,
          uploadedCount: 0,
          failedCount: 0,
          pendingCount: 0,
          lastImportSummary: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `${profilesPath}/${def.id}`);
      }
    }
  }

  // Re-fetch user doc
  try {
    const freshSnap = await getDoc(userRef);
    const d = freshSnap.data()!;
    return {
      uid: d.uid,
      email: d.email,
      displayName: d.displayName,
      youtubeChannelId: d.youtubeChannelId ?? '',
      youtubeChannelTitle: d.youtubeChannelTitle ?? '',
      youtubeChannelThumb: d.youtubeChannelThumb ?? '',
      defaultPrivacy: (d.defaultPrivacy as PrivacyStatus) ?? 'private',
      confirmedFirstUpload: Boolean(d.confirmedFirstUpload),
      isPaused: Boolean(d.isPaused),
      dailyScheduleEnabled: Boolean(d.dailyScheduleEnabled),
      dailyScheduleHour: Number(d.dailyScheduleHour ?? 9),
      createdAtMs: tsToMs(d.createdAt),
      updatedAtMs: tsToMs(d.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }
}

export async function loadWorkspaceSnapshot(uid: string): Promise<{
  profiles: InstagramProfile[];
  videos: ArchivedVideo[];
  logs: TransferLog[];
  sessions: TransferSession[];
}> {
  const profilesPath = `users/${uid}/profiles`;
  const videosPath = `users/${uid}/videos`;
  const logsPath = `users/${uid}/logs`;
  const sessionsPath = `users/${uid}/sessions`;

  const [profilesSnap, videosSnap, logsSnap, sessionsSnap] = await Promise.all([
    getDocs(query(collection(db, profilesPath), where('ownerId', '==', uid), limit(50))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, profilesPath),
    ),
    getDocs(query(collection(db, videosPath), where('ownerId', '==', uid), limit(1500))).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, videosPath),
    ),
    getDocs(
      query(
        collection(db, logsPath),
        where('ownerId', '==', uid),
        orderBy('createdAt', 'desc'),
        limit(120),
      ),
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, logsPath)),
    getDocs(
      query(
        collection(db, sessionsPath),
        where('ownerId', '==', uid),
        orderBy('createdAt', 'desc'),
        limit(30),
      ),
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, sessionsPath)),
  ]);

  const profiles: InstagramProfile[] = profilesSnap.docs.map((docSnap) => {
    const d = docSnap.data();
    return {
      id: docSnap.id,
      ownerId: d.ownerId,
      username: d.username,
      displayLabel: d.displayLabel,
      archiveStatus: d.archiveStatus as ArchiveStatus,
      missingMetadataCount: Number(d.missingMetadataCount ?? 0),
      totalDiscovered: Number(d.totalDiscovered ?? 0),
      uploadedCount: Number(d.uploadedCount ?? 0),
      failedCount: Number(d.failedCount ?? 0),
      pendingCount: Number(d.pendingCount ?? 0),
      lastImportSummary: d.lastImportSummary ?? '',
      createdAtMs: tsToMs(d.createdAt),
      updatedAtMs: tsToMs(d.updatedAt),
    };
  });

  // Keep ralphanimations first, venomx.blox second, then chronological creation
  profiles.sort((a, b) => a.createdAtMs - b.createdAtMs || a.username.localeCompare(b.username));

  const videos: ArchivedVideo[] = videosSnap.docs.map((docSnap) => {
    const d = docSnap.data();
    return {
      id: docSnap.id,
      ownerId: d.ownerId,
      profileId: d.profileId,
      profileUsername: d.profileUsername,
      sourceId: d.sourceId,
      fileHash: d.fileHash,
      originalFilename: d.originalFilename,
      mimeType: d.mimeType,
      fileSize: Number(d.fileSize ?? 0),
      durationSec: Number(d.durationSec ?? 0),
      width: Number(d.width ?? 0),
      height: Number(d.height ?? 0),
      isShort: Boolean(d.isShort),
      originalUploadDate: d.originalUploadDate ?? '',
      originalTimestampMs: Number(d.originalTimestampMs ?? 0),
      dateSource: d.dateSource,
      metadataComplete: Boolean(d.metadataComplete),
      caption: d.caption ?? '',
      youtubeTitle: d.youtubeTitle ?? d.originalFilename,
      youtubeDescription: d.youtubeDescription ?? '',
      privacyStatus: (d.privacyStatus as PrivacyStatus) ?? 'private',
      status: d.status as VideoTransferStatus,
      retryCount: Number(d.retryCount ?? 0),
      lastError: d.lastError ?? '',
      resumableUri: d.resumableUri ?? '',
      uploadedBytes: Number(d.uploadedBytes ?? 0),
      youtubeVideoId: d.youtubeVideoId ?? '',
      youtubeUrl: d.youtubeUrl ?? '',
      createdAtMs: tsToMs(d.createdAt),
      updatedAtMs: tsToMs(d.updatedAt),
    };
  });

  // Strict chronological ordering: oldest available video first
  videos.sort(
    (a, b) =>
      a.originalTimestampMs - b.originalTimestampMs ||
      a.originalFilename.localeCompare(b.originalFilename),
  );

  const logs: TransferLog[] = logsSnap.docs.map((docSnap) => {
    const d = docSnap.data();
    return {
      id: docSnap.id,
      ownerId: d.ownerId,
      sessionId: d.sessionId ?? '',
      videoId: d.videoId ?? '',
      profileUsername: d.profileUsername ?? '',
      level: d.level as LogLevel,
      eventType: d.eventType ?? '',
      message: d.message ?? '',
      details: d.details ?? '',
      createdAtMs: tsToMs(d.createdAt),
    };
  });

  const sessions: TransferSession[] = sessionsSnap.docs.map((docSnap) => {
    const d = docSnap.data();
    return {
      id: docSnap.id,
      ownerId: d.ownerId,
      status: d.status as SessionStatus,
      resultsSummary: d.resultsSummary ?? '',
      videoIds: Array.isArray(d.videoIds) ? d.videoIds : [],
      successCount: Number(d.successCount ?? 0),
      failureCount: Number(d.failureCount ?? 0),
      createdAtMs: tsToMs(d.createdAt),
      updatedAtMs: tsToMs(d.updatedAt),
    };
  });

  return { profiles, videos, logs, sessions };
}

export async function updateUserYouTubeChannel(
  uid: string,
  channel: { channelId: string; title: string; thumbnailUrl: string },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      youtubeChannelId: channel.channelId.slice(0, 128),
      youtubeChannelTitle: channel.title.slice(0, 200),
      youtubeChannelThumb: channel.thumbnailUrl.slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateUserSettings(
  uid: string,
  settings: {
    defaultPrivacy: PrivacyStatus;
    confirmedFirstUpload: boolean;
    isPaused: boolean;
    dailyScheduleEnabled: boolean;
    dailyScheduleHour: number;
  },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      defaultPrivacy: settings.defaultPrivacy,
      confirmedFirstUpload: settings.confirmedFirstUpload,
      isPaused: settings.isPaused,
      dailyScheduleEnabled: settings.dailyScheduleEnabled,
      dailyScheduleHour: Math.max(0, Math.min(23, Math.round(settings.dailyScheduleHour))),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createInstagramProfile(
  uid: string,
  rawUsername: string,
): Promise<string> {
  const clean = rawUsername.replace(/^@+/, '').trim().slice(0, 64);
  if (!clean) throw new Error('Username cannot be empty.');
  const id = makeUniqueId(`prof_${sanitizeId(clean).slice(0, 24)}`);
  const path = `users/${uid}/profiles/${id}`;
  try {
    await setDoc(doc(db, `users/${uid}/profiles`, id), {
      ownerId: uid,
      username: clean,
      displayLabel: `@${clean}`.slice(0, 80),
      archiveStatus: 'empty' as ArchiveStatus,
      missingMetadataCount: 0,
      totalDiscovered: 0,
      uploadedCount: 0,
      failedCount: 0,
      pendingCount: 0,
      lastImportSummary: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateProfileUsername(
  uid: string,
  profileId: string,
  rawUsername: string,
): Promise<void> {
  const clean = rawUsername.replace(/^@+/, '').trim().slice(0, 64);
  if (!clean) throw new Error('Username cannot be empty.');
  const path = `users/${uid}/profiles/${profileId}`;
  try {
    await updateDoc(doc(db, `users/${uid}/profiles`, profileId), {
      username: clean,
      displayLabel: `@${clean}`.slice(0, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteInstagramProfile(
  uid: string,
  profileId: string,
  profileVideos: ArchivedVideo[],
): Promise<void> {
  if (profileVideos.some((v) => v.status === 'uploaded')) {
    throw new Error(
      'Cannot remove a profile that already has uploaded YouTube records. Rename it instead if there was a typo.',
    );
  }

  for (const v of profileVideos) {
    await deleteDoc(doc(db, `users/${uid}/videos`, v.id)).catch((err) =>
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/videos/${v.id}`),
    );
  }

  const path = `users/${uid}/profiles/${profileId}`;
  try {
    await deleteDoc(doc(db, `users/${uid}/profiles`, profileId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function recalculateProfileStats(
  uid: string,
  profileId: string,
  profileVideos: ArchivedVideo[],
  lastImportSummary?: string,
  existingSummary = '',
): Promise<void> {
  const active = profileVideos.filter((v) => v.status !== 'skipped_duplicate');
  const uploadedCount = active.filter((v) => v.status === 'uploaded').length;
  const failedCount = active.filter((v) => v.status === 'failed').length;
  const pendingCount = active.filter(
    (v) => v.status === 'queued' || v.status === 'uploading' || v.status === 'failed',
  ).length;
  const missingMetadataCount = active.filter((v) => !v.metadataComplete).length;

  let archiveStatus: ArchiveStatus = 'empty';
  if (active.length > 0) {
    archiveStatus = missingMetadataCount > 0 ? 'partial' : 'complete';
  }

  const path = `users/${uid}/profiles/${profileId}`;
  try {
    await updateDoc(doc(db, `users/${uid}/profiles`, profileId), {
      archiveStatus,
      missingMetadataCount,
      totalDiscovered: active.length,
      uploadedCount,
      failedCount,
      pendingCount,
      lastImportSummary: (lastImportSummary ?? existingSummary).slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export interface NewVideoInput {
  profileId: string;
  profileUsername: string;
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
  dateSource: ArchivedVideo['dateSource'];
  metadataComplete: boolean;
  caption: string;
  youtubeTitle: string;
  youtubeDescription: string;
  privacyStatus: PrivacyStatus;
}

export async function createArchivedVideoRecord(
  uid: string,
  input: NewVideoInput,
): Promise<string> {
  const id = makeUniqueId(`vid_${input.fileHash.slice(0, 10)}`);
  const path = `users/${uid}/videos/${id}`;

  const safeTitle = (input.youtubeTitle.trim() || input.originalFilename || 'Untitled Archive Video').slice(0, 100);

  try {
    await setDoc(doc(db, `users/${uid}/videos`, id), {
      ownerId: uid,
      profileId: input.profileId,
      profileUsername: input.profileUsername.slice(0, 64),
      sourceId: input.sourceId.slice(0, 256),
      fileHash: input.fileHash.slice(0, 128),
      originalFilename: input.originalFilename.slice(0, 256),
      mimeType: (input.mimeType || 'video/mp4').slice(0, 64),
      fileSize: Math.max(0, Math.round(input.fileSize)),
      durationSec: Math.max(0, Number(input.durationSec.toFixed(2))),
      width: Math.max(0, Math.round(input.width)),
      height: Math.max(0, Math.round(input.height)),
      isShort: Boolean(input.isShort),
      originalUploadDate: input.originalUploadDate.slice(0, 64),
      originalTimestampMs: Math.max(0, Math.round(input.originalTimestampMs)),
      dateSource: input.dateSource,
      metadataComplete: Boolean(input.metadataComplete),
      caption: input.caption.slice(0, 5000),
      youtubeTitle: safeTitle,
      youtubeDescription: input.youtubeDescription.slice(0, 5000),
      privacyStatus: input.privacyStatus,
      status: 'queued' as VideoTransferStatus,
      retryCount: 0,
      lastError: '',
      resumableUri: '',
      uploadedBytes: 0,
      youtubeVideoId: '',
      youtubeUrl: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateVideoMetadata(
  uid: string,
  videoId: string,
  updates: {
    youtubeTitle: string;
    youtubeDescription: string;
    privacyStatus: PrivacyStatus;
    caption: string;
    originalUploadDate: string;
    originalTimestampMs: number;
    dateSource: ArchivedVideo['dateSource'];
    metadataComplete: boolean;
    isShort: boolean;
  },
): Promise<void> {
  const path = `users/${uid}/videos/${videoId}`;
  try {
    await updateDoc(doc(db, `users/${uid}/videos`, videoId), {
      youtubeTitle: updates.youtubeTitle.trim().slice(0, 100) || 'Untitled Video',
      youtubeDescription: updates.youtubeDescription.slice(0, 5000),
      privacyStatus: updates.privacyStatus,
      caption: updates.caption.slice(0, 5000),
      originalUploadDate: updates.originalUploadDate.slice(0, 64),
      originalTimestampMs: Math.max(0, Math.round(updates.originalTimestampMs)),
      dateSource: updates.dateSource,
      metadataComplete: Boolean(updates.metadataComplete),
      isShort: Boolean(updates.isShort),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateVideoTransferState(
  uid: string,
  videoId: string,
  updates: {
    status: VideoTransferStatus;
    retryCount: number;
    lastError: string;
    resumableUri: string;
    uploadedBytes: number;
    youtubeVideoId: string;
    youtubeUrl: string;
  },
): Promise<void> {
  const path = `users/${uid}/videos/${videoId}`;
  try {
    await updateDoc(doc(db, `users/${uid}/videos`, videoId), {
      status: updates.status,
      retryCount: Math.max(0, Math.round(updates.retryCount)),
      lastError: updates.lastError.slice(0, 1000),
      resumableUri: updates.resumableUri.slice(0, 2048),
      uploadedBytes: Math.max(0, Math.round(updates.uploadedBytes)),
      youtubeVideoId: updates.youtubeVideoId.slice(0, 64),
      youtubeUrl: updates.youtubeUrl.slice(0, 256),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeQueuedVideo(uid: string, videoId: string): Promise<void> {
  const path = `users/${uid}/videos/${videoId}`;
  try {
    await deleteDoc(doc(db, `users/${uid}/videos`, videoId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function addTransferLog(
  uid: string,
  entry: {
    sessionId?: string;
    videoId?: string;
    profileUsername?: string;
    level: LogLevel;
    eventType: string;
    message: string;
    details?: string;
  },
): Promise<void> {
  const id = makeUniqueId('log');
  const path = `users/${uid}/logs/${id}`;
  try {
    await setDoc(doc(db, `users/${uid}/logs`, id), {
      ownerId: uid,
      sessionId: (entry.sessionId ?? '').slice(0, 128),
      videoId: (entry.videoId ?? '').slice(0, 128),
      profileUsername: (entry.profileUsername ?? '').slice(0, 64),
      level: entry.level,
      eventType: entry.eventType.slice(0, 64),
      message: entry.message.slice(0, 1000),
      details: (entry.details ?? '').slice(0, 2000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createTransferSession(
  uid: string,
  videoIds: string[],
): Promise<string> {
  const id = makeUniqueId('ses');
  const path = `users/${uid}/sessions/${id}`;
  try {
    await setDoc(doc(db, `users/${uid}/sessions`, id), {
      ownerId: uid,
      status: 'running' as SessionStatus,
      resultsSummary: 'Transfer session started',
      videoIds: videoIds.slice(0, 10),
      successCount: 0,
      failureCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateTransferSession(
  uid: string,
  sessionId: string,
  updates: {
    status: SessionStatus;
    resultsSummary: string;
    videoIds: string[];
    successCount: number;
    failureCount: number;
  },
): Promise<void> {
  const path = `users/${uid}/sessions/${sessionId}`;
  try {
    await updateDoc(doc(db, `users/${uid}/sessions`, sessionId), {
      status: updates.status,
      resultsSummary: updates.resultsSummary.slice(0, 2000),
      videoIds: updates.videoIds.slice(0, 10),
      successCount: Math.max(0, Math.round(updates.successCount)),
      failureCount: Math.max(0, Math.round(updates.failureCount)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
