import { useCallback, useSyncExternalStore } from 'react';

/**
 * Minimal 15s SCADA alarm-clock store.
 *
 * Previously App.tsx held an `alertClockTick` state bumped by a 15s
 * setInterval, which re-rendered the entire App tree every tick even when
 * the voice-alert snooze queue was empty. This store keeps the tick
 * external: subscribers are notified every 15s, but `useScadaClockTick`
 * only returns a changing snapshot while the clock is `active`
 * (voice alerts on + snooze queue non-empty). While inactive the snapshot
 * is the constant 0, so useSyncExternalStore bails out with no re-render.
 */

export const SCADA_CLOCK_INTERVAL_MS = 15_000;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let tick = 0;

function notify(): void {
  tick += 1;
  for (const listener of listeners) {
    listener();
  }
}

/** Manually bump the clock (expiry timer / visibilitychange in App). */
export function bumpScadaClock(): void {
  notify();
}

export function getScadaClockTick(): number {
  return tick;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null && typeof setInterval !== 'undefined') {
    timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      notify();
    }, SCADA_CLOCK_INTERVAL_MS);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

function getServerSnapshot(): number {
  return 0;
}

/**
 * Returns a tick that changes every 15s while `active` is true, and the
 * constant 0 while inactive (so React never re-renders on ticks then).
 */
export function useScadaClockTick(active: boolean): number {
  const getSnapshot = useCallback(() => (active ? tick : 0), [active]);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
