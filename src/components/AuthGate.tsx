import React from 'react';
import { ArrowRight, CheckCircle2, Clock, ShieldCheck } from 'lucide-react';

interface AuthGateProps {
  isChecking: boolean;
  isSigningIn: boolean;
  notice: string | null;
  onSignIn: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  isChecking,
  isSigningIn,
  notice,
  onSignIn,
}) => {
  if (isChecking) {
    return (
      <div className="min-h-screen bg-[#090D16] flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-4">
          <div className="h-6 w-40 bg-slate-800/80 rounded animate-pulse" />
          <div className="h-44 w-full bg-[#111827] border border-slate-800 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex flex-col justify-between">
      <header className="w-full max-w-6xl mx-auto px-6 py-6 flex items-center justify-between gap-8 border-b border-slate-800/80">
        <span className="text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          ChronicleVault
        </span>
        <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
          Instagram-to-YouTube Archive Migration
        </span>
      </header>

      <main className="w-full max-w-5xl mx-auto px-6 py-16 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <div className="lg:col-span-7 space-y-6">
          <p className="text-sm font-medium text-rose-400 tracking-wide">
            Chronological Archive Transfer
          </p>
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-slate-50 leading-tight [text-wrap:balance]">
            Move your Instagram video archives to YouTube, one day at a time.
          </h1>
          <p className="text-base text-slate-300 leading-relaxed max-w-xl">
            Built for gradual, duplicate-free migration of your{' '}
            <span className="text-slate-100 font-medium">@ralphanimations</span> and{' '}
            <span className="text-slate-100 font-medium">@venomx.blox</span> video archives.
            Sign in with your Google account to save your chronological queue in the cloud and connect your destination YouTube channel.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-4 border-t border-slate-800/80">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-slate-200 text-sm font-medium">
                <Clock className="w-4 h-4 text-rose-400 shrink-0" />
                <span>Oldest First</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Transfers 1 video per profile per session in strict chronological order.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-slate-200 text-sm font-medium">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Official OAuth</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Never asks for your Google or Instagram password. Uses official YouTube APIs.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-slate-200 text-sm font-medium">
                <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Resumable Progress</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Saves every uploaded video ID, SHA-256 hash, and failed retry across sessions.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-8 space-y-6">
            <div className="space-y-2">
              <h2 className="text-xl font-semibold text-slate-100">
                Sign in to your archive workspace
              </h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                Sign in with Google to restore your saved queues and grant permission to view and upload videos to your YouTube channel.
              </p>
            </div>

            {notice && (
              <div className="p-3.5 rounded-lg bg-rose-950/50 border border-rose-800/60 text-xs text-rose-200 leading-relaxed">
                {notice}
              </div>
            )}

            <div className="space-y-3">
              <button
                type="button"
                onClick={onSignIn}
                disabled={isSigningIn}
                className="gsi-material-button w-full justify-center"
              >
                <div className="gsi-material-button-content-wrapper">
                  <div className="gsi-material-button-icon">
                    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" style={{ display: 'block' }}>
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </div>
                  <span>{isSigningIn ? 'Connecting to Google...' : 'Sign in with Google'}</span>
                </div>
              </button>

              <p className="text-xs text-slate-400 flex items-center gap-1.5">
                <ArrowRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>You can switch or connect your separate YouTube channel inside the dashboard.</span>
              </p>
            </div>
          </div>
        </div>
      </main>

      <footer className="w-full max-w-6xl mx-auto px-6 py-5 border-t border-slate-800/80 text-xs text-slate-500 flex items-center justify-between gap-4">
        <span>ChronicleVault Archive Transfer</span>
        <span>Official YouTube Data API v3 · Persistent Cloud Queue</span>
      </footer>
    </div>
  );
};
