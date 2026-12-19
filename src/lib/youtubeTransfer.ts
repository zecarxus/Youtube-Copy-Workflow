import type { ArchivedVideo, YouTubeChannelInfo } from '../types/archive';

const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB (multiple of 256 KB for Google resumable uploads)

export class YouTubeApiError extends Error {
  status: number;
  reason: string;
  retryable: boolean;

  constructor(message: string, status: number, reason = 'unknown', retryable = false) {
    super(message);
    this.name = 'YouTubeApiError';
    this.status = status;
    this.reason = reason;
    this.retryable = retryable;
  }
}

export interface YouTubeUploadedSummary {
  videoId: string;
  title: string;
  description: string;
  publishedAt: string;
  thumbnailUrl: string;
  viewCount?: number;
  likeCount?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
}

async function fetchWithNetworkRetry(
  input: RequestInfo | URL,
  init: RequestInit,
  maxAttempts = 3,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(input, init);
      if (isTransientStatus(res.status) && attempt < maxAttempts) {
        await sleep(700 * attempt);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await sleep(900 * attempt);
        continue;
      }
    }
  }
  throw new YouTubeApiError(
    'Temporary network drop while talking to YouTube. Your progress is saved — tap Continue Transfer or Sync YT to verify/resume.',
    502,
    'networkDrop',
    true,
  );
  // Keep TS happy after throw
  void lastError;
}

async function readJsonSafely(res: Response): Promise<Record<string, any>> {
  const text = await res.text().catch(() => '');
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {
      error: res.ok
        ? 'Received unexpected non-JSON response from server.'
        : `Server returned HTTP ${res.status}. If Render was waking up, retry in a few seconds.`,
      retryable: res.status >= 500 || res.status === 429,
    };
  }
}

export async function fetchYouTubeChannel(accessToken: string): Promise<YouTubeChannelInfo> {
  const res = await fetchWithNetworkRetry('/api/youtube/channel', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const data = await readJsonSafely(res);
  if (!res.ok) {
    throw new YouTubeApiError(
      data.error || data.message || 'Failed to fetch YouTube channel',
      res.status,
      data.reason,
      Boolean(data.retryable),
    );
  }
  return data as YouTubeChannelInfo;
}

export async function fetchYouTubeMyUploads(
  accessToken: string,
): Promise<YouTubeUploadedSummary[]> {
  const res = await fetchWithNetworkRetry('/api/youtube/my-uploads', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const data = await readJsonSafely(res);
  if (!res.ok) {
    throw new YouTubeApiError(
      data.error || data.message || 'Failed to fetch uploaded YouTube videos',
      res.status,
      data.reason,
      Boolean(data.retryable),
    );
  }
  return Array.isArray(data?.videos) ? (data.videos as YouTubeUploadedSummary[]) : [];
}

export async function checkResumableUploadStatus(
  accessToken: string,
  uploadUri: string,
  totalSize: number,
): Promise<
  | { status: 'completed'; youtubeVideoId: string; youtubeUrl: string }
  | { status: 'incomplete'; uploadedBytes: number }
  | { status: 'expired' }
> {
  const checkRes = await fetchWithNetworkRetry('/api/youtube/check-upload-status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ uploadUri, totalSize }),
  });

  const checkData = await readJsonSafely(checkRes);
  if (!checkRes.ok) {
    if (checkRes.status === 401) {
      throw new YouTubeApiError(
        'YouTube OAuth session expired. Please reconnect YouTube access and click CONTINUE TRANSFER again.',
        401,
        'authError',
        false,
      );
    }
    return { status: 'expired' };
  }

  if (checkData.status === 'completed' && checkData.video?.id) {
    const id = String(checkData.video.id);
    return {
      status: 'completed',
      youtubeVideoId: id,
      youtubeUrl: `https://www.youtube.com/watch?v=${id}`,
    };
  }
  if (checkData.status === 'incomplete') {
    return {
      status: 'incomplete',
      uploadedBytes: Number(checkData.uploadedBytes ?? 0),
    };
  }
  return { status: 'expired' };
}

export interface ResumableUploadCallbacks {
  onSessionUri: (uri: string) => Promise<void>;
  onProgress: (uploadedBytes: number, totalBytes: number) => Promise<void> | void;
}

export async function uploadVideoResumable(
  accessToken: string,
  video: ArchivedVideo,
  blob: Blob,
  callbacks: ResumableUploadCallbacks,
): Promise<{ youtubeVideoId: string; youtubeUrl: string }> {
  const totalSize = blob.size;
  if (totalSize <= 0) {
    throw new YouTubeApiError('Video file is empty (0 bytes).', 400, 'invalidFile', false);
  }

  let uploadUri = video.resumableUri;
  let offset = 0;

  // Step 1: Check existing resumable upload session if one was saved previously
  if (uploadUri) {
    const checked = await checkResumableUploadStatus(accessToken, uploadUri, totalSize);
    if (checked.status === 'completed') {
      await callbacks.onProgress(totalSize, totalSize);
      return {
        youtubeVideoId: checked.youtubeVideoId,
        youtubeUrl: checked.youtubeUrl,
      };
    }
    if (checked.status === 'incomplete') {
      offset = checked.uploadedBytes;
      await callbacks.onProgress(offset, totalSize);
    } else {
      uploadUri = '';
    }
  }

  // Step 2: Initiate a fresh resumable upload session if needed
  if (!uploadUri) {
    const categoryId = video.profileUsername.toLowerCase().includes('anim') ? '1' : '22';
    const tags = [
      video.profileUsername,
      'instagram archive',
      ...(video.isShort ? ['Shorts'] : []),
    ];

    const initRes = await fetchWithNetworkRetry('/api/youtube/init-upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: video.youtubeTitle,
        description: video.youtubeDescription,
        privacyStatus: video.privacyStatus,
        mimeType: video.mimeType || blob.type || 'video/mp4',
        fileSize: totalSize,
        categoryId,
        tags,
      }),
    });

    const initData = await readJsonSafely(initRes);
    if (!initRes.ok) {
      throw new YouTubeApiError(
        initData.message || initData.error || 'Failed to initiate YouTube upload.',
        initRes.status,
        initData.reason,
        Boolean(initData.retryable),
      );
    }

    uploadUri = initData.uploadUri;
    await callbacks.onSessionUri(uploadUri);
  }

  // Step 3: Stream chunks sequentially with automatic drop-recovery & offset probing
  while (offset < totalSize) {
    const end = Math.min(offset + CHUNK_SIZE_BYTES, totalSize);
    const slice = blob.slice(offset, end);
    const contentRange = `bytes ${offset}-${end - 1}/${totalSize}`;

    let chunkRes: Response | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        chunkRes = await fetch('/api/youtube/upload-chunk', {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/octet-stream',
            'x-upload-uri': uploadUri,
            'x-content-range': contentRange,
            'x-video-mime': video.mimeType || blob.type || 'video/mp4',
          },
          body: slice,
        });
        if (!isTransientStatus(chunkRes.status) || attempt === 3) {
          break;
        }
      } catch {
        // Network dropped mid-chunk — probe YouTube first in case final chunk ALREADY succeeded!
        if (uploadUri) {
          try {
            const probed = await checkResumableUploadStatus(accessToken, uploadUri, totalSize);
            if (probed.status === 'completed') {
              await callbacks.onProgress(totalSize, totalSize);
              return {
                youtubeVideoId: probed.youtubeVideoId,
                youtubeUrl: probed.youtubeUrl,
              };
            }
            if (probed.status === 'incomplete' && probed.uploadedBytes > offset) {
              offset = probed.uploadedBytes;
              await callbacks.onProgress(offset, totalSize);
              chunkRes = null;
              break;
            }
          } catch {
            // proceed to retry delay
          }
        }
        if (attempt === 3) {
          throw new YouTubeApiError(
            'Temporary network drop while uploading to YouTube. Tap Sync YT or Continue Transfer to confirm/resume.',
            502,
            'networkDrop',
            true,
          );
        }
      }
      await sleep(900 * attempt);
    }

    if (!chunkRes) {
      // offset advanced via probe above; continue loop cleanly
      continue;
    }

    const chunkData = await readJsonSafely(chunkRes);
    if (!chunkRes.ok) {
      throw new YouTubeApiError(
        chunkData.message || chunkData.error || 'Chunk upload failed.',
        chunkRes.status,
        chunkData.reason,
        Boolean(chunkData.retryable),
      );
    }

    if (chunkData.status === 'completed' && chunkData.video?.id) {
      await callbacks.onProgress(totalSize, totalSize);
      const id = String(chunkData.video.id);
      return {
        youtubeVideoId: id,
        youtubeUrl: `https://www.youtube.com/watch?v=${id}`,
      };
    }

    offset = Number(chunkData.uploadedBytes ?? end);
    await callbacks.onProgress(offset, totalSize);
  }

  // Final safety check in case loop exited at totalSize without reading completion payload
  if (uploadUri) {
    const finalProbe = await checkResumableUploadStatus(accessToken, uploadUri, totalSize);
    if (finalProbe.status === 'completed') {
      return {
        youtubeVideoId: finalProbe.youtubeVideoId,
        youtubeUrl: finalProbe.youtubeUrl,
      };
    }
  }

  throw new YouTubeApiError(
    'Upload finished streaming bytes without receiving YouTube video confirmation.',
    502,
    'unconfirmedUpload',
    true,
  );
}
