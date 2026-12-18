import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  CloudDownload,
  FileUp,
  FolderOpen,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type { InstagramProfile, PrivacyStatus } from '../types/archive';
import {
  computeSha256Hex,
  formatYouTubeDescription,
  formatYouTubeTitle,
  generateSampleClipBlob,
  parseInstagramZipArchive,
  parseLooseFilesAndFolders,
  probeVideoDimensions,
  type ParsedArchiveVideo,
} from '../lib/archiveParser';

type ImportMode = 'graph' | 'zip' | 'folder' | 'manual';

interface ImportArchiveModalProps {
  profiles: InstagramProfile[];
  initialProfileId: string;
  defaultPrivacy: PrivacyStatus;
  existingSourceIds: Set<string>;
  onImportParsedVideos: (
    profileId: string,
    parsed: ParsedArchiveVideo[],
    warnings: string[],
    sourceSummary: string,
  ) => Promise<{ added: number; skippedDuplicates: number; missingMetadata: number }>;
  onClose: () => void;
}

export const ImportArchiveModal: React.FC<ImportArchiveModalProps> = ({
  profiles,
  initialProfileId,
  defaultPrivacy,
  existingSourceIds,
  onImportParsedVideos,
  onClose,
}) => {
  const [selectedProfileId, setSelectedProfileId] = useState(
    initialProfileId || profiles[0]?.id || '',
  );
  const [mode, setMode] = useState<ImportMode>('graph');
  const [igGraphToken, setIgGraphToken] = useState('');
  const [manualDate, setManualDate] = useState(() =>
    new Date().toISOString().slice(0, 16),
  );
  const [manualCaption, setManualCaption] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [resultSummary, setResultSummary] = useState<{
    added: number;
    skippedDuplicates: number;
    missingMetadata: number;
    warnings: string[];
  } | null>(null);

  const stopFetchRef = useRef(false);

  const zipInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const looseFilesInputRef = useRef<HTMLInputElement>(null);
  const manualFilesInputRef = useRef<HTMLInputElement>(null);

  const selectedProfile = profiles.find((p) => p.id === selectedProfileId) ?? profiles[0];

  const handleZipChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedProfile) return;
    setErrorText(null);
    setResultSummary(null);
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
        setErrorText(
          'No video files (.mp4, .mov, .webm) were found inside this ZIP archive.',
        );
        return;
      }
      setProgressText('Saving chronological queue & deduplicating...');
      const stats = await onImportParsedVideos(
        selectedProfile.id,
        videos,
        warningMessages,
        `ZIP import (${file.name}): ${videos.length} videos, ${jsonEntriesFound} JSON records`,
      );
      setResultSummary({ ...stats, warnings: warningMessages });
    } catch (err: unknown) {
      setErrorText(
        err instanceof Error ? err.message : 'Failed to extract Instagram ZIP archive.',
      );
    } finally {
      setIsProcessing(false);
      setProgressText('');
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  };

  const handleFilesOrFolder = async (
    fileList: FileList | null,
    isManualFallback: boolean,
  ) => {
    if (!fileList || fileList.length === 0 || !selectedProfile) return;
    const files = Array.from(fileList);
    setErrorText(null);
    setResultSummary(null);
    setIsProcessing(true);
    try {
      const { videos, jsonEntriesFound, warningMessages } =
        await parseLooseFilesAndFolders(
          files,
          selectedProfile.username,
          defaultPrivacy,
          isManualFallback
            ? {
                dateIso: manualDate ? new Date(manualDate).toISOString() : undefined,
                caption: manualCaption,
              }
            : undefined,
          (msg, idx, total) => setProgressText(`${msg} (${idx}/${total})`),
        );

      if (videos.length === 0) {
        setErrorText(
          'No supported video files (.mp4, .mov, .m4v, .webm) were found in your selection.',
        );
        return;
      }

      setProgressText('Hashing & storing videos locally...');
      const stats = await onImportParsedVideos(
        selectedProfile.id,
        videos,
        warningMessages,
        isManualFallback
          ? `Manual upload: ${videos.length} video(s)`
          : `Folder/files import: ${videos.length} videos, ${jsonEntriesFound} JSON records`,
      );
      setResultSummary({ ...stats, warnings: warningMessages });
    } catch (err: unknown) {
      setErrorText(
        err instanceof Error ? err.message : 'Failed to import selected video files.',
      );
    } finally {
      setIsProcessing(false);
      setProgressText('');
    }
  };

  const handleGraphAutoFetch = async () => {
    const token = igGraphToken.trim();
    if (!token || !selectedProfile) {
      setErrorText('Enter an official Instagram Graph API access token first.');
      return;
    }

    setErrorText(null);
    setResultSummary(null);
    setIsProcessing(true);
    stopFetchRef.current = false;

    try {
      interface IgRemoteVideo {
        id: string;
        caption: string;
        mediaProductType: string;
        mediaUrl: string;
        permalink: string;
        timestamp: string;
        username: string;
      }

      interface IgGraphListResponse {
        videos?: IgRemoteVideo[];
        error?: string;
      }

      setProgressText(`Discovering live reels for @${selectedProfile.username}...`);
      const listRes: Response = await fetch('/api/instagram/discover-profile', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username: selectedProfile.username }),
      });
      const listData = (await listRes.json()) as IgGraphListResponse;
      if (!listRes.ok) {
        throw new Error(listData.error || 'Failed to discover reels from Instagram Graph API.');
      }

      const allDiscovered: IgRemoteVideo[] = listData.videos ?? [];

      if (allDiscovered.length === 0) {
        setErrorText('No Reels or video posts were returned for this Instagram token.');
        return;
      }

      // Sort oldest-first before downloading 1 by 1
      allDiscovered.sort((a, b) => Date.parse(a.timestamp || '0') - Date.parse(b.timestamp || '0'));

      let totalAdded = 0;
      let totalSkipped = 0;

      for (let i = 0; i < allDiscovered.length; i++) {
        if (stopFetchRef.current) break;
        const item = allDiscovered[i];
        const sourceId = `${selectedProfile.username}:ig:${item.id}`;

        // Skip downloading videos that are already uploaded or queued!
        if (existingSourceIds.has(sourceId)) {
          totalSkipped++;
          setProgressText(
            `Checking ${i + 1}/${allDiscovered.length}: skipped already queued/uploaded reel (${item.id})`,
          );
          continue;
        }

        setProgressText(
          `Downloading reel ${i + 1}/${allDiscovered.length} (${item.timestamp ? item.timestamp.slice(0, 10) : 'video'})...`,
        );

        const dlRes = await fetch('/api/instagram/graph-download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mediaUrl: item.mediaUrl }),
        });

        if (!dlRes.ok) {
          const errJson = await dlRes.json().catch(() => ({}));
          throw new Error(
            errJson.error || `Failed downloading reel ${item.id} (HTTP ${dlRes.status}).`,
          );
        }

        const mimeType = dlRes.headers.get('content-type') || 'video/mp4';
        const blob = await dlRes.blob();
        const filename = `ig_${item.id}.mp4`;
        const fileHash = await computeSha256Hex(blob);
        const dims = await probeVideoDimensions(blob);
        const tsMs = item.timestamp ? Date.parse(item.timestamp) : Date.now();
        const isoDate = new Date(Number.isNaN(tsMs) ? Date.now() : tsMs).toISOString();
        const isShort =
          item.mediaProductType === 'REELS' ||
          (dims.height > 0 && dims.width > 0 && dims.height >= dims.width);

        const parsedVideo: ParsedArchiveVideo = {
          sourceId,
          fileHash,
          originalFilename: filename,
          mimeType,
          fileSize: blob.size,
          durationSec: dims.durationSec,
          width: dims.width,
          height: dims.height,
          isShort,
          originalUploadDate: isoDate,
          originalTimestampMs: Number.isNaN(tsMs) ? Date.now() : tsMs,
          dateSource: item.timestamp ? 'instagram_json' : 'manual_fallback',
          metadataComplete: Boolean(item.timestamp),
          caption: item.caption || '',
          youtubeTitle: formatYouTubeTitle(
            item.caption || '',
            filename,
            isoDate,
            selectedProfile.username,
          ),
          youtubeDescription: formatYouTubeDescription(
            item.caption || '',
            selectedProfile.username,
            isoDate,
            filename,
            isShort,
          ),
          privacyStatus: defaultPrivacy,
          blob,
        };

        const res = await onImportParsedVideos(
          selectedProfile.id,
          [parsedVideo],
          [],
          `IG Graph API sync (${item.id})`,
        );
        totalAdded += res.added;
        totalSkipped += res.skippedDuplicates;
      }

      setResultSummary({
        added: totalAdded,
        skippedDuplicates: totalSkipped,
        missingMetadata: 0,
        warnings: stopFetchRef.current
          ? ['Sync paused early. Run again anytime — already downloaded/uploaded reels will be skipped automatically.']
          : [],
      });
    } catch (err: unknown) {
      setErrorText(
        err instanceof Error ? err.message : 'Instagram Graph API sync failed.',
      );
    } finally {
      setIsProcessing(false);
      setProgressText('');
    }
  };

  const handleGenerateTestClips = async () => {
    setErrorText(null);
    setResultSummary(null);
    setIsProcessing(true);
    try {
      let totalAdded = 0;
      let totalSkipped = 0;

      const sampleSpecs = [
        {
          matchUsername: 'ralphanimations',
          accent: '#F43F5E',
          dateIso: '2021-04-12T15:30:00.000Z',
          caption: 'Early frame-by-frame walk cycle animation test #animation #shorts',
          filename: 'ralph_walk_cycle_2021_04.webm',
        },
        {
          matchUsername: 'venomx.blox',
          accent: '#38BDF8',
          dateIso: '2021-05-03T18:10:00.000Z',
          caption: 'First obby speedrun showcase clip #blox #gaming #shorts',
          filename: 'venomx_obby_run_2021_05.webm',
        },
      ];

      for (const spec of sampleSpecs) {
        const targetProfile =
          profiles.find((p) => p.username.toLowerCase() === spec.matchUsername) ??
          selectedProfile;
        if (!targetProfile) continue;

        setProgressText(`Generating sample clip for @${targetProfile.username}...`);
        const clip = await generateSampleClipBlob(
          `@${targetProfile.username}`,
          spec.accent,
          spec.dateIso.slice(0, 10),
        );
        const fileHash = await computeSha256Hex(clip.blob);
        const parsed: ParsedArchiveVideo = {
          sourceId: `${targetProfile.username}:sample:${spec.filename}`,
          fileHash,
          originalFilename: spec.filename,
          mimeType: clip.mimeType,
          fileSize: clip.blob.size,
          durationSec: clip.durationSec,
          width: clip.width,
          height: clip.height,
          isShort: true,
          originalUploadDate: spec.dateIso,
          originalTimestampMs: Date.parse(spec.dateIso),
          dateSource: 'instagram_json',
          metadataComplete: true,
          caption: spec.caption,
          youtubeTitle: formatYouTubeTitle(
            spec.caption,
            spec.filename,
            spec.dateIso,
            targetProfile.username,
          ),
          youtubeDescription: formatYouTubeDescription(
            spec.caption,
            targetProfile.username,
            spec.dateIso,
            spec.filename,
            true,
          ),
          privacyStatus: defaultPrivacy,
          blob: clip.blob,
        };

        const res = await onImportParsedVideos(
          targetProfile.id,
          [parsed],
          [],
          `Sample test clip (${spec.filename})`,
        );
        totalAdded += res.added;
        totalSkipped += res.skippedDuplicates;
      }

      setResultSummary({
        added: totalAdded,
        skippedDuplicates: totalSkipped,
        missingMetadata: 0,
        warnings: [],
      });
    } catch (err: unknown) {
      setErrorText(
        err instanceof Error ? err.message : 'Failed to create sample test clips.',
      );
    } finally {
      setIsProcessing(false);
      setProgressText('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-2xl w-full bg-[#111827] border border-slate-800 rounded-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Import Instagram Archive
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Official data exports, extracted folders, or manual video uploads — zero scraping or passwords.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg cursor-pointer"
            aria-label="Close import modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-6 overflow-y-auto">
          {/* Profile selector */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-300">
              Target Instagram Profile
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {profiles.map((prof) => {
                const active = prof.id === selectedProfileId;
                return (
                  <button
                    key={prof.id}
                    type="button"
                    onClick={() => setSelectedProfileId(prof.id)}
                    className={`p-3.5 rounded-lg border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-800/90 border-rose-500/80 text-slate-50'
                        : 'bg-[#090D16] border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <p className="text-sm font-semibold">{prof.displayLabel}</p>
                    <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                      {prof.totalDiscovered} discovered · {prof.uploadedCount} uploaded
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Import mode segmented tabs */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('graph')}
              className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'graph'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Live IG API
            </button>
            <button
              type="button"
              onClick={() => setMode('manual')}
              className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'manual'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Manual File
            </button>
            <button
              type="button"
              onClick={() => setMode('folder')}
              className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'folder'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Folder &amp; JSON
            </button>
            <button
              type="button"
              onClick={() => setMode('zip')}
              className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'zip'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Bulk .ZIP (Optional)
            </button>
          </div>

          {/* Mode panels */}
          {mode === 'zip' && (
            <div className="border border-dashed border-slate-700 rounded-xl p-6 bg-[#090D16]/70 text-center space-y-4">
              <Archive className="w-8 h-8 text-rose-400 mx-auto" />
              <div className="space-y-1.5">
                <p className="text-sm font-medium text-slate-100">
                  Bulk Import All Reels at Once via Instagram Export (.zip)
                </p>
                <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                  Instagram packages <strong>all</strong> of your Reels and captions into one official JSON-format ZIP file — no 1-by-1 downloading required. Drop the ZIP here to extract and sort every video oldest-first automatically.
                </p>
              </div>
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                onChange={handleZipChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => zipInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileUp className="w-4 h-4" />
                <span>Choose .ZIP Archive</span>
              </button>
            </div>
          )}

          {mode === 'graph' && (
            <div className="border border-slate-800 rounded-xl p-5 bg-[#090D16]/70 space-y-4">
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-100">
                  Auto-Fetch All Reels via Official Instagram Graph API
                </p>
                <p className="text-xs text-slate-400 leading-relaxed">
                  For Instagram Creator/Business accounts: paste your Meta/Instagram User Access Token (kept in memory only). The app paginates through your entire account, skips any reels already queued or uploaded, and downloads the remaining reels 1-by-1 oldest-first.
                </p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Instagram Graph API Access Token
                </label>
                <input
                  type="password"
                  value={igGraphToken}
                  onChange={(e) => setIgGraphToken(e.target.value)}
                  placeholder="IGQWRP... or EAAB..."
                  className="w-full px-3 py-2 bg-[#111827] border border-slate-700 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={isProcessing || !igGraphToken.trim()}
                  onClick={handleGraphAutoFetch}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CloudDownload className="w-4 h-4" />
                  <span>Fetch &amp; Download All Reels</span>
                </button>
                {isProcessing && (
                  <button
                    type="button"
                    onClick={() => {
                      stopFetchRef.current = true;
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 text-rose-400" />
                    <span>Stop After Current</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {mode === 'folder' && (
            <div className="border border-dashed border-slate-700 rounded-xl p-6 bg-[#090D16]/70 text-center space-y-4">
              <FolderOpen className="w-8 h-8 text-sky-400 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-100">
                  Import an extracted archive folder or loose video + JSON files
                </p>
                <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                  Select the unzipped folder or choose multiple <code className="text-slate-300">.mp4</code> and <code className="text-slate-300">.json</code> files together. Videos missing JSON metadata will be flagged clearly.
                </p>
              </div>
              <input
                ref={folderInputRef}
                type="file"
                multiple
                webkitdirectory=""
                onChange={(e) => handleFilesOrFolder(e.target.files, false)}
                className="hidden"
              />
              <input
                ref={looseFilesInputRef}
                type="file"
                multiple
                accept="video/*,.json"
                onChange={(e) => handleFilesOrFolder(e.target.files, false)}
                className="hidden"
              />
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4 text-sky-400" />
                  <span>Select Extracted Folder</span>
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => looseFilesInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>Select Videos + JSON Files</span>
                </button>
              </div>
            </div>
          )}

          {mode === 'manual' && (
            <div className="space-y-4 border border-slate-800 rounded-xl p-5 bg-[#090D16]/70">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Original Instagram Post Date
                  </label>
                  <input
                    type="datetime-local"
                    value={manualDate}
                    onChange={(e) => setManualDate(e.target.value)}
                    className="w-full px-3 py-2 bg-[#111827] border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-rose-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-300">
                    Original Caption (optional)
                  </label>
                  <input
                    type="text"
                    value={manualCaption}
                    onChange={(e) => setManualCaption(e.target.value)}
                    placeholder="Caption from your Instagram post"
                    className="w-full px-3 py-2 bg-[#111827] border border-slate-700 rounded-lg text-sm text-slate-100 focus:outline-none focus:border-rose-500"
                  />
                </div>
              </div>
              <input
                ref={manualFilesInputRef}
                type="file"
                multiple
                accept="video/*"
                onChange={(e) => handleFilesOrFolder(e.target.files, true)}
                className="hidden"
              />
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => manualFilesInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>Upload Video File(s)</span>
              </button>
            </div>
          )}

          {/* Processing progress */}
          {isProcessing && (
            <div className="p-4 rounded-lg bg-slate-900 border border-slate-800 flex items-center gap-3">
              <div className="w-4 h-4 border-2 border-rose-500 border-t-transparent rounded-full animate-spin shrink-0" />
              <p className="text-xs text-slate-200">{progressText || 'Processing archive...'}</p>
            </div>
          )}

          {/* Error alert */}
          {errorText && (
            <div className="p-4 rounded-lg bg-rose-950/50 border border-rose-800/70 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <p className="text-xs text-rose-200 leading-relaxed">{errorText}</p>
            </div>
          )}

          {/* Result summary */}
          {resultSummary && (
            <div className="p-4 rounded-lg bg-emerald-950/35 border border-emerald-800/60 space-y-2">
              <div className="flex items-center gap-2 text-emerald-300 text-sm font-medium">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Import Complete</span>
              </div>
              <p className="text-xs text-slate-200 tabular-nums">
                {resultSummary.added} new video{resultSummary.added === 1 ? '' : 's'} queued ·{' '}
                {resultSummary.skippedDuplicates} duplicate{resultSummary.skippedDuplicates === 1 ? '' : 's'} skipped ·{' '}
                {resultSummary.missingMetadata} missing metadata
              </p>
              {resultSummary.warnings.map((w, idx) => (
                <p key={idx} className="text-xs text-amber-300 leading-relaxed">
                  Note: {w}
                </p>
              ))}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0 bg-[#0D1320]">
          <button
            type="button"
            disabled={isProcessing}
            onClick={handleGenerateTestClips}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>Create 2 Sample Test Clips (1 per profile)</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
