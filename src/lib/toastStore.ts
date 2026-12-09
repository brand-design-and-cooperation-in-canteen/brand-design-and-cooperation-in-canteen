import { useSyncExternalStore } from 'react';

type Listener = () => void;

let currentNotice = '';
let clearTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function showAppNotice(message: string, durationMs = 2600): void {
  if (clearTimer !== null) {
    clearTimeout(clearTimer);
    clearTimer = null;
  }
  currentNotice = message;
  emit();
  if (message && durationMs > 0) {
    clearTimer = setTimeout(() => {
      clearTimer = null;
      if (currentNotice) {
        currentNotice = '';
        emit();
      }
    }, durationMs);
  }
}

export function clearAppNotice(): void {
  if (clearTimer !== null) {
    clearTimeout(clearTimer);
    clearTimer = null;
  }
  if (!currentNotice) return;
  currentNotice = '';
  emit();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): string {
  return currentNotice;
}

export function useAppNotice(): string {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
