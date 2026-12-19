import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Edit2,
  FolderInput,
  HardDrive,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { ArchivedVideo, InstagramProfile } from '../types/archive';

interface ArchivesViewProps {
  profiles: InstagramProfile[];
  videos: ArchivedVideo[];
  localMediaStats: { count: number; totalBytes: number };
  onAddProfile: (username: string) => Promise<void>;
  onRenameProfile: (profileId: string, newUsername: string) => Promise<void>;
  onDeleteProfile: (profile: InstagramProfile) => Promise<void>;
  onOpenImport: (profileId: string) => void;
}

export const ArchivesView: React.FC<ArchivesViewProps> = ({
  profiles,
  videos,
  localMediaStats,
  onAddProfile,
  onRenameProfile,
  onDeleteProfile,
  onOpenImport,
}) => {
  const [newUsername, setNewUsername] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftUsername, setDraftUsername] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newUsername.replace(/^@+/, '').trim();
    if (!clean) return;
    setIsAdding(true);
    setErrorMsg(null);
    try {
      await onAddProfile(clean);
      setNewUsername('');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add Instagram profile.');
    } finally {
      setIsAdding(false);
    }
  };

  const startEdit = (profile: InstagramProfile) => {
    setEditingId(profile.id);
    setDraftUsername(profile.username);
    setErrorMsg(null);
  };

  const commitEdit = async (profileId: string) => {
    if (!draftUsername.trim()) return;
    setSavingId(profileId);
    setErrorMsg(null);
    try {
      await onRenameProfile(profileId, draftUsername);
      setEditingId(null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update username.');
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = async (profile: InstagramProfile) => {
    setSavingId(profile.id);
    setErrorMsg(null);
    try {
      await onDeleteProfile(profile);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to remove profile.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-50">
            Instagram Archive Sources ({profiles.length})
          </h1>
          <p className="text-sm text-slate-400">
            Add as many Instagram channels as you want, fix typos in usernames, or import archives.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
          <HardDrive className="w-4 h-4 text-slate-500 shrink-0" />
          <span>
            Browser media cache: {localMediaStats.count} file{localMediaStats.count === 1 ? '' : 's'} ({(localMediaStats.totalBytes / (1024 * 1024)).toFixed(1)} MB)
          </span>
        </div>
      </div>

      {/* Add new Instagram username */}
      <form
        onSubmit={handleAdd}
        className="bg-[#0E1420] border border-slate-800/80 rounded-2xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
      >
        <input
          type="text"
          value={newUsername}
          onChange={(e) => setNewUsername(e.target.value)}
          placeholder="Add another Instagram username (e.g. @my_new_channel)"
          className="flex-1 min-h-[42px] px-3.5 py-2 bg-[#080C14] border border-slate-700 rounded-xl text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
        />
        <button
          type="submit"
          disabled={isAdding || !newUsername.trim()}
          className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{isAdding ? 'Adding...' : 'Add Instagram Channel'}</span>
        </button>
      </form>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-950/50 border border-rose-800/70 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {profiles.map((profile) => {
          const pVideos = videos.filter(
            (v) => v.profileId === profile.id && v.status !== 'skipped_duplicate',
          );
          const missingMeta = pVideos.filter((v) => !v.metadataComplete).length;
          const oldest = pVideos[0];
          const newest = pVideos[pVideos.length - 1];
          const isEditing = editingId === profile.id;
          const hasUploaded = pVideos.some((v) => v.status === 'uploaded');

          return (
            <div
              key={profile.id}
              className="bg-[#0E1420] border border-slate-800/80 rounded-2xl p-6 space-y-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  {isEditing ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={draftUsername}
                        onChange={(e) => setDraftUsername(e.target.value)}
                        className="px-2.5 py-1 bg-[#090D16] border border-slate-700 rounded text-sm text-slate-100 focus:outline-none focus:border-rose-500"
                        placeholder="instagram_username"
                      />
                      <button
                        type="button"
                        disabled={savingId === profile.id}
                        onClick={() => commitEdit(profile.id)}
                        className="p-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded cursor-pointer"
                        aria-label="Save username"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded cursor-pointer"
                        aria-label="Cancel rename"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg font-bold text-slate-100">
                        {profile.displayLabel}
                      </h2>
                      <button
                        type="button"
                        onClick={() => startEdit(profile)}
                        className="p-1 text-slate-500 hover:text-slate-200 cursor-pointer"
                        aria-label={`Edit ${profile.displayLabel} username`}
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      {!hasUploaded && profiles.length > 1 && (
                        <button
                          type="button"
                          disabled={savingId === profile.id}
                          onClick={() => handleDelete(profile)}
                          className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                          aria-label={`Delete ${profile.displayLabel}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-slate-400">
                    {profile.lastImportSummary || 'No imports recorded yet'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenImport(profile.id)}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  <span>Import / Sync</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3 border-y border-slate-800/80 text-xs tabular-nums">
                <div>
                  <p className="text-slate-400">Discovered</p>
                  <p className="text-base font-semibold text-slate-100 mt-0.5">{pVideos.length}</p>
                </div>
                <div>
                  <p className="text-slate-400">Uploaded</p>
                  <p className="text-base font-semibold text-emerald-400 mt-0.5">
                    {pVideos.filter((v) => v.status === 'uploaded').length}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400">Missing Meta</p>
                  <p className={`text-base font-semibold mt-0.5 ${missingMeta > 0 ? 'text-amber-400' : 'text-slate-300'}`}>
                    {missingMeta}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400">Status</p>
                  <p className="text-base font-semibold text-slate-200 mt-0.5 capitalize">
                    {profile.archiveStatus}
                  </p>
                </div>
              </div>

              <div className="text-xs text-slate-400 space-y-1 tabular-nums">
                <p>
                  Chronological span:{' '}
                  {oldest && newest
                    ? `${oldest.originalUploadDate.slice(0, 10)} -> ${newest.originalUploadDate.slice(0, 10)}`
                    : 'Awaiting archive import'}
                </p>
                {missingMeta > 0 && (
                  <p className="text-amber-300">
                    {missingMeta} video(s) lacked Instagram JSON metadata and used filename/file dates. You can refine their dates and captions in the Queue tab.
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

    </div>
  );
};
