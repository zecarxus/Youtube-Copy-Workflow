import React, { useEffect, useState } from 'react';
import { Film } from 'lucide-react';
import { extractVideoFrameThumbnail } from '../lib/archiveParser';
import { getVideoBlob } from '../lib/videoStore';

const localFrameCache = new Map<string, string>();
const failedRemoteCache = new Set<string>();

interface VideoThumbnailProps {
  thumbnailUrl?: string;
  youtubeVideoId?: string;
  fileHash?: string;
  hasLocalBlob?: boolean;
  alt: string;
  className?: string;
  iconClassName?: string;
}

export const VideoThumbnail: React.FC<VideoThumbnailProps> = ({
  thumbnailUrl,
  youtubeVideoId,
  fileHash,
  hasLocalBlob = false,
  alt,
  className = 'w-12 h-16 rounded-xl',
  iconClassName = 'w-4 h-4 text-rose-400',
}) => {
  const [remoteFailed, setRemoteFailed] = useState(
    () => Boolean(thumbnailUrl && failedRemoteCache.has(thumbnailUrl)),
  );
  const [ytFailed, setYtFailed] = useState(false);
  const [localFrameUrl, setLocalFrameUrl] = useState<string | null>(() =>
    fileHash ? localFrameCache.get(fileHash) ?? null : null,
  );

  useEffect(() => {
    setRemoteFailed(Boolean(thumbnailUrl && failedRemoteCache.has(thumbnailUrl)));
  }, [thumbnailUrl]);

  useEffect(() => {
    setYtFailed(false);
  }, [youtubeVideoId]);

  useEffect(() => {
    if (!fileHash) {
      setLocalFrameUrl(null);
      return;
    }
    const cached = localFrameCache.get(fileHash);
    if (cached) {
      setLocalFrameUrl(cached);
      return;
    }
    if (!hasLocalBlob) return;
    if (thumbnailUrl && !remoteFailed) return;
    if (youtubeVideoId && !ytFailed) return;

    let cancelled = false;
    void getVideoBlob(fileHash)
      .then((blob) => {
        if (!blob || cancelled) return null;
        return extractVideoFrameThumbnail(blob);
      })
      .then((frame) => {
        if (!frame || cancelled) return;
        localFrameCache.set(fileHash, frame);
        setLocalFrameUrl(frame);
      })
      .catch(() => {
        // ignore thumbnail frame extraction failure
      });

    return () => {
      cancelled = true;
    };
  }, [fileHash, hasLocalBlob, thumbnailUrl, remoteFailed, youtubeVideoId, ytFailed]);

  const proxiedIgSrc =
    thumbnailUrl && !remoteFailed
      ? thumbnailUrl.startsWith('data:') || thumbnailUrl.startsWith('/')
        ? thumbnailUrl
        : `/api/instagram/proxy-thumb?url=${encodeURIComponent(thumbnailUrl)}`
      : null;

  const ytThumbSrc =
    youtubeVideoId && !ytFailed
      ? `https://i.ytimg.com/vi/${encodeURIComponent(youtubeVideoId)}/hqdefault.jpg`
      : null;

  const resolvedSrc = ytThumbSrc ?? proxiedIgSrc ?? localFrameUrl;

  if (resolvedSrc) {
    return (
      <div
        className={`relative overflow-hidden bg-slate-900 border border-slate-800/90 shrink-0 ${className}`}
      >
        <img
          src={resolvedSrc}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
          onError={() => {
            if (resolvedSrc === ytThumbSrc) {
              setYtFailed(true);
            } else if (resolvedSrc === proxiedIgSrc && thumbnailUrl) {
              failedRemoteCache.add(thumbnailUrl);
              setRemoteFailed(true);
            }
          }}
        />
      </div>
    );
  }

  return (
    <div
      className={`bg-gradient-to-br from-slate-800/90 to-slate-900 border border-slate-800 flex items-center justify-center shrink-0 ${className}`}
      aria-label={alt}
    >
      <Film className={iconClassName} />
    </div>
  );
};
