import React, {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Check,
  ChefHat,
  ChevronRight,
  Clock,
  LayoutDashboard,
  MapPin,
  Megaphone,
  RotateCcw,
  Store,
  Users,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  applyDeltaToIncrementalAnalytics,
  applyOptimisticOrderAdvance,
  applySnapshotDeltaPatch,
  buildVoiceAlertMessage,
  buildVoicePreviewText,
  clampOverloadThresholdPct,
  computeStoreHeatmap,
  createIncrementalAnalyticsState,
  createInitialVoiceAlertState,
  DEFAULT_OVERLOAD_THRESHOLD_PCT,
  DEFAULT_VOICE_PRESET_ID,
  evaluateVoiceAlertCycle,
  getActiveSnoozeQueue,
  getEmergencyCenterRows,
  isValidVoicePresetId,
  projectIncrementalDishSalesTrends,
  projectIncrementalOrderStatusDistribution,
  projectIncrementalOverdueOrders,
  projectIncrementalOverviewMetrics,
  projectIncrementalStoreEfficiencyInsights,
  projectIncrementalStoreHeatmap,
  projectIncrementalStoreSummaries,
  resolveSpeechSynthesisConfig,
  shouldRefetchForSseRevision,
  snoozeStoreAlert,
  STORE_SNOOZE_DURATION_MS,
  unsnoozeStoreAlert,
} from './lib/adminLogic';
import type {
  ActiveSnoozeItem,
  IncrementalAnalyticsState,
  SpeechVoiceDescriptor,
  VoiceAlertState,
  VoicePresetId,
} from './lib/adminLogic';
import { adminApi } from './lib/api';
import { bumpScadaClock, useScadaClockTick } from './lib/scadaClockStore';
import { IS_STATIC_DEMO, resolveAssetUrl } from './lib/assetUrl';
import { showAppNotice } from './lib/toastStore';
import { OverviewView } from './components/OverviewView';
import { ToastBanner } from './components/ToastBanner';
import type {
  AdminDish,
  AdminOrder,
  AdminSnapshot,
  BrandThemeSpec,
  MemberDirectorySummary,
  OrderStatus,
  OverviewPrecomputedBundle,
  RestockOrderRecord,
  SaltPlanId,
  SnapshotDeltaPatch,
  SseSnapshotEvent,
  StaffDispatchRecord,
  StoreId,
  ThinAdminBootstrap,
} from './types/admin';

const loadOrdersView = () =>
  import('./components/OrdersView').then((m) => ({ default: m.OrdersView }));
const loadDishesView = () =>
  import('./components/DishesView').then((m) => ({ default: m.DishesView }));
const loadMembersView = () =>
  import('./components/MembersView').then((m) => ({ default: m.MembersView }));
const loadContentCollabView = () =>
  import('./components/ContentCollabView').then((m) => ({ default: m.ContentCollabView }));
const loadStoresViView = () =>
  import('./components/StoresViView').then((m) => ({ default: m.StoresViView }));
const loadEmergencyCenterModal = () =>
  import('./components/EmergencyCenterModal').then((m) => ({ default: m.EmergencyCenterModal }));
const loadCommandPalette = () =>
  import('./components/CommandPalette').then((m) => ({ default: m.CommandPalette }));
const loadOverloadAlertCard = () =>
  import('./components/OverloadAlertCard').then((m) => ({ default: m.OverloadAlertCard }));

const OrdersView = lazy(loadOrdersView);
const DishesView = lazy(loadDishesView);
const MembersView = lazy(loadMembersView);
const ContentCollabView = lazy(loadContentCollabView);
const StoresViView = lazy(loadStoresViView);
const EmergencyCenterModal = lazy(loadEmergencyCenterModal);
const CommandPalette = lazy(loadCommandPalette);
const OverloadAlertCard = lazy(loadOverloadAlertCard);

const prefetchedTabs = new Set<string>();
function prefetchTabChunk(tab: NavTab) {
  if (tab === 'overview' || prefetchedTabs.has(tab)) return;
  prefetchedTabs.add(tab);
  if (tab === 'orders') void loadOrdersView();
  else if (tab === 'dishes') void loadDishesView();
  else if (tab === 'members') void loadMembersView();
  else if (tab === 'content') void loadContentCollabView();
  else if (tab === 'stores') void loadStoresViView();
}

class WorkspaceErrorBoundary extends React.Component<
  { resetKey: string; children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { resetKey: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : '视图渲染异常，请重新加载',
    };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="yb-card-elevated p-8 text-center space-y-3"
        >
          <p className="font-serif-sc text-base font-bold text-lacquer">当前视图加载遇到异常</p>
          <p className="text-xs text-ink-muted">{this.state.message}</p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="craft-press px-4 py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion"
          >
            重新加载视图
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

type NavTab = 'overview' | 'orders' | 'dishes' | 'members' | 'content' | 'stores';

const NAV_ITEMS: {
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { id: 'overview', label: '总览', icon: LayoutDashboard },
  { id: 'orders', label: '订单', icon: ChefHat },
  { id: 'dishes', label: '菜品', icon: UtensilsCrossed },
  { id: 'members', label: '会员', icon: Users },
  { id: 'content', label: '水牌', icon: Megaphone },
  { id: 'stores', label: '门店', icon: Store },
];

const EMPTY_SNOOZE_QUEUE: ActiveSnoozeItem[] = [];
const EMPTY_ORDERS: AdminOrder[] = [];
const EMPTY_DISHES: AdminDish[] = [];
const EMPTY_RESTOCK_ORDERS: RestockOrderRecord[] = [];
const EMPTY_STAFF_DISPATCHES: StaffDispatchRecord[] = [];
const OVERLOAD_THRESHOLD_STORAGE_KEY = 'heshiliu-overload-threshold-pct';
const VOICE_PRESET_STORAGE_KEY = 'heshiliu-voice-preset-id';
const VOICE_URI_STORAGE_KEY = 'heshiliu-voice-uri';

declare global {
  interface Window {
    __INITIAL_BOOTSTRAP__?: AdminSnapshot;
  }
}

function isShallowRecordEqual<T extends string | number | boolean>(
  a?: Record<string, T>,
  b?: Record<string, T>,
): boolean {
  if (a === b) return true;
  const keysA = a ? Object.keys(a) : [];
  const keysB = b ? Object.keys(b) : [];
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i];
    if (!b || !Object.prototype.hasOwnProperty.call(b, key) || a![key] !== b[key]) {
      return false;
    }
  }
  return true;
}

function isVoiceAlertStateEqual(a: VoiceAlertState, b: VoiceAlertState): boolean {
  if (a === b) return true;
  if (a.lastThresholdPct !== b.lastThresholdPct) return false;
  if (
    !isShallowRecordEqual(a.latchedStores, b.latchedStores) ||
    !isShallowRecordEqual(a.latchedAt, b.latchedAt) ||
    !isShallowRecordEqual(a.lastAnnouncedAt, b.lastAnnouncedAt) ||
    !isShallowRecordEqual(a.ackedUntil, b.ackedUntil)
  ) {
    return false;
  }
  if (a.snoozeQueue.length !== b.snoozeQueue.length) return false;
  for (let i = 0; i < a.snoozeQueue.length; i++) {
    const itemA = a.snoozeQueue[i];
    const itemB = b.snoozeQueue[i];
    if (
      itemA.storeId !== itemB.storeId ||
      itemA.shortName !== itemB.shortName ||
      itemA.snoozedAt !== itemB.snoozedAt ||
      itemA.snoozedUntil !== itemB.snoozedUntil
    ) {
      return false;
    }
  }
  return true;
}

function applyBrandThemeToDom(theme: BrandThemeSpec) {
  const root = document.documentElement;
  root.style.setProperty('--brand-primary', theme.seedColor);
  root.style.setProperty('--brand-primary-hover', theme.primaryHover);
  root.style.setProperty('--brand-primary-soft', theme.primarySoft);
}

let initialHydratedSnapshot: AdminSnapshot | null | undefined;
function getInitialBootstrapSnapshot(): AdminSnapshot | null {
  if (initialHydratedSnapshot !== undefined) {
    return initialHydratedSnapshot;
  }
  if (typeof window === 'undefined') {
    initialHydratedSnapshot = null;
    return null;
  }
  let boot: (AdminSnapshot | ThinAdminBootstrap) | undefined = window.__INITIAL_BOOTSTRAP__;
  if (boot) {
    delete window.__INITIAL_BOOTSTRAP__;
  } else if (typeof document !== 'undefined') {
    const jsonEl = document.getElementById('__HSL_BOOT__');
    if (jsonEl && jsonEl.textContent) {
      try {
        boot = JSON.parse(jsonEl.textContent) as AdminSnapshot | ThinAdminBootstrap;
      } catch {
        boot = undefined;
      }
      jsonEl.remove();
    }
  }
  if (boot && Array.isArray(boot.stores)) {
    const isThin = 'activeOrders' in boot && !('orders' in boot);
    if (isThin) {
      const thinBoot = boot as ThinAdminBootstrap;
      initialThinMeta = {
        dishesDeferred: Boolean(thinBoot.dishesDeferred),
        membersDeferred: Boolean(thinBoot.membersDeferred),
        membersTotalCount: thinBoot.membersTotalCount ?? thinBoot.members.length,
        precomputedAll: thinBoot.precomputedAll ?? null,
        ordersTotalCount: thinBoot.ordersTotalCount ?? thinBoot.activeOrders.length,
        ordersHasMore: Boolean(thinBoot.ordersHasMore),
        ordersNextCursor: thinBoot.ordersNextKeysetCursor ?? thinBoot.ordersNextCursor ?? null,
      };
    } else {
      initialThinMeta = null;
    }
    const normalized: AdminSnapshot = isThin
      ? {
          stores: (boot as ThinAdminBootstrap).stores,
          dishes: Array.isArray((boot as ThinAdminBootstrap).dishes) ? (boot as ThinAdminBootstrap).dishes : [],
          orders: Array.isArray((boot as ThinAdminBootstrap).activeOrders) ? (boot as ThinAdminBootstrap).activeOrders : [],
          members: (boot as ThinAdminBootstrap).members,
          signageBoards: (boot as ThinAdminBootstrap).signageBoards,
          collabTasks: (boot as ThinAdminBootstrap).collabTasks,
          restockOrders: (boot as ThinAdminBootstrap).restockOrders,
          staffDispatches: (boot as ThinAdminBootstrap).staffDispatches,
          themeSpec: (boot as ThinAdminBootstrap).themeSpec,
          serverNow: (boot as ThinAdminBootstrap).serverNow,
          revision: (boot as ThinAdminBootstrap).revision,
        }
      : (boot as AdminSnapshot);
    initialHydratedSnapshot = Array.isArray(normalized.dishes) ? normalized : null;
  } else {
    initialHydratedSnapshot = null;
    initialThinMeta = null;
  }
  if (initialHydratedSnapshot && typeof document !== 'undefined' && initialHydratedSnapshot.themeSpec) {
    applyBrandThemeToDom(initialHydratedSnapshot.themeSpec);
  }
  return initialHydratedSnapshot;
}

function playChimeFallback() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.3);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1000);
  } catch {
    // Ignore blocked audio context
  }
}

let initialThinMeta: {
  dishesDeferred: boolean;
  membersDeferred: boolean;
  membersTotalCount: number;
  precomputedAll: OverviewPrecomputedBundle | null;
  ordersTotalCount: number;
  ordersHasMore: boolean;
  ordersNextCursor: string | null;
} | null = null;

export function App() {
  const initialBootstrap = useMemo(() => getInitialBootstrapSnapshot(), []);
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(initialBootstrap);
  const snapshotRef = useRef<AdminSnapshot | null>(initialBootstrap);
  snapshotRef.current = snapshot;
  // Wired O(1) Incremental Analytics Engine (replaces O(N) full scans across Overview & Dishes)
  // Lazily initialized exactly once: `useRef(createIncrementalAnalyticsState(...))`
  // would rebuild the whole state on every render (the argument is evaluated each frame).
  const incrementalRef = useRef<IncrementalAnalyticsState | null>(null);
  if (incrementalRef.current === null && initialBootstrap) {
    incrementalRef.current = createIncrementalAnalyticsState(initialBootstrap);
  }
  const [analyticsEpoch, setAnalyticsEpoch] = useState<number>(0);

  const [loading, setLoading] = useState(() => !initialBootstrap);
  const [loadError, setLoadError] = useState('');
  const [sseStatus, setSseStatus] = useState<'connecting' | 'live' | 'reconnecting'>(
    IS_STATIC_DEMO ? 'live' : 'connecting',
  );
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [storeFilter, setStoreFilter] = useState<StoreId | 'all'>('all');
  const storeFilterRef = useRef<StoreId | 'all'>('all');
  storeFilterRef.current = storeFilter;
  const [storeSheetOpen, setStoreSheetOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [overviewBundle, setOverviewBundle] = useState<OverviewPrecomputedBundle | null>(
    () => initialThinMeta?.precomputedAll ?? null,
  );
  const [trendMetric, setTrendMetric] = useState<'portions' | 'orders'>('portions');
  const [ordersPageMeta, setOrdersPageMeta] = useState<{
    totalCount: number;
    hasMore: boolean;
    nextCursor: string | null;
  }>(() => ({
    totalCount: initialThinMeta?.ordersTotalCount ?? initialBootstrap?.orders.length ?? 0,
    hasMore: initialThinMeta?.ordersHasMore ?? false,
    nextCursor: initialThinMeta?.ordersNextCursor ?? null,
  }));
  const [membersPageMeta, setMembersPageMeta] = useState<{
    totalCount: number;
    hasMore: boolean;
    nextCursor: string | null;
    summary: MemberDirectorySummary | null;
  }>(() => ({
    totalCount: initialThinMeta?.membersTotalCount ?? initialBootstrap?.members.length ?? 0,
    hasMore: Boolean(initialThinMeta?.membersDeferred && (initialThinMeta?.membersTotalCount ?? 0) > 0),
    nextCursor: null,
    summary: null,
  }));
  const [loadingMoreMembers, setLoadingMoreMembers] = useState(false);
  const membersFiltersRef = useRef<{ plan: 'all' | 'active' | 'none'; q: string }>({
    plan: 'all',
    q: '',
  });
  const dishesLoadedRef = useRef<boolean>(
    Boolean(initialBootstrap && initialBootstrap.dishes.length > 0 && !initialThinMeta?.dishesDeferred),
  );
  const [serverOffsetMs, setServerOffsetMs] = useState(() => {
    if (!initialBootstrap?.serverNow) return 0;
    const parsed = Date.parse(initialBootstrap.serverNow);
    return Number.isNaN(parsed) ? 0 : parsed - Date.now();
  });
  const serverOffsetMsRef = useRef(serverOffsetMs);
  serverOffsetMsRef.current = serverOffsetMs;
  const revisionRef = useRef<number>(
    typeof initialBootstrap?.revision === 'number' ? initialBootstrap.revision : 0,
  );
  const inFlightMutationsRef = useRef<number>(0);
  const deferredSseRevisionRef = useRef<number>(0);
  const pendingSseEventsRef = useRef<Array<Partial<SseSnapshotEvent>>>([]);
  const sseRafIdRef = useRef<number | null>(null);
  const sseTimerIdRef = useRef<number | null>(null);

  // Global SCADA voice alert state (persists across all navigation tabs)
  const [voiceAlertEnabled, setVoiceAlertEnabled] = useState(false);
  const [overloadThresholdPct, setOverloadThresholdPct] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_OVERLOAD_THRESHOLD_PCT;
    try {
      const saved = window.localStorage.getItem(OVERLOAD_THRESHOLD_STORAGE_KEY);
      if (saved !== null) {
        return clampOverloadThresholdPct(Number(saved));
      }
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_OVERLOAD_THRESHOLD_PCT;
  });
  const [voicePresetId, setVoicePresetId] = useState<VoicePresetId>(() => {
    if (typeof window === 'undefined') return DEFAULT_VOICE_PRESET_ID;
    try {
      const saved = window.localStorage.getItem(VOICE_PRESET_STORAGE_KEY);
      if (saved && isValidVoicePresetId(saved)) return saved;
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_VOICE_PRESET_ID;
  });
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>(() => {
    if (typeof window === 'undefined') return 'auto';
    try {
      return window.localStorage.getItem(VOICE_URI_STORAGE_KEY) || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [speechVoices, setSpeechVoices] = useState<SpeechVoiceDescriptor[]>([]);
  const [voiceAlertState, setVoiceAlertState] = useState<VoiceAlertState>(() =>
    createInitialVoiceAlertState(),
  );
  const voiceStateRef = useRef<VoiceAlertState>(voiceAlertState);
  voiceStateRef.current = voiceAlertState;
  const [lastAlertText, setLastAlertText] = useState('');
  // 15s SCADA alarm clock lives in an external store: while voice alerts are
  // off / the snooze queue is empty its snapshot stays constant 0, so ticks
  // never re-render the App tree.
  const scadaClockTick = useScadaClockTick(
    voiceAlertEnabled && voiceAlertState.snoozeQueue.length > 0,
  );
  const [alertEvalNonce, setAlertEvalNonce] = useState(0);
  const [ordersOverdueOnly, setOrdersOverdueOnly] = useState(false);
  const [ordersFocusNonce, setOrdersFocusNonce] = useState(0);
  const [generatingRestock, setGeneratingRestock] = useState(false);
  const [emergencyModalOpen, setEmergencyModalOpen] = useState(false);
  const [emergencyTrackedStores, setEmergencyTrackedStores] = useState<StoreId[]>([]);
  const [dispatchedInSession, setDispatchedInSession] = useState<
    Partial<Record<StoreId, StaffDispatchRecord>>
  >({});
  const [dispatchingStoreId, setDispatchingStoreId] = useState<StoreId | null>(null);
  const [dispatchError, setDispatchError] = useState('');
  const [shakingAlert, setShakingAlert] = useState<{ storeId: StoreId; nonce: number } | null>(
    null,
  );

  useEffect(() => {
    if (!shakingAlert) return;
    const timer = window.setTimeout(() => setShakingAlert(null), 380);
    return () => window.clearTimeout(timer);
  }, [shakingAlert]);

  const showNotice = useCallback((msg: string) => {
    showAppNotice(msg);
  }, []);

  const syncRevision = useCallback((revision?: number) => {
    if (typeof revision === 'number' && Number.isFinite(revision) && revision > revisionRef.current) {
      revisionRef.current = revision;
      // Stamp the visible snapshot too, otherwise overviewBundle/revision
      // checks keep using the stale pre-write revision after a local mutation.
      setSnapshot((prev) =>
        prev && prev.revision !== revision ? { ...prev, revision } : prev,
      );
    }
  }, []);

  // Apply 1,500ms deadband on clock-offset sync so +/-5ms SSE jitter never triggers full App re-renders
  const syncServerOffsetSafe = useCallback((serverNow?: string) => {
    if (!serverNow) return;
    const parsed = Date.parse(serverNow);
    if (Number.isNaN(parsed)) return;
    const nextOffset = parsed - Date.now();
    if (Math.abs(nextOffset - serverOffsetMsRef.current) >= 1500) {
      serverOffsetMsRef.current = nextOffset;
      setServerOffsetMs(nextOffset);
    }
  }, []);

  const applyIncrementalPatch = useCallback((patch: SnapshotDeltaPatch) => {
    const inc = incrementalRef.current;
    if (!inc) return;
    applyDeltaToIncrementalAnalytics(inc, patch);
    setAnalyticsEpoch(inc.analyticsEpoch);
  }, []);

  const applyIncrementalPatches = useCallback((patches: SnapshotDeltaPatch[]) => {
    const inc = incrementalRef.current;
    if (!inc || patches.length === 0) return;
    for (let i = 0; i < patches.length; i++) {
      applyDeltaToIncrementalAnalytics(inc, patches[i]);
    }
    setAnalyticsEpoch(inc.analyticsEpoch);
  }, []);

  const applyServerSnapshot = useCallback(
    (data: AdminSnapshot) => {
      incrementalRef.current = createIncrementalAnalyticsState(data);
      setAnalyticsEpoch((e) => e + 1);
      snapshotRef.current = data;
      setSnapshot(data);
      applyBrandThemeToDom(data.themeSpec);
      if (typeof data.revision === 'number') {
        revisionRef.current = data.revision;
      }
      syncServerOffsetSafe(data.serverNow);
    },
    [syncServerOffsetSafe],
  );

  const fetchBootstrap = useCallback(
    async (silent = false) => {
      try {
        if (!silent) {
          setLoading(true);
          setLoadError('');
        }
        const data = await adminApi.bootstrap();
        applyServerSnapshot(data);
      } catch (err) {
        if (!silent) {
          setLoadError(err instanceof Error ? err.message : '无法加载数据');
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [applyServerSnapshot],
  );

  const runTrackedMutation = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T> => {
      inFlightMutationsRef.current += 1;
      try {
        return await fn();
      } finally {
        inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
        if (inFlightMutationsRef.current === 0) {
          const pendingRev = deferredSseRevisionRef.current;
          deferredSseRevisionRef.current = 0;
          if (shouldRefetchForSseRevision(revisionRef.current, pendingRev)) {
            void fetchBootstrap(true);
          }
        }
      }
    },
    [fetchBootstrap],
  );

  useEffect(() => {
    if (initialBootstrap) return;
    fetchBootstrap(false);
  }, [fetchBootstrap, initialBootstrap]);

  // View chunks are prefetched ONLY on intent (nav onPointerEnter/onFocus below),
  // never speculatively on idle after first paint.

  // Live SSE synchronization across multi-client terminals (rAF-coalesced delta-patch first, deadband clock sync)
  useEffect(() => {
    if (IS_STATIC_DEMO) {
      setSseStatus('live');
      return;
    }
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/v1/events');

    const cancelScheduledSseFlush = () => {
      if (sseRafIdRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(sseRafIdRef.current);
        sseRafIdRef.current = null;
      }
      if (sseTimerIdRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(sseTimerIdRef.current);
        sseTimerIdRef.current = null;
      }
    };

    const flushPendingSseEvents = () => {
      const queued = pendingSseEventsRef.current.splice(0, pendingSseEventsRef.current.length);
      if (queued.length === 0) return;

      if (inFlightMutationsRef.current > 0) {
        for (let i = 0; i < queued.length; i++) {
          const rev = queued[i].revision;
          if (typeof rev === 'number' && Number.isFinite(rev)) {
            deferredSseRevisionRef.current = Math.max(deferredSseRevisionRef.current, rev);
          }
        }
        return;
      }

      let workingSnapshot = snapshotRef.current;
      let currentRev = revisionRef.current;
      let appliedAny = false;
      let needsFullRefetch = false;
      let latestThemeSpec: BrandThemeSpec | undefined;
      const appliedPatches: SnapshotDeltaPatch[] = [];

      for (let i = 0; i < queued.length; i++) {
        const meta = queued[i];
        if (typeof meta.revision !== 'number' || !Number.isFinite(meta.revision)) {
          continue;
        }
        if (!shouldRefetchForSseRevision(currentRev, meta.revision)) {
          continue;
        }

        const canApplyDelta =
          Boolean(workingSnapshot) &&
          Boolean(meta.patch) &&
          !meta.patch?.fullReset &&
          typeof meta.prevRevision === 'number' &&
          meta.prevRevision === currentRev;

        if (canApplyDelta && workingSnapshot && meta.patch) {
          workingSnapshot = applySnapshotDeltaPatch(
            workingSnapshot,
            meta.patch,
            meta.revision,
            meta.serverNow,
          );
          currentRev = meta.revision;
          appliedAny = true;
          appliedPatches.push(meta.patch);
          if (meta.patch.themeSpec) {
            latestThemeSpec = meta.patch.themeSpec;
          }
        } else {
          needsFullRefetch = true;
          break;
        }
      }

      if (needsFullRefetch) {
        void fetchBootstrap(true);
        return;
      }

      if (appliedAny && workingSnapshot) {
        revisionRef.current = currentRev;
        snapshotRef.current = workingSnapshot;
        if (latestThemeSpec) {
          applyBrandThemeToDom(latestThemeSpec);
        }
        applyIncrementalPatches(appliedPatches);
        setSnapshot(workingSnapshot);
      }
    };

    const scheduleSseFlush = () => {
      if (sseRafIdRef.current !== null || sseTimerIdRef.current !== null) {
        return;
      }
      const isHidden = typeof document !== 'undefined' && document.hidden;
      if (
        !isHidden &&
        typeof window !== 'undefined' &&
        typeof window.requestAnimationFrame === 'function'
      ) {
        sseRafIdRef.current = window.requestAnimationFrame(() => {
          sseRafIdRef.current = null;
          flushPendingSseEvents();
        });
      } else if (typeof window !== 'undefined') {
        sseTimerIdRef.current = window.setTimeout(() => {
          sseTimerIdRef.current = null;
          flushPendingSseEvents();
        }, 16);
      } else {
        flushPendingSseEvents();
      }
    };

    const onVisibilityChange = () => {
      if (
        typeof document !== 'undefined' &&
        document.hidden &&
        sseRafIdRef.current !== null &&
        pendingSseEventsRef.current.length > 0
      ) {
        window.cancelAnimationFrame(sseRafIdRef.current);
        sseRafIdRef.current = null;
        scheduleSseFlush();
      }
    };

    es.onopen = () => {
      setSseStatus('live');
    };
    es.onerror = () => {
      setSseStatus('reconnecting');
    };
    const onSnapshotEvent = (evt: MessageEvent) => {
      setSseStatus('live');
      try {
        const meta = JSON.parse(evt.data) as Partial<SseSnapshotEvent>;
        syncServerOffsetSafe(meta.serverNow);
        if (typeof meta.revision === 'number' && Number.isFinite(meta.revision)) {
          if (inFlightMutationsRef.current > 0) {
            deferredSseRevisionRef.current = Math.max(
              deferredSseRevisionRef.current,
              meta.revision,
            );
            return;
          }
          if (!shouldRefetchForSseRevision(revisionRef.current, meta.revision)) {
            return;
          }
          pendingSseEventsRef.current.push(meta);
          scheduleSseFlush();
        }
      } catch {
        // Ignore malformed SSE frame
      }
    };
    es.addEventListener('snapshot', onSnapshotEvent);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      cancelScheduledSseFlush();
      pendingSseEventsRef.current.length = 0;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      es.removeEventListener('snapshot', onSnapshotEvent);
      es.close();
    };
  }, [fetchBootstrap, syncServerOffsetSafe, applyIncrementalPatches]);

  const handleAdvanceOrder = useCallback(
    async (orderId: string, nextStatus: OrderStatus) => {
      const currentSnapshot = snapshotRef.current;
      const prevOrder = currentSnapshot?.orders.find((o) => o.id === orderId);
      if (currentSnapshot && prevOrder) {
        const nowIso = new Date(Date.now() + serverOffsetMsRef.current).toISOString();
        const baseOrders = currentSnapshot.orders;
        const optimisticOrders = applyOptimisticOrderAdvance(
          baseOrders,
          orderId,
          nextStatus,
          nowIso,
        );
        const optimisticOrder = optimisticOrders.find((o) => o.id === orderId);
        if (optimisticOrder) {
          applyIncrementalPatch({ orderUpsert: optimisticOrder });
        }
        setSnapshot((prev) => {
          if (!prev) return prev;
          if (prev.orders === baseOrders) {
            return { ...prev, orders: optimisticOrders };
          }
          if (!optimisticOrder) return prev;
          return {
            ...prev,
            orders: prev.orders.map((o) => (o.id === orderId ? optimisticOrder : o)),
          };
        });
        showNotice(`${prevOrder.tableOrCode} 已更新为「${nextStatus}」`);
      }
      try {
        await runTrackedMutation(async () => {
          const res = await adminApi.advanceOrderStatus(orderId, nextStatus);
          syncRevision(res.revision);
          applyIncrementalPatch({ orderUpsert: res.order });
          setSnapshot((prev) =>
            prev
              ? { ...prev, orders: prev.orders.map((o) => (o.id === res.order.id ? res.order : o)) }
              : prev,
          );
          if (!prevOrder) {
            showNotice(`${res.order.tableOrCode} 已更新为「${res.order.status}」`);
          }
        });
      } catch (err) {
        if (prevOrder) {
          applyIncrementalPatch({ orderUpsert: prevOrder });
          setSnapshot((prev) =>
            prev
              ? { ...prev, orders: prev.orders.map((o) => (o.id === orderId ? prevOrder : o)) }
              : prev,
          );
        }
        showNotice(err instanceof Error ? err.message : '订单状态更新失败，已回滚');
        throw err;
      }
    },
    [runTrackedMutation, showNotice, syncRevision, applyIncrementalPatch],
  );

  const handleCreateOrder = useCallback(
    async (payload: Parameters<typeof adminApi.createOrder>[0]) => {
      const tempId = `opt-${Date.now()}`;
      const optTotal = payload.items.reduce((s, it) => s + it.price * it.qty, 0);
      const optStoreName =
        snapshotRef.current?.stores.find((s) => s.id === payload.storeId)?.name ?? payload.storeId;
      const optimisticOrder: AdminOrder = {
        id: tempId,
        storeId: payload.storeId,
        storeName: optStoreName,
        diningType: payload.diningType,
        tableOrCode: payload.tableOrCode,
        guestName: payload.guestName,
        status: '待接单',
        total: optTotal,
        originalTotal: optTotal,
        savedAmount: 0,
        paidByBalance: false,
        earnedPoints: 0,
        note: payload.note,
        items: payload.items,
        createdAt: new Date().toISOString(),
      };
      setSnapshot((prev) => (prev ? { ...prev, orders: [optimisticOrder, ...prev.orders] } : prev));
      showNotice(`已落单 ${payload.tableOrCode}`);
      try {
        await runTrackedMutation(async () => {
          const { order, revision } = await adminApi.createOrder(payload);
          syncRevision(revision);
          applyIncrementalPatch({ orderUpsert: order });
          setSnapshot((prev) =>
            prev
              ? { ...prev, orders: [order, ...prev.orders.filter((o) => o.id !== tempId && o.id !== order.id)] }
              : prev,
          );
        });
      } catch (err) {
        setSnapshot((prev) => (prev ? { ...prev, orders: prev.orders.filter((o) => o.id !== tempId) } : prev));
        showNotice(err instanceof Error ? err.message : '落单失败，已回滚');
        throw err;
      }
    },
    [runTrackedMutation, showNotice, syncRevision, applyIncrementalPatch],
  );

  const handleBatchUrgeOrders = useCallback(
    async (scopeStoreId: StoreId | 'all' = storeFilterRef.current) => {
      const prevOrders = snapshotRef.current?.orders ?? [];
      const urgedAtIso = new Date().toISOString();
      const optimisticOrders = prevOrders.map((o) =>
        o.status === '炒制中' && (scopeStoreId === 'all' || o.storeId === scopeStoreId)
          ? { ...o, lastUrgedAt: urgedAtIso, urgeCount: (o.urgeCount ?? 0) + 1 }
          : o,
      );
      setSnapshot((prev) => (prev ? { ...prev, orders: optimisticOrders } : prev));
      try {
        return await runTrackedMutation(async () => {
          const res = await adminApi.batchUrgeCookingOrders(scopeStoreId);
          syncRevision(res.revision);
          applyIncrementalPatch({ ordersUpsert: res.orders });
          const updatedMap = new Map(res.orders.map((o) => [o.id, o]));
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  orders: prev.orders.map((o) => updatedMap.get(o.id) ?? o),
                }
              : prev,
          );
          showNotice(
            `已向后厨批量发送催菜提醒：${res.urgedCount} 单在炒（共 ${res.totalUrgedDishes} 份菜品）`,
          );
          return res;
        });
      } catch (err) {
        setSnapshot((prev) => (prev ? { ...prev, orders: prevOrders } : prev));
        showNotice(err instanceof Error ? err.message : '批量催单失败，已回滚');
        throw err;
      }
    },
    [runTrackedMutation, showNotice, syncRevision, applyIncrementalPatch],
  );

  const handleUpdateDish = useCallback(
    async (id: string, patch: Parameters<typeof adminApi.updateDish>[1]) => {
      const prevDish = snapshotRef.current?.dishes.find((d) => d.id === id);
      if (prevDish) {
        const optimisticDish = { ...prevDish, ...patch, updatedAt: new Date().toISOString() };
        applyIncrementalPatch({ dishUpsert: optimisticDish });
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                dishes: prev.dishes.map((d) => (d.id === id ? optimisticDish : d)),
              }
            : prev,
        );
        if (patch.available !== undefined) {
          showNotice(`${prevDish.name} 已${patch.available ? '恢复在售' : '设为估清'}`);
        } else {
          showNotice(`${prevDish.name} 已保存`);
        }
      }
      try {
        await runTrackedMutation(async () => {
          const { dish, revision } = await adminApi.updateDish(id, patch);
          syncRevision(revision);
          applyIncrementalPatch({ dishUpsert: dish });
          setSnapshot((prev) =>
            prev
              ? { ...prev, dishes: prev.dishes.map((d) => (d.id === dish.id ? dish : d)) }
              : prev,
          );
          if (!prevDish) {
            if (patch.available !== undefined) {
              showNotice(`${dish.name} 已${dish.available ? '恢复在售' : '设为估清'}`);
            } else {
              showNotice(`${dish.name} 已保存`);
            }
          }
        });
      } catch (err) {
        if (prevDish) {
          applyIncrementalPatch({ dishUpsert: prevDish });
          setSnapshot((prev) =>
            prev
              ? { ...prev, dishes: prev.dishes.map((d) => (d.id === id ? prevDish : d)) }
              : prev,
          );
        }
        showNotice(err instanceof Error ? err.message : '菜品更新失败，已回滚');
        throw err;
      }
    },
    [runTrackedMutation, showNotice, syncRevision, applyIncrementalPatch],
  );

  const handleBatchUpdateDishAvailability = useCallback(
    async (ids: string[], available: boolean) => {
      const idSet = new Set(ids);
      const prevDishes = snapshotRef.current?.dishes ?? [];
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              dishes: prev.dishes.map((d) => (idSet.has(d.id) ? { ...d, available } : d)),
            }
          : prev,
      );
      try {
        return await runTrackedMutation(async () => {
          const { dishes: updatedDishes, updatedCount, skippedCount, previousStates, revision } =
            await adminApi.batchUpdateDishAvailability(ids, available, storeFilterRef.current);
          syncRevision(revision);
          applyIncrementalPatch({ dishesUpsert: updatedDishes });
          const updatedMap = new Map(updatedDishes.map((d) => [d.id, d]));
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  dishes: prev.dishes.map((d) => updatedMap.get(d.id) ?? d),
                }
              : prev,
          );
          const skipNote = skippedCount > 0 ? `（${skippedCount} 道原状态一致已跳过）` : '';
          showNotice(`已批量${available ? '恢复' : '估清'} ${updatedCount} 道菜品${skipNote}`);
          return { updatedCount, skippedCount, previousStates };
        });
      } catch (err) {
        setSnapshot((prev) => (prev ? { ...prev, dishes: prevDishes } : prev));
        showNotice(err instanceof Error ? err.message : '批量更新菜品状态失败，已回滚');
        throw err;
      }
    },
    [runTrackedMutation, showNotice, syncRevision, applyIncrementalPatch],
  );

  const handleRestoreDishBatch = useCallback(
    async (restoreStates: { id: string; available: boolean }[]) => {
      await runTrackedMutation(async () => {
        const { dishes: updatedDishes, updatedCount, revision } =
          await adminApi.restoreDishAvailabilityBatch(restoreStates);
        syncRevision(revision);
        applyIncrementalPatch({ dishesUpsert: updatedDishes });
        const updatedMap = new Map(updatedDishes.map((d) => [d.id, d]));
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                dishes: prev.dishes.map((d) => updatedMap.get(d.id) ?? d),
              }
            : prev,
        );
        showNotice(`已撤销并恢复 ${updatedCount} 道菜品原状态`);
      });
    },
    [runTrackedMutation, showNotice, syncRevision, applyIncrementalPatch],
  );

  const handleCreateDish = useCallback(
    async (payload: Parameters<typeof adminApi.createDish>[0]) => {
      await runTrackedMutation(async () => {
        const { dish, revision } = await adminApi.createDish(payload);
        syncRevision(revision);
        applyIncrementalPatch({ dishUpsert: dish });
        setSnapshot((prev) => (prev ? { ...prev, dishes: [dish, ...prev.dishes] } : prev));
        showNotice(`已新增菜品「${dish.name}」`);
      });
    },
    [runTrackedMutation, showNotice, syncRevision, applyIncrementalPatch],
  );

  const handleCreateMember = useCallback(
    async (payload: Parameters<typeof adminApi.createMember>[0]) => {
      await runTrackedMutation(async () => {
        const { member, revision } = await adminApi.createMember(payload);
        syncRevision(revision);
        applyIncrementalPatch({ memberUpsert: member });
        setSnapshot((prev) => (prev ? { ...prev, members: [member, ...prev.members] } : prev));
        showNotice(`已登记会员 ${member.name}`);
      });
    },
    [runTrackedMutation, showNotice, syncRevision, applyIncrementalPatch],
  );

  const handleReplaceMember = useCallback(
    (updated: AdminSnapshot['members'][number]) => {
      applyIncrementalPatch({ memberUpsert: updated });
      setSnapshot((prev) =>
        prev
          ? { ...prev, members: prev.members.map((m) => (m.id === updated.id ? updated : m)) }
          : prev,
      );
    },
    [applyIncrementalPatch],
  );

  const handleGenerateSignage = useCallback(
    async (payload: Parameters<typeof adminApi.generateSignage>[0]) =>
      runTrackedMutation(async () => {
        const { board, revision } = await adminApi.generateSignage(payload);
        syncRevision(revision);
        setSnapshot((prev) =>
          prev ? { ...prev, signageBoards: [board, ...prev.signageBoards] } : prev,
        );
        return board;
      }),
    [runTrackedMutation, syncRevision],
  );

  const handleToggleSignage = useCallback(
    async (id: string, activeOnScreen: boolean) => {
      await runTrackedMutation(async () => {
        const { board, revision } = await adminApi.updateSignage(id, { activeOnScreen });
        syncRevision(revision);
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                signageBoards: prev.signageBoards.map((b) => (b.id === board.id ? board : b)),
              }
            : prev,
        );
      });
    },
    [runTrackedMutation, syncRevision],
  );

  const handleCreateCollabTask = useCallback(
    async (payload: Parameters<typeof adminApi.createCollabTask>[0]) => {
      await runTrackedMutation(async () => {
        const { task, revision } = await adminApi.createCollabTask(payload);
        syncRevision(revision);
        setSnapshot((prev) => (prev ? { ...prev, collabTasks: [task, ...prev.collabTasks] } : prev));
      });
    },
    [runTrackedMutation, syncRevision],
  );

  const handleUpdateCollabTask = useCallback(
    async (id: string, patch: Parameters<typeof adminApi.updateCollabTask>[1]) => {
      await runTrackedMutation(async () => {
        const { task, revision } = await adminApi.updateCollabTask(id, patch);
        syncRevision(revision);
        setSnapshot((prev) =>
          prev
            ? { ...prev, collabTasks: prev.collabTasks.map((t) => (t.id === task.id ? task : t)) }
            : prev,
        );
      });
    },
    [runTrackedMutation, syncRevision],
  );

  const handleUpdateStore = useCallback(
    async (id: StoreId, patch: Parameters<typeof adminApi.updateStore>[1]) => {
      await runTrackedMutation(async () => {
        const { store, revision } = await adminApi.updateStore(id, patch);
        syncRevision(revision);
        setSnapshot((prev) =>
          prev ? { ...prev, stores: prev.stores.map((s) => (s.id === store.id ? store : s)) } : prev,
        );
      });
    },
    [runTrackedMutation, syncRevision],
  );

  const handleUpdateTheme = useCallback(
    async (seedColor: string, seedColorName: string) => {
      await runTrackedMutation(async () => {
        const { themeSpec, revision } = await adminApi.updateThemeSpec(seedColor, seedColorName);
        syncRevision(revision);
        applyBrandThemeToDom(themeSpec);
        setSnapshot((prev) => (prev ? { ...prev, themeSpec } : prev));
      });
    },
    [runTrackedMutation, syncRevision],
  );

  const handleRechargeMember = useCallback(
    async (id: string, principal: number, bonus: number) => {
      await runTrackedMutation(async () => {
        const { member, revision } = await adminApi.rechargeMember(id, principal, bonus);
        syncRevision(revision);
        handleReplaceMember(member);
        showNotice(`${member.name} 储值入账 ¥${principal + bonus}`);
      });
    },
    [runTrackedMutation, syncRevision, handleReplaceMember, showNotice],
  );

  const handleAdjustMemberPoints = useCallback(
    async (id: string, delta: number, reason: string) => {
      await runTrackedMutation(async () => {
        const { member, revision } = await adminApi.adjustMemberPoints(id, delta, reason);
        syncRevision(revision);
        handleReplaceMember(member);
        showNotice(`${member.name} 盐晶 ${delta > 0 ? '+' : ''}${delta}`);
      });
    },
    [runTrackedMutation, syncRevision, handleReplaceMember, showNotice],
  );

  const handleIssueMemberCoupon = useCallback(
    async (id: string, payload: Parameters<typeof adminApi.issueMemberCoupon>[1]) => {
      await runTrackedMutation(async () => {
        const { member, revision } = await adminApi.issueMemberCoupon(id, payload);
        syncRevision(revision);
        handleReplaceMember(member);
        showNotice(`已向 ${member.name} 发券`);
      });
    },
    [runTrackedMutation, syncRevision, handleReplaceMember, showNotice],
  );

  const handleAssignMemberPlan = useCallback(
    async (id: string, planId: SaltPlanId) => {
      await runTrackedMutation(async () => {
        const { member, revision } = await adminApi.assignMemberPlan(id, planId);
        syncRevision(revision);
        handleReplaceMember(member);
        showNotice(`${member.name} 已开通${member.activePlan?.name ?? '盐引卡'}`);
      });
    },
    [runTrackedMutation, syncRevision, handleReplaceMember, showNotice],
  );

  const handleExportYanhu = useCallback(async () => {
    const data = await adminApi.exportYanhuBundle();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `heshiliu-brand-bundle-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, []);

  const activeNavIndex = Math.max(
    0,
    NAV_ITEMS.findIndex((item) => item.id === activeTab),
  );
  const activeStoreLabel =
    storeFilter === 'all'
      ? '全部门店'
      : snapshot?.stores.find((s) => s.id === storeFilter)?.shortName ?? '全部门店';

  const hasSnapshot = snapshot !== null;
  const hasDishes = (snapshot?.dishes.length ?? 0) > 0;

  // Hydrate deferred dishes catalog on thin bootstrap (StrictMode-safe & SSE-safe)
  useEffect(() => {
    if (!hasSnapshot || hasDishes || dishesLoadedRef.current) return;
    let cancelled = false;
    let completed = false;
    dishesLoadedRef.current = true;
    adminApi
      .getDishesCatalog()
      .then((res) => {
        if (cancelled || !Array.isArray(res.dishes)) return;
        completed = true;
        setSnapshot((prev) => {
          if (!prev) return prev;
          const next = { ...prev, dishes: res.dishes };
          incrementalRef.current = createIncrementalAnalyticsState(next);
          return next;
        });
        setAnalyticsEpoch((e) => e + 1);
      })
      .catch(() => {
        dishesLoadedRef.current = false;
      });
    return () => {
      cancelled = true;
      if (!completed) {
        dishesLoadedRef.current = false;
      }
    };
  }, [hasSnapshot, hasDishes]);

  const handleRequestFullOverviewBundle = useCallback(() => {
    adminApi
      .getOverviewView(storeFilter, overloadThresholdPct, trendMetric, { includeDishTrends: false })
      .then((bundle) => {
        setOverviewBundle(bundle);
      })
      .catch(() => {});
  }, [storeFilter, overloadThresholdPct, trendMetric]);

  // Key (revision:storeFilter:threshold:metric) of the SSR-bootstrapped bundle:
  // when present, the first overview fetch for exactly that key is redundant.
  const initialOverviewKeyRef = useRef<string | null>(
    initialThinMeta?.precomputedAll
      ? `${initialThinMeta.precomputedAll.revision}:${initialThinMeta.precomputedAll.storeFilter}:${initialThinMeta.precomputedAll.overloadThresholdPct}:${initialThinMeta.precomputedAll.metric}`
      : null,
  );

  useEffect(() => {
    if (!snapshot) return;
    // Paused while another tab is active; re-entering overview re-runs this effect
    if (activeTab !== 'overview') return;
    const exactKey = `${snapshot.revision}:${storeFilter}:${overloadThresholdPct}:${trendMetric}`;
    if (initialOverviewKeyRef.current === exactKey) {
      initialOverviewKeyRef.current = null;
      return;
    }
    let cancelled = false;
    adminApi
      .getOverviewView(storeFilter, overloadThresholdPct, trendMetric, { includeDishTrends: false })
      .then((bundle) => {
        if (!cancelled) setOverviewBundle(bundle);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [snapshot?.revision, storeFilter, overloadThresholdPct, trendMetric, activeTab]);

  const handleLoadMoreOrders = useCallback(async () => {
    if (!ordersPageMeta.hasMore || !ordersPageMeta.nextCursor) return;
    const page = await adminApi.getOrdersPage({
      storeId: storeFilter,
      limit: 30,
      cursor: ordersPageMeta.nextCursor,
    });
    setOrdersPageMeta({
      totalCount: page.totalCount,
      hasMore: page.hasMore,
      nextCursor: page.nextKeysetCursor ?? page.nextCursor,
    });
    setSnapshot((prev) => {
      if (!prev) return prev;
      const seen = new Set(prev.orders.map((o) => o.id));
      const merged = [...prev.orders, ...page.items.filter((o) => !seen.has(o.id))];
      return { ...prev, orders: merged };
    });
  }, [ordersPageMeta.hasMore, ordersPageMeta.nextCursor, storeFilter]);

  const handleOrdersFiltersChange = useCallback(
    (filters: { status?: OrderStatus | '全部' | 'all' | 'active'; diningType?: '堂食' | '自提' | '全部' | 'all'; q?: string }) => {
      const apiStatus = filters.status === '全部' ? 'all' : filters.status;
      const apiDiningType = filters.diningType === '全部' ? 'all' : filters.diningType;
      void adminApi
        .getOrdersPage({
          storeId: storeFilter,
          status: apiStatus,
          diningType: apiDiningType,
          q: filters.q,
          limit: 30,
        })
        .then((page) => {
          setOrdersPageMeta({
            totalCount: page.totalCount,
            hasMore: page.hasMore,
            nextCursor: page.nextKeysetCursor ?? page.nextCursor,
          });
          if (page.items.length > 0) {
            setSnapshot((prev) => {
              if (!prev) return prev;
              const byId = new Map(prev.orders.map((o) => [o.id, o]));
              for (const item of page.items) byId.set(item.id, item);
              return { ...prev, orders: Array.from(byId.values()) };
            });
          }
        })
        .catch(() => {});
    },
    [storeFilter],
  );

  const handleMembersFiltersChange = useCallback(
    (filters: { plan: 'all' | 'active' | 'none'; q: string }) => {
      membersFiltersRef.current = filters;
      void adminApi
        .getMembersPage({
          storeId: storeFilter,
          plan: filters.plan,
          q: filters.q,
          limit: 50,
        })
        .then((page) => {
          setMembersPageMeta({
            totalCount: page.totalCount,
            hasMore: page.hasMore,
            nextCursor: page.nextCursor,
            summary: page.summary,
          });
          setSnapshot((prev) => (prev ? { ...prev, members: page.items } : prev));
        })
        .catch(() => {});
    },
    [storeFilter],
  );

  // Keep fleet-wide member summary coherent with live SSE / local member mutations
  useEffect(() => {
    if (!snapshot || activeTab !== 'members') return;
    if (membersPageMeta.summary === null) return;
    let cancelled = false;
    void adminApi
      .getMembersPage({
        storeId: storeFilter,
        plan: membersFiltersRef.current.plan,
        q: membersFiltersRef.current.q,
        limit: 50,
      })
      .then((page) => {
        if (cancelled) return;
        setMembersPageMeta({
          totalCount: page.totalCount,
          hasMore: page.hasMore,
          nextCursor: page.nextCursor,
          summary: page.summary,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [snapshot?.revision, activeTab, storeFilter]);

  const handleLoadMoreMembers = useCallback(async () => {
    if (!membersPageMeta.hasMore || !membersPageMeta.nextCursor || loadingMoreMembers) return;
    setLoadingMoreMembers(true);
    try {
      const page = await adminApi.getMembersPage({
        storeId: storeFilter,
        plan: membersFiltersRef.current.plan,
        q: membersFiltersRef.current.q,
        limit: 50,
        cursor: membersPageMeta.nextCursor,
      });
      setMembersPageMeta({
        totalCount: page.totalCount,
        hasMore: page.hasMore,
        nextCursor: page.nextCursor,
        summary: page.summary,
      });
      setSnapshot((prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.members.map((m) => m.id));
        return { ...prev, members: [...prev.members, ...page.items.filter((m) => !seen.has(m.id))] };
      });
    } finally {
      setLoadingMoreMembers(false);
    }
  }, [membersPageMeta.hasMore, membersPageMeta.nextCursor, loadingMoreMembers, storeFilter]);

  // O(1) incremental projections powered by IncrementalAnalyticsState & server precomputed bundle
  // Exact-match validation: a bundle is only reused when revision, store filter,
  // overload threshold and trend metric all match the current view exactly.
  const matchingOverviewBundle =
    overviewBundle &&
    overviewBundle.storeFilter === storeFilter &&
    overviewBundle.overloadThresholdPct === overloadThresholdPct &&
    overviewBundle.metric === trendMetric &&
    (overviewBundle.revision === undefined ||
      snapshot?.revision === undefined ||
      overviewBundle.revision === snapshot.revision)
      ? overviewBundle
      : null;

  const heatmapRows = useMemo(() => {
    if (matchingOverviewBundle?.heatmapRows) return matchingOverviewBundle.heatmapRows;
    if (!snapshot) return [];
    void analyticsEpoch;
    const inc = incrementalRef.current;
    if (inc) {
      return projectIncrementalStoreHeatmap(inc, snapshot.stores, overloadThresholdPct);
    }
    return computeStoreHeatmap(snapshot.stores, snapshot.orders, overloadThresholdPct);
  }, [matchingOverviewBundle, snapshot, overloadThresholdPct, analyticsEpoch]);

  const overloadedStores = useMemo(
    () => heatmapRows.filter((r) => r.busyLevel === 'overload'),
    [heatmapRows],
  );

  const precomputedOverviewMetrics = useMemo(() => {
    if (matchingOverviewBundle?.overviewMetrics) return matchingOverviewBundle.overviewMetrics;
    if (!snapshot || !incrementalRef.current) return undefined;
    void analyticsEpoch;
    return projectIncrementalOverviewMetrics(incrementalRef.current, storeFilter);
  }, [matchingOverviewBundle, snapshot, storeFilter, analyticsEpoch]);

  const precomputedStoreSummaries = useMemo(() => {
    if (matchingOverviewBundle?.storeSummaries) return matchingOverviewBundle.storeSummaries;
    if (!snapshot || !incrementalRef.current) return undefined;
    void analyticsEpoch;
    return projectIncrementalStoreSummaries(incrementalRef.current, snapshot.stores);
  }, [matchingOverviewBundle, snapshot, analyticsEpoch]);

  const precomputedOrderDistribution = useMemo(() => {
    if (matchingOverviewBundle?.orderDistribution) return matchingOverviewBundle.orderDistribution;
    if (!snapshot || !incrementalRef.current) return undefined;
    void analyticsEpoch;
    return projectIncrementalOrderStatusDistribution(incrementalRef.current, storeFilter);
  }, [matchingOverviewBundle, snapshot, storeFilter, analyticsEpoch]);

  const precomputedStoreEfficiency = useMemo(() => {
    if (matchingOverviewBundle?.storeEfficiency) return matchingOverviewBundle.storeEfficiency;
    if (!snapshot || !incrementalRef.current) return undefined;
    void analyticsEpoch;
    return projectIncrementalStoreEfficiencyInsights(incrementalRef.current, snapshot.stores, storeFilter);
  }, [matchingOverviewBundle, snapshot, storeFilter, analyticsEpoch]);

  const precomputedDishSalesTrends = useMemo(() => {
    if (!snapshot || !incrementalRef.current || activeTab !== 'dishes') return undefined;
    void analyticsEpoch;
    return projectIncrementalDishSalesTrends(incrementalRef.current, snapshot.dishes, storeFilter);
  }, [snapshot, storeFilter, analyticsEpoch, activeTab]);

  const dishCountByStore = useMemo(() => {
    const counts = new Map<StoreId, number>();
    if (!snapshot) return counts;
    for (let i = 0; i < snapshot.dishes.length; i++) {
      const sid = snapshot.dishes[i].storeId;
      counts.set(sid, (counts.get(sid) ?? 0) + 1);
    }
    return counts;
  }, [snapshot?.dishes]);

  const pendingKitchenCount = useMemo(() => {
    let total = 0;
    for (let i = 0; i < heatmapRows.length; i++) {
      const r = heatmapRows[i];
      if (storeFilter === 'all' || r.storeId === storeFilter) {
        total += r.activeCount;
      }
    }
    return total;
  }, [heatmapRows, storeFilter]);

  const syncSpeechVoices = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const rawVoices = window.speechSynthesis.getVoices() ?? [];
    setSpeechVoices(
      rawVoices.map((v) => ({
        voiceURI: v.voiceURI,
        name: v.name,
        lang: v.lang,
        default: v.default,
        localService: v.localService,
      })),
    );
  }, []);

  useEffect(() => {
    syncSpeechVoices();
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', syncSpeechVoices);
      return () => synth.removeEventListener('voiceschanged', syncSpeechVoices);
    }
    return undefined;
  }, [syncSpeechVoices]);

  const speakWithVoiceConfig = useCallback(
    (message: string, presetOverride?: VoicePresetId) => {
      if (
        typeof window === 'undefined' ||
        !('speechSynthesis' in window) ||
        typeof SpeechSynthesisUtterance === 'undefined'
      ) {
        return;
      }
      const preset = presetOverride ?? voicePresetId;
      const rawVoices = window.speechSynthesis.getVoices() ?? [];
      const descriptors: SpeechVoiceDescriptor[] = rawVoices.map((v) => ({
        voiceURI: v.voiceURI,
        name: v.name,
        lang: v.lang,
        default: v.default,
        localService: v.localService,
      }));
      const config = resolveSpeechSynthesisConfig(preset, selectedVoiceURI, descriptors);
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(message);
      utterance.lang = config.lang;
      utterance.rate = config.rate;
      utterance.pitch = config.pitch;
      utterance.volume = config.volume;
      if (config.matchedVoiceURI) {
        const matchedObj = rawVoices.find((v) => v.voiceURI === config.matchedVoiceURI);
        if (matchedObj) {
          utterance.voice = matchedObj;
        }
      }
      window.speechSynthesis.speak(utterance);
    },
    [voicePresetId, selectedVoiceURI],
  );

  const prevVoiceAlertEnabledRef = useRef(voiceAlertEnabled);

  // Global SCADA hysteresis + cooldown voice & chime monitor (audio/card only; visual overload pill stays decoupled)
  useEffect(() => {
    const wasEnabled = prevVoiceAlertEnabledRef.current;
    prevVoiceAlertEnabledRef.current = voiceAlertEnabled;
    if (!voiceAlertEnabled) {
      if (wasEnabled) {
        const resetState = createInitialVoiceAlertState();
        voiceStateRef.current = resetState;
        setVoiceAlertState((prev) =>
          isVoiceAlertStateEqual(prev, resetState) ? prev : resetState,
        );
        setLastAlertText('');
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
      }
      return;
    }
    if (heatmapRows.length === 0) return;

    const nowMs = Date.now() + serverOffsetMs;
    const { nextState, activeLatchedRows, storesToAnnounce } = evaluateVoiceAlertCycle(
      heatmapRows,
      voiceStateRef.current,
      nowMs,
      180_000,
      overloadThresholdPct,
    );
    if (!isVoiceAlertStateEqual(voiceStateRef.current, nextState)) {
      voiceStateRef.current = nextState;
    }
    setVoiceAlertState((prev) => (isVoiceAlertStateEqual(prev, nextState) ? prev : nextState));

    if (activeLatchedRows.length === 0) {
      setLastAlertText((prev) => (prev === '' ? prev : ''));
      setEmergencyTrackedStores((prev) => {
        if (prev.length === 0) return prev;
        const filtered = prev.filter(
          (id) => heatmapRows.find((r) => r.storeId === id)?.busyLevel === 'overload',
        );
        return filtered.length === prev.length ? prev : filtered;
      });
    } else if (storesToAnnounce.length > 0) {
      const names = storesToAnnounce.map((r) => r.shortName);
      const message = buildVoiceAlertMessage(names, voicePresetId);
      setLastAlertText(`${names.join('、')} 超负荷告警已触发`);
      setDispatchError('');
      setEmergencyTrackedStores((prev) =>
        Array.from(
          new Set([
            ...prev,
            ...activeLatchedRows.map((r) => r.storeId),
            ...storesToAnnounce.map((r) => r.storeId),
          ]),
        ),
      );
      setEmergencyModalOpen(true);
      playChimeFallback();
      speakWithVoiceConfig(message);
    }
  }, [
    voiceAlertEnabled,
    heatmapRows,
    serverOffsetMs,
    alertEvalNonce,
    overloadThresholdPct,
    voicePresetId,
    speakWithVoiceConfig,
  ]);

  // Dynamic snooze queue live countdown & exact expiry trigger
  useEffect(() => {
    if (!voiceAlertEnabled || voiceAlertState.snoozeQueue.length === 0) return;
    const nowMs = Date.now() + serverOffsetMs;
    const earliestExpiry = voiceAlertState.snoozeQueue[0]?.snoozedUntil ?? 0;
    const msUntilExpiry = Math.max(50, earliestExpiry - nowMs + 50);

    const expiryTimer = window.setTimeout(() => {
      bumpScadaClock();
      setAlertEvalNonce((n) => n + 1);
    }, msUntilExpiry);

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        bumpScadaClock();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      window.clearTimeout(expiryTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [voiceAlertEnabled, voiceAlertState.snoozeQueue, serverOffsetMs]);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const activeSnoozeQueue = useMemo(() => {
    if (!voiceAlertEnabled || voiceAlertState.snoozeQueue.length === 0) {
      return EMPTY_SNOOZE_QUEUE;
    }
    void scadaClockTick;
    const next = getActiveSnoozeQueue(voiceAlertState, Date.now() + serverOffsetMs);
    return next.length > 0 ? next : EMPTY_SNOOZE_QUEUE;
  }, [voiceAlertEnabled, voiceAlertState, serverOffsetMs, scadaClockTick]);

  const unackedOverloadRows = useMemo(() => {
    const snoozedSet = new Set(activeSnoozeQueue.map((item) => item.storeId));
    return heatmapRows.filter(
      (r) =>
        Boolean(voiceAlertState.latchedStores[r.storeId]) && !snoozedSet.has(r.storeId),
    );
  }, [heatmapRows, voiceAlertState.latchedStores, activeSnoozeQueue]);

  const handleSnoozeStore = useCallback(
    (storeId: StoreId, shortName: string) => {
      const nowMs = Date.now() + serverOffsetMs;
      const next = snoozeStoreAlert(
        voiceStateRef.current,
        { storeId, shortName },
        nowMs,
        STORE_SNOOZE_DURATION_MS,
      );
      voiceStateRef.current = next;
      setVoiceAlertState(next);
      setEmergencyTrackedStores((prev) => prev.filter((id) => id !== storeId));
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      showNotice(`已将「${shortName}」加入动态静音队列（仅该门店静音 15 分钟）`);
    },
    [serverOffsetMs, showNotice],
  );

  const handleUnsnoozeStore = useCallback(
    (storeId: StoreId, shortName: string) => {
      const nowMs = Date.now() + serverOffsetMs;
      const next = unsnoozeStoreAlert(voiceStateRef.current, storeId, nowMs);
      voiceStateRef.current = next;
      setVoiceAlertState(next);
      setAlertEvalNonce((n) => n + 1);
      showNotice(`已恢复「${shortName}」语音告警监测`);
    },
    [serverOffsetMs, showNotice],
  );

  const handleInspectOverloadAlert = useCallback(
    (storeId: StoreId, shortName: string) => {
      setShakingAlert((prev) => ({ storeId, nonce: (prev?.nonce ?? 0) + 1 }));
      setEmergencyModalOpen(false);
      startTransition(() => {
        setStoreFilter(storeId);
        setOrdersOverdueOnly(true);
        setOrdersFocusNonce((n) => n + 1);
        setActiveTab('orders');
      });
      showNotice(`已跳转并聚焦「${shortName}」当前超时订单列表`);
    },
    [showNotice],
  );

  const emergencyRows = useMemo(
    () =>
      getEmergencyCenterRows(
        heatmapRows,
        emergencyTrackedStores,
        activeSnoozeQueue.map((s) => s.storeId),
      ),
    [heatmapRows, emergencyTrackedStores, activeSnoozeQueue],
  );

  const handleDispatchStaff = useCallback(
    async (storeId: StoreId, shortName: string) => {
      setDispatchingStoreId(storeId);
      setDispatchError('');
      try {
        await runTrackedMutation(async () => {
          const res = await adminApi.dispatchStoreStaff(storeId, {
            addedStaff: 2,
            capacityBoost: 4,
          });
          syncRevision(res.revision);
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  stores: prev.stores.map((s) => (s.id === res.store.id ? res.store : s)),
                  staffDispatches: res.staffDispatches,
                }
              : prev,
          );
          setDispatchedInSession((prev) => ({
            ...prev,
            [storeId]: res.dispatchRecord,
          }));
          setEmergencyTrackedStores((prev) =>
            prev.includes(storeId) ? prev : [...prev, storeId],
          );
          if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            window.speechSynthesis.cancel();
          }
          showNotice(
            `已向「${shortName}」调配 2 名人手（产能 ${res.dispatchRecord.previousCapacity} → ${res.dispatchRecord.newCapacity}）`,
          );
        });
      } catch (err) {
        setDispatchError(err instanceof Error ? err.message : '一键调配人手失败');
      } finally {
        setDispatchingStoreId(null);
      }
    },
    [runTrackedMutation, showNotice, syncRevision],
  );

  const handleGenerateRestockOrder = useCallback(async () => {
    setGeneratingRestock(true);
    try {
      await runTrackedMutation(async () => {
        const res = await adminApi.createRestockOrder(storeFilterRef.current);
        syncRevision(res.revision);
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                restockOrders: res.restockOrders,
              }
            : prev,
        );
        showNotice(
          `已生成补货单 ${res.restockOrder.id}（${res.restockOrder.scopeLabel} · 共 ${res.restockOrder.totalRestockPortions} 份，已同步采购端）`,
        );
      });
    } catch (err) {
      showNotice(err instanceof Error ? err.message : '生成补货单失败');
    } finally {
      setGeneratingRestock(false);
    }
  }, [runTrackedMutation, showNotice, syncRevision]);

  const handleSelectNavTab = useCallback((tab: NavTab) => {
    startTransition(() => {
      if (tab === 'orders') {
        setOrdersOverdueOnly(false);
      }
      setActiveTab(tab);
    });
  }, []);

  const handleSelectStore = useCallback((nextStore: StoreId | 'all') => {
    startTransition(() => {
      setStoreFilter(nextStore);
    });
  }, []);

  const handleToggleVoiceAlert = useCallback(() => {
    setVoiceAlertEnabled((prev) => !prev);
  }, []);

  const handleChangeOverloadThreshold = useCallback((nextValue: number) => {
    const clamped = clampOverloadThresholdPct(nextValue);
    setOverloadThresholdPct(clamped);
    try {
      window.localStorage.setItem(OVERLOAD_THRESHOLD_STORAGE_KEY, String(clamped));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleChangeVoicePreset = useCallback(
    (nextPresetId: VoicePresetId) => {
      setVoicePresetId(nextPresetId);
      try {
        window.localStorage.setItem(VOICE_PRESET_STORAGE_KEY, nextPresetId);
      } catch {
        // Ignore storage errors
      }
      const config = resolveSpeechSynthesisConfig(nextPresetId, selectedVoiceURI, speechVoices);
      showNotice(`已切换语音播报音色预设：${config.preset.label}`);
    },
    [selectedVoiceURI, speechVoices, showNotice],
  );

  const handleChangeSelectedVoiceURI = useCallback((nextURI: string) => {
    setSelectedVoiceURI(nextURI || 'auto');
    try {
      window.localStorage.setItem(VOICE_URI_STORAGE_KEY, nextURI || 'auto');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handlePreviewVoiceAlert = useCallback(() => {
    const previewText = buildVoicePreviewText(voicePresetId);
    playChimeFallback();
    speakWithVoiceConfig(previewText, voicePresetId);
    showNotice(previewText);
  }, [voicePresetId, speakWithVoiceConfig, showNotice]);

  const handleOpenEmergencyModal = useCallback(() => {
    setDispatchError('');
    setEmergencyTrackedStores((prev) =>
      Array.from(new Set([...prev, ...overloadedStores.map((r) => r.storeId)])),
    );
    setEmergencyModalOpen(true);
  }, [overloadedStores]);

  const handleCloseEmergencyModal = useCallback(() => {
    setEmergencyModalOpen(false);
    setEmergencyTrackedStores((prev) =>
      prev.filter((id) => heatmapRows.find((r) => r.storeId === id)?.busyLevel === 'overload'),
    );
  }, [heatmapRows]);

  // Stable CommandPalette callbacks (no inline closures recreated per render)
  const handlePaletteClose = useCallback(() => setCommandPaletteOpen(false), []);
  const handlePaletteToggleDishSoldOut = useCallback(
    (dish: AdminDish) => void handleUpdateDish(dish.id, { available: !dish.available }),
    [handleUpdateDish],
  );
  const handlePaletteOpenNewOrder = useCallback(() => {
    handleSelectNavTab('orders');
    window.setTimeout(() => window.dispatchEvent(new CustomEvent('kds:new-order')), 40);
  }, [handleSelectNavTab]);
  const handlePaletteBatchUrge = useCallback(
    () => void handleBatchUrgeOrders(storeFilterRef.current),
    [handleBatchUrgeOrders],
  );
  const overdueCookingCount = useMemo(() => {
    if (!snapshot || !incrementalRef.current) return 0;
    void analyticsEpoch;
    return projectIncrementalOverdueOrders(
      incrementalRef.current,
      storeFilter,
      Date.now() + serverOffsetMs,
    ).length;
  }, [snapshot, incrementalRef.current, storeFilter, serverOffsetMs, analyticsEpoch]);

  useEffect(() => {
    const TAB_KEYS: Record<string, NavTab> = {
      '1': 'overview',
      '2': 'orders',
      '3': 'dishes',
      '4': 'members',
      '5': 'content',
      '6': 'stores',
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // Cmd/Ctrl+K always toggles CommandPalette; Escape always closes topmost modal
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
        } else if (emergencyModalOpen) {
          handleCloseEmergencyModal();
        } else if (storeSheetOpen) {
          setStoreSheetOpen(false);
        } else {
          window.dispatchEvent(new CustomEvent('kds:escape'));
        }
        return;
      }
      // Guard: never hijack Alt+E, Alt+0..5, or single-key shortcuts while user is typing
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTyping) return;

      if (
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        (e.key.toLowerCase() === 'e' || e.code === 'KeyE')
      ) {
        e.preventDefault();
        if (emergencyModalOpen) {
          handleCloseEmergencyModal();
        } else {
          handleOpenEmergencyModal();
        }
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && /^[0-5]$/.test(e.key)) {
        e.preventDefault();
        const idx = Number(e.key);
        if (idx === 0) {
          handleSelectStore('all');
        } else if (snapshot?.stores[idx - 1]) {
          handleSelectStore(snapshot.stores[idx - 1].id);
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (commandPaletteOpen || emergencyModalOpen || storeSheetOpen) return;

      if (TAB_KEYS[e.key]) {
        e.preventDefault();
        handleSelectNavTab(TAB_KEYS[e.key]);
        return;
      }
      if (e.key === '/') {
        const searchEl = document.querySelector<HTMLInputElement>('[data-kds-search="true"]');
        if (searchEl) {
          e.preventDefault();
          searchEl.focus();
          searchEl.select();
        }
        return;
      }
      if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleSelectNavTab('orders');
        window.setTimeout(() => window.dispatchEvent(new CustomEvent('kds:new-order')), 40);
        return;
      }
      if (e.key.toLowerCase() === 'u') {
        e.preventDefault();
        void handleBatchUrgeOrders(storeFilterRef.current);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    commandPaletteOpen,
    storeSheetOpen,
    emergencyModalOpen,
    snapshot?.stores,
    handleCloseEmergencyModal,
    handleOpenEmergencyModal,
    handleSelectNavTab,
    handleSelectStore,
    handleBatchUrgeOrders,
  ]);

  return (
    <div className="min-h-dvh flex flex-col bg-xuan text-lacquer relative overflow-x-clip">
      {/* Whisper-Quiet Xuan-Paper Pattern Watermarks (Inline SVG — 0 network bytes, non-LCP) */}
      <svg
        aria-hidden="true"
        viewBox="0 0 160 96"
        fill="none"
        className="pointer-events-none select-none absolute top-14 -right-6 w-60 lg:w-72 h-auto text-[#8A6D3B] opacity-[0.042] z-0"
      >
        <path
          d="M8 8h144v80H8V8zm14 14v52h116V22H22zm14 14h88v24H36V36zm14 10v4h60v-4H50z"
          stroke="currentColor"
          strokeWidth="2.2"
        />
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 120 120"
        fill="none"
        className="pointer-events-none select-none absolute bottom-14 md:bottom-2 -left-8 w-52 lg:w-64 h-auto text-[#8A6D3B] opacity-[0.038] z-0"
      >
        <path
          d="M60 16l8 12-8 4-8-4 8-12zm0 16c22 0 38 16 38 38s-16 36-38 36-38-14-38-36 16-38 38-38zm0 14c-13 0-24 10-24 24s11 22 24 22 24-9 24-22-11-24-24-24z"
          stroke="currentColor"
          strokeWidth="2"
        />
      </svg>

      {/* Isolated Auto-Fade Toast Banner (0 App re-renders when showing/hiding) */}
      <ToastBanner />

      {/* Flagship Editorial Masthead Bar (Pure CSS Frosted Glass + Antique-Gold Hairline) */}
      <header className="sticky top-0 z-30 h-14 md:h-[66px] yb-frost-light border-x-0 border-t-0 border-b border-xuan-hairline/80">
        {/* Top 2px Obsidian & Antique-Gold Lacquer Trim */}
        <div
          aria-hidden="true"
          className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-lacquer via-gold to-lacquer opacity-85"
        />

        <div className="max-w-[1440px] mx-auto w-full h-full px-4 xl:px-8 flex items-center justify-between gap-2 xl:gap-4">
          {/* Left: Calligraphy Logo + Editorial Store Selector + SSE Live Telemetry Pill */}
          <div className="flex items-center gap-2 lg:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => handleSelectNavTab('overview')}
              aria-label="返回何世榴总览"
              className="flex items-center shrink-0 group py-1"
            >
              <img
                src={resolveAssetUrl('/assets/heshiliu-gold-horizontal.webp')}
                alt="何世榴"
                width={699}
                height={208}
                fetchPriority="high"
                referrerPolicy="no-referrer"
                decoding="async"
                className="h-7 lg:h-8 w-auto object-contain group-hover:scale-[1.03] transition-transform"
              />
            </button>
            <div className="hidden lg:block h-5 w-px bg-gradient-to-b from-transparent via-[#C9A86A]/70 to-transparent mx-0.5 shrink-0" />
            <button
              type="button"
              onClick={() => setStoreSheetOpen(true)}
              aria-label="切换门店"
              className="craft-press inline-flex items-center gap-1 lg:gap-1.5 px-2.5 lg:px-3 py-1.5 rounded-full bg-xuan-paper/90 hover:bg-xuan-paper border border-[#D9CCB4] hover:border-gold/65 shadow-[0_1px_2px_rgba(26,23,21,0.05)] text-[11px] lg:text-xs text-[#3A3027] transition truncate max-w-[138px] lg:max-w-[170px] xl:max-w-[205px]"
            >
              <MapPin className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" strokeWidth={1.85} />
              <span className="font-serif-sc font-bold truncate">{activeStoreLabel}</span>
              <ChevronRight className="w-3 h-3 lg:w-3.5 lg:h-3.5 text-gold shrink-0" />
            </button>

            {/* SSE Live Synchronization Telemetry Badge */}
            <div
              role="status"
              aria-label={
                sseStatus === 'live'
                  ? '实时数据通道已连接'
                  : sseStatus === 'reconnecting'
                    ? '实时数据通道重连中'
                    : '实时数据通道连接中'
              }
              title={
                IS_STATIC_DEMO
                  ? 'GitHub Pages 静态交互演示版（改动保存于当前浏览器本地）'
                  : sseStatus === 'live'
                    ? 'SSE 实时同步已连接'
                    : sseStatus === 'reconnecting'
                      ? 'SSE 连接中断，正在自动重连'
                      : '正在建立 SSE 实时同步通道'
              }
              className={`hidden md:inline-flex items-center gap-1.5 px-2 xl:px-2.5 py-1 rounded-full border text-[11px] font-serif-sc shrink-0 transition ${
                sseStatus === 'live'
                  ? 'bg-[#EDF7F1]/90 border-jade/30 text-jade-deep'
                  : sseStatus === 'reconnecting'
                    ? 'bg-[#FEF3C7]/90 border-gold-deep/35 text-[#92400E]'
                    : 'bg-xuan-sand/90 border-[#D9CCB4] text-ink-variant'
              }`}
            >
              <span
                aria-hidden="true"
                className={`yb-live-dot shrink-0 ${
                  sseStatus === 'live'
                    ? 'bg-jade text-jade'
                    : sseStatus === 'reconnecting'
                      ? 'bg-gold text-gold'
                      : 'bg-gold text-gold'
                }`}
              />
              <span className="hidden xl:inline font-bold tracking-[0.02em]">
                {IS_STATIC_DEMO
                  ? '静态演示版'
                  : sseStatus === 'live'
                    ? '实时同步'
                    : sseStatus === 'reconnecting'
                      ? '重连中'
                      : '连接中'}
              </span>
            </div>
          </div>

          {/* Center: Sliding Obsidian-Lacquer Capsule Navigation (Tablet & Desktop) */}
          <nav
            aria-label="主导航"
            className="hidden md:grid relative grid-cols-6 items-center p-1 rounded-full bg-[#E9E0CF]/88 border border-[#D8CBB3] shadow-[inset_0_1px_2px_rgba(26,23,21,0.08)] w-[396px] xl:w-[504px] shrink-0"
          >
            <div className="pointer-events-none absolute inset-1 z-0">
              <div
                className="yb-dock-pill w-1/6 h-full"
                style={{ transform: `translateX(${activeNavIndex * 100}%)` }}
              >
                <div className="w-full h-full rounded-full bg-gradient-to-b from-lacquer-raised to-lacquer-deep shadow-[0_3px_10px_-2px_rgba(26,23,21,0.45),inset_0_1px_0_rgba(226,194,133,0.28)] border border-gold-light/42" />
              </div>
            </div>
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onPointerEnter={() => prefetchTabChunk(item.id)}
                  onFocus={() => prefetchTabChunk(item.id)}
                  onClick={() => handleSelectNavTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative z-10 h-8 lg:h-9 flex items-center justify-center gap-1.5 rounded-full text-xs lg:text-[13px] font-serif-sc font-bold transition-colors whitespace-nowrap ${
                    active ? 'text-on-lacquer' : 'text-[#625546] hover:text-lacquer'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                      active ? 'text-gold-soft' : ''
                    }`}
                    strokeWidth={1.8}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Cmd+K Trigger + Decoupled Overload Incident Pill + Global SCADA Voice Toggle + Live Kitchen Counter Shortcut */}
          <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              title="全局命令面板 (Cmd/Ctrl+K)"
              className="craft-press hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs bg-xuan-paper border border-xuan-hairline text-ink-variant hover:text-ink hover:border-gold transition whitespace-nowrap"
            >
              <span className="font-mono-num text-[11px]">⌘K</span>
            </button>
            {overloadedStores.length > 0 && (
              <button
                type="button"
                data-testid="global-overload-pill"
                onPointerEnter={() => void loadEmergencyCenterModal()}
                onFocus={() => void loadEmergencyCenterModal()}
                onClick={handleOpenEmergencyModal}
                title={`紧急调配中心（Alt+E）· 当前 ${overloadedStores.length} 家门店超负荷`}
                aria-label={`紧急调配：当前 ${overloadedStores.length} 家门店超负荷（快捷键 Alt+E）`}
                className="craft-press inline-flex items-center gap-1.5 px-2.5 lg:px-3 py-1.5 rounded-full text-xs font-serif-sc font-bold bg-vermilion hover:bg-vermilion-deep text-on-lacquer border border-[#F59B92]/45 shadow-[0_2px_10px_rgba(181,50,38,0.32)] transition whitespace-nowrap"
              >
                <span className="yb-live-dot shrink-0 bg-[#FDE68A] text-[#FDE68A]" aria-hidden="true" />
                <span aria-hidden="true">🔥</span>
                <span className="font-mono-num tabular-nums">{overloadedStores.length}家超负荷</span>
                <span className="hidden xl:inline text-[#FDE68A]">· 紧急调配</span>
              </button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={voiceAlertEnabled}
              aria-label="全局语音告警开关"
              onClick={() => setVoiceAlertEnabled((prev) => !prev)}
              className={`craft-press hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-serif-sc font-bold border transition whitespace-nowrap ${
                voiceAlertEnabled
                  ? 'yb-btn-lacquer'
                  : 'bg-xuan-paper/85 border-[#D8CBB3] text-ink-variant hover:text-lacquer hover:border-gold/60'
              }`}
            >
              {voiceAlertEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-gold-soft shrink-0" strokeWidth={1.8} />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-ink-faint shrink-0" strokeWidth={1.8} />
              )}
              <span className={overloadedStores.length > 0 ? 'hidden xl:inline' : 'hidden lg:inline'}>
                播报
              </span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono-num tabular-nums ${
                  voiceAlertEnabled
                    ? 'bg-vermilion text-on-lacquer'
                    : 'bg-xuan-sand text-ink-muted'
                }`}
              >
                {voiceAlertEnabled ? 'ON' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectNavTab('orders')}
              className={`craft-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-serif-sc font-bold transition whitespace-nowrap ${
                pendingKitchenCount > 0
                  ? 'yb-btn-vermilion'
                  : 'bg-xuan-paper/85 border border-[#D8CBB3] text-ink-variant hover:text-lacquer hover:border-gold/60'
              }`}
            >
              <ChefHat className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
              <span>待出菜</span>
              <span className="font-mono-num tabular-nums">{pendingKitchenCount}</span>
            </button>
          </div>
        </div>
        <div className="yb-gold-rule absolute bottom-0 left-0 right-0 opacity-75" />
      </header>

      {/* Inline Live-Load Store Pill Rail (Desktop/Tablet) — directly under the masthead */}
      {snapshot && heatmapRows.length > 0 && (
        <div className="hidden md:block border-b border-xuan-border bg-xuan-warm/90 px-4 py-1.5 relative z-20">
          <div className="max-w-[1440px] mx-auto flex items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => handleSelectStore('all')}
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc font-bold whitespace-nowrap transition-colors ${
                storeFilter === 'all'
                  ? 'bg-lacquer text-gold-soft'
                  : 'bg-xuan-paper border border-xuan-hairline text-ink-variant hover:text-ink'
              }`}
            >
              全部门店
            </button>
            {heatmapRows.map((row) => {
              const active = storeFilter === row.storeId;
              const isOver = row.busyLevel === 'overload';
              return (
                <button
                  key={row.storeId}
                  type="button"
                  onClick={() => handleSelectStore(row.storeId)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc font-bold whitespace-nowrap border transition-colors ${
                    active
                      ? 'bg-lacquer text-on-lacquer border-gold'
                      : isOver
                        ? 'bg-vermilion-soft text-vermilion border-vermilion/40'
                        : 'bg-xuan-paper text-ink-variant border-xuan-hairline hover:text-ink'
                  }`}
                >
                  <span>{row.shortName}</span>
                  <span className="font-mono-num tabular-nums text-[10px] opacity-85">
                    {row.loadPct}% · {row.activeCount}单
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Per-Store Alert Prompt Cards & Dynamic 15-Min Snooze Queue (Visible across ALL tabs) */}
      {voiceAlertEnabled && (unackedOverloadRows.length > 0 || activeSnoozeQueue.length > 0) && (
        <section
          aria-label="门店语音告警与动态静音队列"
          className="relative z-20 bg-xuan-sand/90 backdrop-blur-md border-b border-xuan-hairline px-4 lg:px-8 py-3"
        >
          <div className="max-w-[1440px] mx-auto space-y-2.5">
            {unackedOverloadRows.length > 0 && (
              <Suspense fallback={null}>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {unackedOverloadRows.map((row) => (
                    <OverloadAlertCard
                      key={row.storeId}
                      row={row}
                      todayOrders={snapshot?.orders ?? EMPTY_ORDERS}
                      dishes={snapshot?.dishes ?? EMPTY_DISHES}
                      latchedAtMs={voiceAlertState.latchedAt?.[row.storeId]}
                      overloadThresholdPct={overloadThresholdPct}
                      serverOffsetMs={serverOffsetMs}
                      isShaking={shakingAlert?.storeId === row.storeId}
                      onInspect={handleInspectOverloadAlert}
                      onSnooze={handleSnoozeStore}
                    />
                  ))}
                </div>
              </Suspense>
            )}
            {unackedOverloadRows.length > 0 && !emergencyModalOpen && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setEmergencyModalOpen(true)}
                  className="craft-press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full yb-btn-lacquer text-[11px] font-serif-sc font-bold transition"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-gold-soft" />
                  打开紧急处理中心 ({unackedOverloadRows.length})
                </button>
              </div>
            )}

            {activeSnoozeQueue.length > 0 && (
              <div
                aria-label="动态静音队列"
                data-testid="dynamic-snooze-queue"
                className="yb-card-xuan flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-[10px] text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 font-serif-sc font-bold text-ink-strong text-[11px]">
                    <Clock className="w-3.5 h-3.5 text-gold" />
                    动态静音队列 ({activeSnoozeQueue.length})
                  </span>
                  {activeSnoozeQueue.map((item) => (
                    <span
                      key={item.storeId}
                      data-testid={`snooze-item-${item.storeId}`}
                      className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-0.5 rounded-full bg-xuan border border-xuan-hairline text-[11px] text-ink-strong"
                    >
                      <span className="font-serif-sc font-bold">{item.shortName}</span>
                      <span className="font-mono-num tabular-nums text-ink-muted">
                        余 {item.remainingMinutes}m
                      </span>
                      <button
                        type="button"
                        onClick={() => handleUnsnoozeStore(item.storeId, item.shortName)}
                        aria-label={`恢复 ${item.shortName} 语音告警`}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-serif-sc font-bold text-vermilion hover:bg-vermilion-soft transition"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        恢复
                      </button>
                    </span>
                  ))}
                </div>
                <span className="text-[11px] text-ink-muted">
                  单店独立静音 15 分钟 · 到期自动移出队列
                </span>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Main Workspace */}
      <main className="relative z-10 flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5 md:py-6 pb-24 md:pb-10">
        {loading ? (
          <div className="space-y-5" aria-busy="true" aria-label="加载中">
            <div className="h-9 w-56 bg-[#EAE1D1] rounded-full animate-pulse" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="yb-card-elevated h-28 animate-pulse"
                />
              ))}
            </div>
            <div className="yb-card-elevated h-72 animate-pulse" />
          </div>
        ) : loadError || !snapshot ? (
          <div className="yb-card-elevated p-8 text-center">
            <p className="text-sm text-[var(--status-danger)] font-serif-sc">{loadError || '数据加载失败'}</p>
            <button
              type="button"
              onClick={() => fetchBootstrap(false)}
              className="craft-press mt-4 px-4.5 py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion"
            >
              重新加载
            </button>
          </div>
        ) : (
          <WorkspaceErrorBoundary resetKey={activeTab}>
            <Suspense
              fallback={
                <div className="space-y-4" aria-busy="true" aria-label="视图切换加载中">
                  <div className="yb-card-elevated h-16 animate-pulse" />
                  <div className="yb-card-elevated h-60 animate-pulse" />
                </div>
              }
            >
              {activeTab === 'overview' && (
                <div className="yb-view-enter">
                  <OverviewView
                    stores={snapshot.stores}
                    dishes={snapshot.dishes}
                    orders={snapshot.orders}
                    yesterdayOrders={snapshot.yesterdayOrders ?? EMPTY_ORDERS}
                    precomputedHeatmapRows={heatmapRows}
                    precomputedOverviewMetrics={precomputedOverviewMetrics}
                    precomputedStoreSummaries={precomputedStoreSummaries}
                    precomputedBundle={matchingOverviewBundle ?? undefined}
                    trendMetric={trendMetric}
                    onChangeTrendMetric={setTrendMetric}
                    onRequestFullOverviewBundle={handleRequestFullOverviewBundle}
                    members={snapshot.members}
                    signageBoards={snapshot.signageBoards}
                    collabTasks={snapshot.collabTasks}
                    restockOrders={snapshot.restockOrders ?? EMPTY_RESTOCK_ORDERS}
                    generatingRestock={generatingRestock}
                    storeFilter={storeFilter}
                    voiceAlertEnabled={voiceAlertEnabled}
                    overloadThresholdPct={overloadThresholdPct}
                    voicePresetId={voicePresetId}
                    selectedVoiceURI={selectedVoiceURI}
                    speechVoices={speechVoices}
                    lastSpokenText={lastAlertText}
                    snoozeQueue={activeSnoozeQueue}
                    onToggleVoiceAlert={handleToggleVoiceAlert}
                    onChangeOverloadThreshold={handleChangeOverloadThreshold}
                    onChangeVoicePreset={handleChangeVoicePreset}
                    onChangeSelectedVoiceURI={handleChangeSelectedVoiceURI}
                    onRefreshSpeechVoices={syncSpeechVoices}
                    onPreviewVoiceAlert={handlePreviewVoiceAlert}
                    onGenerateRestockOrder={handleGenerateRestockOrder}
                    onSelectStore={handleSelectStore}
                    onNavigate={handleSelectNavTab}
                    onAdvanceOrder={handleAdvanceOrder}
                  />
                </div>
              )}

              {activeTab === 'orders' && (
                <div className="yb-view-enter">
                  <OrdersView
                    stores={snapshot.stores}
                    dishes={snapshot.dishes}
                    orders={snapshot.orders}
                    storeFilter={storeFilter}
                    serverOffsetMs={serverOffsetMs}
                    isActive
                    precomputedDistribution={precomputedOrderDistribution}
                    precomputedEfficiency={precomputedStoreEfficiency}
                    ordersTotalCount={ordersPageMeta.totalCount}
                    ordersHasMore={ordersPageMeta.hasMore}
                    onLoadMoreOrders={handleLoadMoreOrders}
                    onFiltersChange={handleOrdersFiltersChange}
                    overdueOnly={ordersOverdueOnly}
                    focusOverdueNonce={ordersFocusNonce}
                    onOverdueOnlyChange={setOrdersOverdueOnly}
                    onAdvanceOrder={handleAdvanceOrder}
                    onCreateOrder={handleCreateOrder}
                    onBatchUrgeOrders={handleBatchUrgeOrders}
                  />
                </div>
              )}

              {activeTab === 'dishes' && (
                <div className="yb-view-enter">
                  <DishesView
                    stores={snapshot.stores}
                    dishes={snapshot.dishes}
                    orders={snapshot.orders}
                    precomputedSalesTrends={precomputedDishSalesTrends}
                    storeFilter={storeFilter}
                    onSelectStore={handleSelectStore}
                    onUpdateDish={handleUpdateDish}
                    onBatchUpdateAvailability={handleBatchUpdateDishAvailability}
                    onRestoreBatchAvailability={handleRestoreDishBatch}
                    onCreateDish={handleCreateDish}
                  />
                </div>
              )}

              {activeTab === 'members' && (
                <div className="yb-view-enter">
                  <MembersView
                    stores={snapshot.stores}
                    members={snapshot.members}
                    membersTotalCount={membersPageMeta.totalCount}
                    membersHasMore={membersPageMeta.hasMore}
                    loadingMoreMembers={loadingMoreMembers}
                    precomputedSummary={membersPageMeta.summary}
                    onLoadMoreMembers={handleLoadMoreMembers}
                    onFiltersChange={handleMembersFiltersChange}
                    storeFilter={storeFilter}
                    onCreateMember={handleCreateMember}
                    onRecharge={handleRechargeMember}
                    onAdjustPoints={handleAdjustMemberPoints}
                    onIssueCoupon={handleIssueMemberCoupon}
                    onAssignPlan={handleAssignMemberPlan}
                  />
                </div>
              )}

              {activeTab === 'content' && (
                <div className="yb-view-enter">
                  <ContentCollabView
                    stores={snapshot.stores}
                    signageBoards={snapshot.signageBoards}
                    collabTasks={snapshot.collabTasks}
                    storeFilter={storeFilter}
                    onGenerateSignage={handleGenerateSignage}
                    onToggleSignage={handleToggleSignage}
                    onCreateCollabTask={handleCreateCollabTask}
                    onUpdateCollabTask={handleUpdateCollabTask}
                  />
                </div>
              )}

              {activeTab === 'stores' && (
                <div className="yb-view-enter">
                  <StoresViView
                    stores={snapshot.stores}
                    themeSpec={snapshot.themeSpec}
                    onUpdateStore={handleUpdateStore}
                    onUpdateTheme={handleUpdateTheme}
                    onExportYanhu={handleExportYanhu}
                  />
                </div>
              )}
            </Suspense>
          </WorkspaceErrorBoundary>
        )}
      </main>

      <footer className="relative z-10 border-t border-xuan-hairline/70 pt-3 pb-[74px] md:pb-3 text-[11px] text-[#786D61]">
        <div className="max-w-[1440px] mx-auto w-full px-4 sm:px-6 lg:px-8 text-center">
          何世榴 · 让川味在时光里生长
          {IS_STATIC_DEMO && ' · 当前为脱敏演示数据 · 改动保存于本地浏览器'}
        </div>
      </footer>

      {/* Mobile Bottom Dock Bar aligned with He Shi Liu Customer App (Frosted Xuan + Lacquer Capsule) */}
      <nav
        aria-label="底部导航"
        className="md:hidden fixed bottom-0 inset-x-0 h-[62px] yb-frost-light border-x-0 border-b-0 border-t border-xuan-hairline px-2 flex items-center z-30"
      >
        <div className="yb-gold-rule absolute top-0 left-0 right-0 opacity-75" />
        <div className="relative grid grid-cols-6 w-full h-11 items-center">
          <div className="pointer-events-none absolute inset-y-0 inset-x-0 z-0">
            <div
              className="yb-dock-pill w-1/6 h-full px-0.5"
              style={{ transform: `translateX(${activeNavIndex * 100}%)` }}
            >
              <div className="w-full h-full rounded-full bg-gradient-to-b from-[#28221D] to-lacquer-deep border border-gold-light/42 shadow-[0_3px_10px_-2px_rgba(26,23,21,0.45)]" />
            </div>
          </div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNavTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative z-10 flex flex-col items-center justify-center gap-0.5 h-full text-[11px] font-serif-sc font-bold transition-colors ${
                  active ? 'text-on-lacquer' : 'text-[#625546]'
                }`}
              >
                <Icon
                  className={`w-4 h-4 ${active ? 'text-gold-soft' : ''}`}
                  strokeWidth={1.75}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Store Selector Sheet (Editorial Lacquer Masthead + Xuan-Paper Drawer) */}
      {storeSheetOpen && snapshot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="store-sheet-title"
          className="yb-backdrop-enter fixed inset-0 bg-[#120F0D]/60 backdrop-blur-[5px] z-50 flex items-end md:items-center md:justify-center md:p-6"
          onClick={(e) => e.target === e.currentTarget && setStoreSheetOpen(false)}
        >
          <div className="yb-modal-enter w-full md:max-w-lg rounded-t-[20px] md:rounded-[18px] bg-xuan-warm text-lacquer border-t md:border border-[#C9A86A]/45 shadow-[0_14px_34px_rgba(10,8,6,0.34),0_32px_68px_-16px_rgba(10,8,6,0.62)] max-h-[82vh] flex flex-col relative overflow-hidden">
            {/* Obsidian-Lacquer Header */}
            <div className="relative px-5 py-4 bg-gradient-to-r from-lacquer via-[#241D18] to-lacquer text-on-lacquer flex items-center justify-between overflow-hidden">
              <svg
                aria-hidden="true"
                viewBox="0 0 160 96"
                fill="none"
                className="pointer-events-none select-none absolute right-6 -top-3 w-32 h-auto text-gold-soft opacity-[0.1]"
              >
                <path
                  d="M8 8h144v80H8V8zm14 14v52h116V22H22zm14 14h88v24H36V36z"
                  stroke="currentColor"
                  strokeWidth="2.2"
                />
              </svg>
              <div className="relative z-10">
                <h2
                  id="store-sheet-title"
                  className="font-serif-sc text-lg font-bold tracking-[0.05em]"
                >
                  选择门店
                </h2>
                <p className="text-[11px] text-[#CFC3B2] mt-0.5">
                  切换直营五店经营视角与后厨调度范围
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStoreSheetOpen(false)}
                aria-label="关闭门店选择"
                className="craft-press relative z-10 w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-gold-soft/25 flex items-center justify-center text-gold-soft transition"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="yb-gold-rule absolute bottom-0 left-0 right-0" />
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-2.5 bg-xuan relative z-10">
              <button
                type="button"
                onClick={() => {
                  handleSelectStore('all');
                  setStoreSheetOpen(false);
                }}
                className={`craft-press w-full text-left p-3.5 rounded-[12px] border transition flex items-center justify-between gap-3 ${
                  storeFilter === 'all'
                    ? 'border-[var(--brand-primary)] bg-xuan-paper ring-1 ring-[var(--brand-primary)]/25 shadow-[var(--shadow-xuan-md)]'
                    : 'border-xuan-border bg-xuan-paper/75 hover:bg-xuan-paper hover:border-gold/55'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-serif-sc font-bold text-sm text-lacquer">全部门店</span>
                    <span className="yb-seal-gold text-[10px]">全域统筹</span>
                  </div>
                  <div className="text-xs text-ink-muted mt-1 font-mono-num tabular-nums">
                    {snapshot.stores.length} 家直营门店 · {snapshot.dishes.length} 道在册菜品
                  </div>
                </div>
                {storeFilter === 'all' && (
                  <span className="w-6 h-6 rounded-full bg-vermilion/12 border border-vermilion/35 flex items-center justify-center shrink-0">
                    <Check className="w-3.5 h-3.5 text-[var(--brand-primary)]" strokeWidth={2.5} />
                  </span>
                )}
              </button>

              {snapshot.stores.map((st) => {
                const active = storeFilter === st.id;
                const dishCount = dishCountByStore.get(st.id) ?? 0;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      handleSelectStore(st.id);
                      setStoreSheetOpen(false);
                    }}
                    className={`craft-press w-full text-left p-3.5 rounded-[12px] border transition flex items-center justify-between gap-3 ${
                      active
                        ? 'border-[var(--brand-primary)] bg-xuan-paper ring-1 ring-[var(--brand-primary)]/25 shadow-[var(--shadow-xuan-md)]'
                        : 'border-xuan-border bg-xuan-paper/75 hover:bg-xuan-paper hover:border-gold/55'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-serif-sc font-bold text-sm text-lacquer truncate">
                        {st.name}
                      </div>
                      <div className="text-xs text-ink-muted mt-1 font-mono-num tabular-nums truncate">
                        {st.city} · {dishCount} 道菜 · 人均 ¥{st.perCapita}
                      </div>
                    </div>
                    {active && (
                      <span className="w-6 h-6 rounded-full bg-vermilion/12 border border-vermilion/35 flex items-center justify-center shrink-0">
                        <Check className="w-3.5 h-3.5 text-[var(--brand-primary)]" strokeWidth={2.5} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {/* Global Cmd/Ctrl+K Command Palette (Lazy-loaded on open) */}
      {commandPaletteOpen && snapshot && (
        <Suspense fallback={null}>
          <CommandPalette
            open={commandPaletteOpen}
            onClose={handlePaletteClose}
            activeTab={activeTab}
            onSelectTab={handleSelectNavTab}
            storeFilter={storeFilter}
            stores={snapshot.stores}
            heatmapRows={heatmapRows}
            dishes={snapshot.dishes}
            overdueCount={overdueCookingCount}
            overloadedCount={overloadedStores.length}
            onSelectStore={handleSelectStore}
            onToggleDishSoldOut={handlePaletteToggleDishSoldOut}
            onOpenNewOrder={handlePaletteOpenNewOrder}
            onBatchUrge={handlePaletteBatchUrge}
            onOpenEmergency={handleOpenEmergencyModal}
          />
        </Suspense>
      )}

      {/* Topmost Centered Store Emergency Handling Center Modal (Lazy-loaded on open) */}
      {emergencyModalOpen && (
        <Suspense fallback={null}>
          <EmergencyCenterModal
            open={emergencyModalOpen}
            rows={emergencyRows}
            todayOrders={snapshot?.orders ?? EMPTY_ORDERS}
            yesterdayOrders={snapshot?.yesterdayOrders ?? EMPTY_ORDERS}
            dishes={snapshot?.dishes}
            serverOffsetMs={serverOffsetMs}
            dispatchedInSession={dispatchedInSession}
            recentDispatches={snapshot?.staffDispatches ?? EMPTY_STAFF_DISPATCHES}
            dispatchingStoreId={dispatchingStoreId}
            dispatchError={dispatchError}
            onDispatchStaff={handleDispatchStaff}
            onInspectOverdueOrders={handleInspectOverloadAlert}
            onSnoozeStore={handleSnoozeStore}
            onClose={handleCloseEmergencyModal}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
