import React from 'react';
import { X } from 'lucide-react';
import { clearAppNotice, useAppNotice } from '../lib/toastStore';

/**
 * Isolated floating toast banner backed by useSyncExternalStore.
 * Showing or auto-dismissing a toast re-renders ONLY this leaf component (0 App/View renders).
 */
export const ToastBanner: React.FC = React.memo(() => {
  const notice = useAppNotice();
  if (!notice) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="yb-modal-enter yb-frost-dark fixed top-16 md:top-20 left-4 right-4 md:left-1/2 md:right-auto md:-translate-x-1/2 md:min-w-[280px] md:max-w-lg z-50 pl-3.5 pr-2.5 py-2.5 rounded-full text-on-lacquer text-xs flex items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span
          aria-hidden="true"
          className="yb-live-dot shrink-0 bg-gold-soft text-gold-soft"
        />
        <span className="font-serif-sc tracking-[0.02em] truncate">{notice}</span>
      </div>
      <button
        type="button"
        onClick={clearAppNotice}
        aria-label="关闭提示"
        className="craft-press w-6 h-6 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-gold-soft/25 text-gold-soft flex items-center justify-center shrink-0 transition"
      >
        <X className="w-3 h-3" strokeWidth={2} />
      </button>
    </div>
  );
});
