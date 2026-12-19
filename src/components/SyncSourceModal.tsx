import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  CloudDownload,
  KeyRound,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import {
  parseInstagramZipArchive,
  parseLooseFilesAndFolders,
  type ParsedArchiveVideo,
} from '../lib/archiveParser';
import type { InstagramProfile, PrivacyStatus } from '../types/archive';

interface SyncSourceModalProps {
  profiles: InstagramProfile[];
  initialProfileId?: string;
  defaultPrivacy: PrivacyStatus;
  igApifyToken: string;
  serverApifyConfigured?: boolean;
  isSyncingLive: boolean;
  liveSyncNote: string | null;
  liveSyncError: string | null;
  onChangeIgApifyToken: (val: string) => void;
  onSyncLiveProfiles: (limitPerChannel: number) => void;
  onImportParsedVideos: (
    profileId: string,
    parsed: ParsedArchiveVideo[],
    warnings: string[],
    sourceSummary: string,
  ) => Promise<{ added: number; skippedDuplicates: number; missingMetadata: number }>;
  onClose: () => void;
}

type SyncTab = 'apify' | 'device';

export const SyncSourceModal: React.FC<SyncSourceModalProps> = ({
  profiles,
  initialProfileId,
  defaultPrivacy,
  igApifyToken,
  serverApifyConfigured = false,
  isSyncingLive,
  liveSyncNote,
  liveSyncError,
  onChangeIgApifyToken,
  onSyncLiveProfiles,
  onImportParsedVideos,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SyncTab>('apify');
  const [syncLimit, setSyncLimit] = useState<number>(20);
  const [selectedProfileId, setSelectedProfileId] = useState(
    initialProfileId || profiles[0]?.id || '',
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);

  const selectedProfile =
    profiles.find((p) => p.id === selectedProfileId) ?? profiles[0];

  const handlePickDeviceVideos = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !selectedProfile) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setIsProcessing(true);
    try {
      const files = Array.from(fileList);
      const { videos, jsonEntriesFound, warningMessages } =
        await parseLooseFilesAndFolders(
          files,
          selectedProfile.username,
          defaultPrivacy,
          undefined,
          (msg, idx, total) => setProgressText(`${msg} (${idx}/${total})`),
        );

      if (videos.length === 0) {
        setErrorMessage('No video files (.mp4, .mov, .webm) found in selection.');
        return;
      }

      setProgressText('Deduplicating & saving to queue...');
      const res = await onImportParsedVideos(
        selectedProfile.id,
        videos,
        warningMessages,
        `Added ${videos.length} video(s) from device${jsonEntriesFound > 0 ? ` (${jsonEntriesFound} JSON records)` : ''}`,
      );
      setStatusMessage(
        `Added ${res.added} video${res.added === 1 ? '' : 's'} to ${selectedProfile.displayLabel}${
          res.skippedDuplicates > 0 ? ` (${res.skippedDuplicates} duplicate skipped)` : ''
        }.`,
      );
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not import selected video files.',
      );
    } finally {
      setIsProcessing(false);
      setProgressText('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePickZipArchive = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedProfile) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setIsProcessing(true);
    try {
      const { videos, jsonEntriesFound, warningMessages } =
        await parseInstagramZipArchive(
          file,
          selectedProfile.username,
          defaultPrivacy,
          (msg, idx, total) => setProgressText(`${msg} (${idx}/${total})`),
        );
      if (videos.length === 0) {
        setErrorMessage('No video files found inside this ZIP archive.');
        return;
      }
      setProgressText('Deduplicating & saving to queue...');
      const res = await onImportParsedVideos(
        selectedProfile.id,
        videos,
        warningMessages,
        `ZIP import (${file.name}): ${videos.length} videos, ${jsonEntriesFound} JSON records`,
      );
      setStatusMessage(
        `Imported ${res.added} video${res.added === 1 ? '' : 's'} to ${selectedProfile.displayLabel}${
          res.skippedDuplicates > 0 ? ` (${res.skippedDuplicates} duplicate skipped)` : ''
        }.`,
      );
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not extract ZIP archive.',
      );
    } finally {
      setIsProcessing(false);
      setProgressText('');
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  };

  const hasApifyConfigured = Boolean(igApifyToken.trim() || serverApifyConfigured);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4">
      <div className="w-full sm:max-w-lg bg-[#0F1623] border border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden max-h-[90vh] flex flex-col">
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 bg-slate-700 rounded-full" />
        </div>

        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800/80 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-50">
              Sync Instagram Reels
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Uses minimal Apify credits and caches reels so your free plan lasts all month.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-slate-400 hover:text-slate-100 rounded-lg hover:bg-slate-800/70 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-6 pt-4 shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setActiveTab('apify')}
              className={`min-h-[40px] px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'apify'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Apify Sync
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('device')}
              className={`min-h-[40px] px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'device'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Phone / Files
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto">
          {activeTab === 'apify' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <label
                  htmlFor="apify-token-input"
                  className="text-xs font-semibold text-slate-200 flex items-center gap-1.5"
                >
                  <KeyRound className="w-3.5 h-3.5 text-rose-400" />
                  <span>Apify API Key</span>
                </label>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="apify-token-input"
                    type="password"
                    value={igApifyToken}
                    onChange={(e) => onChangeIgApifyToken(e.target.value)}
                    placeholder="apify_api_..."
                    className="flex-1 min-h-[44px] px-3.5 py-2 bg-[#090D16] border border-slate-700 rounded-xl text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                  />
                  {igApifyToken.trim() && (
                    <button
                      type="button"
                      onClick={() => onChangeIgApifyToken('')}
                      className="min-h-[44px] px-3 py-2 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-medium rounded-xl whitespace-nowrap cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {igApifyToken.trim() ? (
                  <p className="text-[11px] text-emerald-400">
                    Saved permanently in this browser — individual expired reel links auto-refresh 1-by-1 at upload time.
                  </p>
                ) : serverApifyConfigured ? (
                  <p className="text-[11px] text-emerald-400">
                    Server Apify key active.
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    Paste your Apify key once; it stays saved automatically across refreshes.
                  </p>
                )}
              </div>

              {/* Credit-Saver Batch Limit */}
              <div className="space-y-2 pt-2 border-t border-slate-800/80">
                <span className="block text-xs font-medium text-slate-300">
                  Reels to pull per channel
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setSyncLimit(5)}
                    className={`min-h-[42px] px-2.5 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      syncLimit === 5
                        ? 'bg-emerald-950/50 border-emerald-700/80 text-emerald-200'
                        : 'bg-[#090D16] border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    5 / ch
                  </button>
                  <button
                    type="button"
                    onClick={() => setSyncLimit(20)}
                    className={`min-h-[42px] px-2.5 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      syncLimit === 20
                        ? 'bg-emerald-950/50 border-emerald-700/80 text-emerald-200'
                        : 'bg-[#090D16] border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    20 / ch
                  </button>
                  <button
                    type="button"
                    onClick={() => setSyncLimit(100)}
                    className={`min-h-[42px] px-2.5 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      syncLimit === 100
                        ? 'bg-rose-600/15 border-rose-500/80 text-rose-200'
                        : 'bg-[#090D16] border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    100 / ch
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Why 20/ch? Apify scans from the newest post on every run, so caching 20 once covers ~10–20 days in this browser instead of re-scanning every day. Use 5/ch if you only want a quick peek.
                </p>
              </div>

              <div className="pt-2 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs text-slate-400 truncate">
                  Channels: {profiles.map((p) => p.displayLabel).join(', ') || 'None yet'}
                </div>

                <button
                  type="button"
                  disabled={isSyncingLive || profiles.length === 0 || !hasApifyConfigured}
                  onClick={() => onSyncLiveProfiles(syncLimit)}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl whitespace-nowrap cursor-pointer shrink-0"
                >
                  <CloudDownload className={`w-4 h-4 ${isSyncingLive ? 'animate-pulse' : ''}`} />
                  <span>{isSyncingLive ? 'Syncing Reels...' : `Sync (${syncLimit} / ch)`}</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'device' && (
            <div className="space-y-5">
              {/* Target channel selector */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-300">
                  Target Instagram Channel
                </span>
                <div className="flex flex-wrap gap-2">
                  {profiles.map((prof) => {
                    const active = prof.id === selectedProfile?.id;
                    return (
                      <button
                        key={prof.id}
                        type="button"
                        onClick={() => setSelectedProfileId(prof.id)}
                        className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-rose-600/15 border-rose-500/80 text-rose-200'
                            : 'bg-[#090D16] border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {prof.displayLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Primary Phone/Device Picker */}
              <div className="border border-dashed border-slate-700 rounded-2xl p-6 bg-[#090D16]/70 text-center space-y-4">
                <div className="w-11 h-11 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mx-auto">
                  <Smartphone className="w-5 h-5 text-rose-400" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-100">
                    Pick Videos from Phone or Computer
                  </p>
                  <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
                    Select one or more local reels—duplicates are skipped automatically.
                  </p>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="video/*,.json"
                  onChange={(e) => void handlePickDeviceVideos(e.target.files)}
                  className="hidden"
                />

                <input
                  ref={zipInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  onChange={(e) => void handlePickZipArchive(e)}
                  className="hidden"
                />

                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    disabled={isProcessing || !selectedProfile}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Select Videos</span>
                  </button>

                  <button
                    type="button"
                    disabled={isProcessing || !selectedProfile}
                    onClick={() => zipInputRef.current?.click()}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium rounded-xl border border-slate-700 transition-colors cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5 text-slate-400" />
                    <span>Import .ZIP</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Feedback messages */}
          {isProcessing && (
            <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 flex items-center gap-3 text-xs text-slate-200">
              <div className="w-4 h-4 border-2 border-rose-500 border-t-transparent rounded-full animate-spin shrink-0" />
              <span>{progressText || 'Processing videos...'}</span>
            </div>
          )}

          {(statusMessage || liveSyncNote) && !errorMessage && (
            <div className="p-3.5 rounded-xl bg-emerald-950/35 border border-emerald-800/60 flex items-start gap-2.5 text-xs text-emerald-200 leading-relaxed">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{statusMessage || liveSyncNote}</span>
            </div>
          )}

          {(errorMessage || liveSyncError) && (
            <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-800/60 flex items-start gap-2.5 text-xs text-amber-200 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>{errorMessage || liveSyncError}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
