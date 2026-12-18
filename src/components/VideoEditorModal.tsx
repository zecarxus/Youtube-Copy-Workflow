import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileVideo, Save, Upload, X } from 'lucide-react';
import type { ArchivedVideo, PrivacyStatus } from '../types/archive';
import { getVideoBlob, saveVideoBlob } from '../lib/videoStore';
import { computeSha256Hex, probeVideoDimensions } from '../lib/archiveParser';

interface VideoEditorModalProps {
  video: ArchivedVideo;
  onSave: (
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
  ) => Promise<void>;
  onClose: () => void;
}

export const VideoEditorModal: React.FC<VideoEditorModalProps> = ({
  video,
  onSave,
  onClose,
}) => {
  const [youtubeTitle, setYoutubeTitle] = useState(video.youtubeTitle);
  const [youtubeDescription, setYoutubeDescription] = useState(video.youtubeDescription);
  const [caption, setCaption] = useState(video.caption);
  const [privacyStatus, setPrivacyStatus] = useState<PrivacyStatus>(video.privacyStatus);
  const [isShort, setIsShort] = useState(video.isShort);
  const [dateInput, setDateInput] = useState(() => {
    try {
      return new Date(video.originalTimestampMs || Date.now()).toISOString().slice(0, 16);
    } catch {
      return new Date().toISOString().slice(0, 16);
    }
  });
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [hasLocalBlob, setHasLocalBlob] = useState<boolean | null>(null);
  const [reattachMessage, setReattachMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reattachInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let activeUrl: string | null = null;
    let cancelled = false;
    getVideoBlob(video.fileHash)
      .then((blob) => {
        if (cancelled) return;
        if (blob) {
          setHasLocalBlob(true);
          activeUrl = URL.createObjectURL(blob);
          setPreviewUrl(activeUrl);
        } else {
          setHasLocalBlob(false);
        }
      })
      .catch(() => {
        if (!cancelled) setHasLocalBlob(false);
      });

    return () => {
      cancelled = true;
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [video.fileHash]);

  const handleReattachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setReattachMessage(null);
    setError(null);
    try {
      const hash = await computeSha256Hex(file);
      await saveVideoBlob(video.fileHash, file, file.name, file.type || video.mimeType);
      await probeVideoDimensions(file);
      setHasLocalBlob(true);
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
      setReattachMessage(
        hash === video.fileHash
          ? 'Exact SHA-256 match verified and attached to local storage.'
          : 'Video file attached for upload (checksum differs from original import).',
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to attach video file.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const parsedMs = Date.parse(dateInput);
      const timestampMs = Number.isNaN(parsedMs) ? video.originalTimestampMs : parsedMs;
      const iso = new Date(timestampMs).toISOString();
      const isDateModified = Math.abs(timestampMs - video.originalTimestampMs) > 60_000;

      await onSave(video.id, {
        youtubeTitle: youtubeTitle.trim() || video.originalFilename,
        youtubeDescription,
        privacyStatus,
        caption,
        originalUploadDate: iso,
        originalTimestampMs: timestampMs,
        dateSource: isDateModified ? 'manual_fallback' : video.dateSource,
        metadataComplete: Boolean(iso && (caption.trim() || video.metadataComplete)),
        isShort,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save video metadata.');
    } finally {
      setSaving(false);
    }
  };

  const isLocked = video.status === 'uploaded';

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-3xl w-full bg-[#111827] border border-slate-800 rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-slate-100 truncate">
              {isLocked ? 'Uploaded Video Record' : 'Edit YouTube Metadata'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              @{video.profileUsername} · {video.originalFilename}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg cursor-pointer"
            aria-label="Close editor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto">
          {/* Media preview & local file availability */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
            <div className="md:col-span-5 bg-[#090D16] border border-slate-800 rounded-lg overflow-hidden aspect-[9/12] flex flex-col items-center justify-center relative">
              {previewUrl ? (
                <video
                  src={previewUrl}
                  controls
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <div className="p-4 text-center space-y-3">
                  <FileVideo className="w-8 h-8 text-slate-500 mx-auto" />
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {hasLocalBlob === false
                      ? 'Video binary is not cached in this browser yet.'
                      : 'Checking local cache...'}
                  </p>
                  {!isLocked && (
                    <>
                      <input
                        ref={reattachInputRef}
                        type="file"
                        accept="video/*"
                        onChange={handleReattachFile}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => reattachInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg border border-slate-700 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Attach Local File</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="md:col-span-7 space-y-4">
              {reattachMessage && (
                <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{reattachMessage}</span>
                </div>
              )}

              {error && (
                <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-medium text-slate-300">YouTube Title</label>
                  <span className="text-slate-400 tabular-nums">
                    {youtubeTitle.length}/100
                  </span>
                </div>
                <input
                  type="text"
                  maxLength={100}
                  disabled={isLocked}
                  value={youtubeTitle}
                  onChange={(e) => setYoutubeTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-[#090D16] border border-slate-700 rounded-lg text-sm text-slate-100 disabled:opacity-60 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Privacy Setting
                  </label>
                  <select
                    disabled={isLocked}
                    value={privacyStatus}
                    onChange={(e) => setPrivacyStatus(e.target.value as PrivacyStatus)}
                    className="w-full px-3 py-2 bg-[#090D16] border border-slate-700 rounded-lg text-sm text-slate-100 disabled:opacity-60 focus:outline-none focus:border-rose-500"
                  >
                    <option value="private">Private (Recommended)</option>
                    <option value="unlisted">Unlisted</option>
                    <option value="public">Public (Immediately Visible)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Original Upload Date
                  </label>
                  <input
                    type="datetime-local"
                    disabled={isLocked}
                    value={dateInput}
                    onChange={(e) => setDateInput(e.target.value)}
                    className="w-full px-3 py-2 bg-[#090D16] border border-slate-700 rounded-lg text-sm text-slate-100 disabled:opacity-60 focus:outline-none focus:border-rose-500"
                  />
                </div>
              </div>

              {privacyStatus === 'public' && !isLocked && (
                <p className="text-xs text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>This video will become publicly visible on YouTube right after upload.</span>
                </p>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  YouTube Description (Copied from IG Caption)
                </label>
                <textarea
                  rows={4}
                  maxLength={5000}
                  disabled={isLocked}
                  value={youtubeDescription}
                  onChange={(e) => setYoutubeDescription(e.target.value)}
                  className="w-full px-3 py-2 bg-[#090D16] border border-slate-700 rounded-lg text-sm text-slate-100 disabled:opacity-60 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Original Instagram Caption
                </label>
                <textarea
                  rows={2}
                  maxLength={5000}
                  disabled={isLocked}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  className="w-full px-3 py-2 bg-[#090D16] border border-slate-700 rounded-lg text-xs text-slate-300 disabled:opacity-60 focus:outline-none focus:border-rose-500"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isLocked}
                  checked={isShort}
                  onChange={(e) => setIsShort(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-rose-600"
                />
                <span>
                  Classify as YouTube Shorts-compatible ({video.width || '?'}x{video.height || '?'} · {video.durationSec ? `${video.durationSec.toFixed(1)}s` : 'duration unknown'})
                </span>
              </label>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-3">
            <span className="text-xs font-mono text-slate-500 truncate">
              SHA-256: {video.fileHash.slice(0, 20)}...
            </span>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Close
              </button>
              {!isLocked && (
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{saving ? 'Saving...' : 'Save Changes'}</span>
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
