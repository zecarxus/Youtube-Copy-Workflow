import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Globe, Lock, X } from 'lucide-react';
import type { ArchivedVideo } from '../types/archive';

interface FirstUploadConfirmModalProps {
  videosToUpload: ArchivedVideo[];
  channelTitle: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export const FirstUploadConfirmModal: React.FC<FirstUploadConfirmModalProps> = ({
  videosToUpload,
  channelTitle,
  onConfirm,
  onCancel,
}) => {
  const [ownershipConfirmed, setOwnershipConfirmed] = useState(false);

  const hasPublicVideos = videosToUpload.some((v) => v.privacyStatus === 'public');

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-xl w-full bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-slate-100">
            Confirm Your First Archive Transfer
          </h2>
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 text-slate-400 hover:text-slate-200 rounded-lg cursor-pointer"
            aria-label="Close confirmation dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <p className="text-sm text-slate-300 leading-relaxed">
            You are about to upload {videosToUpload.length} archived video{videosToUpload.length === 1 ? '' : 's'} to{' '}
            <span className="text-slate-100 font-medium">{channelTitle}</span>.
            Once confirmed, subsequent daily sessions will run directly when you click CONTINUE TRANSFER.
          </p>

          {hasPublicVideos ? (
            <div className="p-4 rounded-lg bg-amber-950/40 border border-amber-700/60 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-100 space-y-1 leading-relaxed">
                <p className="font-semibold">Public Visibility Notice</p>
                <p>
                  One or more videos in this batch are set to <strong>Public</strong> and will be immediately visible on your YouTube channel upon upload completion.
                </p>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-lg bg-slate-900/90 border border-slate-800 flex items-start gap-3">
              <Lock className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-xs text-slate-300 leading-relaxed">
                All videos in this batch are currently set to{' '}
                <strong className="text-slate-100">Private or Unlisted</strong>, so they will not appear publicly until you choose to publish them.
              </p>
            </div>
          )}

          <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg">
            {videosToUpload.map((v) => (
              <div key={v.id} className="p-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100 truncate">
                    {v.youtubeTitle}
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    @{v.profileUsername} · {v.originalUploadDate.slice(0, 10)} · {v.originalFilename}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-medium shrink-0">
                  {v.privacyStatus === 'public' ? (
                    <span className="inline-flex items-center gap-1 text-amber-400">
                      <Globe className="w-3.5 h-3.5" />
                      Public
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-slate-300 capitalize">
                      <Lock className="w-3.5 h-3.5 text-slate-400" />
                      {v.privacyStatus}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>

          <label className="flex items-start gap-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={ownershipConfirmed}
              onChange={(e) => setOwnershipConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-rose-600 focus:ring-rose-500"
            />
            <span className="text-xs text-slate-300 leading-relaxed">
              I confirm that I own these Instagram archive videos (or hold full rights to publish them) and have verified the privacy settings above.
            </span>
          </label>
        </div>

        <div className="px-6 py-4 border-t border-slate-800 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-sm font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!ownershipConfirmed}
            onClick={onConfirm}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Confirm &amp; Start Transfer</span>
          </button>
        </div>
      </div>
    </div>
  );
};
