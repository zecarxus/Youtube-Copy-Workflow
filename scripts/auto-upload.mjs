import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CACHE_FILE = path.join(DATA_DIR, 'reel-cache.json');
const HISTORY_FILE = path.join(DATA_DIR, 'uploaded-history.json');

const APIFY_API_TOKEN = (process.env.APIFY_API_TOKEN || '').trim();
const YT_CLIENT_ID = (process.env.YT_CLIENT_ID || '').trim();
const YT_CLIENT_SECRET = (process.env.YT_CLIENT_SECRET || '').trim();
const YT_REFRESH_TOKEN = (process.env.YT_REFRESH_TOKEN || '').trim();
const IG_CHANNELS = (process.env.IG_CHANNELS || '')
  .split(',')
  .map((s) => s.replace(/^@+/, '').trim().toLowerCase())
  .filter((s) => /^[a-z0-9._]{1,64}$/.test(s));

const DAILY_COUNT = Math.min(5, Math.max(1, Number(process.env.DAILY_COUNT) || 2));
const SYNC_LIMIT = Math.min(100, Math.max(5, Number(process.env.SYNC_LIMIT) || 20));
const PRIVACY_STATUS = ['private', 'unlisted', 'public'].includes(
  (process.env.PRIVACY_STATUS || '').toLowerCase(),
)
  ? process.env.PRIVACY_STATUS.toLowerCase()
  : 'private';
const SELECTION_MODE =
  (process.env.SELECTION_MODE || 'random').toLowerCase() === 'oldest'
    ? 'oldest'
    : 'random';

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  ensureDataDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function isAllowedMetaMediaUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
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

function normalizeTitleKey(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/#shorts/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildTitle(caption, username) {
  const firstLine = String(caption || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  const raw = firstLine || `Reel from @${username}`;
  const clean = raw.replace(/\s+/g, ' ').trim();
  return clean.length > 90 ? `${clean.slice(0, 89).trim()}…` : clean;
}

function buildDescription(caption) {
  const trimmed = String(caption || '').trim();
  const base = trimmed ? `${trimmed}\n\n` : '';
  return `${base}#Shorts`.slice(0, 4900);
}

function parseSeriesInfo(text) {
  const match = String(text || '').match(
    /(?:^|[\s([{-])(?:part|pt\.?|ep\.?|episode|chapter|ch\.?)\s*#?\s*(\d{1,3})\b/i,
  );
  if (!match) return null;
  const partNumber = Number(match[1]);
  if (!Number.isFinite(partNumber) || partNumber < 1) return null;
  const key = String(text || '')
    .toLowerCase()
    .replace(/(?:part|pt\.?|ep\.?|episode|chapter|ch\.?)\s*#?\s*\d{1,3}\b/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 48);
  return { partNumber, key: key || 'series' };
}

function pickNextBatch(candidates, count, mode) {
  const available = [...candidates];
  const byChannel = new Map();
  for (const item of available) {
    const list = byChannel.get(item.username) || [];
    list.push(item);
    byChannel.set(item.username, list);
  }

  function pickOneFromList(list) {
    if (list.length === 0) return null;
    const sorted = [...list].sort(
      (a, b) => a.timestampMs - b.timestampMs || a.id.localeCompare(b.id),
    );
    if (mode === 'oldest') return sorted[0];

    // Part-safe random selection: never pick Part 2 before Part 1 of same series
    const earliestPart = new Map();
    for (const item of sorted) {
      const s = parseSeriesInfo(`${item.caption}\n${item.title}`);
      if (!s) continue;
      const prev = earliestPart.get(s.key);
      if (prev === undefined || s.partNumber < prev) {
        earliestPart.set(s.key, s.partNumber);
      }
    }
    const eligible = sorted.filter((item) => {
      const s = parseSeriesInfo(`${item.caption}\n${item.title}`);
      if (!s) return true;
      return s.partNumber === earliestPart.get(s.key);
    });
    const pool = eligible.length > 0 ? eligible : sorted;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  const picked = [];
  const pickedIds = new Set();
  const channelNames = Array.from(byChannel.keys());

  // First pass: at most 1 reel per channel (alternating)
  for (const ch of channelNames) {
    if (picked.length >= count) break;
    const chosen = pickOneFromList(byChannel.get(ch) || []);
    if (chosen && !pickedIds.has(chosen.sourceId)) {
      picked.push(chosen);
      pickedIds.add(chosen.sourceId);
    }
  }

  // Second pass: fill remaining slots if fewer channels than DAILY_COUNT
  while (picked.length < count) {
    const remaining = available.filter((c) => !pickedIds.has(c.sourceId));
    if (remaining.length === 0) break;
    const chosen = pickOneFromList(remaining);
    if (!chosen) break;
    picked.push(chosen);
    pickedIds.add(chosen.sourceId);
  }

  return picked;
}

async function refreshYouTubeAccessToken() {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: YT_CLIENT_ID,
      client_secret: YT_CLIENT_SECRET,
      refresh_token: YT_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(
      `YouTube token refresh failed (HTTP ${res.status}): ${data.error_description || data.error || 'Unknown error'}`,
    );
  }
  return data.access_token;
}

async function fetchRecentYouTubeTitleKeys(accessToken) {
  const titleKeys = new Set();
  try {
    const chRes = await fetch(
      'https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true',
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const chData = await chRes.json().catch(() => ({}));
    const uploadsPlaylistId =
      chData?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsPlaylistId) return titleKeys;

    const plRes = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${encodeURIComponent(uploadsPlaylistId)}&maxResults=50`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const plData = await plRes.json().catch(() => ({}));
    for (const item of plData?.items || []) {
      const key = normalizeTitleKey(item?.snippet?.title);
      if (key) titleKeys.add(key);
    }
  } catch (err) {
    console.warn('Warning: Could not read recent YouTube uploads:', err.message);
  }
  return titleKeys;
}

async function apifyScrapeChannel(username, limit) {
  const res = await fetch(
    'https://api.apify.com/v2/acts/apify~instagram-reel-scraper/run-sync-get-dataset-items?timeout=120',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${APIFY_API_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        username: [username],
        resultsLimit: limit,
      }),
      signal: AbortSignal.timeout(130_000),
    },
  );
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Apify scrape failed for @${username} (HTTP ${res.status}): ${txt.slice(0, 200)}`);
  }
  const rows = await res.json().catch(() => []);
  if (!Array.isArray(rows)) return [];
  const items = [];
  for (const row of rows) {
    const id = String(row?.id || row?.shortCode || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const mediaUrl = String(row?.videoUrl || row?.video_url || '').trim();
    if (!id || !isAllowedMetaMediaUrl(mediaUrl)) continue;
    const caption = String(row?.caption || '').slice(0, 5000);
    const permalink = String(row?.url || row?.permalink || '').trim();
    const rawTs = row?.timestamp ? Date.parse(row.timestamp) : Date.now();
    const timestampMs = Number.isNaN(rawTs) ? Date.now() : rawTs;
    items.push({
      id,
      username,
      sourceId: `${username}:ig:${id}`,
      mediaUrl,
      permalink: permalink.startsWith('https://www.instagram.com/') ? permalink : '',
      caption,
      title: buildTitle(caption, username),
      timestampMs,
    });
  }
  return items;
}

async function refreshSingleReelUrl(permalink) {
  if (!permalink) return null;
  const res = await fetch(
    'https://api.apify.com/v2/acts/apify~instagram-reel-scraper/run-sync-get-dataset-items?timeout=90',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${APIFY_API_TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        username: [permalink],
        resultsLimit: 1,
      }),
      signal: AbortSignal.timeout(95_000),
    },
  );
  if (!res.ok) return null;
  const rows = await res.json().catch(() => []);
  const first = Array.isArray(rows) ? rows[0] : null;
  const url = String(first?.videoUrl || first?.video_url || '').trim();
  return isAllowedMetaMediaUrl(url) ? url : null;
}

async function downloadVideoBuffer(reel) {
  let res = await fetch(reel.mediaUrl, { signal: AbortSignal.timeout(60_000) });
  if ((res.status === 403 || res.status === 404 || res.status === 410) && reel.permalink) {
    console.log(`Refreshing expired CDN link for @${reel.username} (${reel.id})...`);
    const freshUrl = await refreshSingleReelUrl(reel.permalink);
    if (freshUrl) {
      reel.mediaUrl = freshUrl;
      res = await fetch(freshUrl, { signal: AbortSignal.timeout(60_000) });
    }
  }
  if (!res.ok) {
    throw new Error(`Failed downloading video for @${reel.username} (${reel.id}): HTTP ${res.status}`);
  }
  const arrayBuf = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuf),
    contentType: res.headers.get('content-type') || 'video/mp4',
  };
}

async function uploadToYouTube(accessToken, reel, buffer, contentType) {
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(buffer.length),
        'X-Upload-Content-Type': contentType,
      },
      body: JSON.stringify({
        snippet: {
          title: reel.title,
          description: buildDescription(reel.caption),
          categoryId: '22',
        },
        status: {
          privacyStatus: PRIVACY_STATUS,
          selfDeclaredMadeForKids: false,
        },
      }),
    },
  );
  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => '');
    throw new Error(`YouTube upload init failed (HTTP ${initRes.status}): ${errText.slice(0, 300)}`);
  }
  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) {
    throw new Error('YouTube did not return a resumable upload Location header.');
  }

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(buffer.length),
    },
    body: buffer,
    signal: AbortSignal.timeout(180_000),
  });
  const data = await putRes.json().catch(() => ({}));
  if (!putRes.ok || !data?.id) {
    throw new Error(`YouTube video upload failed (HTTP ${putRes.status}): ${JSON.stringify(data).slice(0, 300)}`);
  }
  return {
    youtubeVideoId: data.id,
    youtubeUrl: `https://youtube.com/shorts/${data.id}`,
  };
}

async function main() {
  const missing = [];
  if (!APIFY_API_TOKEN) missing.push('APIFY_API_TOKEN');
  if (IG_CHANNELS.length === 0) missing.push('IG_CHANNELS');
  if (!YT_CLIENT_ID) missing.push('YT_CLIENT_ID');
  if (!YT_CLIENT_SECRET) missing.push('YT_CLIENT_SECRET');
  if (!YT_REFRESH_TOKEN) missing.push('YT_REFRESH_TOKEN');

  if (missing.length > 0) {
    console.log(
      `24/7 Cloud Auto-Upload is not configured yet. Missing GitHub Secrets: ${missing.join(', ')}.`,
    );
    console.log(
      'Add those secrets in GitHub -> Settings -> Secrets and variables -> Actions, then run this workflow again.',
    );
    return;
  }

  const history = readJson(HISTORY_FILE, { uploadedSourceIds: [], records: [] });
  const uploadedSourceSet = new Set(history.uploadedSourceIds || []);
  let cache = readJson(CACHE_FILE, { reels: [] });
  if (!Array.isArray(cache.reels)) cache = { reels: [] };

  const accessToken = await refreshYouTubeAccessToken();
  const ytTitleKeys = await fetchRecentYouTubeTitleKeys(accessToken);

  let remaining = cache.reels.filter(
    (r) =>
      r &&
      r.sourceId &&
      !uploadedSourceSet.has(r.sourceId) &&
      !ytTitleKeys.has(normalizeTitleKey(r.title)),
  );

  // Only bulk-sync via Apify when our cached pool runs low (protects monthly free credits!)
  if (remaining.length < DAILY_COUNT) {
    console.log(`Cache low (${remaining.length} ready < ${DAILY_COUNT} needed). Syncing ${SYNC_LIMIT}/channel from Apify...`);
    const bySourceId = new Map(cache.reels.map((r) => [r.sourceId, r]));
    for (const ch of IG_CHANNELS) {
      const scraped = await apifyScrapeChannel(ch, SYNC_LIMIT);
      console.log(`@${ch}: fetched ${scraped.length} reels`);
      for (const reel of scraped) {
        if (!uploadedSourceSet.has(reel.sourceId)) {
          bySourceId.set(reel.sourceId, reel);
        }
      }
    }
    cache.reels = Array.from(bySourceId.values()).slice(-500);
    writeJson(CACHE_FILE, cache);
    remaining = cache.reels.filter(
      (r) =>
        r &&
        r.sourceId &&
        !uploadedSourceSet.has(r.sourceId) &&
        !ytTitleKeys.has(normalizeTitleKey(r.title)),
    );
  }

  if (remaining.length === 0) {
    console.log('No new un-uploaded reels available right now.');
    return;
  }

  const batch = pickNextBatch(remaining, DAILY_COUNT, SELECTION_MODE);
  console.log(`Uploading ${batch.length} reel(s) (${SELECTION_MODE}, ${PRIVACY_STATUS})...`);

  let uploadedCount = 0;
  for (const reel of batch) {
    try {
      const { buffer, contentType } = await downloadVideoBuffer(reel);
      const res = await uploadToYouTube(accessToken, reel, buffer, contentType);
      console.log(`Uploaded @${reel.username}: "${reel.title}" -> ${res.youtubeUrl}`);

      uploadedSourceSet.add(reel.sourceId);
      history.uploadedSourceIds = Array.from(uploadedSourceSet).slice(-2000);
      history.records = [
        ...(Array.isArray(history.records) ? history.records : []),
        {
          sourceId: reel.sourceId,
          username: reel.username,
          title: reel.title,
          youtubeVideoId: res.youtubeVideoId,
          uploadedAt: new Date().toISOString(),
        },
      ].slice(-500);
      uploadedCount++;
    } catch (err) {
      console.error(`Failed uploading @${reel.username} "${reel.title}":`, err.message);
    }
  }

  cache.reels = cache.reels.filter((r) => !uploadedSourceSet.has(r.sourceId));
  writeJson(CACHE_FILE, cache);
  writeJson(HISTORY_FILE, history);

  console.log(`Done. Uploaded ${uploadedCount}/${batch.length} reel(s). Remaining cached: ${cache.reels.length}.`);
  if (uploadedCount === 0 && batch.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Auto-upload runner error:', err);
  process.exit(1);
});
