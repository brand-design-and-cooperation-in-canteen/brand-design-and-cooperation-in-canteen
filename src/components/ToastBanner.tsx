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
      className="yb-modal-enter fixed top-16 md:top-20 left-4 right-4 md:left-1/2 md:right-auto md:-translate-x-1/2 md:min-w-[260px] md:max-w-md z-50 px-4 py-2.5 rounded-full bg-[#1A1715]/95 text-[#F7F3EB] text-xs flex items-center justify-between gap-3 shadow-lg border border-[#C9A86A]/30"
    >
      <span className="font-serif-sc truncate">{notice}</span>
      <button
        type="button"
        onClick={clearAppNotice}
        aria-label="关闭提示"
        className="text-[#C9A86A] shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
});
