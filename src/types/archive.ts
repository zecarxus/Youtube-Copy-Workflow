export type PrivacyStatus = 'private' | 'unlisted' | 'public';
export type ArchiveStatus = 'empty' | 'partial' | 'complete';
export type DateSource = 'instagram_json' | 'file_mtime' | 'filename_parsed' | 'manual_fallback';
export type VideoTransferStatus = 'queued' | 'uploading' | 'uploaded' | 'failed' | 'skipped_duplicate';
export type LogLevel = 'info' | 'success' | 'warning' | 'error';
export type SessionStatus = 'running' | 'completed' | 'partial' | 'failed' | 'paused';

export interface UserAccount {
  uid: string;
  email: string;
  displayName: string;
  youtubeChannelId: string;
  youtubeChannelTitle: string;
  youtubeChannelThumb: string;
  defaultPrivacy: PrivacyStatus;
  confirmedFirstUpload: boolean;
  isPaused: boolean;
  dailyScheduleEnabled: boolean;
  dailyScheduleHour: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface InstagramProfile {
  id: string;
  ownerId: string;
  username: string;
  displayLabel: string;
  archiveStatus: ArchiveStatus;
  missingMetadataCount: number;
  totalDiscovered: number;
  uploadedCount: number;
  failedCount: number;
  pendingCount: number;
  lastImportSummary: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ArchivedVideo {
  id: string;
  ownerId: string;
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
  dateSource: DateSource;
  metadataComplete: boolean;
  caption: string;
  youtubeTitle: string;
  youtubeDescription: string;
  privacyStatus: PrivacyStatus;
  status: VideoTransferStatus;
  retryCount: number;
  lastError: string;
  resumableUri: string;
  uploadedBytes: number;
  youtubeVideoId: string;
  youtubeUrl: string;
  thumbnailUrl?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface TransferLog {
  id: string;
  ownerId: string;
  sessionId: string;
  videoId: string;
  profileUsername: string;
  level: LogLevel;
  eventType: string;
  message: string;
  details: string;
  createdAtMs: number;
}

export interface TransferSession {
  id: string;
  ownerId: string;
  status: SessionStatus;
  resultsSummary: string;
  videoIds: string[];
  successCount: number;
  failureCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface YouTubeChannelInfo {
  channelId: string;
  title: string;
  customUrl: string;
  thumbnailUrl: string;
  videoCount: number;
  subscriberCount: number;
}

export interface SessionVideoOutcome {
  videoId: string;
  profileUsername: string;
  filename: string;
  title: string;
  privacyStatus: PrivacyStatus;
  success: boolean;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  error?: string;
  retryable?: boolean;
}

export interface LiveDiscoveredReel {
  id: string;
  profileId: string;
  profileUsername: string;
  sourceId: string;
  mediaId: string;
  mediaUrl: string;
  thumbnailUrl?: string;
  permalink: string;
  caption: string;
  originalUploadDate: string;
  originalTimestampMs: number;
  mediaProductType: string;
  youtubeTitle: string;
  youtubeDescription: string;
  privacyStatus: PrivacyStatus;
  source: 'instagram_graph_me' | 'meta_business_discovery' | 'public_web' | 'apify_connector' | 'instagram_session';
}

