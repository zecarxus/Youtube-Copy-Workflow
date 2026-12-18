import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-100 bg-rose-600/90 hover:bg-rose-500 border border-rose-500/60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        title="Install ChronicleVault as an app"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">{isIOS ? 'Install on iOS' : 'Install App'}</span>
        <span className="sm:hidden">App</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#111827] border border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-600/20 border border-rose-500/30 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4 text-rose-400" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-100">
                    {isIOS ? 'Install on iPhone / iPad' : 'Install ChronicleVault App'}
                  </h3>
                  <p className="text-xs text-slate-400">Add to Home Screen or Desktop</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-200 rounded-lg cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2.5 text-xs text-slate-300 leading-relaxed list-decimal list-inside">
                <li>
                  Open this site directly in <strong className="text-slate-100">Safari</strong> (outside any embedded preview).
                </li>
                <li>
                  Tap the <strong className="text-slate-100">Share</strong> button in Safari&apos;s toolbar.
                </li>
                <li>
                  Scroll down and tap <strong className="text-slate-100">Add to Home Screen</strong>.
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-xs text-slate-300 leading-relaxed list-decimal list-inside">
                <li>
                  Open your deployed app URL directly in <strong className="text-slate-100">Chrome</strong> or <strong className="text-slate-100">Edge</strong> (outside embedded preview frames).
                </li>
                <li>
                  Tap the <strong className="text-slate-100">Install App</strong> button here or open the browser menu (<strong className="text-slate-100">⋮</strong>) and choose <strong className="text-slate-100">Install app</strong> / <strong className="text-slate-100">Add to Home screen</strong>.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100 transition-colors cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
