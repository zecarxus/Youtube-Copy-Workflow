import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

function isValidYouTubeUploadUri(rawUri: string): boolean {
  try {
    const parsed = new URL(rawUri);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'www.googleapis.com' &&
      parsed.pathname.startsWith('/upload/youtube/v3/videos')
    );
  } catch {
    return false;
  }
}

function isAllowedMetaMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    const host = parsed.hostname.toLowerCase();
    // Block raw IP literals
    if (/^[0-9.]+$/.test(host) || host.includes(':')) return false;
    return (
      host === 'cdninstagram.com' ||
      host === 'fbcdn.net' ||
      host.endsWith('.cdninstagram.com') ||
      host.endsWith('.fbcdn.net')
    );
  } catch {
    return false;
  }
}

function isAllowedThumbnailProxyUrl(rawUrl: string): boolean {
  if (isAllowedMetaMediaUrl(rawUrl)) return true;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    const host = parsed.hostname.toLowerCase();
    if (/^[0-9.]+$/.test(host) || host.includes(':')) return false;
    return host === 'apifyusercontent.com' || host.endsWith('.apifyusercontent.com');
  } catch {
    return false;
  }
}

function pickAllowedThumbnailUrl(...candidates: unknown[]): string {
  for (const c of candidates) {
    if (typeof c === 'string') {
      const trimmed = c.trim();
      if (trimmed && isAllowedThumbnailProxyUrl(trimmed)) {
        return trimmed.slice(0, 2000);
      }
    }
  }
  return '';
}

interface DiscoveredRemoteReel {
  id: string;
  caption: string;
  mediaProductType: string;
  mediaUrl: string;
  thumbnailUrl?: string;
  permalink: string;
  timestamp: string;
  username: string;
}

const VALID_IG_USERNAME_RE = /^[a-zA-Z0-9._]{1,64}$/;
const VALID_IG_ID_RE = /^[0-9]{1,32}$/;
const VALID_CURSOR_RE = /^[a-zA-Z0-9_\-=+/]{1,512}$/;
const VALID_SYNC_KEY_RE = /^[a-f0-9]{32}$/;

interface BrowserSyncEntry {
  createdAt: number;
  syncedAt: number;
  videos: DiscoveredRemoteReel[];
}

const browserSyncStore = new Map<string, BrowserSyncEntry>();
const SYNC_TTL_MS = 30 * 60 * 1000;

function pruneExpiredSyncEntries(): void {
  const now = Date.now();
  for (const [k, entry] of browserSyncStore.entries()) {
    if (now - entry.createdAt > SYNC_TTL_MS) {
      browserSyncStore.delete(k);
    }
  }
  if (browserSyncStore.size > 100) {
    const oldestKey = browserSyncStore.keys().next().value;
    if (oldestKey) browserSyncStore.delete(oldestKey);
  }
}

function sanitizeDiscoveredReel(raw: unknown): DiscoveredRemoteReel | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' || typeof r.id === 'number' ? String(r.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) : '';
  const username = typeof r.username === 'string' ? r.username.replace(/^@+/, '').trim() : '';
  const mediaUrl = typeof r.mediaUrl === 'string' ? r.mediaUrl.trim() : '';
  if (!id || !VALID_IG_USERNAME_RE.test(username) || !isAllowedMetaMediaUrl(mediaUrl)) {
    return null;
  }
  const permalink =
    typeof r.permalink === 'string' && r.permalink.startsWith('https://www.instagram.com/')
      ? r.permalink.slice(0, 500)
      : '';
  const caption = typeof r.caption === 'string' ? r.caption.slice(0, 5000) : '';
  const timestamp = typeof r.timestamp === 'string' ? r.timestamp.slice(0, 64) : '';
  const mediaProductType =
    typeof r.mediaProductType === 'string' ? r.mediaProductType.slice(0, 32) : 'REELS';

  const thumbnailUrl = pickAllowedThumbnailUrl(r.thumbnailUrl, r.displayUrl);

  return {
    id,
    caption,
    mediaProductType,
    mediaUrl,
    thumbnailUrl,
    permalink,
    timestamp,
    username,
  };
}


function parseGoogleError(
  payloadText: string,
  status: number,
): { error: string; message: string; reason: string; retryable: boolean } {
  let message = `YouTube API returned HTTP ${status}`;
  let reason = 'unknown';
  try {
    const parsed = JSON.parse(payloadText);
    const firstErr = parsed?.error?.errors?.[0];
    if (parsed?.error?.message) message = parsed.error.message;
    if (firstErr?.reason) reason = firstErr.reason;
  } catch {
    if (payloadText && payloadText.length < 400) {
      message = payloadText;
    }
  }

  let friendlyMessage = message;
  const lower = message.toLowerCase();
  if (
    reason === 'accessNotConfigured' ||
    lower.includes('has not been used in project') ||
    lower.includes('is disabled')
  ) {
    friendlyMessage = `YouTube Data API v3 is disabled for the OAuth project: ${message}`;
  } else if (
    reason === 'insufficientPermissions' ||
    lower.includes('insufficient authentication scopes')
  ) {
    friendlyMessage =
      'YouTube upload permission was not granted. Click Connect YouTube and make sure both YouTube checkboxes are ticked on the Google consent screen.';
  } else if (reason === 'youtubeSignupRequired') {
    friendlyMessage =
      'This Google account does not have a YouTube channel yet. Create one on youtube.com or pick a Brand Account channel on the Google screen.';
  }

  const retryable =
    status === 429 ||
    status >= 500 ||
    reason === 'backendError' ||
    reason === 'rateLimitExceeded';
  return { error: friendlyMessage, message: friendlyMessage, reason, retryable };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Health endpoint for Render & monitoring
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // Fetch connected YouTube channel details using client-supplied OAuth Bearer token
  app.get('/api/youtube/channel', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Missing YouTube OAuth access token.' });
      return;
    }

    try {
      const ytRes = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
        },
      );

      const text = await ytRes.text();
      if (!ytRes.ok) {
        const parsed = parseGoogleError(text, ytRes.status);
        res.status(ytRes.status).json(parsed);
        return;
      }

      const data = JSON.parse(text);
      const item = data?.items?.[0];
      if (!item) {
        res.status(404).json({
          error:
            'No YouTube channel found on that Google selection. If your channel is a Brand Account, click Connect YouTube again and select the Brand Account channel name on the Google screen (or create a channel on youtube.com first).',
          reason: 'channelNotFound',
        });
        return;
      }

      res.json({
        channelId: item.id,
        title: item.snippet?.title ?? 'Connected YouTube Channel',
        customUrl: item.snippet?.customUrl ?? '',
        thumbnailUrl:
          item.snippet?.thumbnails?.medium?.url ??
          item.snippet?.thumbnails?.default?.url ??
          '',
        videoCount: Number(item.statistics?.videoCount ?? 0),
        subscriberCount: Number(item.statistics?.subscriberCount ?? 0),
      });
    } catch (err: unknown) {
      console.error('Failed to fetch YouTube channel:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Network error reaching YouTube API.',
        retryable: true,
      });
    }
  });

  // List recent uploaded videos from the connected YouTube channel's uploads playlist
  app.get('/api/youtube/my-uploads', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Missing YouTube OAuth access token.' });
      return;
    }

    try {
      const chRes = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true',
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(15_000),
        },
      );
      const chText = await chRes.text();
      if (!chRes.ok) {
        const parsed = parseGoogleError(chText, chRes.status);
        res.status(chRes.status).json(parsed);
        return;
      }

      const chJson = JSON.parse(chText);
      const uploadsPlaylistId =
        chJson?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads ?? '';
      if (!uploadsPlaylistId) {
        res.json({ videos: [] });
        return;
      }

      const uploadedVideos: Array<{
        videoId: string;
        title: string;
        description: string;
        publishedAt: string;
        thumbnailUrl: string;
        viewCount: number;
        likeCount: number;
      }> = [];
      let pageToken = '';

      for (let page = 0; page < 3; page++) {
        const params = new URLSearchParams({
          part: 'snippet,contentDetails',
          playlistId: uploadsPlaylistId,
          maxResults: '50',
        });
        if (pageToken) {
          params.set('pageToken', pageToken);
        }

        const plRes = await fetch(
          `https://www.googleapis.com/youtube/v3/playlistItems?${params.toString()}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(15_000),
          },
        );
        const plText = await plRes.text();
        if (!plRes.ok) {
          const parsed = parseGoogleError(plText, plRes.status);
          res.status(plRes.status).json(parsed);
          return;
        }

        const plJson = JSON.parse(plText);
        const items = Array.isArray(plJson?.items) ? plJson.items : [];
        for (const it of items) {
          const videoId = String(
            it?.contentDetails?.videoId ?? it?.snippet?.resourceId?.videoId ?? '',
          ).trim();
          if (!videoId) continue;
          uploadedVideos.push({
            videoId,
            title: String(it?.snippet?.title ?? ''),
            description: String(it?.snippet?.description ?? ''),
            publishedAt: String(
              it?.contentDetails?.videoPublishedAt ?? it?.snippet?.publishedAt ?? '',
            ),
            thumbnailUrl: String(
              it?.snippet?.thumbnails?.medium?.url ??
                it?.snippet?.thumbnails?.default?.url ??
                '',
            ),
            viewCount: 0,
            likeCount: 0,
          });
        }

        pageToken = typeof plJson?.nextPageToken === 'string' ? plJson.nextPageToken : '';
        if (!pageToken) break;
      }

      // Enrich uploaded videos with real view/like statistics for Best-Time analysis
      for (let i = 0; i < uploadedVideos.length; i += 50) {
        const slice = uploadedVideos.slice(i, i + 50);
        const ids = slice.map((v) => v.videoId).join(',');
        if (!ids) continue;
        try {
          const statsRes = await fetch(
            `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${encodeURIComponent(ids)}`,
            {
              headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/json',
              },
              signal: AbortSignal.timeout(12_000),
            },
          );
          if (statsRes.ok) {
            const statsJson = await statsRes.json();
            const byId = new Map<string, { views: number; likes: number }>();
            for (const item of Array.isArray(statsJson?.items) ? statsJson.items : []) {
              const id = String(item?.id ?? '');
              if (id) {
                byId.set(id, {
                  views: Number(item?.statistics?.viewCount ?? 0),
                  likes: Number(item?.statistics?.likeCount ?? 0),
                });
              }
            }
            for (const entry of slice) {
              const st = byId.get(entry.videoId);
              if (st) {
                entry.viewCount = st.views;
                entry.likeCount = st.likes;
              }
            }
          }
        } catch {
          // Non-fatal: statistics enrichment can safely fall back to 0
        }
      }

      res.json({ videos: uploadedVideos });
    } catch (err: unknown) {
      console.error('Failed to list YouTube uploads:', err);
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Network error reading YouTube uploads.',
        retryable: true,
      });
    }
  });

  // Initiate a YouTube resumable upload session
  app.post(
    '/api/youtube/init-upload',
    express.json({ limit: '1mb' }),
    async (req: Request, res: Response) => {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Missing YouTube OAuth access token.' });
        return;
      }

      const {
        title,
        description,
        privacyStatus,
        mimeType,
        fileSize,
        categoryId,
        tags,
      } = req.body ?? {};

      if (typeof title !== 'string' || title.trim().length === 0) {
        res.status(400).json({ error: 'Video title is required.' });
        return;
      }

      const validPrivacy =
        privacyStatus === 'public' ||
        privacyStatus === 'unlisted' ||
        privacyStatus === 'private'
          ? privacyStatus
          : 'private';

      const numericSize = Number(fileSize);
      if (!Number.isFinite(numericSize) || numericSize <= 0) {
        res.status(400).json({ error: 'Valid positive fileSize is required.' });
        return;
      }

      const safeMime =
        typeof mimeType === 'string' && mimeType.startsWith('video/')
          ? mimeType
          : 'video/mp4';

      const safeTitle = title.trim().slice(0, 100);
      const safeDescription =
        typeof description === 'string' ? description.slice(0, 5000) : '';
      const safeTags = Array.isArray(tags)
        ? tags.filter((t): t is string => typeof t === 'string').slice(0, 15)
        : [];

      try {
        const initRes = await fetch(
          'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json; charset=UTF-8',
              'X-Upload-Content-Length': String(numericSize),
              'X-Upload-Content-Type': safeMime,
            },
            body: JSON.stringify({
              snippet: {
                title: safeTitle,
                description: safeDescription,
                categoryId: typeof categoryId === 'string' && categoryId ? categoryId : '22',
                tags: safeTags,
              },
              status: {
                privacyStatus: validPrivacy,
                selfDeclaredMadeForKids: false,
              },
            }),
          },
        );

        if (!initRes.ok) {
          const text = await initRes.text();
          const parsed = parseGoogleError(text, initRes.status);
          res.status(initRes.status).json(parsed);
          return;
        }

        const uploadUri = initRes.headers.get('location');
        if (!uploadUri || !isValidYouTubeUploadUri(uploadUri)) {
          res.status(502).json({
            error: 'YouTube did not return a valid resumable upload session URI.',
            retryable: true,
          });
          return;
        }

        res.json({ uploadUri });
      } catch (err: unknown) {
        console.error('Failed to initiate YouTube upload:', err);
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Network error initiating upload.',
          retryable: true,
        });
      }
    },
  );

  // Query current uploaded byte offset for a resumable session URI
  app.post(
    '/api/youtube/check-upload-status',
    express.json({ limit: '16kb' }),
    async (req: Request, res: Response) => {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Missing YouTube OAuth access token.' });
        return;
      }

      const { uploadUri, totalSize } = req.body ?? {};
      if (typeof uploadUri !== 'string' || !isValidYouTubeUploadUri(uploadUri)) {
        res.status(400).json({ error: 'Invalid YouTube resumable upload URI.' });
        return;
      }

      const numericTotal = Number(totalSize);
      if (!Number.isFinite(numericTotal) || numericTotal <= 0) {
        res.status(400).json({ error: 'Valid positive totalSize is required.' });
        return;
      }

      try {
        const probeRes = await fetch(uploadUri, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Length': '0',
            'Content-Range': `bytes */${numericTotal}`,
          },
        });

        if (probeRes.status === 200 || probeRes.status === 201) {
          const video = await probeRes.json();
          res.json({
            status: 'completed',
            uploadedBytes: numericTotal,
            video,
          });
          return;
        }

        if (probeRes.status === 308) {
          const rangeHeader = probeRes.headers.get('range');
          let uploadedBytes = 0;
          if (rangeHeader) {
            const match = rangeHeader.match(/bytes=0-(\d+)/);
            if (match) {
              uploadedBytes = Number(match[1]) + 1;
            }
          }
          res.json({ status: 'incomplete', uploadedBytes });
          return;
        }

        if (probeRes.status === 404 || probeRes.status === 410) {
          res.json({ status: 'expired', uploadedBytes: 0 });
          return;
        }

        const text = await probeRes.text();
        const parsed = parseGoogleError(text, probeRes.status);
        res.status(probeRes.status).json(parsed);
      } catch (err: unknown) {
        console.error('Failed to check YouTube upload status:', err);
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Network error checking upload offset.',
          retryable: true,
        });
      }
    },
  );

  // Proxy a binary chunk (up to 6MB) to YouTube resumable upload URI
  app.put(
    '/api/youtube/upload-chunk',
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    async (req: Request, res: Response) => {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Missing YouTube OAuth access token.' });
        return;
      }

      const uploadUri = req.headers['x-upload-uri'];
      const contentRange = req.headers['x-content-range'];
      const contentType = req.headers['x-video-mime'] || 'video/mp4';

      if (typeof uploadUri !== 'string' || !isValidYouTubeUploadUri(uploadUri)) {
        res.status(400).json({ error: 'Invalid or missing x-upload-uri header.' });
        return;
      }

      if (typeof contentRange !== 'string' || !contentRange.startsWith('bytes ')) {
        res.status(400).json({ error: 'Invalid or missing x-content-range header.' });
        return;
      }

      const chunkBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (chunkBuffer.length === 0) {
        res.status(400).json({ error: 'Empty video chunk body.' });
        return;
      }

      try {
        const chunkRes = await fetch(uploadUri, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': String(contentType),
            'Content-Length': String(chunkBuffer.length),
            'Content-Range': contentRange,
          },
          body: new Uint8Array(chunkBuffer),
        });

        if (chunkRes.status === 200 || chunkRes.status === 201) {
          const video = await chunkRes.json();
          res.json({
            status: 'completed',
            video,
          });
          return;
        }

        if (chunkRes.status === 308) {
          const rangeHeader = chunkRes.headers.get('range');
          let uploadedBytes = 0;
          if (rangeHeader) {
            const match = rangeHeader.match(/bytes=0-(\d+)/);
            if (match) {
              uploadedBytes = Number(match[1]) + 1;
            }
          }
          res.json({
            status: 'incomplete',
            uploadedBytes,
          });
          return;
        }

        const text = await chunkRes.text();
        const parsed = parseGoogleError(text, chunkRes.status);
        res.status(chunkRes.status).json(parsed);
      } catch (err: unknown) {
        console.error('Chunk upload error:', err);
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Network error uploading video chunk.',
          retryable: true,
        });
      }
    },
  );

  // Check if server has pre-configured IG token/session/connector secrets
  app.get('/api/instagram/status', (_req: Request, res: Response) => {
    res.json({
      serverTokenConfigured: Boolean(process.env.INSTAGRAM_GRAPH_TOKEN?.trim()),
      serverSessionConfigured: Boolean(process.env.INSTAGRAM_SESSION_ID?.trim()),
      serverApifyConfigured: Boolean(process.env.APIFY_API_TOKEN?.trim()),
    });
  });

  // Create a short-lived syncKey for 1-click Browser Tab Sync (zero API / zero password / zero ZIP)
  app.post('/api/instagram/sync-session', (_req: Request, res: Response) => {
    pruneExpiredSyncEntries();
    const syncKey = crypto.randomBytes(16).toString('hex');
    browserSyncStore.set(syncKey, {
      createdAt: Date.now(),
      syncedAt: 0,
      videos: [],
    });
    res.json({ syncKey, expiresInSec: Math.round(SYNC_TTL_MS / 1000) });
  });

  // Receive discovered reel metadata pushed from user's logged-in instagram.com browser tab
  app.post(
    '/api/instagram/browser-sync',
    express.urlencoded({ extended: true, limit: '4mb' }),
    express.json({ limit: '4mb' }),
    (req: Request, res: Response) => {
      pruneExpiredSyncEntries();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const syncKey = typeof body.syncKey === 'string' ? body.syncKey.trim() : '';
      if (!VALID_SYNC_KEY_RE.test(syncKey)) {
        res.status(400).json({ error: 'Invalid or expired browser sync key.' });
        return;
      }

      const entry = browserSyncStore.get(syncKey);
      if (!entry) {
        res.status(404).json({ error: 'Sync session expired. Click Arm Browser Sync again.' });
        return;
      }

      let rawVideos: unknown[] = [];
      if (typeof body.payload === 'string') {
        try {
          const parsed = JSON.parse(body.payload);
          rawVideos = Array.isArray(parsed?.videos) ? parsed.videos : Array.isArray(parsed) ? parsed : [];
        } catch {
          res.status(400).json({ error: 'Malformed JSON payload.' });
          return;
        }
      } else if (Array.isArray(body.videos)) {
        rawVideos = body.videos;
      }

      const accepted: DiscoveredRemoteReel[] = [];
      const seen = new Set<string>();
      for (const item of rawVideos.slice(0, 1000)) {
        const clean = sanitizeDiscoveredReel(item);
        if (!clean) continue;
        const key = `${clean.username}:${clean.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        accepted.push(clean);
      }

      entry.videos = accepted;
      entry.syncedAt = Date.now();
      browserSyncStore.set(syncKey, entry);

      const isFormSubmit = req.headers['content-type']?.includes('application/x-www-form-urlencoded');
      if (isFormSubmit) {
        const countNum = Number(accepted.length);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(
          `<!doctype html><html><body style="background:#090D16;color:#f1f5f9;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px"><div style="background:#111827;border:1px solid #1e293b;border-radius:16px;padding:28px 32px;max-width:440px;text-align:center"><h2 style="margin:0 0 8px;font-size:20px">Synced ${countNum} Live Instagram Reels</h2><p style="margin:0 0 20px;color:#94a3b8;font-size:14px;line-height:1.5">Your channels have been sent to ChronicleVault. Return to the dashboard and tap <strong>CONTINUE TRANSFER</strong>.</p><a href="/" style="display:inline-block;background:#e11d48;color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:10px">Open ChronicleVault</a></div></body></html>`,
        );
        return;
      }

      res.json({ ok: true, count: accepted.length, syncedAt: entry.syncedAt });
    },
  );

  // Poll or fetch reels received via Browser Tab Sync
  app.get('/api/instagram/browser-sync/:syncKey', (req: Request, res: Response) => {
    pruneExpiredSyncEntries();
    const syncKey = String(req.params.syncKey ?? '').trim();
    if (!VALID_SYNC_KEY_RE.test(syncKey)) {
      res.status(400).json({ error: 'Invalid sync key.' });
      return;
    }
    const entry = browserSyncStore.get(syncKey);
    if (!entry) {
      res.status(404).json({ error: 'Sync session expired.' });
      return;
    }
    res.json({
      ready: entry.syncedAt > 0,
      syncedAt: entry.syncedAt,
      videos: entry.videos,
    });
  });

  // Live Instagram Profile Discovery (metadata only — zero bulk video downloading)
  app.post(
    '/api/instagram/discover-profile',
    express.json({ limit: '32kb' }),
    async (req: Request, res: Response) => {
      const { username, igUserId, resultsLimit } = req.body ?? {};
      const cleanUsername =
        typeof username === 'string' ? username.replace(/^@+/, '').trim() : '';

      if (!VALID_IG_USERNAME_RE.test(cleanUsername)) {
        res.status(400).json({ error: 'Valid Instagram username is required.' });
        return;
      }

      const parsedLimit = Number(resultsLimit);
      const safeResultsLimit =
        Number.isFinite(parsedLimit) && parsedLimit >= 1
          ? Math.min(150, Math.round(parsedLimit))
          : 25;

      const rawApifyHeader = req.headers['x-apify-token'];
      const apifyToken =
        (typeof rawApifyHeader === 'string' ? rawApifyHeader.trim() : '') ||
        process.env.APIFY_API_TOKEN?.trim() ||
        '';

      // Path 0: Online Instagram Connector (Apify Instagram Reel Scraper)
      if (apifyToken) {
        try {
          const apifyRes = await fetch(
            'https://api.apify.com/v2/acts/apify~instagram-reel-scraper/run-sync-get-dataset-items?timeout=180',
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${apifyToken}`,
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify({
                username: [cleanUsername],
                resultsLimit: safeResultsLimit,
              }),
              signal: AbortSignal.timeout(185_000),
            },
          );

          if (!apifyRes.ok) {
            const errText = await apifyRes.text().catch(() => '');
            let errMsg = `Instagram connector returned HTTP ${apifyRes.status}`;
            try {
              const parsedErr = JSON.parse(errText);
              if (parsedErr?.error?.message) errMsg = parsedErr.error.message;
            } catch {
              // ignore non-json error
            }
            const lowerErr = errMsg.toLowerCase();
            if (
              apifyRes.status === 402 ||
              lowerErr.includes('limit') ||
              lowerErr.includes('credit') ||
              lowerErr.includes('usage') ||
              lowerErr.includes('insufficient')
            ) {
              res.status(402).json({
                error:
                  'Apify monthly free credit limit reached ($5/month). Your already-synced reels remain saved in your Queue and can still upload to YouTube. To sync new reels, wait for your Apify monthly reset, paste a fresh Apify API key, or upload videos from your phone under Phone / Files.',
              });
              return;
            }
            res.status(apifyRes.status === 401 ? 401 : 502).json({ error: errMsg });
            return;
          }

          const rows = (await apifyRes.json().catch(() => [])) as unknown;
          const items = Array.isArray(rows) ? rows : [];
          const connectorVideos: DiscoveredRemoteReel[] = [];
          const seenIds = new Set<string>();
          const apifyItemErrors: string[] = [];
          let nonMetaUrls = 0;

          for (const raw of items) {
            if (!raw || typeof raw !== 'object') continue;
            const r = raw as Record<string, unknown>;
            if (typeof r.errorDescription === 'string' && r.errorDescription.trim()) {
              apifyItemErrors.push(r.errorDescription.trim());
            } else if (typeof r.error === 'string' && r.error.trim()) {
              apifyItemErrors.push(r.error.trim());
            }

            const rawVideoUrl =
              typeof r.videoUrl === 'string'
                ? r.videoUrl.trim()
                : typeof r.video_url === 'string'
                  ? r.video_url.trim()
                  : '';
            if (!rawVideoUrl) continue;
            if (!isAllowedMetaMediaUrl(rawVideoUrl)) {
              nonMetaUrls++;
              continue;
            }
            const id = String(r.id ?? r.shortCode ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
            if (!id || seenIds.has(id)) continue;
            seenIds.add(id);

            const code = typeof r.shortCode === 'string' ? r.shortCode : '';
            const permalink =
              typeof r.url === 'string' && r.url.startsWith('https://www.instagram.com/')
                ? r.url.slice(0, 500)
                : code
                  ? `https://www.instagram.com/reel/${code}/`
                  : '';

            const firstChildPost =
              Array.isArray(r.childPosts) && r.childPosts[0] && typeof r.childPosts[0] === 'object'
                ? (r.childPosts[0] as Record<string, unknown>)
                : null;

            const thumbnailUrl = pickAllowedThumbnailUrl(
              r.displayUrl,
              r.thumbnailUrl,
              r.thumbnail_url,
              r.coverUrl,
              r.videoThumbnailUrl,
              r.previewUrl,
              Array.isArray(r.images) ? r.images[0] : '',
              firstChildPost?.displayUrl,
            );

            connectorVideos.push({
              id,
              caption: typeof r.caption === 'string' ? r.caption.slice(0, 5000) : '',
              mediaProductType: 'REELS',
              mediaUrl: rawVideoUrl,
              thumbnailUrl,
              permalink,
              timestamp: typeof r.timestamp === 'string' ? r.timestamp.slice(0, 64) : '',
              username: cleanUsername,
            });
          }

          if (connectorVideos.length === 0) {
            if (apifyItemErrors.length > 0) {
              res.status(422).json({
                error: `Apify connector for @${cleanUsername}: ${apifyItemErrors[0]}`,
              });
              return;
            }
            if (items.length > 0 && nonMetaUrls > 0) {
              res.status(422).json({
                error: `Apify found ${items.length} item(s) for @${cleanUsername}, but their video URLs were not downloadable Meta CDN links.`,
              });
              return;
            }
          }

          res.json({
            source: 'apify_connector',
            username: cleanUsername,
            videos: connectorVideos,
            omittedNoMediaUrl: nonMetaUrls,
          });
          return;
        } catch (err: unknown) {
          console.error('Apify Instagram connector error:', err);
          res.status(502).json({
            error:
              err instanceof Error
                ? err.message
                : 'Network error contacting Instagram connector.',
          });
          return;
        }
      }

      const clientToken = extractBearerToken(req);
      const token = clientToken || process.env.INSTAGRAM_GRAPH_TOKEN?.trim() || '';

      // Path A & B: Official Meta / Instagram Graph API
      if (token) {
        try {
          const allVideos: DiscoveredRemoteReel[] = [];
          let omittedNoMediaUrl = 0;

          // First try Instagram Login API (/me) if token looks like an IG token or non-EAA token
          let handledAsIgMe = false;
          if (!token.startsWith('EAA')) {
            const meParams = new URLSearchParams({
              fields: 'id,username,account_type',
              access_token: token,
            });
            const meRes = await fetch(
              `https://graph.instagram.com/me?${meParams.toString()}`,
              { headers: { Accept: 'application/json' } },
            );
            const meData = await meRes.json().catch(() => ({}));
            if (meRes.ok && meData?.username) {
              if (String(meData.username).toLowerCase() !== cleanUsername.toLowerCase()) {
                res.status(422).json({
                  error: `This Instagram token belongs to @${meData.username}, not @${cleanUsername}. Paste @${cleanUsername}'s token or use a Meta Business Discovery token (EAA...) that can read public Creator/Business profiles.`,
                });
                return;
              }
              handledAsIgMe = true;
              let cursor: string | null = null;
              for (let page = 0; page < 10; page++) {
                const p = new URLSearchParams({
                  fields: 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,username',
                  limit: '50',
                  access_token: token,
                });
                if (cursor && VALID_CURSOR_RE.test(cursor)) {
                  p.set('after', cursor);
                }
                const mediaRes = await fetch(
                  `https://graph.instagram.com/me/media?${p.toString()}`,
                  { headers: { Accept: 'application/json' } },
                );
                const mediaData = await mediaRes.json().catch(() => ({}));
                if (!mediaRes.ok) {
                  res.status(mediaRes.status).json({
                    error:
                      mediaData?.error?.message ||
                      `Instagram Graph API returned HTTP ${mediaRes.status}`,
                  });
                  return;
                }
                const rows = Array.isArray(mediaData?.data) ? mediaData.data : [];
                for (const m of rows as Record<string, unknown>[]) {
                  if (m.media_type === 'VIDEO' || m.media_product_type === 'REELS') {
                    if (typeof m.media_url === 'string' && isAllowedMetaMediaUrl(m.media_url)) {
                      allVideos.push({
                        id: String(m.id ?? ''),
                        caption: typeof m.caption === 'string' ? m.caption : '',
                        mediaProductType: String(m.media_product_type ?? 'REELS'),
                        mediaUrl: m.media_url,
                        thumbnailUrl: pickAllowedThumbnailUrl(m.thumbnail_url),
                        permalink: typeof m.permalink === 'string' ? m.permalink : '',
                        timestamp: typeof m.timestamp === 'string' ? m.timestamp : '',
                        username: cleanUsername,
                      });
                    } else {
                      omittedNoMediaUrl++;
                    }
                  }
                }
                cursor = mediaData?.paging?.next ? mediaData?.paging?.cursors?.after ?? null : null;
                if (!cursor) break;
              }
            }
          }

          if (!handledAsIgMe) {
            // Path B: Meta Facebook Graph API business_discovery (can look up ANY public Creator/Business @username)
            let resolvedIgBizId =
              typeof igUserId === 'string' && VALID_IG_ID_RE.test(igUserId.trim())
                ? igUserId.trim()
                : '';

            if (!resolvedIgBizId) {
              const acctParams = new URLSearchParams({
                fields: 'id,name,instagram_business_account{id,username}',
                access_token: token,
              });
              const acctRes = await fetch(
                `https://graph.facebook.com/v21.0/me/accounts?${acctParams.toString()}`,
                { headers: { Accept: 'application/json' } },
              );
              const acctData = await acctRes.json().catch(() => ({}));
              if (!acctRes.ok) {
                res.status(acctRes.status).json({
                  error:
                    acctData?.error?.message ||
                    `Meta Graph API error (HTTP ${acctRes.status}). Check your token permissions (instagram_basic / pages_show_list).`,
                });
                return;
              }
              const pages = Array.isArray(acctData?.data) ? acctData.data : [];
              for (const pg of pages) {
                if (pg?.instagram_business_account?.id) {
                  resolvedIgBizId = String(pg.instagram_business_account.id);
                  break;
                }
              }
              if (!resolvedIgBizId) {
                res.status(422).json({
                  error:
                    'No linked Instagram Business/Creator account was found on your Facebook Pages for this token. Link an Instagram Creator/Business account or use an Instagram Login token.',
                });
                return;
              }
            }

            let cursor: string | null = null;
            for (let page = 0; page < 10; page++) {
              const mediaEdge = cursor && VALID_CURSOR_RE.test(cursor)
                ? `media.after(${cursor}).limit(50)`
                : 'media.limit(50)';
              const bdField = `business_discovery.username(${cleanUsername}){id,username,media_count,${mediaEdge}{id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp}}`;
              const bdParams = new URLSearchParams({
                fields: bdField,
                access_token: token,
              });
              const bdRes = await fetch(
                `https://graph.facebook.com/v21.0/${resolvedIgBizId}?${bdParams.toString()}`,
                { headers: { Accept: 'application/json' } },
              );
              const bdData = await bdRes.json().catch(() => ({}));
              if (!bdRes.ok) {
                res.status(bdRes.status).json({
                  error:
                    bdData?.error?.message ||
                    `Could not query @${cleanUsername} via Business Discovery (ensure the Instagram account is set to Public Creator or Business).`,
                });
                return;
              }

              const mediaBlock = bdData?.business_discovery?.media;
              const rows = Array.isArray(mediaBlock?.data) ? mediaBlock.data : [];
              for (const m of rows as Record<string, unknown>[]) {
                if (m.media_type === 'VIDEO' || m.media_product_type === 'REELS') {
                  if (typeof m.media_url === 'string' && isAllowedMetaMediaUrl(m.media_url)) {
                    allVideos.push({
                      id: String(m.id ?? ''),
                      caption: typeof m.caption === 'string' ? m.caption : '',
                      mediaProductType: String(m.media_product_type ?? 'REELS'),
                      mediaUrl: m.media_url,
                      thumbnailUrl: pickAllowedThumbnailUrl(m.thumbnail_url),
                      permalink: typeof m.permalink === 'string' ? m.permalink : '',
                      timestamp: typeof m.timestamp === 'string' ? m.timestamp : '',
                      username: cleanUsername,
                    });
                  } else {
                    omittedNoMediaUrl++;
                  }
                }
              }
              cursor = mediaBlock?.paging?.next ? mediaBlock?.paging?.cursors?.after ?? null : null;
              if (!cursor) break;
            }
          }

          res.json({
            source: handledAsIgMe ? 'instagram_graph_me' : 'meta_business_discovery',
            username: cleanUsername,
            videos: allVideos,
            omittedNoMediaUrl,
          });
          return;
        } catch (err: unknown) {
          console.error('Instagram discover-profile API error:', err);
          res.status(502).json({
            error:
              err instanceof Error
                ? err.message
                : 'Network error reaching Instagram Graph API.',
          });
          return;
        }
      }

      // Path C: Secondary Account Session Cookie (sessionid) OR Best-effort public lookup
      const rawSessionHeader = req.headers['x-ig-session-id'];
      const rawSession =
        (typeof rawSessionHeader === 'string' ? rawSessionHeader.trim() : '') ||
        process.env.INSTAGRAM_SESSION_ID?.trim() ||
        '';
      const safeSessionId = rawSession.replace(/[\r\n;\s]/g, '');
      const dsUserIdMatch = safeSessionId.match(/^([0-9]+)(?:%3A|:)/i);
      const cookieHeader = safeSessionId
        ? dsUserIdMatch
          ? `sessionid=${safeSessionId}; ds_user_id=${dsUserIdMatch[1]}`
          : `sessionid=${safeSessionId}`
        : '';

      try {
        const webHeaders: Record<string, string> = {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'x-ig-app-id': '936619743392459',
          Accept: 'application/json',
          'Accept-Language': 'en-US,en;q=0.9',
        };
        if (cookieHeader) {
          webHeaders.Cookie = cookieHeader;
        }

        const pubRes = await fetch(
          `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(cleanUsername)}`,
          { headers: webHeaders },
        );

        if (!pubRes.ok) {
          res.status(422).json({
            blockedByInstagram: true,
            httpStatus: pubRes.status,
            error: cookieHeader
              ? `Instagram blocked or rate-limited this server IP even with sessionid (HTTP ${pubRes.status}). Use the 1-Click Browser Tab Sync on your logged-in Instagram tab instead — it runs from your own browser and bypasses cloud IP blocks.`
              : `Instagram blocked anonymous lookup for @${cleanUsername} from this cloud server (HTTP ${pubRes.status}). Use the 1-Click Browser Tab Sync with your secondary Instagram tab (no API or ZIP needed!).`,
          });
          return;
        }

        const pubJson = await pubRes.json().catch(() => null);
        const userObj = pubJson?.data?.user;
        const edges = userObj?.edge_owner_to_timeline_media?.edges;
        const discoveredMap = new Map<string, DiscoveredRemoteReel>();

        if (Array.isArray(edges)) {
          for (const edge of edges) {
            const node = edge?.node;
            if (!node?.is_video || typeof node?.video_url !== 'string') continue;
            if (!isAllowedMetaMediaUrl(node.video_url)) continue;
            const captionText =
              node?.edge_media_to_caption?.edges?.[0]?.node?.text ?? '';
            const tsSec = Number(node?.taken_at_timestamp ?? 0);
            const id = String(node.id ?? node.shortcode ?? '');
            if (!id) continue;
            discoveredMap.set(id, {
              id,
              caption: typeof captionText === 'string' ? captionText : '',
              mediaProductType: 'REELS',
              mediaUrl: node.video_url,
              thumbnailUrl: pickAllowedThumbnailUrl(node.thumbnail_src, node.display_url),
              permalink: node.shortcode
                ? `https://www.instagram.com/reel/${node.shortcode}/`
                : '',
              timestamp:
                Number.isFinite(tsSec) && tsSec > 0
                  ? new Date(tsSec * 1000).toISOString()
                  : '',
              username: cleanUsername,
            });
          }
        }

        // If sessionid is present and we resolved userObj.id, also paginate clips/user/ for ALL reels
        const targetIgUserId = typeof userObj?.id === 'string' ? userObj.id : '';
        if (cookieHeader && VALID_IG_ID_RE.test(targetIgUserId)) {
          let maxId = '';
          for (let page = 0; page < 10; page++) {
            const formBody = new URLSearchParams({
              target_user_id: targetIgUserId,
              page_size: '50',
              include_feed_video: 'true',
            });
            if (maxId) formBody.set('max_id', maxId);
            const clipsRes = await fetch('https://www.instagram.com/api/v1/clips/user/', {
              method: 'POST',
              headers: {
                ...webHeaders,
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              body: formBody.toString(),
            });
            if (!clipsRes.ok) break;
            const clipsJson = await clipsRes.json().catch(() => null);
            const items = Array.isArray(clipsJson?.items) ? clipsJson.items : [];
            for (const entry of items) {
              const m = entry?.media;
              if (!m) continue;
              const videoUrl = m?.video_versions?.[0]?.url;
              if (typeof videoUrl !== 'string' || !isAllowedMetaMediaUrl(videoUrl)) continue;
              const id = String(m.pk ?? m.id ?? '');
              if (!id) continue;
              const tsSec = Number(m.taken_at ?? 0);
              discoveredMap.set(id, {
                id,
                caption: typeof m?.caption?.text === 'string' ? m.caption.text : '',
                mediaProductType: 'REELS',
                mediaUrl: videoUrl,
                thumbnailUrl: pickAllowedThumbnailUrl(
                  m?.image_versions2?.candidates?.[0]?.url,
                ),
                permalink: typeof m.code === 'string' ? `https://www.instagram.com/reel/${m.code}/` : '',
                timestamp:
                  Number.isFinite(tsSec) && tsSec > 0
                    ? new Date(tsSec * 1000).toISOString()
                    : '',
                username: cleanUsername,
              });
            }
            const pagingInfo = clipsJson?.paging_info;
            if (!pagingInfo?.more_available || !pagingInfo?.max_id) break;
            maxId = String(pagingInfo.max_id);
          }
        }

        const publicVideos = Array.from(discoveredMap.values());
        if (publicVideos.length === 0 && !userObj) {
          res.status(422).json({
            blockedByInstagram: true,
            httpStatus: pubRes.status,
            error: `Instagram did not return public profile data for @${cleanUsername}. Use the 1-Click Browser Tab Sync on your logged-in Instagram tab instead.`,
          });
          return;
        }

        res.json({
          source: cookieHeader ? 'instagram_session' : 'public_web',
          username: cleanUsername,
          videos: publicVideos,
          omittedNoMediaUrl: 0,
        });
      } catch (err: unknown) {
        console.error('Public/Session Instagram lookup failed:', err);
        res.status(502).json({
          blockedByInstagram: true,
          error:
            err instanceof Error
              ? err.message
              : 'Network error attempting Instagram profile lookup.',
        });
      }
    },
  );

  // Official Instagram Graph API: list paginated video/reel items for authenticated user token
  app.post(
    '/api/instagram/graph-list',
    express.json({ limit: '32kb' }),
    async (req: Request, res: Response) => {
      const igToken = extractBearerToken(req) || process.env.INSTAGRAM_GRAPH_TOKEN?.trim() || '';
      if (!igToken) {
        res.status(401).json({ error: 'Missing Instagram Graph API access token.' });
        return;
      }

      const { after } = req.body ?? {};
      const params = new URLSearchParams({
        fields: 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,username',
        limit: '50',
        access_token: igToken,
      });

      if (typeof after === 'string' && VALID_CURSOR_RE.test(after)) {
        params.set('after', after);
      }

      try {
        const igRes = await fetch(
          `https://graph.instagram.com/me/media?${params.toString()}`,
          { headers: { Accept: 'application/json' } },
        );
        const data = await igRes.json();

        if (!igRes.ok) {
          res.status(igRes.status).json({
            error: data?.error?.message || `Instagram Graph API returned HTTP ${igRes.status}`,
          });
          return;
        }

        const rawItems = Array.isArray(data?.data) ? data.data : [];
        const videos = rawItems
          .filter(
            (m: Record<string, unknown>) =>
              (m.media_type === 'VIDEO' || m.media_product_type === 'REELS') &&
              typeof m.media_url === 'string' &&
              isAllowedMetaMediaUrl(String(m.media_url)),
          )
          .map((m: Record<string, unknown>) => ({
            id: String(m.id ?? ''),
            caption: typeof m.caption === 'string' ? m.caption : '',
            mediaProductType: String(m.media_product_type ?? 'VIDEO'),
            mediaUrl: String(m.media_url),
            thumbnailUrl: pickAllowedThumbnailUrl(m.thumbnail_url),
            permalink: typeof m.permalink === 'string' ? m.permalink : '',
            timestamp: typeof m.timestamp === 'string' ? m.timestamp : '',
            username: typeof m.username === 'string' ? m.username : '',
          }));

        res.json({
          videos,
          nextCursor: data?.paging?.next ? data?.paging?.cursors?.after ?? null : null,
        });
      } catch (err: unknown) {
        console.error('Instagram Graph list error:', err);
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Network error calling Instagram Graph API.',
        });
      }
    },
  );

  // Proxy Meta/Apify CDN thumbnail images safely to avoid hotlink/CORS blocks in mobile & desktop browsers
  app.get('/api/instagram/proxy-thumb', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || !isAllowedThumbnailProxyUrl(rawUrl)) {
      res.status(400).json({ error: 'Invalid or disallowed thumbnail URL.' });
      return;
    }

    try {
      const imgRes = await fetch(rawUrl, {
        redirect: 'follow',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(12_000),
      });

      if (!imgRes.ok) {
        res.status(imgRes.status).end();
        return;
      }
      if (imgRes.url && !isAllowedThumbnailProxyUrl(imgRes.url)) {
        res.status(400).end();
        return;
      }

      const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
      if (!contentType.toLowerCase().startsWith('image/')) {
        res.status(415).end();
        return;
      }

      const buf = Buffer.from(await imgRes.arrayBuffer());
      if (buf.length === 0 || buf.length > 10 * 1024 * 1024) {
        res.status(413).end();
        return;
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch {
      res.status(502).end();
    }
  });

  // Download single video on-demand from verified Meta CDN URL (used on CONTINUE TRANSFER)
  app.post(
    '/api/instagram/graph-download',
    express.json({ limit: '16kb' }),
    async (req: Request, res: Response) => {
      const { mediaUrl } = req.body ?? {};
      if (typeof mediaUrl !== 'string' || !isAllowedMetaMediaUrl(mediaUrl)) {
        res.status(400).json({ error: 'Invalid or disallowed Meta media CDN URL.' });
        return;
      }

      try {
        const mediaRes = await fetch(mediaUrl, {
          redirect: 'follow',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Referer: 'https://www.instagram.com/',
          },
          signal: AbortSignal.timeout(60_000),
        });
        if (!mediaRes.ok) {
          const expiredHint =
            mediaRes.status === 403 || mediaRes.status === 410
              ? ' (Temporary Instagram video link expired — click Sync IG Reels to refresh or upload the MP4 file under Phone / Files.)'
              : '';
          res.status(mediaRes.status).json({
            error: `Failed to download video from Instagram CDN (HTTP ${mediaRes.status}).${expiredHint}`,
          });
          return;
        }
        if (mediaRes.url && !isAllowedMetaMediaUrl(mediaRes.url)) {
          res.status(400).json({ error: 'Redirected media URL is outside allowed Meta CDN domains.' });
          return;
        }

        const contentLength = Number(mediaRes.headers.get('content-length') || 0);
        if (contentLength > 250 * 1024 * 1024) {
          res.status(413).json({ error: 'Remote video exceeds 250 MB maximum download limit.' });
          return;
        }

        const contentType = mediaRes.headers.get('content-type') || 'video/mp4';
        const buf = Buffer.from(await mediaRes.arrayBuffer());
        if (buf.length > 250 * 1024 * 1024) {
          res.status(413).json({ error: 'Remote video exceeds 250 MB maximum download limit.' });
          return;
        }
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Length', String(buf.length));
        res.send(buf);
      } catch (err: unknown) {
        console.error('Instagram media download error:', err);
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Network error downloading video from Meta CDN.',
        });
      }
    },
  );

  // Refresh a SINGLE expired Instagram reel URL via Apify (1 credit item instead of scraping whole profile)
  app.post(
    '/api/instagram/refresh-reel',
    express.json({ limit: '16kb' }),
    async (req: Request, res: Response) => {
      const { permalink } = req.body ?? {};
      if (
        typeof permalink !== 'string' ||
        !/^https:\/\/(?:www\.)?instagram\.com\/(?:reel|p)\/[A-Za-z0-9_-]+\/?/.test(permalink.trim())
      ) {
        res.status(400).json({ error: 'Valid Instagram reel permalink is required.' });
        return;
      }

      const rawApifyHeader = req.headers['x-apify-token'];
      const apifyToken =
        (typeof rawApifyHeader === 'string' ? rawApifyHeader.trim() : '') ||
        process.env.APIFY_API_TOKEN?.trim() ||
        '';
      if (!apifyToken) {
        res.status(401).json({ error: 'Missing Apify API token.' });
        return;
      }

      try {
        const apifyRes = await fetch(
          'https://api.apify.com/v2/acts/apify~instagram-reel-scraper/run-sync-get-dataset-items?timeout=90',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apifyToken}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              username: [permalink.trim()],
              resultsLimit: 1,
            }),
            signal: AbortSignal.timeout(95_000),
          },
        );

        if (!apifyRes.ok) {
          const errText = await apifyRes.text().catch(() => '');
          let errMsg = `Apify returned HTTP ${apifyRes.status}`;
          try {
            const parsedErr = JSON.parse(errText);
            if (parsedErr?.error?.message) errMsg = parsedErr.error.message;
          } catch {
            // ignore
          }
          res.status(apifyRes.status === 402 ? 402 : 502).json({ error: errMsg });
          return;
        }

        const rows = (await apifyRes.json().catch(() => [])) as unknown;
        const first = Array.isArray(rows) && rows[0] && typeof rows[0] === 'object'
          ? (rows[0] as Record<string, unknown>)
          : null;
        const rawVideoUrl =
          typeof first?.videoUrl === 'string'
            ? first.videoUrl.trim()
            : typeof first?.video_url === 'string'
              ? first.video_url.trim()
              : '';
        if (!rawVideoUrl || !isAllowedMetaMediaUrl(rawVideoUrl)) {
          res.status(422).json({ error: 'Could not refresh a valid Meta video URL for this reel.' });
          return;
        }
        const thumbnailUrl = pickAllowedThumbnailUrl(
          first?.displayUrl,
          first?.thumbnailUrl,
          first?.thumbnail_url,
        );
        res.json({ mediaUrl: rawVideoUrl, thumbnailUrl });
      } catch (err: unknown) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Network error refreshing reel URL.',
        });
      }
    },
  );

  // Vite dev middleware or static dist serving
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ChronicleVault server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
