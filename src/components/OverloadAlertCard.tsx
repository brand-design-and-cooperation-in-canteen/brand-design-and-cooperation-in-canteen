import React, { useMemo, useRef, useSyncExternalStore } from 'react';
import { BellOff, ChevronRight, Clock, Volume2 } from 'lucide-react';
import {
  computeOverloadAlertCountdown,
  DEFAULT_OVERLOAD_THRESHOLD_PCT,
  formatClockTimeHHMM,
  formatCountdownSeconds,
  type StoreHeatmapRow,
} from '../lib/adminLogic';
import type { AdminDish, AdminOrder, StoreId } from '../types/admin';

// Single shared 1s visibility-aware clock across all OverloadAlertCard instances
let sharedNowMs = Date.now();
let sharedTimer: number | null = null;
const clockListeners = new Set<() => void>();

function notifyClock() {
  if (typeof document !== 'undefined' && document.hidden) return;
  sharedNowMs = Date.now();
  clockListeners.forEach((cb) => cb());
}

function subscribeSharedClock(cb: () => void) {
  clockListeners.add(cb);
  if (sharedTimer === null && typeof window !== 'undefined') {
    sharedTimer = window.setInterval(notifyClock, 1000);
    document.addEventListener('visibilitychange', notifyClock);
  }
  return () => {
    clockListeners.delete(cb);
    if (clockListeners.size === 0 && sharedTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(sharedTimer);
      sharedTimer = null;
      document.removeEventListener('visibilitychange', notifyClock);
    }
  };
}

function getSharedNowMs() {
  return sharedNowMs;
}

interface OverloadAlertCardProps {
  row: StoreHeatmapRow;
  todayOrders: AdminOrder[];
  dishes: AdminDish[];
  latchedAtMs?: number;
  overloadThresholdPct?: number;
  serverOffsetMs: number;
  isShaking: boolean;
  onInspect: (storeId: StoreId, shortName: string) => void;
  onSnooze: (storeId: StoreId, shortName: string) => void;
}

export const OverloadAlertCard: React.FC<OverloadAlertCardProps> = React.memo(({
  row,
  todayOrders,
  dishes,
  latchedAtMs,
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
  serverOffsetMs,
  isShaking,
  onInspect,
  onSnooze,
}) => {
  const tickMs = useSyncExternalStore(subscribeSharedClock, getSharedNowMs, getSharedNowMs);
  const nowMs = tickMs + serverOffsetMs;
  const workloadSignature = `${row.activeCount}:${row.activePortionCount}:${row.kitchenCapacity}:${row.rawLoadPct}:${overloadThresholdPct}`;
  const prevSignatureRef = useRef<string | null>(null);
  const anchorMsRef = useRef<number>(latchedAtMs ?? Date.now() + serverOffsetMs);

  // Refresh anchor timestamp when kitchen workload or capacity changes mid-alert
  if (prevSignatureRef.current === null) {
    prevSignatureRef.current = workloadSignature;
    if (typeof latchedAtMs === 'number') {
      anchorMsRef.current = latchedAtMs;
    }
  } else if (prevSignatureRef.current !== workloadSignature) {
    prevSignatureRef.current = workloadSignature;
    anchorMsRef.current = Date.now() + serverOffsetMs;
  }

  const anchorMs = anchorMsRef.current;

  // Expensive order-scan runs ONLY when orders/dishes/workload change, never on every 1-second tick
  const baseCountdown = useMemo(
    () =>
      computeOverloadAlertCountdown(row, todayOrders, {
        nowMs: anchorMs,
        anchorMs,
        dishes,
        normalThresholdPct: Math.max(50, overloadThresholdPct - 10),
      }),
    [row, todayOrders, anchorMs, dishes, overloadThresholdPct],
  );

  // O(1) per-second countdown arithmetic
  const countdown = useMemo(() => {
    const elapsedSec = Math.max(0, Math.floor((nowMs - anchorMs) / 1000));
    const remainingProcessingSeconds = Math.max(
      0,
      baseCountdown.remainingProcessingSeconds - elapsedSec,
    );
    const recoveryCountdownSeconds = Math.max(
      0,
      baseCountdown.recoveryCountdownSeconds - elapsedSec,
    );
    const estimatedNormalAtMs =
      recoveryCountdownSeconds > 0 ? baseCountdown.estimatedNormalAtMs : nowMs;
    return {
      ...baseCountdown,
      remainingProcessingSeconds,
      remainingFormatted: formatCountdownSeconds(remainingProcessingSeconds),
      recoveryCountdownSeconds,
      recoveryFormatted: formatCountdownSeconds(recoveryCountdownSeconds),
      estimatedNormalAtMs,
      estimatedNormalTimeLabel: formatClockTimeHHMM(estimatedNormalAtMs),
    };
  }, [baseCountdown, nowMs, anchorMs]);

  return (
    <div
      role="alert"
      data-testid={`alert-card-${row.storeId}`}
      data-shaking={isShaking ? 'true' : undefined}
      className={`yb-card-lacquer relative flex items-stretch justify-between gap-2 rounded-[12px] overflow-hidden border-gold-soft/25 ${
        isShaking ? 'yb-alert-shake ring-2 ring-vermilion/80' : ''
      }`}
    >
      {/* Left Vermilion Telemetry Rail */}
      <span
        aria-hidden="true"
        className="w-[3px] shrink-0 bg-gradient-to-b from-[#DF5B4E] via-vermilion to-[#8C1F16]"
      />

      <button
        type="button"
        onClick={() => onInspect(row.storeId, row.shortName)}
        aria-label={`查看 ${row.shortName} 当前超时订单`}
        className="flex-1 min-w-0 px-3 py-2.5 text-left hover:bg-white/[0.04] transition cursor-pointer"
      >
        <div className="flex items-center gap-1.5 text-xs font-serif-sc font-bold text-on-lacquer">
          <span
            aria-hidden="true"
            className="yb-live-dot shrink-0 bg-[#E05244] text-[#E05244]"
          />
          <Volume2 className="w-3.5 h-3.5 text-gold-soft shrink-0" strokeWidth={2} />
          <span className="truncate tracking-[0.02em]">{row.shortName}</span>
          <span className="px-1.5 py-0.5 rounded-full bg-vermilion text-on-lacquer text-[10px] font-mono-num tabular-nums shrink-0 shadow-xs">
            {row.rawLoadPct}%
          </span>
          <span className="ml-auto inline-flex items-center gap-0.5 text-[10px] font-normal text-gold-soft shrink-0">
            看超时单
            <ChevronRight className="w-3 h-3" />
          </span>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#CFC3B2]">
          <span className="truncate font-mono-num tabular-nums">
            在厨 {row.activeCount} 单（{row.activePortionCount} 份）
          </span>
          <span className="text-gold-soft/50">·</span>
          <span className="inline-flex items-center gap-1">
            <span>剩余处理</span>
            <span
              data-testid={`alert-remaining-time-${row.storeId}`}
              className="font-mono-num font-bold text-gold-foil tabular-nums"
            >
              {countdown.remainingFormatted}
            </span>
          </span>
        </div>

        <div
          data-testid={`alert-recovery-countdown-${row.storeId}`}
          className="mt-2 px-2.5 py-1.5 rounded-[8px] bg-white/[0.055] border border-gold-soft/25 flex flex-wrap items-center justify-between gap-1.5 text-[11px]"
        >
          <span className="inline-flex items-center gap-1 text-[#CFC3B2] font-serif-sc">
            <Clock className="w-3 h-3 text-gold-soft shrink-0" />
            预计恢复正常时间
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono-num tabular-nums">
            <span
              data-testid={`alert-recovery-timer-${row.storeId}`}
              className="font-bold text-[#F59B92] tabular-nums"
            >
              {countdown.recoveryFormatted}
            </span>
            <span className="text-[10px] text-on-lacquer-faint">
              (约 {countdown.estimatedNormalTimeLabel})
            </span>
          </span>
        </div>
      </button>

      <div className="flex items-center pr-3 pl-1 shrink-0">
        <button
          type="button"
          onClick={() => onSnooze(row.storeId, row.shortName)}
          aria-label={`暂时忽略 ${row.shortName}（静音 15 分钟）`}
          className="craft-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white/[0.07] hover:bg-vermilion border border-gold-soft/25 hover:border-vermilion text-gold-foil hover:text-on-lacquer text-[11px] font-serif-sc font-bold transition whitespace-nowrap"
        >
          <BellOff className="w-3 h-3" />
          暂时忽略
        </button>
      </div>
    </div>
  );
});
