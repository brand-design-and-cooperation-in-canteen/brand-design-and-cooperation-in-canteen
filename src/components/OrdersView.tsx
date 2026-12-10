import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Flame,
  Minus,
  Plus,
  ReceiptText,
  Search,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  computeCookingProgress,
  filterOverdueOrdersForStore,
  getNextOrderStatus,
  getOrderActionLabel,
} from '../lib/adminLogic';
import {
  adjustManualDishQuantity,
  buildManualOrderDraftSummary,
  MAX_MANUAL_ORDER_QTY,
  setManualDishQuantity,
  toggleManualDishSelection,
} from '../lib/manualOrderDraft';
import { fromCents, toCents } from '../lib/money';
import type {
  AdminDish,
  AdminOrder,
  OrderStatus,
  OrderStatusDistribution,
  StoreEfficiencySummary,
  StoreId,
  StoreProfile,
} from '../types/admin';

const EMPTY_ORDER_DISTRIBUTION: OrderStatusDistribution = {
  totalCount: 0,
  activeKitchenCount: 0,
  pendingAccept: 0,
  cooking: 0,
  readyForPickup: 0,
  completed: 0,
  cancelled: 0,
  pendingDishQty: 0,
  cookingDishQty: 0,
  readyDishQty: 0,
};

const EMPTY_STORE_EFFICIENCY: StoreEfficiencySummary = {
  scopeStoreId: 'all',
  overallAvgMinutes: 0,
  peakWindow: '12:00–13:00',
  peakAlertLevel: 'normal',
  alertMessage: '出餐节奏平稳',
  overThresholdCount: 0,
  stores: [],
  hourlyBreakdown: [],
};

interface BatchUrgeFeedback {
  urgedCount: number;
  urgedStoreCount: number;
  totalUrgedDishes: number;
  urgedAt: string;
  orderLabels: string[];
}

export interface OrdersQueryFilters {
  status: '全部' | OrderStatus;
  diningType: '全部' | '堂食' | '自提';
  q: string;
}

interface OrdersViewProps {
  stores: StoreProfile[];
  dishes: AdminDish[];
  orders: AdminOrder[];
  precomputedDistribution?: OrderStatusDistribution;
  precomputedEfficiency?: StoreEfficiencySummary;
  ordersTotalCount?: number;
  ordersHasMore?: boolean;
  loadingMoreOrders?: boolean;
  onLoadMoreOrders?: () => Promise<void> | void;
  onFiltersChange?: (filters: OrdersQueryFilters) => void;
  storeFilter: StoreId | 'all';
  serverOffsetMs?: number;
  isActive?: boolean;
  overdueOnly?: boolean;
  focusOverdueNonce?: number;
  onOverdueOnlyChange?: (next: boolean) => void;
  onAdvanceOrder: (orderId: string, nextStatus: OrderStatus) => Promise<void>;
  onCreateOrder: (payload: {
    storeId: StoreId;
    diningType: '堂食' | '自提';
    tableOrCode: string;
    guestName: string;
    note?: string;
    paidByBalance?: boolean;
    items: { dishId?: string; name: string; photo: string; spec: string; price: number; qty: number }[];
  }) => Promise<void>;
  onBatchUrgeOrders?: (storeFilter: StoreId | 'all') => Promise<{
    orders: AdminOrder[];
    urgedCount: number;
    urgedStoreCount: number;
    totalUrgedDishes: number;
    urgedAt: string;
  }>;
}

const STATUS_TABS: ('全部' | OrderStatus)[] = ['全部', '待接单', '炒制中', '待取餐', '已完成', '已取消'];

const ORDER_WINDOW_BATCH_SIZE = 30;

const STATUS_BADGE_STYLE: Record<OrderStatus, string> = {
  待接单: 'yb-seal-badge text-[11px]',
  炒制中:
    'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc font-bold bg-[#FEF5E4] text-[#9A4B0C] border border-[#B45309]/35',
  待取餐: 'yb-seal-jade text-[11px]',
  已完成:
    'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc font-semibold bg-[#EFE8D8] text-[#6E6050] border border-[#DFD3BD]',
  已取消:
    'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc bg-[#F3EDE1] text-[#9A8E80] border border-[#E5DCCB] line-through',
};

const STATUS_DARK_BADGE_STYLE: Record<OrderStatus, string> = {
  待接单:
    'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc font-bold bg-[#B53226]/90 text-[#FAF7F2] border border-[#F5B7B1]/30',
  炒制中:
    'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc font-bold bg-[#B45309]/90 text-[#FAF7F2] border border-[#FCD34D]/30',
  待取餐:
    'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc font-bold bg-[#2E7D5B]/90 text-[#FAF7F2] border border-[#A7F3D0]/30',
  已完成:
    'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc font-semibold bg-white/10 text-[#D4C5AE] border border-white/15',
  已取消:
    'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc bg-white/5 text-[#9A8E80] border border-white/10 line-through',
};

const STATUS_ACCENT_BAR: Record<OrderStatus, string> = {
  待接单: 'bg-gradient-to-r from-[#C83E30] to-[#B53226]',
  炒制中: 'bg-gradient-to-r from-[#D97706] to-[#B45309]',
  待取餐: 'bg-gradient-to-r from-[#36926B] to-[#2E7D5B]',
  已完成: 'bg-[#C9BCAA]',
  已取消: 'bg-[#DFD6C7]',
};

export const OrdersView: React.FC<OrdersViewProps> = React.memo(({
  stores,
  dishes,
  orders,
  precomputedDistribution,
  precomputedEfficiency,
  ordersTotalCount,
  ordersHasMore = false,
  loadingMoreOrders = false,
  onLoadMoreOrders,
  onFiltersChange,
  storeFilter,
  serverOffsetMs = 0,
  isActive = true,
  overdueOnly = false,
  focusOverdueNonce = 0,
  onOverdueOnlyChange,
  onAdvanceOrder,
  onCreateOrder,
  onBatchUrgeOrders,
}) => {
  const [statusFilter, setStatusFilter] = useState<'全部' | OrderStatus>('全部');
  const [diningFilter, setDiningFilter] = useState<'全部' | '堂食' | '自提'>('全部');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(orders[0]?.id ?? null);
  const [pendingCancelOrderId, setPendingCancelOrderId] = useState<string | null>(null);
  const prevSelectedOrderIdRef = useRef<string | null>(selectedOrderId);
  const [efficiencyPanelOpen, setEfficiencyPanelOpen] = useState(true);
  const [showNewModal, setShowNewModal] = useState(false);
  const [highlightedOrderIds, setHighlightedOrderIds] = useState<string[]>([]);
  const [urgingBatch, setUrgingBatch] = useState(false);
  const [urgeFeedback, setUrgeFeedback] = useState<BatchUrgeFeedback | null>(null);
  const [visibleOrderLimit, setVisibleOrderLimit] = useState(ORDER_WINDOW_BATCH_SIZE);
  const lastFocusNonceRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!pendingCancelOrderId) return;
    const timer = window.setTimeout(() => {
      setPendingCancelOrderId(null);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [pendingCancelOrderId]);

  useEffect(() => {
    if (prevSelectedOrderIdRef.current !== selectedOrderId) {
      prevSelectedOrderIdRef.current = selectedOrderId;
      setPendingCancelOrderId(null);
    }
  }, [selectedOrderId]);

  useEffect(() => {
    if (!isActive) return;
    setNowMs(Date.now());
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setNowMs(Date.now());
    };
    const timer = window.setInterval(tick, 15000);
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        setNowMs(Date.now());
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      window.clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [isActive]);

  const alignedNowMs = nowMs + serverOffsetMs;

  useEffect(() => {
    if (focusOverdueNonce <= 0 || focusOverdueNonce === lastFocusNonceRef.current) return;
    lastFocusNonceRef.current = focusOverdueNonce;
    setStatusFilter('全部');
    setDiningFilter('全部');
    setQuery('');
    const overdueMatches = filterOverdueOrdersForStore(
      orders,
      storeFilter,
      Date.now() + serverOffsetMs,
      dishes,
    );
    const targetIds =
      overdueMatches.length > 0
        ? overdueMatches.map((o) => o.id)
        : orders
            .filter(
              (o) =>
                (storeFilter === 'all' || o.storeId === storeFilter) &&
                (o.status === '炒制中' || o.status === '待接单'),
            )
            .map((o) => o.id);
    setSelectedOrderId(overdueMatches[0]?.id ?? targetIds[0] ?? null);
    setHighlightedOrderIds(targetIds);
  }, [focusOverdueNonce, storeFilter, orders, dishes, serverOffsetMs]);

  useEffect(() => {
    if (highlightedOrderIds.length === 0) return;
    const timer = window.setTimeout(() => {
      setHighlightedOrderIds([]);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [highlightedOrderIds]);

  // New order form state
  const [newStoreId, setNewStoreId] = useState<StoreId>(
    storeFilter === 'all' ? 'zigong-yan' : storeFilter,
  );
  const [newDiningType, setNewDiningType] = useState<'堂食' | '自提'>('堂食');
  const [newTableOrCode, setNewTableOrCode] = useState('');
  const [newGuestName, setNewGuestName] = useState('');
  const [newNote, setNewNote] = useState('');
  const [selectedDishQuantities, setSelectedDishQuantities] = useState<Record<string, number>>({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const cookingProgressById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeCookingProgress>>();
    for (const o of orders) {
      if (o.status === '炒制中') {
        map.set(o.id, computeCookingProgress(o, alignedNowMs, dishes));
      }
    }
    return map;
  }, [orders, alignedNowMs, dishes]);

  const overdueCount = useMemo(
    () =>
      orders.filter(
        (o) =>
          (storeFilter === 'all' || o.storeId === storeFilter) &&
          o.status === '炒制中' &&
          Boolean(cookingProgressById.get(o.id)?.isOverdue),
      ).length,
    [orders, storeFilter, cookingProgressById],
  );

  const filteredOrders = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const list = orders.filter((o) => {
      if (storeFilter !== 'all' && o.storeId !== storeFilter) return false;
      if (overdueOnly && !(o.status === '炒制中' && Boolean(cookingProgressById.get(o.id)?.isOverdue))) {
        return false;
      }
      if (statusFilter !== '全部' && o.status !== statusFilter) return false;
      if (diningFilter !== '全部' && o.diningType !== diningFilter) return false;
      if (!q) return true;
      return (
        o.id.toLowerCase().includes(q) ||
        o.tableOrCode.toLowerCase().includes(q) ||
        o.guestName.toLowerCase().includes(q) ||
        o.items.some((it) => it.name.toLowerCase().includes(q))
      );
    });

    // EDF urgency ordering inside active '炒制中' tier so most urgent/overdue wok orders surface first
    const statusWeight: Record<OrderStatus, number> = {
      待接单: 0,
      炒制中: 1,
      待取餐: 2,
      已完成: 3,
      已取消: 4,
    };
    return [...list].sort((a, b) => {
      const sw = statusWeight[a.status] - statusWeight[b.status];
      if (sw !== 0) return sw;
      if (a.status === '炒制中' && b.status === '炒制中') {
        const pa = cookingProgressById.get(a.id);
        const pb = cookingProgressById.get(b.id);
        if (pa && pb) return pa.slackMinutes - pb.slackMinutes;
      }
      return 0;
    });
  }, [orders, storeFilter, overdueOnly, statusFilter, diningFilter, deferredQuery, cookingProgressById]);

  useEffect(() => {
    setVisibleOrderLimit(ORDER_WINDOW_BATCH_SIZE);
  }, [storeFilter, overdueOnly, statusFilter, diningFilter, deferredQuery]);

  useEffect(() => {
    onFiltersChange?.({
      status: statusFilter,
      diningType: diningFilter,
      q: deferredQuery.trim(),
    });
  }, [onFiltersChange, statusFilter, diningFilter, deferredQuery]);

  const windowedOrders = useMemo(() => {
    if (filteredOrders.length <= visibleOrderLimit) return filteredOrders;
    return filteredOrders.slice(0, visibleOrderLimit);
  }, [filteredOrders, visibleOrderLimit]);

  const hasMoreLocalOrders = filteredOrders.length > visibleOrderLimit;
  const hasMoreRemoteOrders = Boolean(ordersHasMore && onLoadMoreOrders && !overdueOnly);
  const displayTotalOrders =
    hasMoreRemoteOrders && typeof ordersTotalCount === 'number'
      ? Math.max(filteredOrders.length, ordersTotalCount)
      : filteredOrders.length;

  const handleLoadMoreClick = () => {
    const nextLimit = visibleOrderLimit + ORDER_WINDOW_BATCH_SIZE;
    setVisibleOrderLimit(nextLimit);
    if (hasMoreRemoteOrders && nextLimit > filteredOrders.length && !loadingMoreOrders) {
      void onLoadMoreOrders?.();
    }
  };

  const selectedOrder =
    filteredOrders.find((o) => o.id === selectedOrderId) ?? filteredOrders[0] ?? null;

  const selectedOrderCooking =
    selectedOrder && selectedOrder.status === '炒制中'
      ? (cookingProgressById.get(selectedOrder.id) ?? null)
      : null;

  const storeDishesForModal = useMemo(
    () => dishes.filter((d) => d.storeId === newStoreId && d.available),
    [dishes, newStoreId],
  );

  const manualOrderDraft = useMemo(
    () => buildManualOrderDraftSummary(storeDishesForModal, selectedDishQuantities),
    [storeDishesForModal, selectedDishQuantities],
  );

  const toggleDishPick = (id: string) => {
    setSelectedDishQuantities((prev) => toggleManualDishSelection(prev, id));
  };

  const adjustDishQty = (id: string, delta: number) => {
    setSelectedDishQuantities((prev) => adjustManualDishQuantity(prev, id, delta));
  };

  const updateDishQty = (id: string, rawValue: string) => {
    if (rawValue.trim() === '') {
      setSelectedDishQuantities((prev) => setManualDishQuantity(prev, id, 0));
      return;
    }
    const parsed = Number.parseInt(rawValue, 10);
    if (Number.isNaN(parsed)) return;
    setSelectedDishQuantities((prev) => setManualDishQuantity(prev, id, parsed));
  };

  const resetManualOrderDraft = () => {
    setNewTableOrCode('');
    setNewGuestName('');
    setNewNote('');
    setSelectedDishQuantities({});
    setFormError('');
  };

  const handleCloseNewModal = () => {
    resetManualOrderDraft();
    setShowNewModal(false);
  };

  const handleOpenNewModal = () => {
    const targetStore = storeFilter === 'all' ? 'zigong-yan' : storeFilter;
    setNewStoreId(targetStore);
    setNewDiningType('堂食');
    resetManualOrderDraft();
    setShowNewModal(true);
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!newTableOrCode.trim()) {
      setFormError('请填写桌号或取餐码');
      return;
    }
    if (!newGuestName.trim()) {
      setFormError('请填写顾客称呼');
      return;
    }
    if (manualOrderDraft.items.length === 0) {
      setFormError('请至少选择一道菜品');
      return;
    }
    const items = manualOrderDraft.items.map(({ dishId, name, photo, spec, price, qty }) => ({
      dishId,
      name,
      photo,
      spec,
      price,
      qty,
    }));

    try {
      setSubmitting(true);
      await onCreateOrder({
        storeId: newStoreId,
        diningType: newDiningType,
        tableOrCode: newTableOrCode.trim(),
        guestName: newGuestName.trim(),
        note: newNote.trim() || undefined,
        items,
      });
      handleCloseNewModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '提交订单失败');
    } finally {
      setSubmitting(false);
    }
  };

  const distribution = precomputedDistribution ?? EMPTY_ORDER_DISTRIBUTION;
  const efficiency = precomputedEfficiency ?? EMPTY_STORE_EFFICIENCY;

  const activeStoreName = useMemo(() => {
    if (storeFilter === 'all') return '全部门店';
    return stores.find((s) => s.id === storeFilter)?.shortName ?? '当前门店';
  }, [stores, storeFilter]);

  const countByStatus = (st: '全部' | OrderStatus) => {
    switch (st) {
      case '全部':
        return distribution.totalCount;
      case '待接单':
        return distribution.pendingAccept;
      case '炒制中':
        return distribution.cooking;
      case '待取餐':
        return distribution.readyForPickup;
      case '已完成':
        return distribution.completed;
      case '已取消':
        return distribution.cancelled;
    }
  };

  const handleBatchUrgeCooking = async () => {
    if (!onBatchUrgeOrders || distribution.cooking === 0 || urgingBatch) return;
    try {
      setUrgingBatch(true);
      const res = await onBatchUrgeOrders(storeFilter);
      const urgedIds = res.orders.map((o) => o.id);
      setHighlightedOrderIds(urgedIds);
      if (urgedIds.length > 0) {
        setSelectedOrderId(urgedIds[0]);
      }
      setUrgeFeedback({
        urgedCount: res.urgedCount,
        urgedStoreCount: res.urgedStoreCount,
        totalUrgedDishes: res.totalUrgedDishes,
        urgedAt: res.urgedAt,
        orderLabels: res.orders.map((o) => `${o.tableOrCode}（${o.storeName}）`),
      });
    } catch {
      // Error notice is already surfaced by App handler
    } finally {
      setUrgingBatch(false);
    }
  };

  const activeKitchenOrders = distribution.pendingAccept + distribution.cooking;
  const activeKitchenDishes = distribution.pendingDishQty + distribution.cookingDishQty;

  return (
    <div className="space-y-5">
      {/* Culinary Dispatch Masthead Header */}
      <header className="yb-card-elevated yb-paper-sheen relative overflow-hidden px-5 py-4 flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between">
        <img
          src="/assets/cloud-arch-left.png"
          alt=""
          className="pointer-events-none select-none absolute -left-3 -top-2 w-28 opacity-[0.11] mix-blend-multiply"
        />
        <img
          src="/assets/cloud-arch-right.png"
          alt=""
          className="pointer-events-none select-none absolute -right-3 -top-2 w-28 opacity-[0.11] mix-blend-multiply"
        />
        <div className="relative z-10 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="font-serif-sc text-xl sm:text-2xl font-bold tracking-[0.06em] text-[#1A1715] headline-balance">
              订单列表
            </h1>
            <span className="yb-seal-gold text-[11px]">厨房调度中心</span>
          </div>
          <span className="hidden md:inline-block h-4 w-px bg-[#DFD3BD]" />
          <div className="inline-flex items-center gap-2 text-xs text-[#6E6050]">
            <span
              className={`yb-live-dot ${
                overdueCount > 0
                  ? 'bg-[#B53226] text-[#B53226]'
                  : activeKitchenOrders > 0
                    ? 'bg-[#B45309] text-[#B45309]'
                    : 'bg-[#2E7D5B] text-[#2E7D5B]'
              }`}
            />
            <span className="font-serif-sc font-semibold text-[#4C3F31]">{activeStoreName}</span>
            <span className="text-[#B6A896]">·</span>
            <span>
              在厨{' '}
              <strong className="font-mono-num tabular-nums text-[#1A1715]">
                {activeKitchenOrders}
              </strong>{' '}
              单 /{' '}
              <strong className="font-mono-num tabular-nums text-[#1A1715]">
                {activeKitchenDishes}
              </strong>{' '}
              份
            </span>
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          <button
            type="button"
            data-testid="batch-urge-cooking-btn"
            onClick={handleBatchUrgeCooking}
            disabled={distribution.cooking === 0 || urgingBatch}
            aria-label={`一键催菜（当前烹饪中 ${distribution.cooking} 单）`}
            className={`craft-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-serif-sc font-bold rounded-full border transition whitespace-nowrap shrink-0 ${
              distribution.cooking > 0
                ? 'bg-gradient-to-r from-[#C26012] to-[#9E450A] hover:brightness-105 text-[#FAF7F2] border-[#E2C285]/35 shadow-[0_6px_16px_-6px_rgba(180,83,9,0.48)]'
                : 'bg-[#EFE8D8] text-[#9A8E80] border-[#DFD3BD] cursor-not-allowed opacity-70'
            }`}
          >
            <BellRing className="w-3.5 h-3.5" strokeWidth={2} />
            <span>{urgingBatch ? '催菜发送中...' : '一键催菜'}</span>
            <span className="font-mono-num tabular-nums px-1.5 py-0.5 rounded-full bg-black/20 text-[11px] leading-none">
              {distribution.cooking} 单
            </span>
          </button>

          <button
            type="button"
            onClick={handleOpenNewModal}
            className="craft-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={2} />
            补录订单
          </button>
        </div>
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-25 pointer-events-none" />
      </header>

      {urgeFeedback && (
        <div
          data-testid="batch-urge-banner"
          role="status"
          className="yb-card-xuan rounded-[12px] px-4 py-3 bg-[#FEF8EC] border-[#B45309]/40 border-l-[3px] border-l-[#B45309] flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2 text-[#8C3D0A]">
            <BellRing className="w-3.5 h-3.5 text-[#B45309] shrink-0" strokeWidth={2} />
            <span>
              已于 <strong className="font-mono-num tabular-nums">{urgeFeedback.urgedAt.slice(-5)}</strong>{' '}
              向后厨批量发送催菜提醒：共{' '}
              <strong className="font-mono-num tabular-nums">{urgeFeedback.urgedCount}</strong> 单烹饪中订单（
              <strong className="font-mono-num tabular-nums">{urgeFeedback.totalUrgedDishes}</strong> 份在炒菜品）
            </span>
            <span className="text-[11px] text-[#786D61] truncate max-w-md">
              · {urgeFeedback.orderLabels.join('、')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setStatusFilter('炒制中')}
              className="craft-press px-3 py-1 rounded-full bg-[#FCFBF8] border border-[#B45309]/40 text-[#B45309] font-serif-sc font-bold hover:bg-[#B45309] hover:text-[#FAF7F2] transition"
            >
              仅看炒制中 ({distribution.cooking})
            </button>
            <button
              type="button"
              aria-label="关闭催菜回执"
              onClick={() => setUrgeFeedback(null)}
              className="p-1 rounded-full text-[#8E8173] hover:text-[#1A1715] hover:bg-[#EFE8D8]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Kitchen Workload Status Distribution KPI Strip */}
      <section
        aria-label="订单状态分布统计"
        className="yb-card-elevated overflow-hidden"
      >
        <div className="px-4 py-2.5 bg-[#FAF6EE]/90 border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-serif-sc font-bold text-[#1A1715]">
            <Flame className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" strokeWidth={1.8} />
            <span>{activeStoreName} · 订单状态分布</span>
          </div>
          <div className="flex items-center gap-3 text-xs text-[#6E6050]">
            <span className="inline-flex items-center gap-1.5">
              <span>在厨待出</span>
              <strong className="font-mono-num tabular-nums text-[var(--brand-primary)] text-sm">
                {activeKitchenOrders}
              </strong>
              <span>单</span>
            </span>
            <span className="h-3.5 w-px bg-[#DFD3BD]" />
            <span className="inline-flex items-center gap-1.5">
              <span>在厨菜量</span>
              <strong className="font-mono-num tabular-nums text-[#1A1715] text-sm">
                {activeKitchenDishes}
              </strong>
              <span>份</span>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E8DFCE]">
          {(
            [
              {
                status: '待接单' as const,
                count: distribution.pendingAccept,
                sub: `${distribution.pendingDishQty} 份待接`,
                numClass: 'text-[var(--brand-primary)]',
                dotClass: 'bg-[#B53226]',
                topBarClass: 'bg-gradient-to-r from-[#C83E30] to-[#B53226]',
                activeBg: 'bg-[#FDF5F3]',
              },
              {
                status: '炒制中' as const,
                count: distribution.cooking,
                sub: `${distribution.cookingDishQty} 份在炒`,
                numClass: 'text-[#B45309]',
                dotClass: 'bg-[#B45309]',
                topBarClass: 'bg-gradient-to-r from-[#D97706] to-[#B45309]',
                activeBg: 'bg-[#FEF8EC]',
              },
              {
                status: '待取餐' as const,
                count: distribution.readyForPickup,
                sub: `${distribution.readyDishQty} 份待取`,
                numClass: 'text-[#2E7D5B]',
                dotClass: 'bg-[#2E7D5B]',
                topBarClass: 'bg-gradient-to-r from-[#36926B] to-[#2E7D5B]',
                activeBg: 'bg-[#F0F8F3]',
              },
              {
                status: '已完成' as const,
                count: distribution.completed,
                sub:
                  distribution.cancelled > 0
                    ? `已取消 ${distribution.cancelled} 单`
                    : `共 ${distribution.totalCount} 单`,
                numClass: 'text-[#1A1715]',
                dotClass: 'bg-[#8E8173]',
                topBarClass: 'bg-[#B6A896]',
                activeBg: 'bg-[#F7F2E7]',
              },
            ] as const
          ).map((item) => {
            const active = statusFilter === item.status;
            return (
              <button
                key={item.status}
                type="button"
                onClick={() => setStatusFilter(active ? '全部' : item.status)}
                aria-pressed={active}
                className={`relative p-4 text-left transition-colors hover:bg-[#FAF6EE]/90 ${
                  active ? `${item.activeBg} ring-1 ring-inset ring-[#B68B4C]/55` : 'bg-transparent'
                }`}
              >
                <span
                  className={`absolute top-0 left-0 right-0 h-[2.5px] transition-opacity ${item.topBarClass} ${
                    active ? 'opacity-100' : 'opacity-45'
                  }`}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-serif-sc font-bold text-[#4C3F31]">
                    <span className={`w-2 h-2 rounded-full ${item.dotClass}`} />
                    {item.status}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[#EFE8D8]/85 text-[10px] font-mono-num tabular-nums text-[#6E6050]">
                    {item.sub}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <div className={`font-mono-num tabular-nums text-[28px] leading-none font-bold tracking-tight ${item.numClass}`}>
                    {item.count}
                    <span className="ml-1 text-xs font-normal font-sans text-[#786D61]">单</span>
                  </div>
                  {distribution.totalCount > 0 && (
                    <span className="font-mono-num tabular-nums text-[11px] text-[#9A8E80]">
                      {Math.round((item.count / distribution.totalCount) * 100)}%
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Proportional Distribution Strip */}
        <div className="h-2 w-full bg-[#EFE8D8] flex gap-[1px] overflow-hidden">
          {distribution.totalCount > 0 && (
            <>
              <div
                style={{ width: `${(distribution.pendingAccept / distribution.totalCount) * 100}%` }}
                className="bg-[#B53226] transition-all duration-300"
              />
              <div
                style={{ width: `${(distribution.cooking / distribution.totalCount) * 100}%` }}
                className="bg-[#C26012] transition-all duration-300"
              />
              <div
                style={{ width: `${(distribution.readyForPickup / distribution.totalCount) * 100}%` }}
                className="bg-[#2E7D5B] transition-all duration-300"
              />
              <div
                style={{ width: `${(distribution.completed / distribution.totalCount) * 100}%` }}
                className="bg-[#A39686] transition-all duration-300"
              />
            </>
          )}
        </div>
      </section>

      {/* Obsidian-Lacquer Store Efficiency & Peak Alert Command Strip */}
      <aside
        aria-label="门店人效与高峰预警"
        className="yb-card-lacquer overflow-hidden"
      >
        <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#E2C285]/12 border border-[#E2C285]/30 shrink-0">
              <Clock className="w-3.5 h-3.5 text-[#E2C285]" strokeWidth={1.8} />
            </span>
            <span className="font-serif-sc text-xs sm:text-[13px] font-bold tracking-[0.04em] yb-text-gold-foil">
              {storeFilter === 'all' ? '人效分析 · 均耗与预警' : `${activeStoreName} · 本店人效隔离分析`}
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-white/[0.07] border border-[#E2C285]/25 font-mono-num tabular-nums text-[11px] text-[#E2C285]">
              均值 {efficiency.overallAvgMinutes}m
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-serif-sc font-bold ${
                efficiency.peakAlertLevel === 'high'
                  ? 'bg-[#B53226] text-[#FAF7F2] border border-[#F5B7B1]/30'
                  : efficiency.peakAlertLevel === 'watch'
                    ? 'bg-[#B45309] text-[#FAF7F2] border border-[#FCD34D]/30'
                    : 'bg-[#2E7D5B] text-[#FAF7F2] border border-[#A7F3D0]/30'
              }`}
            >
              {efficiency.peakWindow.slice(0, 5)} 高峰
            </span>
          </div>

          <button
            type="button"
            aria-label={efficiencyPanelOpen ? '收起人效分析面板' : '展开人效分析面板'}
            aria-expanded={efficiencyPanelOpen}
            onClick={() => setEfficiencyPanelOpen((prev) => !prev)}
            className="craft-press inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-[#E2C285]/25 text-[11px] text-[#E2C285] transition"
          >
            <span>{efficiencyPanelOpen ? '收起详情' : '展开详情'}</span>
            {efficiencyPanelOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {efficiencyPanelOpen && (
          <div className="bg-[#FCFBF8] text-[#1A1715] border-t border-[#E2C285]/25 divide-y divide-[#E8DFCE]">
            <div
              className={`px-4 py-2.5 text-xs flex items-center gap-2 border-l-[3px] ${
                efficiency.peakAlertLevel === 'high'
                  ? 'bg-[#FDF2F0] text-[#8A2218] border-l-[#B53226]'
                  : efficiency.peakAlertLevel === 'watch'
                    ? 'bg-[#FEF8EC] text-[#92400E] border-l-[#B45309]'
                    : 'bg-[#EDF7F1] text-[#1E5B41] border-l-[#2E7D5B]'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.9} />
              <div className="min-w-0">
                <span className="font-serif-sc font-bold mr-1.5">
                  {efficiency.peakAlertLevel === 'high'
                    ? '高峰段预警'
                    : efficiency.peakAlertLevel === 'watch'
                      ? '高峰临近'
                      : '节奏平稳'}
                </span>
                <span>{efficiency.alertMessage}</span>
              </div>
            </div>

            {storeFilter === 'all' ? (
              <div className="p-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 bg-[#FAF6EE]/55">
                {efficiency.stores.map((row) => {
                  const barWidth = Math.min(100, Math.round((row.avgProcessMinutes / 24) * 100));
                  const barColor =
                    row.alertLevel === 'high'
                      ? 'bg-gradient-to-r from-[#C83E30] to-[#B53226]'
                      : row.alertLevel === 'watch'
                        ? 'bg-gradient-to-r from-[#D97706] to-[#B45309]'
                        : 'bg-gradient-to-r from-[#36926B] to-[#2E7D5B]';
                  const textColor =
                    row.alertLevel === 'high'
                      ? 'text-[var(--brand-primary)]'
                      : row.alertLevel === 'watch'
                        ? 'text-[#B45309]'
                        : 'text-[#2E7D5B]';

                  return (
                    <div
                      key={row.storeId}
                      title={`${row.shortName} · ${row.suggestion} · 高峰 ${row.peakWindow}`}
                      className="yb-card-xuan rounded-[10px] px-3 py-2.5 bg-[#FCFBF8] hover:border-[#B68B4C]/55 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-1 text-xs">
                        <span className="font-serif-sc font-bold text-[#1A1715] truncate">
                          {row.shortName}
                        </span>
                        <span className={`font-mono-num tabular-nums font-bold ${textColor} shrink-0`}>
                          {row.avgProcessMinutes}m
                        </span>
                      </div>
                      <div className="relative mt-2 h-1.5 rounded-full bg-[#EFE8D8] overflow-hidden">
                        <div
                          style={{ transform: `scaleX(${Math.max(0, Math.min(100, barWidth)) / 100})` }}
                          className={`h-full w-full origin-left rounded-full ${barColor} transition-transform duration-300 will-change-transform`}
                        />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#786D61] font-mono-num tabular-nums">
                        <span>{row.peakWindow.slice(0, 5)} 高峰</span>
                        <span className={row.activeCount > 0 ? 'text-[#4C3F31] font-semibold' : ''}>
                          {row.activeCount > 0 ? `${row.activeCount} 在厨` : '平稳'}
                        </span>
                      </div>
                    </div>
                  );
                })}
                <div className="rounded-[10px] px-3 py-2.5 border border-dashed border-[#B68B4C]/50 bg-[#FBF6EA]/75 flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-serif-sc font-bold text-[#5C4B38]">超标门店</span>
                    <span className="font-mono-num tabular-nums font-bold text-[var(--brand-primary)]">
                      {efficiency.overThresholdCount} 家
                    </span>
                  </div>
                  <div className="text-[10px] text-[#786D61] font-mono-num tabular-nums mt-1.5">
                    警戒线 ≥15m · 峰值 {efficiency.peakWindow.slice(0, 5)}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-3.5 flex flex-wrap items-center gap-2.5 bg-[#FAF6EE]/55">
                {efficiency.stores[0] && (
                  <div className="rounded-[10px] px-3.5 py-2.5 border border-[#B68B4C]/50 bg-[#FBF6EA] min-w-[190px] shadow-xs">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-serif-sc font-bold text-[#1A1715]">
                        {efficiency.stores[0].shortName} 本店均耗
                      </span>
                      <span className="font-mono-num tabular-nums font-bold text-[var(--brand-primary)]">
                        {efficiency.stores[0].avgProcessMinutes}m
                      </span>
                    </div>
                    <div className="text-[10px] text-[#786D61] mt-1">
                      在厨 {efficiency.stores[0].activeCount} 单 · {efficiency.stores[0].suggestion}
                    </div>
                  </div>
                )}
                {efficiency.hourlyBreakdown.map((bucket) => (
                  <div
                    key={bucket.hourLabel}
                    className="yb-card-xuan rounded-[10px] px-3 py-2 text-xs"
                  >
                    <div className="font-mono-num tabular-nums text-[11px] text-[#6E6050]">
                      {bucket.hourLabel} 时段
                    </div>
                    <div className="font-mono-num tabular-nums font-bold text-[#1A1715] mt-0.5">
                      {bucket.avgMinutes}m{' '}
                      <span className="font-normal text-[#8E8173]">({bucket.orderCount}单)</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </aside>

      {/* Filter & Search Command Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="订单状态筛选"
          className="inline-flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 bg-[#EFE8D8]/90 border border-[#DFD3BD] rounded-2xl sm:rounded-full shadow-[inset_0_1px_2px_rgba(26,23,21,0.06)] max-w-full overflow-x-auto self-start"
        >
          {STATUS_TABS.map((tab) => {
            const active = statusFilter === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setStatusFilter(tab);
                  if (tab !== '全部' && tab !== '炒制中' && overdueOnly) {
                    onOverdueOnlyChange?.(false);
                  }
                }}
                className={`px-3 py-1.5 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap shrink-0 transition-all ${
                  active
                    ? 'bg-[#1A1715] text-[#FAF7F2] shadow-xs'
                    : 'text-[#6E6050] hover:text-[#1A1715] hover:bg-[#FCFBF8]/60'
                }`}
              >
                {tab}{' '}
                <span
                  className={`font-mono-num tabular-nums ml-0.5 ${
                    active ? 'text-[#E2C285]' : 'opacity-75'
                  }`}
                >
                  {countByStatus(tab)}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            aria-pressed={overdueOnly}
            onClick={() => {
              const next = !overdueOnly;
              if (next && statusFilter !== '全部' && statusFilter !== '炒制中') {
                setStatusFilter('全部');
              }
              onOverdueOnlyChange?.(next);
            }}
            className={`craft-press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-serif-sc font-bold border transition whitespace-nowrap ${
              overdueOnly
                ? 'bg-[#B53226] text-[#FAF7F2] border-[#B53226] shadow-[0_4px_12px_-4px_rgba(181,50,38,0.45)]'
                : overdueCount > 0
                  ? 'bg-[#FDF1F0] text-[#B53226] border-[#B53226]/40 hover:bg-[#FCE6E3]'
                  : 'bg-[#EFE8D8] text-[#6E6050] border-[#DFD3BD]'
            }`}
          >
            {overdueCount > 0 && !overdueOnly ? (
              <span className="yb-live-dot bg-[#B53226] text-[#B53226]" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>仅看超时</span>
            <span className="font-mono-num tabular-nums">{overdueCount}</span>
          </button>

          <div className="flex items-center gap-1 p-1 bg-[#EFE8D8]/90 border border-[#DFD3BD] rounded-full shadow-[inset_0_1px_2px_rgba(26,23,21,0.06)]">
            {(['全部', '堂食', '自提'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setDiningFilter(mode)}
                className={`px-3 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap transition-all ${
                  diningFilter === mode
                    ? 'bg-[#1A1715] text-[#FAF7F2] shadow-xs'
                    : 'text-[#6E6050] hover:text-[#1A1715]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <label className="relative flex items-center flex-1 sm:w-60 group">
            <span className="sr-only">搜索单号、桌号、顾客或菜名</span>
            <Search
              className="w-3.5 h-3.5 text-[#8E8173] group-focus-within:text-[#B68B4C] absolute left-3.5 pointer-events-none transition-colors"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜单号 / 桌号 / 菜名"
              className="w-full h-9 pl-9 pr-3 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-full text-[#1A1715] placeholder:text-[#9A8E80] shadow-[inset_0_1px_2px_rgba(26,23,21,0.04)] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
            />
          </label>
        </div>
      </div>

      {overdueOnly && (
        <div
          data-testid="overdue-focus-banner"
          className="yb-card-xuan rounded-[12px] px-4 py-2.5 bg-[#FDF2F0] border-[#B53226]/35 border-l-[3px] border-l-[#B53226] flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 text-[#8A2218]">
            <AlertTriangle className="w-3.5 h-3.5 text-[#B53226] shrink-0" />
            <span>
              已聚焦 <strong>{activeStoreName}</strong> 当前超时订单（
              <strong className="font-mono-num tabular-nums">{filteredOrders.length}</strong> 单）
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOverdueOnlyChange?.(false)}
            className="craft-press px-3 py-1 rounded-full bg-[#FCFBF8] border border-[#B53226]/35 text-[#B53226] font-serif-sc font-bold hover:bg-[#B53226] hover:text-[#FAF7F2] transition"
          >
            查看本店全部订单
          </button>
        </div>
      )}

      {/* Main Split: KDS Order Cards Grid + Luxury Receipt Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-8 space-y-3">
          {filteredOrders.length === 0 ? (
            <div className="yb-card-elevated p-14 text-center space-y-3">
              <div className="mx-auto w-11 h-11 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] flex items-center justify-center text-[#8E8173]">
                <ReceiptText className="w-5 h-5" strokeWidth={1.6} />
              </div>
              <p className="font-serif-sc text-sm text-[#6E6050]">
                {overdueOnly ? `${activeStoreName}当前暂无已超时的炒制中订单` : '暂无符合条件的订单'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('全部');
                  setDiningFilter('全部');
                  setQuery('');
                  onOverdueOnlyChange?.(false);
                }}
                className="craft-press px-4 py-1.5 text-xs font-serif-sc font-bold text-[var(--brand-primary)] bg-[#FCFBF8] border border-[#DFD3BD] hover:border-[#B68B4C] rounded-full transition"
              >
                {overdueOnly ? '查看全部订单' : '重置筛选'}
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {windowedOrders.map((order) => {
                  const isSelected = selectedOrder?.id === order.id;
                  const isHighlighted = highlightedOrderIds.includes(order.id);
                  const nextStatus = getNextOrderStatus(order.status);
                  const actionLabel = getOrderActionLabel(order.status);
                  const isCooking = order.status === '炒制中';
                  const cooking = isCooking ? (cookingProgressById.get(order.id) ?? null) : null;
                  const isOverdue = Boolean(cooking?.isOverdue);
                  const isWarning = cooking?.urgency === 'warning';
                  const totalPortions = order.items.reduce((sum, it) => sum + it.qty, 0);
                  const extraDishCount = Math.max(0, order.items.length - 3);

                  const topBarTone = isOverdue
                    ? 'bg-gradient-to-r from-[#C83E30] to-[#B53226]'
                    : STATUS_ACCENT_BAR[order.status];

                  return (
                    <article
                      key={order.id}
                      data-testid={`order-card-${order.id}`}
                      data-highlighted={isHighlighted ? 'true' : undefined}
                      className={`yb-order-item-contain yb-card-elevated yb-card-interactive p-4 pt-4.5 space-y-3 relative overflow-hidden ${
                        isHighlighted
                          ? 'yb-order-highlight !bg-[#FDF1F0] !border-[#B53226] ring-2 ring-[#B53226]/50'
                          : isOverdue
                            ? '!bg-[#FDF5F3] !border-[#B53226]/85 ring-1 ring-[#B53226]/25'
                            : isWarning
                              ? '!bg-[#FEF9EE] !border-[#B45309]/70 ring-1 ring-[#B45309]/20'
                              : isSelected
                                ? '!border-[#B68B4C] ring-1 ring-[#B68B4C]/35'
                                : ''
                      }`}
                    >
                      {/* Top semantic status hairline */}
                      <div className={`absolute top-0 left-0 right-0 h-[3px] ${topBarTone}`} />

                      {/* Top row: Dining seal + Table & Store + Status seal */}
                      <div className="relative z-10 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedOrderId(order.id)}
                            className="flex items-center gap-1.5 min-w-0 text-left group"
                          >
                            <span
                              className={`shrink-0 px-2 py-0.5 rounded-[5px] text-[10px] font-serif-sc font-bold border ${
                                order.diningType === '堂食'
                                  ? 'border-[#2E7D5B]/35 text-[#1E5B41] bg-[#EAF5EE]'
                                  : 'border-[#B68B4C]/45 text-[#7D5B29] bg-[#FBF4E4]'
                              }`}
                            >
                              {order.diningType}
                            </span>
                            {isHighlighted && (
                              <span className="shrink-0 px-1.5 py-0.5 rounded-full bg-[#B53226] text-[#FAF7F2] text-[10px] font-serif-sc font-bold">
                                告警聚焦
                              </span>
                            )}
                            {order.urgeCount && order.urgeCount > 0 ? (
                              <span
                                data-testid={`order-urge-badge-${order.id}`}
                                className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#FEF3C7] border border-[#B45309]/40 text-[#92400E] text-[10px] font-serif-sc font-bold"
                              >
                                <BellRing className="w-2.5 h-2.5 text-[#B45309]" strokeWidth={2.2} />
                                已催菜 ×{order.urgeCount}
                              </span>
                            ) : null}
                            <span className="font-serif-sc font-bold text-[15px] text-[#1A1715] group-hover:text-[var(--brand-primary)] transition-colors truncate">
                              {order.tableOrCode} · {order.storeName}
                            </span>
                          </button>

                          <span
                            className={`shrink-0 ${
                              isOverdue ? 'yb-seal-badge text-[11px]' : STATUS_BADGE_STYLE[order.status]
                            }`}
                          >
                            {(order.status === '待接单' || isCooking) && (
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  order.status === '待接单' || isOverdue
                                    ? 'bg-[#B53226]'
                                    : 'bg-[#B45309]'
                                }`}
                              />
                            )}
                            {order.status}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#786D61]">
                          <span className="font-mono-num tabular-nums tracking-tight">
                            {order.id} · {order.createdAt}
                          </span>
                          <span className="font-serif-sc text-[#5C5145]">{order.guestName}</span>
                        </div>
                      </div>

                      {/* Middle row: Framed Dish Thumbnails + Price Monument */}
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(order.id)}
                        className="relative z-10 w-full flex items-center justify-between gap-3 py-1.5 text-left group"
                      >
                        <div className="flex items-center gap-2.5 overflow-x-auto min-w-0">
                          {order.items.slice(0, 3).map((it, idx) => (
                            <div
                              key={`${order.id}-${idx}`}
                              className="flex flex-col items-center gap-1 w-14 shrink-0"
                            >
                              <div className="relative w-14 h-14 rounded-[8px] overflow-hidden craft-photo-frame bg-[#EFE8D8]">
                                <img
                                  src={it.photo}
                                  alt={it.name}
                                  width={56}
                                  height={56}
                                  loading="lazy"
                                  decoding="async"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                                />
                                {it.qty > 1 && (
                                  <span className="absolute bottom-0.5 right-0.5 px-1 py-0 rounded bg-[#1A1715]/80 text-[#FAF7F2] font-mono-num tabular-nums text-[9px] font-bold">
                                    ×{it.qty}
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] text-[#5C5145] truncate w-full text-center font-serif-sc">
                                {it.name}
                              </span>
                            </div>
                          ))}
                          {extraDishCount > 0 && (
                            <div className="flex flex-col items-center justify-center gap-1 w-11 shrink-0">
                              <div className="w-11 h-14 rounded-[8px] border border-dashed border-[#D4C5AE] bg-[#FAF6EE] flex items-center justify-center font-mono-num tabular-nums text-xs font-bold text-[#6E6050]">
                                +{extraDishCount}
                              </div>
                              <span className="text-[10px] text-[#8E8173]">更多</span>
                            </div>
                          )}
                        </div>

                        <div className="text-right shrink-0 pl-2 border-l border-[#E8DFCE]/70">
                          <div className="font-mono-num tabular-nums font-bold text-lg leading-tight text-[var(--brand-primary)]">
                            <span className="text-xs mr-0.5 font-semibold">¥</span>
                            {order.total}
                          </div>
                          <div className="mt-0.5 text-[10px] font-mono-num tabular-nums text-[#786D61]">
                            共 {totalPortions} 份
                          </div>
                        </div>
                      </button>

                      {order.note && (
                        <div className="relative z-10 px-2.5 py-1.5 rounded-[8px] bg-[#FDF5F3] border border-[#B53226]/20 text-[11px] text-[#8A2218] truncate">
                          <span className="font-serif-sc font-bold mr-1">备注</span>
                          {order.note}
                        </div>
                      )}

                      {/* Cooking Estimated Completion Progress Telemetry */}
                      {isCooking && cooking && (
                        <div
                          className={`relative z-10 rounded-[10px] px-3 py-2 space-y-1.5 border ${
                            cooking.isOverdue
                              ? 'bg-[#FCECE9]/75 border-[#B53226]/30'
                              : cooking.urgency === 'warning'
                                ? 'bg-[#FEF6E4]/85 border-[#B45309]/30'
                                : 'bg-[#FAF6EE] border-[#E8DFCE]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1 text-[#5C5145] font-mono-num tabular-nums font-semibold">
                              <Clock className="w-3 h-3 shrink-0 text-[#8E8173]" strokeWidth={1.8} />
                              已炒 {cooking.elapsedMinutes}/{cooking.estimatedMinutes}m
                            </span>
                            {cooking.isOverdue ? (
                              <span className="px-2 py-0.5 rounded-full bg-[#B53226] text-[#FAF7F2] text-[10px] font-serif-sc font-bold font-mono-num tabular-nums">
                                已超时 +{cooking.overdueMinutes}m
                              </span>
                            ) : cooking.urgency === 'warning' ? (
                              <span className="px-2 py-0.5 rounded-full bg-[#B45309] text-[#FAF7F2] text-[10px] font-serif-sc font-bold font-mono-num tabular-nums">
                                临近超时 余 {cooking.remainingMinutes}m
                              </span>
                            ) : (
                              <span className="font-mono-num tabular-nums text-[#9A4B0C] font-semibold">
                                预计余 {cooking.remainingMinutes}m
                              </span>
                            )}
                          </div>
                          <div
                            role="progressbar"
                            aria-label={`${order.tableOrCode} 炒制进度`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={cooking.progressPct}
                            className={`h-2 w-full rounded-full overflow-hidden ${
                              cooking.isOverdue ? 'bg-[#F5D2CE]' : 'bg-[#EAE0CE]'
                            }`}
                          >
                            <div
                              style={{ transform: `scaleX(${Math.max(0, Math.min(100, cooking.progressPct)) / 100})` }}
                              className={`h-full w-full origin-left rounded-full transition-transform duration-300 will-change-transform ${
                                cooking.isOverdue
                                  ? 'bg-gradient-to-r from-[#C83E30] to-[#B53226]'
                                  : 'bg-gradient-to-r from-[#D97706] to-[#B45309]'
                              }`}
                            />
                          </div>
                        </div>
                      )}

                      {/* Bottom Action Row */}
                      <div className="relative z-10 pt-2.5 border-t border-[#E8DFCE]/85 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedOrderId(order.id)}
                          className={`text-xs font-serif-sc font-semibold transition-colors ${
                            isSelected
                              ? 'text-[#7D5B29]'
                              : 'text-[#786D61] hover:text-[#1A1715]'
                          }`}
                        >
                          {isSelected ? '当前查看 · 详情' : '详情'}
                        </button>

                        <div className="flex items-center gap-2">
                          {(order.status === '待接单' || order.status === '炒制中') &&
                            (pendingCancelOrderId === order.id ? (
                              <span className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  data-testid="confirm-cancel-order"
                                  aria-label={`确认撤单 ${order.id}`}
                                  onClick={() => {
                                    setPendingCancelOrderId(null);
                                    void onAdvanceOrder(order.id, '已取消');
                                  }}
                                  className="craft-press px-3 py-1 text-xs font-serif-sc font-bold text-[#FAF7F2] bg-[#B53226] hover:bg-[#9E261C] border border-[#9E261C] rounded-full shadow-[0_1px_4px_rgba(181,50,38,0.28)] transition whitespace-nowrap"
                                >
                                  确认撤单
                                </button>
                                <button
                                  type="button"
                                  aria-label={`取消撤单 ${order.id}`}
                                  onClick={() => setPendingCancelOrderId(null)}
                                  className="craft-press px-2.5 py-1 text-xs font-serif-sc text-[#6E6050] bg-[#FAF6EE] border border-[#DFD3BD] rounded-full hover:text-[#1A1715] hover:border-[#B68B4C]/60 transition whitespace-nowrap"
                                >
                                  取消
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                aria-label={`撤单 ${order.id}`}
                                onClick={() => setPendingCancelOrderId(order.id)}
                                className="craft-press px-3 py-1 text-xs font-serif-sc text-[#6E6050] bg-[#FAF6EE] border border-[#DFD3BD] rounded-full hover:text-[var(--brand-primary)] hover:border-[var(--brand-primary)]/50 transition"
                              >
                                撤单
                              </button>
                            ))}

                          {isCooking ? (
                            <button
                              type="button"
                              aria-label={`完成出菜 ${order.id}`}
                              onClick={() => onAdvanceOrder(order.id, '待取餐')}
                              className="craft-press inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                              完成出菜
                            </button>
                          ) : nextStatus && actionLabel ? (
                            <button
                              type="button"
                              aria-label={`${actionLabel} ${order.id}`}
                              onClick={() => onAdvanceOrder(order.id, nextStatus)}
                              className={`craft-press px-3.5 py-1.5 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                                order.status === '待取餐'
                                  ? 'yb-btn-lacquer'
                                  : 'yb-btn-vermilion'
                              }`}
                            >
                              {actionLabel}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {(hasMoreLocalOrders || hasMoreRemoteOrders) && (
                <div className="pt-2 flex items-center justify-center gap-2.5">
                  <button
                    type="button"
                    data-testid="expand-more-orders-btn"
                    disabled={loadingMoreOrders}
                    onClick={handleLoadMoreClick}
                    className="craft-press px-4 py-1.5 text-xs font-serif-sc font-bold rounded-full bg-[#EFE8D8] border border-[#DFD3BD] text-[#4C3F31] hover:bg-[#1A1715] hover:text-[#FAF7F2] disabled:opacity-60 transition"
                  >
                    {loadingMoreOrders
                      ? '加载更多订单中...'
                      : `加载更多订单（已显 ${windowedOrders.length} / ${displayTotalOrders} 单）`}
                  </button>
                  {hasMoreLocalOrders && (
                    <button
                      type="button"
                      data-testid="expand-all-orders-btn"
                      onClick={() => setVisibleOrderLimit(filteredOrders.length)}
                      className="craft-press px-3.5 py-1.5 text-xs font-serif-sc font-bold rounded-full bg-[#FCFBF8] border border-[#DFD3BD] text-[#6E6050] hover:text-[#1A1715] hover:border-[#B68B4C] transition"
                    >
                      展开全部
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        {/* Right Receipt & Dispatch Inspector Drawer */}
        <aside className="xl:col-span-4 xl:sticky xl:top-20 yb-card-elevated overflow-hidden">
          {selectedOrder ? (
            <>
              {/* Obsidian Lacquer Ticket Header */}
              <div className="yb-card-lacquer rounded-none border-0 p-5 space-y-2.5 relative overflow-hidden">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] font-serif-sc tracking-[0.14em] text-[#D7B477]">
                      传菜调度单
                    </div>
                    <h2 className="mt-0.5 font-serif-sc text-xl font-bold text-[#FAF7F2] tracking-[0.03em] truncate">
                      {selectedOrder.tableOrCode}
                    </h2>
                    <div className="mt-1 text-xs text-[#E2C285] font-mono-num tabular-nums">
                      {selectedOrder.id} · {selectedOrder.createdAt}
                    </div>
                  </div>
                  <span className={`shrink-0 ${STATUS_DARK_BADGE_STYLE[selectedOrder.status]}`}>
                    {selectedOrder.status}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-[#D4C5AE]">
                  <span>{selectedOrder.storeName}</span>
                  <span className="opacity-45">·</span>
                  <span>{selectedOrder.diningType}</span>
                  <span className="opacity-45">·</span>
                  <span className="text-[#FAF7F2] font-serif-sc">{selectedOrder.guestName}</span>
                </div>

                {selectedOrderCooking && (
                  <div className="pt-2 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono-num tabular-nums">
                      <span className="text-[#D4C5AE]">
                        灶台已炒 {selectedOrderCooking.elapsedMinutes}/{selectedOrderCooking.estimatedMinutes}m
                      </span>
                      <span
                        className={
                          selectedOrderCooking.isOverdue
                            ? 'text-[#FCA5A5] font-bold'
                            : 'text-[#E2C285] font-semibold'
                        }
                      >
                        {selectedOrderCooking.isOverdue
                          ? `已超时 +${selectedOrderCooking.overdueMinutes}m`
                          : `预计余 ${selectedOrderCooking.remainingMinutes}m`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
                      <div
                        style={{
                          transform: `scaleX(${Math.max(0, Math.min(100, selectedOrderCooking.progressPct)) / 100})`,
                        }}
                        className={`h-full w-full origin-left rounded-full ${
                          selectedOrderCooking.isOverdue ? 'bg-[#EF4444]' : 'bg-[#E2C285]'
                        }`}
                      />
                    </div>
                  </div>
                )}

                <div className="yb-gold-rule absolute bottom-0 left-0 right-0" />
              </div>

              {/* Alerts & Primary Dispatch Action */}
              {(selectedOrder.note ||
                (selectedOrder.urgeCount && selectedOrder.urgeCount > 0) ||
                getNextOrderStatus(selectedOrder.status)) && (
                <div className="p-4 sm:px-5 space-y-3 bg-[#FAF6EE]/70 border-b border-[#E8DFCE]">
                  {selectedOrder.note && (
                    <p className="px-3 py-2 rounded-[9px] bg-[#FDF5F3] border border-[#B53226]/25 text-xs text-[#8A2218]">
                      <span className="font-serif-sc font-bold mr-1">备注：</span>
                      {selectedOrder.note}
                    </p>
                  )}

                  {selectedOrder.urgeCount && selectedOrder.urgeCount > 0 ? (
                    <div
                      data-testid="inspector-urge-status"
                      className="px-3 py-2 rounded-[9px] bg-[#FEF7E8] border border-[#B45309]/30 flex items-center justify-between gap-2 text-xs text-[#92400E]"
                    >
                      <span className="inline-flex items-center gap-1.5 font-serif-sc font-bold">
                        <BellRing className="w-3.5 h-3.5 text-[#B45309] shrink-0" strokeWidth={2} />
                        后厨催菜提醒已下发（累计 {selectedOrder.urgeCount} 次）
                      </span>
                      {selectedOrder.lastUrgedAt && (
                        <span className="font-mono-num tabular-nums text-[11px] text-[#786D61] shrink-0">
                          最近 {selectedOrder.lastUrgedAt.slice(-5)}
                        </span>
                      )}
                    </div>
                  ) : null}

                  {(() => {
                    const inspectorNext = getNextOrderStatus(selectedOrder.status);
                    const inspectorLabel = getOrderActionLabel(selectedOrder.status);
                    if (!inspectorNext || !inspectorLabel) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => onAdvanceOrder(selectedOrder.id, inspectorNext)}
                        className={`craft-press w-full py-2.5 inline-flex items-center justify-center gap-1.5 text-xs font-serif-sc font-bold rounded-full ${
                          selectedOrder.status === '待取餐'
                            ? 'yb-btn-lacquer'
                            : 'yb-btn-vermilion'
                        }`}
                      >
                        {selectedOrder.status === '炒制中' && (
                          <CheckCircle2 className="w-4 h-4" strokeWidth={2} />
                        )}
                        {selectedOrder.status === '炒制中' ? '完成出菜（转待取餐）' : inspectorLabel}
                      </button>
                    );
                  })()}
                </div>
              )}

              {/* Dish Itemization */}
              <div className="p-5 space-y-3 border-b border-[#E8DFCE]">
                <div className="flex items-center justify-between">
                  <div className="inline-flex items-center gap-1.5 text-xs font-serif-sc font-bold text-[#4C3F31]">
                    <UtensilsCrossed className="w-3.5 h-3.5 text-[#B68B4C]" strokeWidth={1.8} />
                    <span>菜品明细</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-[#EFE8D8] text-[11px] font-mono-num tabular-nums text-[#6E6050]">
                    共 {selectedOrder.items.reduce((s, it) => s + it.qty, 0)} 份
                  </span>
                </div>

                <ul className="divide-y divide-[#EFE8D8]">
                  {selectedOrder.items.map((item, idx) => (
                    <li key={`${item.name}-${idx}`} className="py-2.5 first:pt-1 last:pb-0 flex items-center gap-3">
                      <div className="w-12 h-12 rounded-[8px] overflow-hidden shrink-0 craft-photo-frame bg-[#EFE8D8]">
                        <img
                          src={item.photo}
                          alt={item.name}
                          width={48}
                          height={48}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-serif-sc font-bold text-[#1A1715] truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] text-[#8E8173] truncate mt-0.5">{item.spec}</div>
                      </div>
                      <div className="text-right font-mono-num tabular-nums text-xs shrink-0">
                        <div className="text-[#1A1715] font-bold">
                          ¥{fromCents(toCents(item.price) * item.qty)}
                        </div>
                        <div className="text-[#8E8173]">×{item.qty}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Financial Summary Receipt Footer */}
              <div className="p-5 bg-[#FAF6EE]/80 space-y-2 text-xs">
                <div className="flex justify-between text-[#6E6050]">
                  <span>菜品小计</span>
                  <span className="font-mono-num tabular-nums">¥{selectedOrder.originalTotal}</span>
                </div>
                {selectedOrder.savedAmount > 0 && (
                  <div className="flex justify-between text-[#6E6050]">
                    <span>优惠减免</span>
                    <span className="font-mono-num tabular-nums text-[var(--brand-primary)] font-semibold">
                      -¥{selectedOrder.savedAmount}
                    </span>
                  </div>
                )}
                <div className="yb-gold-rule my-2" />
                <div className="flex items-baseline justify-between text-sm font-bold text-[#1A1715]">
                  <span className="font-serif-sc">
                    实付（{selectedOrder.paidByBalance ? '储值' : '现结'}）
                  </span>
                  <span className="font-mono-num tabular-nums text-lg text-[var(--brand-primary)]">
                    ¥{selectedOrder.total}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <div className="p-10 text-center space-y-2">
              <ReceiptText className="w-6 h-6 mx-auto text-[#B6A896]" strokeWidth={1.6} />
              <div className="text-sm font-serif-sc text-[#8E8173]">选择订单查看明细</div>
            </div>
          )}
        </aside>
      </div>

      {/* Create Order Modal */}
      {showNewModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-order-title"
          className="yb-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-[#14100E]/60 backdrop-blur-[4px] p-4"
        >
          <div className="yb-modal-enter w-full max-w-xl max-h-[90dvh] flex flex-col overflow-hidden bg-[#FAF6EE] border border-[#D4C5AE] rounded-[20px] shadow-[0_28px_70px_-16px_rgba(12,9,7,0.58)]">
            <div className="yb-card-lacquer rounded-none border-0 border-b border-[#E2C285]/25 px-6 py-4 flex items-center justify-between shrink-0">
              <div>
                <div className="text-[10px] font-serif-sc tracking-[0.14em] text-[#D7B477]">
                  后厨手工落单
                </div>
                <h2 id="new-order-title" className="font-serif-sc text-lg font-bold text-[#FAF7F2]">
                  补录订单
                </h2>
              </div>
              <button
                type="button"
                aria-label="关闭补录弹窗"
                onClick={handleCloseNewModal}
                className="craft-press w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 border border-[#E2C285]/25 flex items-center justify-center text-[#E2C285] transition"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <form
              onSubmit={handleSubmitOrder}
              className="p-6 overflow-y-auto overscroll-contain space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="order-store" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                    门店
                  </label>
                  <select
                    id="order-store"
                    value={newStoreId}
                    onChange={(e) => {
                      setNewStoreId(e.target.value as StoreId);
                      setSelectedDishQuantities({});
                    }}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="order-dining" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                    就餐方式
                  </label>
                  <select
                    id="order-dining"
                    value={newDiningType}
                    onChange={(e) => setNewDiningType(e.target.value as '堂食' | '自提')}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                  >
                    <option value="堂食">堂食</option>
                    <option value="自提">自提</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="order-table" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                    桌号 / 取餐码 *
                  </label>
                  <input
                    id="order-table"
                    type="text"
                    value={newTableOrCode}
                    onChange={(e) => setNewTableOrCode(e.target.value)}
                    placeholder="如：雅席 06"
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] placeholder:text-[#9A8E80] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                  />
                </div>
                <div>
                  <label htmlFor="order-guest" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                    顾客称呼 *
                  </label>
                  <input
                    id="order-guest"
                    type="text"
                    value={newGuestName}
                    onChange={(e) => setNewGuestName(e.target.value)}
                    placeholder="如：王先生"
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] placeholder:text-[#9A8E80] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 text-xs text-[#6E6050] mb-1.5">
                  <span className="font-serif-sc font-bold text-[#5C5145]">
                    选择菜品 *（已选{' '}
                    <span className="font-mono-num font-semibold text-[#1A1715]">
                      {manualOrderDraft.selectedDishCount}
                    </span>{' '}
                    道 · 共{' '}
                    <span className="font-mono-num font-semibold text-[var(--brand-primary)]">
                      {manualOrderDraft.totalQty}
                    </span>{' '}
                    份）
                  </span>
                  {manualOrderDraft.selectedDishCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDishQuantities({})}
                      className="text-[11px] text-[#786D61] hover:text-[var(--brand-primary)] underline underline-offset-2"
                    >
                      清空已选
                    </button>
                  )}
                </div>
                <div className="max-h-52 overflow-y-auto border border-[#DFD3BD] rounded-[12px] divide-y divide-[#EFE8D8] bg-[#FCFBF8]">
                  {storeDishesForModal.map((dish) => {
                    const qty = selectedDishQuantities[dish.id] ?? 0;
                    const checked = qty > 0;
                    const lineTotal = checked ? fromCents(toCents(dish.price) * qty) : dish.price;
                    return (
                      <div
                        key={dish.id}
                        className={`flex items-center justify-between gap-2.5 px-3 py-2 text-xs transition-colors ${
                          checked ? 'bg-[#FBF6EA]' : 'hover:bg-[#FAF6EE]'
                        }`}
                      >
                        <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDishPick(dish.id)}
                            className="accent-[var(--brand-primary)] w-3.5 h-3.5 shrink-0"
                          />
                          <img
                            src={dish.photo}
                            alt=""
                            width={32}
                            height={32}
                            loading="lazy"
                            className="w-8 h-8 rounded-[6px] object-cover craft-photo-frame bg-[#EFE8D8] shrink-0"
                          />
                          <span className="min-w-0">
                            <span className="block truncate font-serif-sc font-bold text-[#1A1715]">
                              {dish.name}
                            </span>
                            <span className="block text-[10px] text-[#8E8173] truncate">
                              {dish.spicyLevel}
                            </span>
                          </span>
                          <span className="font-mono-num text-[11px] text-[#8E8173] shrink-0">
                            ¥{dish.price}
                          </span>
                        </label>

                        <div className="flex items-center gap-2 shrink-0">
                          {checked ? (
                            <>
                              <div className="inline-flex items-center border border-[#DFD3BD] rounded-full bg-[#FCFBF8] overflow-hidden">
                                <button
                                  type="button"
                                  aria-label={`减少${dish.name}份数`}
                                  onClick={() => adjustDishQty(dish.id, -1)}
                                  className="w-6 h-6 flex items-center justify-center text-[#5C5145] hover:bg-[#EFE8D8] transition-colors"
                                >
                                  <Minus className="w-3 h-3" strokeWidth={2} />
                                </button>
                                <input
                                  type="number"
                                  min={1}
                                  max={MAX_MANUAL_ORDER_QTY}
                                  inputMode="numeric"
                                  aria-label={`${dish.name}份数`}
                                  value={qty}
                                  onChange={(e) => updateDishQty(dish.id, e.target.value)}
                                  className="w-9 h-6 text-center text-xs font-mono-num font-semibold text-[#1A1715] bg-transparent border-x border-[#E5DCCB] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                />
                                <button
                                  type="button"
                                  aria-label={`增加${dish.name}份数`}
                                  disabled={qty >= MAX_MANUAL_ORDER_QTY}
                                  onClick={() => adjustDishQty(dish.id, 1)}
                                  className="w-6 h-6 flex items-center justify-center text-[#5C5145] hover:bg-[#EFE8D8] disabled:opacity-40 transition-colors"
                                >
                                  <Plus className="w-3 h-3" strokeWidth={2} />
                                </button>
                              </div>
                              <span className="font-mono-num text-[var(--brand-primary)] font-bold min-w-[52px] text-right">
                                ¥{lineTotal}
                              </span>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => toggleDishPick(dish.id)}
                              className="px-2 py-0.5 text-[11px] text-[#6E6050] border border-[#E2D9C8] rounded-full hover:border-[var(--brand-primary)] hover:text-[var(--brand-primary)] transition-colors"
                            >
                              + 加一份
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <label htmlFor="order-note" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                  备注
                </label>
                <input
                  id="order-note"
                  type="text"
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="忌口或上菜顺序"
                  className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] placeholder:text-[#9A8E80] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                />
              </div>

              {formError && (
                <p
                  role="alert"
                  className="px-3 py-2 rounded-[8px] bg-[#FDF1F0] border border-[#B53226]/30 text-xs text-[var(--status-danger)] font-medium"
                >
                  {formError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E8DFCE]">
                <div className="text-xs text-[#6E6050]">
                  {manualOrderDraft.totalQty > 0 ? (
                    <span>
                      合计{' '}
                      <span className="font-mono-num font-semibold text-[#1A1715]">
                        {manualOrderDraft.totalQty}
                      </span>{' '}
                      份 ·{' '}
                      <span className="font-mono-num text-base font-bold text-[var(--brand-primary)]">
                        ¥{manualOrderDraft.totalYuan}
                      </span>
                    </span>
                  ) : (
                    <span>尚未选择菜品</span>
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleCloseNewModal}
                    className="craft-press px-4 py-2 text-xs font-serif-sc font-semibold text-[#6E6050] bg-[#FCFBF8] border border-[#DFD3BD] hover:border-[#B68B4C] rounded-full transition"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="craft-press px-5 py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion disabled:opacity-60"
                  >
                    {submitting ? '提交中...' : '确认落单'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
});
