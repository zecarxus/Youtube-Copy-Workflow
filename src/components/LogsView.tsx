import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import type { TransferLog, TransferSession } from '../types/archive';

interface LogsViewProps {
  sessions: TransferSession[];
  logs: TransferLog[];
}

export const LogsView: React.FC<LogsViewProps> = ({ sessions, logs }) => {
  const [levelFilter, setLevelFilter] = useState<'all' | 'success' | 'error' | 'warning'>('all');

  const filteredLogs = useMemo(() => {
    if (levelFilter === 'all') return logs;
    return logs.filter((l) => l.level === levelFilter);
  }, [logs, levelFilter]);

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-slate-50">
          Upload History &amp; Logs
        </h1>
        <p className="text-sm text-slate-400">
          Persistent record of every transfer session, YouTube confirmation, and retry event.
        </p>
      </div>

      {/* Session History */}
      <section className="bg-[#0E1420] border border-slate-800/80 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">Transfer Sessions</h2>
          <span className="text-xs text-slate-400 tabular-nums">{sessions.length} recorded</span>
        </div>

        {sessions.length === 0 ? (
          <p className="p-6 text-xs text-slate-400">
            No transfer sessions have been run yet. Tap Upload Now on Overview to start your first upload.
          </p>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-800/80">
              {sessions.map((s) => (
                <div key={s.id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`font-semibold capitalize ${
                        s.status === 'completed'
                          ? 'text-emerald-400'
                          : s.status === 'partial'
                            ? 'text-amber-400'
                            : s.status === 'failed'
                              ? 'text-rose-400'
                              : 'text-slate-300'
                      }`}
                    >
                      {s.status}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {new Date(s.createdAtMs).toLocaleString()}
                    </span>
                  </div>
                  <p className="font-mono text-slate-200 tabular-nums">
                    {s.successCount} ok / {s.failureCount} failed
                  </p>
                  <p className="text-slate-400 break-words leading-relaxed">
                    {s.resultsSummary}
                  </p>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 bg-[#0B111C]">
                    <th className="py-2.5 px-4">Date &amp; Time</th>
                    <th className="py-2.5 px-4">Outcome</th>
                    <th className="py-2.5 px-4">Succeeded / Failed</th>
                    <th className="py-2.5 px-4">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {sessions.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-800/30">
                      <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap tabular-nums">
                        {new Date(s.createdAtMs).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-medium capitalize">
                        <span
                          className={
                            s.status === 'completed'
                              ? 'text-emerald-400'
                              : s.status === 'partial'
                                ? 'text-amber-400'
                                : s.status === 'failed'
                                  ? 'text-rose-400'
                                  : 'text-slate-300'
                          }
                        >
                          {s.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-200 whitespace-nowrap tabular-nums">
                        {s.successCount} ok / {s.failureCount} failed
                      </td>
                      <td className="py-3 px-4 text-slate-300">{s.resultsSummary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Event & Error Logs */}
      <section className="bg-[#0E1420] border border-slate-800/80 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-100">Event &amp; Error Log</h2>

          <div className="flex items-center gap-1 p-1 bg-[#080C14] border border-slate-800 rounded-xl overflow-x-auto max-w-full">
            {(['all', 'success', 'warning', 'error'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevelFilter(lvl)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors whitespace-nowrap cursor-pointer ${
                  levelFilter === lvl
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <p className="p-6 text-xs text-slate-400">No log entries match this filter.</p>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {filteredLogs.map((log) => (
              <div
                key={log.id}
                className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4 text-xs"
              >
                <div className="flex items-start gap-3 min-w-0">
                  {log.level === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : log.level === 'error' ? (
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  ) : log.level === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  )}

                  <div className="min-w-0 space-y-0.5">
                    <p className="text-slate-100 font-medium break-words">
                      {log.profileUsername ? `@${log.profileUsername} · ` : ''}
                      {log.message}
                    </p>
                    {log.details && (
                      <p className="text-slate-400 break-words leading-relaxed">{log.details}</p>
                    )}
                  </div>
                </div>

                <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap shrink-0 tabular-nums pl-7 sm:pl-0">
                  {new Date(log.createdAtMs).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
