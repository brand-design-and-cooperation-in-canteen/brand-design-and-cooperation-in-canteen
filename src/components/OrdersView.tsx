import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, BellRing, CheckCircle2, ChevronDown, ChevronUp, Clock, Flame, Minus, Plus, Search, X } from 'lucide-react';
import {
  computeCookingProgress,
  computeOrderStatusDistribution,
  computeStoreEfficiencyInsights,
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
import type { AdminDish, AdminOrder, OrderStatus, StoreId, StoreProfile } from '../types/admin';

interface BatchUrgeFeedback {
  urgedCount: number;
  urgedStoreCount: number;
  totalUrgedDishes: number;
  urgedAt: string;
  orderLabels: string[];
}

interface OrdersViewProps {
  stores: StoreProfile[];
  dishes: AdminDish[];
  orders: AdminOrder[];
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

const STATUS_COLOR: Record<OrderStatus, string> = {
  待接单: 'text-[var(--brand-primary)] font-semibold',
  炒制中: 'text-[#B45309] font-semibold',
  待取餐: 'text-[#2E7D5B] font-semibold',
  已完成: 'text-[#786D61]',
  已取消: 'text-[#9A8E80] line-through',
};

export const OrdersView: React.FC<OrdersViewProps> = React.memo(({
  stores,
  dishes,
  orders,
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
  const [efficiencyPanelOpen, setEfficiencyPanelOpen] = useState(true);
  const [showNewModal, setShowNewModal] = useState(false);
  const [highlightedOrderIds, setHighlightedOrderIds] = useState<string[]>([]);
  const [urgingBatch, setUrgingBatch] = useState(false);
  const [urgeFeedback, setUrgeFeedback] = useState<BatchUrgeFeedback | null>(null);
  const [visibleOrderLimit, setVisibleOrderLimit] = useState(ORDER_WINDOW_BATCH_SIZE);
  const lastFocusNonceRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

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

  const windowedOrders = useMemo(() => {
    if (filteredOrders.length <= visibleOrderLimit) return filteredOrders;
    return filteredOrders.slice(0, visibleOrderLimit);
  }, [filteredOrders, visibleOrderLimit]);

  const selectedOrder =
    filteredOrders.find((o) => o.id === selectedOrderId) ?? filteredOrders[0] ?? null;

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

  const distribution = useMemo(
    () => computeOrderStatusDistribution(orders, storeFilter),
    [orders, storeFilter],
  );

  const efficiency = useMemo(
    () => computeStoreEfficiencyInsights(stores, orders, storeFilter, dishes),
    [stores, orders, storeFilter, dishes],
  );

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

  return (
    <div className="space-y-5">
      {/* Header matching Customer OrdersView motif */}
      <div className="relative overflow-hidden rounded-t-[6px] bg-[#FAF6EE] border border-[#E5DCCB] px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <img
          src="/assets/cloud-arch-left.png"
          alt=""
          className="pointer-events-none select-none absolute -left-4 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <img
          src="/assets/cloud-arch-right.png"
          alt=""
          className="pointer-events-none select-none absolute -right-4 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <div className="relative z-10 flex flex-wrap items-center gap-2.5">
          <h1 className="font-serif-sc text-xl sm:text-2xl font-bold tracking-[0.06em] text-[#1A1715]">
            订单列表
          </h1>
          <span className="px-2.5 py-0.5 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] text-[11px] font-serif-sc font-bold text-[#6E6050]">
            厨房调度中心
          </span>
        </div>
        <div className="relative z-10 flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            data-testid="batch-urge-cooking-btn"
            onClick={handleBatchUrgeCooking}
            disabled={distribution.cooking === 0 || urgingBatch}
            aria-label={`一键催菜（当前烹饪中 ${distribution.cooking} 单）`}
            className={`craft-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-serif-sc font-bold rounded-full border transition whitespace-nowrap shrink-0 ${
              distribution.cooking > 0
                ? 'bg-[#B45309] hover:bg-[#92400E] text-[#FAF7F2] border-[#92400E] shadow-xs'
                : 'bg-[#EFE8D8] text-[#9A8E80] border-[#DFD3BD] cursor-not-allowed opacity-70'
            }`}
          >
            <BellRing className="w-3.5 h-3.5" strokeWidth={2} />
            <span>{urgingBatch ? '催菜发送中...' : '一键催菜'}</span>
            <span className="font-mono-num px-1.5 py-0.2 rounded-full bg-black/15 text-[11px]">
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
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-30 pointer-events-none" />
      </div>

      {urgeFeedback && (
        <div
          data-testid="batch-urge-banner"
          role="status"
          className="px-4 py-2.5 rounded-t-[6px] rounded-b-none bg-[#FEF7E8] border border-[#B45309]/45 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2 text-[#92400E]">
            <BellRing className="w-3.5 h-3.5 text-[#B45309] shrink-0" strokeWidth={2} />
            <span>
              已于 <strong className="font-mono-num">{urgeFeedback.urgedAt.slice(-5)}</strong> 向后厨批量发送催菜提醒：共{' '}
              <strong className="font-mono-num">{urgeFeedback.urgedCount}</strong> 单烹饪中订单（
              <strong className="font-mono-num">{urgeFeedback.totalUrgedDishes}</strong> 份在炒菜品）
            </span>
            <span className="text-[11px] text-[#786D61] truncate max-w-md">
              · {urgeFeedback.orderLabels.join('、')}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setStatusFilter('炒制中')}
              className="craft-press px-2.5 py-1 rounded-full bg-[#FCFBF8] border border-[#B45309]/40 text-[#B45309] font-serif-sc font-bold hover:bg-[#B45309] hover:text-[#FAF7F2] transition"
            >
              仅看炒制中 ({distribution.cooking})
            </button>
            <button
              type="button"
              aria-label="关闭催菜回执"
              onClick={() => setUrgeFeedback(null)}
              className="p-1 text-[#8E8173] hover:text-[#1A1715]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Kitchen Workload Status Distribution Card */}
      <section
        aria-label="订单状态分布统计"
        className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] shadow-xs overflow-hidden"
      >
        <div className="px-4 py-2.5 bg-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-serif-sc font-bold text-[#1A1715]">
            <Flame className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" strokeWidth={1.8} />
            <span>{activeStoreName} · 订单状态分布</span>
          </div>
          <div className="flex items-center gap-3 text-xs text-[#6E6050]">
            <span>
              在厨待出{' '}
              <strong className="font-mono-num text-[var(--brand-primary)]">
                {distribution.pendingAccept + distribution.cooking}
              </strong>{' '}
              单
            </span>
            <span className="h-3 w-px bg-[#DFD3BD]" />
            <span>
              在厨菜量{' '}
              <strong className="font-mono-num text-[#1A1715]">
                {distribution.pendingDishQty + distribution.cookingDishQty}
              </strong>{' '}
              份
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E5DCCB]">
          {(
            [
              {
                status: '待接单' as const,
                count: distribution.pendingAccept,
                sub: `${distribution.pendingDishQty} 份待接`,
                numClass: 'text-[var(--brand-primary)]',
                dotClass: 'bg-[#B53226]',
              },
              {
                status: '炒制中' as const,
                count: distribution.cooking,
                sub: `${distribution.cookingDishQty} 份在炒`,
                numClass: 'text-[#B45309]',
                dotClass: 'bg-[#B45309]',
              },
              {
                status: '待取餐' as const,
                count: distribution.readyForPickup,
                sub: `${distribution.readyDishQty} 份待取`,
                numClass: 'text-[#2E7D5B]',
                dotClass: 'bg-[#2E7D5B]',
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
                className={`p-4 text-left transition hover:bg-[#FAF6EE]/80 ${
                  active ? 'bg-[#FBF6EA] ring-1 ring-inset ring-[#B68B4C]/50' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs text-[#6E6050]">
                    <span className={`w-1.5 h-1.5 rounded-full ${item.dotClass}`} />
                    {item.status}
                  </span>
                  <span className="text-[11px] font-mono-num text-[#8E8173]">{item.sub}</span>
                </div>
                <div className={`mt-1.5 font-mono-num text-2xl font-bold ${item.numClass}`}>
                  {item.count} <span className="text-xs font-normal text-[#786D61]">单</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Proportional Distribution Strip */}
        <div className="h-1.5 w-full bg-[#EFE8D8] flex overflow-hidden">
          {distribution.totalCount > 0 && (
            <>
              <div
                style={{ width: `${(distribution.pendingAccept / distribution.totalCount) * 100}%` }}
                className="bg-[#B53226] transition-all duration-300"
              />
              <div
                style={{ width: `${(distribution.cooking / distribution.totalCount) * 100}%` }}
                className="bg-[#B45309] transition-all duration-300"
              />
              <div
                style={{ width: `${(distribution.readyForPickup / distribution.totalCount) * 100}%` }}
                className="bg-[#2E7D5B] transition-all duration-300"
              />
              <div
                style={{ width: `${(distribution.completed / distribution.totalCount) * 100}%` }}
                className="bg-[#9A8E80] transition-all duration-300"
              />
            </>
          )}
        </div>
      </section>

      {/* Non-overlapping In-Flow Store Efficiency & Peak Alert Drawer */}
      <aside
        aria-label="门店人效与高峰预警"
        className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] shadow-xs overflow-hidden"
      >
        <div className="px-4 py-2 bg-[#1A1715] text-[#FAF7F2] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Clock className="w-3.5 h-3.5 text-[#E2C285] shrink-0" strokeWidth={1.8} />
            <span className="font-serif-sc text-xs font-bold">
              {storeFilter === 'all' ? '人效分析 · 均耗与预警' : `${activeStoreName} · 本店人效隔离分析`}
            </span>
            <span className="font-mono-num text-[11px] text-[#E2C285]">
              均值 {efficiency.overallAvgMinutes}m
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-serif-sc font-bold ${
                efficiency.peakAlertLevel === 'high'
                  ? 'bg-[#B53226] text-[#FAF7F2]'
                  : efficiency.peakAlertLevel === 'watch'
                    ? 'bg-[#B45309] text-[#FAF7F2]'
                    : 'bg-[#2E7D5B] text-[#FAF7F2]'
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
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-[11px] text-[#E2C285] transition"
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
          <div className="divide-y divide-[#E5DCCB]">
            <div
              className={`px-4 py-2 text-xs flex items-center gap-2 ${
                efficiency.peakAlertLevel === 'high'
                  ? 'bg-[#FDF1F0] text-[#8A2218]'
                  : efficiency.peakAlertLevel === 'watch'
                    ? 'bg-[#FEF7E8] text-[#92400E]'
                    : 'bg-[#E7F3EC] text-[#2E7D5B]'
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
              <div className="p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {efficiency.stores.map((row) => {
                  const barWidth = Math.min(100, Math.round((row.avgProcessMinutes / 24) * 100));
                  const barColor =
                    row.alertLevel === 'high'
                      ? 'bg-[#B53226]'
                      : row.alertLevel === 'watch'
                        ? 'bg-[#B45309]'
                        : 'bg-[#2E7D5B]';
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
                      className="px-2.5 py-2 rounded-[5px] border border-[#E8DFCE] bg-[#FAF6EE]/60"
                    >
                      <div className="flex items-center justify-between gap-1 text-xs">
                        <span className="font-serif-sc font-bold text-[#1A1715] truncate">
                          {row.shortName}
                        </span>
                        <span className={`font-mono-num font-bold ${textColor} shrink-0`}>
                          {row.avgProcessMinutes}m
                        </span>
                      </div>
                      <div className="mt-1.5 h-1 rounded-full bg-[#EFE8D8] overflow-hidden">
                        <div
                          style={{ transform: `scaleX(${Math.max(0, Math.min(100, barWidth)) / 100})` }}
                          className={`h-full w-full origin-left rounded-full ${barColor} transition-transform duration-300 will-change-transform`}
                        />
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[10px] text-[#786D61]">
                        <span>{row.peakWindow.slice(0, 5)} 高峰</span>
                        <span>{row.activeCount > 0 ? `${row.activeCount} 在厨` : '平稳'}</span>
                      </div>
                    </div>
                  );
                })}
                <div className="px-2.5 py-2 rounded-[5px] border border-dashed border-[#DFD3BD] bg-[#FAF6EE] flex flex-col justify-between">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-serif-sc font-bold text-[#6E6050]">超标门店</span>
                    <span className="font-mono-num font-bold text-[var(--brand-primary)]">
                      {efficiency.overThresholdCount} 家
                    </span>
                  </div>
                  <div className="text-[10px] text-[#786D61] mt-1">
                    警戒线 ≥15m · 峰值 {efficiency.peakWindow.slice(0, 5)}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-3 flex flex-wrap items-center gap-2.5">
                {efficiency.stores[0] && (
                  <div className="px-3 py-2 rounded-[5px] border border-[#B68B4C]/50 bg-[#FBF6EA] min-w-[170px]">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-serif-sc font-bold text-[#1A1715]">
                        {efficiency.stores[0].shortName} 本店均耗
                      </span>
                      <span className="font-mono-num font-bold text-[var(--brand-primary)]">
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
                    className="px-3 py-2 rounded-[5px] border border-[#E8DFCE] bg-[#FCFBF8] text-xs"
                  >
                    <div className="font-mono-num text-[11px] text-[#6E6050]">{bucket.hourLabel} 时段</div>
                    <div className="font-mono-num font-bold text-[#1A1715] mt-0.5">
                      {bucket.avgMinutes}m <span className="font-normal text-[#8E8173]">({bucket.orderCount}单)</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </aside>

      {/* Filter toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="订单状态筛选"
          className="flex items-center gap-1 p-1 bg-[#EFE8D8] border border-[#DFD3BD] rounded-full overflow-x-auto"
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
                className={`px-3 py-1.5 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#1A1715] text-[#FAF7F2]'
                    : 'text-[#6E6050] hover:text-[#1A1715]'
                }`}
              >
                {tab} <span className="font-mono-num opacity-80">{countByStatus(tab)}</span>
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
            className={`craft-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-serif-sc font-bold border transition whitespace-nowrap ${
              overdueOnly
                ? 'bg-[#B53226] text-[#FAF7F2] border-[#B53226] shadow-xs'
                : overdueCount > 0
                  ? 'bg-[#FDF1F0] text-[#B53226] border-[#B53226]/40 hover:bg-[#FCE6E3]'
                  : 'bg-[#EFE8D8] text-[#6E6050] border-[#DFD3BD]'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>仅看超时</span>
            <span className="font-mono-num">{overdueCount}</span>
          </button>

          <div className="flex items-center gap-1 p-1 bg-[#EFE8D8] border border-[#DFD3BD] rounded-full">
            {(['全部', '堂食', '自提'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setDiningFilter(mode)}
                className={`px-3 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                  diningFilter === mode
                    ? 'bg-[#1A1715] text-[#FAF7F2]'
                    : 'text-[#6E6050]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <label className="relative flex items-center flex-1 sm:w-60">
            <span className="sr-only">搜索单号、桌号、顾客或菜名</span>
            <Search
              className="w-3.5 h-3.5 text-[#8E8173] absolute left-3 pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜单号 / 桌号 / 菜名"
              className="w-full h-9 pl-8 pr-3 text-base sm:text-xs bg-[#F2ECE0] border border-[#E2D9C8] rounded-full text-[#1A1715] placeholder:text-[#9A8E80]"
            />
          </label>
        </div>
      </div>

      {overdueOnly && (
        <div
          data-testid="overdue-focus-banner"
          className="px-4 py-2 rounded-t-[6px] rounded-b-none bg-[#FDF1F0] border border-[#B53226]/40 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-2 text-[#8A2218]">
            <AlertTriangle className="w-3.5 h-3.5 text-[#B53226] shrink-0" />
            <span>
              已聚焦 <strong>{activeStoreName}</strong> 当前超时订单（
              <strong className="font-mono-num">{filteredOrders.length}</strong> 单）
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOverdueOnlyChange?.(false)}
            className="craft-press px-2.5 py-1 rounded-full bg-[#FCFBF8] border border-[#B53226]/35 text-[#B53226] font-serif-sc font-bold hover:bg-[#B53226] hover:text-[#FAF7F2] transition"
          >
            查看本店全部订单
          </button>
        </div>
      )}

      {/* Main split: Order cards matching customer app + Receipt inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-8 space-y-2.5">
          {filteredOrders.length === 0 ? (
            <div className="rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] p-12 text-center">
              <p className="text-sm text-[#786D61]">
                {overdueOnly ? `${activeStoreName}当前暂无已超时的炒制中订单` : '暂无订单'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('全部');
                  setDiningFilter('全部');
                  setQuery('');
                  onOverdueOnlyChange?.(false);
                }}
                className="mt-3 px-4 py-1.5 text-xs font-medium text-[var(--brand-primary)] border border-[#E2D9C8] rounded-full"
              >
                {overdueOnly ? '查看全部订单' : '重置筛选'}
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {windowedOrders.map((order) => {
                  const isSelected = selectedOrder?.id === order.id;
                  const isHighlighted = highlightedOrderIds.includes(order.id);
                  const nextStatus = getNextOrderStatus(order.status);
                  const actionLabel = getOrderActionLabel(order.status);
                  const isCooking = order.status === '炒制中';
                  const cooking = isCooking ? (cookingProgressById.get(order.id) ?? null) : null;
                  const isOverdue = Boolean(cooking?.isOverdue);
                  const isWarning = cooking?.urgency === 'warning';

                  return (
                    <article
                      key={order.id}
                      data-testid={`order-card-${order.id}`}
                      data-highlighted={isHighlighted ? 'true' : undefined}
                      className={`yb-order-item-contain rounded-t-[6px] rounded-b-none border p-4 space-y-2.5 shadow-xs relative overflow-hidden transition ${
                        isHighlighted
                          ? 'yb-order-highlight bg-[#FDF1F0] border-[#B53226] ring-2 ring-[#B53226]/55'
                          : isOverdue
                            ? 'bg-[#FDF4F3] border-[#B53226] ring-1 ring-[#B53226]/35'
                            : isWarning
                              ? 'bg-[#FEF7E8] border-[#B45309] ring-1 ring-[#B45309]/25'
                              : isSelected
                                ? 'bg-[#FCFBF8] border-[#B68B4C] ring-1 ring-[#B68B4C]/30'
                                : 'bg-[#FCFBF8] border-[#E5DCCB] hover:border-[#B68B4C]/60'
                      }`}
                    >

                      {/* Top row: Dining tag + Table & Store + Status */}
                      <div className="relative z-10 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedOrderId(order.id)}
                            className="flex items-center gap-1.5 min-w-0 text-left group"
                          >
                            <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-serif-sc font-bold border border-[#2E7D5B]/50 text-[#2E7D5B] bg-[#E7F3EC]">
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
                                className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#FEF3C7] border border-[#B45309]/45 text-[#92400E] text-[10px] font-serif-sc font-bold"
                              >
                                <BellRing className="w-2.5 h-2.5 text-[#B45309]" strokeWidth={2.2} />
                                已催菜 ×{order.urgeCount}
                              </span>
                            ) : null}
                            <span className="font-serif-sc font-bold text-sm text-[#1A1715] group-hover:text-[var(--brand-primary)] truncate">
                              {order.tableOrCode} · {order.storeName}
                            </span>
                          </button>
                          <span className={`text-xs shrink-0 ${STATUS_COLOR[order.status]}`}>
                            {order.status}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-[#8E8173]">
                          <span className="font-mono-num">{order.id} · {order.createdAt}</span>
                          <span>{order.guestName}</span>
                        </div>
                      </div>

                      {/* Middle row: Dish thumbnails + Total */}
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(order.id)}
                        className="relative z-10 w-full flex items-center justify-between gap-3 py-1 text-left"
                      >
                        <div className="flex items-center gap-2 overflow-x-auto min-w-0">
                          {order.items.slice(0, 3).map((it, idx) => (
                            <div
                              key={`${order.id}-${idx}`}
                              className="flex flex-col items-center gap-1 w-14 shrink-0"
                            >
                              <img
                                src={it.photo}
                                alt={it.name}
                                width={52}
                                height={52}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-13 h-13 rounded-t-[5px] rounded-b-none object-cover border border-[#E2D6C1]"
                              />
                              <span className="text-[10px] text-[#5C5145] truncate w-full text-center font-serif-sc">
                                {it.name}
                              </span>
                            </div>
                          ))}
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono-num font-bold text-base text-[var(--brand-primary)]">
                            ¥{order.total}
                          </div>
                          <div className="text-[10px] text-[#8E8173]">
                            共 {order.items.reduce((sum, it) => sum + it.qty, 0)} 份
                          </div>
                        </div>
                      </button>

                      {order.note && (
                        <div className="relative z-10 text-[11px] text-[var(--brand-primary)] truncate">
                          备注：{order.note}
                        </div>
                      )}

                      {/* Cooking Estimated Completion Progress Bar */}
                      {isCooking && cooking && (
                        <div className="relative z-10 pt-1 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1 text-[#6E6050] font-mono-num">
                              <Clock className="w-3 h-3 shrink-0 text-[#8E8173]" strokeWidth={1.8} />
                              已炒 {cooking.elapsedMinutes}/{cooking.estimatedMinutes}m
                            </span>
                            {cooking.isOverdue ? (
                              <span className="px-1.5 py-0.5 rounded-full bg-[#B53226] text-[#FAF7F2] text-[10px] font-serif-sc font-bold">
                                已超时 +{cooking.overdueMinutes}m
                              </span>
                            ) : cooking.urgency === 'warning' ? (
                              <span className="px-1.5 py-0.5 rounded-full bg-[#B45309] text-[#FAF7F2] text-[10px] font-serif-sc font-bold">
                                临近超时 余 {cooking.remainingMinutes}m
                              </span>
                            ) : (
                              <span className="font-mono-num text-[#B45309] font-medium">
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
                            className={`h-1.5 w-full rounded-full overflow-hidden ${
                              cooking.isOverdue ? 'bg-[#F6D5D2]' : 'bg-[#EFE8D8]'
                            }`}
                          >
                            <div
                              style={{ transform: `scaleX(${Math.max(0, Math.min(100, cooking.progressPct)) / 100})` }}
                              className={`h-full w-full origin-left rounded-full transition-transform duration-300 will-change-transform ${
                                cooking.isOverdue ? 'bg-[#B53226]' : 'bg-[#B45309]'
                              }`}
                            />
                          </div>
                        </div>
                      )}

                      {/* Bottom Action Row */}
                      <div className="relative z-10 pt-2 border-t border-[#E5DCCB]/80 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedOrderId(order.id)}
                          className="text-xs text-[#6E6050] hover:text-[#1A1715]"
                        >
                          详情
                        </button>

                        <div className="flex items-center gap-2">
                          {(order.status === '待接单' || order.status === '炒制中') && (
                            <button
                              type="button"
                              aria-label={`撤单 ${order.id}`}
                              onClick={() => onAdvanceOrder(order.id, '已取消')}
                              className="craft-press px-2.5 py-1 text-xs text-[#6E6050] border border-[#DFD3BD] rounded-full hover:text-[var(--brand-primary)] hover:border-[var(--brand-primary)]"
                            >
                              撤单
                            </button>
                          )}

                          {isCooking ? (
                            <button
                              type="button"
                              aria-label={`完成出菜 ${order.id}`}
                              onClick={() => onAdvanceOrder(order.id, '待取餐')}
                              className="craft-press inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion shadow-xs whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                              完成出菜
                            </button>
                          ) : nextStatus && actionLabel ? (
                            <button
                              type="button"
                              aria-label={`${actionLabel} ${order.id}`}
                              onClick={() => onAdvanceOrder(order.id, nextStatus)}
                              className="craft-press px-3.5 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion shadow-xs whitespace-nowrap"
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
              {filteredOrders.length > visibleOrderLimit && (
                <div className="pt-2 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    data-testid="expand-more-orders-btn"
                    onClick={() =>
                      setVisibleOrderLimit((prev) => prev + ORDER_WINDOW_BATCH_SIZE)
                    }
                    className="craft-press px-4 py-1.5 text-xs font-serif-sc font-bold rounded-full bg-[#EFE8D8] border border-[#DFD3BD] text-[#4C3F31] hover:bg-[#1A1715] hover:text-[#FAF7F2] transition"
                  >
                    加载更多订单（已显 {windowedOrders.length} / {filteredOrders.length} 单）
                  </button>
                  <button
                    type="button"
                    data-testid="expand-all-orders-btn"
                    onClick={() => setVisibleOrderLimit(filteredOrders.length)}
                    className="craft-press px-3 py-1.5 text-xs font-serif-sc font-bold rounded-full bg-[#FCFBF8] border border-[#E5DCCB] text-[#6E6050] hover:text-[#1A1715] transition"
                  >
                    展开全部
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {/* Right Receipt Inspector */}
        <aside className="xl:col-span-4 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] divide-y divide-[#E5DCCB] shadow-xs">
          {selectedOrder ? (
            <>
              <div className="p-5 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-serif-sc text-lg font-bold text-[#1A1715]">
                      {selectedOrder.tableOrCode}
                    </h2>
                    <div className="mt-1 text-xs text-[#8E8173] font-mono-num">
                      {selectedOrder.id} · {selectedOrder.createdAt}
                    </div>
                  </div>
                  <span className={`text-xs ${STATUS_COLOR[selectedOrder.status]}`}>
                    {selectedOrder.status}
                  </span>
                </div>
                <div className="text-xs text-[#6E6050]">
                  {selectedOrder.storeName} · {selectedOrder.diningType} · {selectedOrder.guestName}
                </div>
                {selectedOrder.note && (
                  <p className="pt-2 border-t border-[#E5DCCB] text-xs text-[var(--brand-primary)]">
                    备注：{selectedOrder.note}
                  </p>
                )}
                {selectedOrder.urgeCount && selectedOrder.urgeCount > 0 ? (
                  <div
                    data-testid="inspector-urge-status"
                    className="pt-2 border-t border-[#E5DCCB] flex items-center justify-between text-xs text-[#92400E]"
                  >
                    <span className="inline-flex items-center gap-1 font-serif-sc font-bold">
                      <BellRing className="w-3.5 h-3.5 text-[#B45309]" strokeWidth={2} />
                      后厨催菜提醒已下发（累计 {selectedOrder.urgeCount} 次）
                    </span>
                    {selectedOrder.lastUrgedAt && (
                      <span className="font-mono-num text-[11px] text-[#786D61]">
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
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => onAdvanceOrder(selectedOrder.id, inspectorNext)}
                        className="craft-press w-full py-2 inline-flex items-center justify-center gap-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion"
                      >
                        {selectedOrder.status === '炒制中' && (
                          <CheckCircle2 className="w-4 h-4" strokeWidth={2} />
                        )}
                        {selectedOrder.status === '炒制中' ? '完成出菜（转待取餐）' : inspectorLabel}
                      </button>
                    </div>
                  );
                })()}
              </div>

              <div className="p-5 space-y-2.5">
                <div className="text-xs font-serif-sc font-bold text-[#6E6050]">
                  菜品明细（{selectedOrder.items.reduce((s, it) => s + it.qty, 0)} 份）
                </div>
                <ul className="divide-y divide-[#E5DCCB]/70">
                  {selectedOrder.items.map((item, idx) => (
                    <li key={`${item.name}-${idx}`} className="py-2.5 flex items-center gap-3">
                      <img
                        src={item.photo}
                        alt={item.name}
                        width={44}
                        height={44}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-t-[5px] rounded-b-none object-cover shrink-0 border border-[#E2D6C1]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-serif-sc font-bold text-[#1A1715] truncate">
                          {item.name}
                        </div>
                        <div className="text-xs text-[#8E8173] truncate">{item.spec}</div>
                      </div>
                      <div className="text-right font-mono-num text-xs shrink-0">
                        <div className="text-[#1A1715] font-bold">
                          ¥{fromCents(toCents(item.price) * item.qty)}
                        </div>
                        <div className="text-[#8E8173]">×{item.qty}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="p-5 space-y-2 text-xs">
                <div className="flex justify-between text-[#6E6050]">
                  <span>菜品小计</span>
                  <span className="font-mono-num">¥{selectedOrder.originalTotal}</span>
                </div>
                {selectedOrder.savedAmount > 0 && (
                  <div className="flex justify-between text-[#6E6050]">
                    <span>优惠减免</span>
                    <span className="font-mono-num text-[var(--brand-primary)]">
                      -¥{selectedOrder.savedAmount}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-[#E5DCCB] text-sm font-bold text-[#1A1715]">
                  <span>实付（{selectedOrder.paidByBalance ? '储值' : '现结'}）</span>
                  <span className="font-mono-num text-[var(--brand-primary)]">
                    ¥{selectedOrder.total}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <div className="p-8 text-center text-sm text-[#8E8173]">选择订单查看明细</div>
          )}
        </aside>
      </div>

      {/* Create Order Modal */}
      {showNewModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-order-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
        >
          <div className="w-full max-w-xl max-h-[90dvh] overflow-y-auto overscroll-contain bg-[#FAF6EE] border border-[#DFD3BD] rounded-t-[10px] rounded-b-[6px] p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5DCCB]">
              <h2 id="new-order-title" className="font-serif-sc text-lg font-bold text-[#1A1715]">
                补录订单
              </h2>
              <button
                type="button"
                aria-label="关闭补录弹窗"
                onClick={handleCloseNewModal}
                className="w-7 h-7 rounded-full bg-[#EAE2D3] flex items-center justify-center text-[#5C5145]"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={handleSubmitOrder} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="order-store" className="block text-xs text-[#6E6050] mb-1">
                    门店
                  </label>
                  <select
                    id="order-store"
                    value={newStoreId}
                    onChange={(e) => {
                      setNewStoreId(e.target.value as StoreId);
                      setSelectedDishQuantities({});
                    }}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                  >
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="order-dining" className="block text-xs text-[#6E6050] mb-1">
                    就餐方式
                  </label>
                  <select
                    id="order-dining"
                    value={newDiningType}
                    onChange={(e) => setNewDiningType(e.target.value as '堂食' | '自提')}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                  >
                    <option value="堂食">堂食</option>
                    <option value="自提">自提</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="order-table" className="block text-xs text-[#6E6050] mb-1">
                    桌号 / 取餐码 *
                  </label>
                  <input
                    id="order-table"
                    type="text"
                    value={newTableOrCode}
                    onChange={(e) => setNewTableOrCode(e.target.value)}
                    placeholder="如：雅席 06"
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                  />
                </div>
                <div>
                  <label htmlFor="order-guest" className="block text-xs text-[#6E6050] mb-1">
                    顾客称呼 *
                  </label>
                  <input
                    id="order-guest"
                    type="text"
                    value={newGuestName}
                    onChange={(e) => setNewGuestName(e.target.value)}
                    placeholder="如：王先生"
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 text-xs text-[#6E6050] mb-1.5">
                  <span>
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
                <div className="max-h-56 overflow-y-auto border border-[#E2D9C8] rounded-[6px] divide-y divide-[#E5DCCB] bg-[#FCFBF8]">
                  {storeDishesForModal.map((dish) => {
                    const qty = selectedDishQuantities[dish.id] ?? 0;
                    const checked = qty > 0;
                    const lineTotal = checked ? fromCents(toCents(dish.price) * qty) : dish.price;
                    return (
                      <div
                        key={dish.id}
                        className={`flex items-center justify-between gap-3 px-3 py-2 text-xs transition-colors ${
                          checked ? 'bg-[#F7F3EB]/90' : 'hover:bg-[#F7F3EB]/60'
                        }`}
                      >
                        <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDishPick(dish.id)}
                            className="accent-[var(--brand-primary)] shrink-0"
                          />
                          <span className="truncate font-serif-sc text-[#1A1715]">{dish.name}</span>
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
                <label htmlFor="order-note" className="block text-xs text-[#6E6050] mb-1">
                  备注
                </label>
                <input
                  id="order-note"
                  type="text"
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="忌口或上菜顺序"
                  className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                />
              </div>

              {formError && (
                <p role="alert" className="text-xs text-[var(--status-danger)] font-medium">
                  {formError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E5DCCB]">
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
                    className="craft-press px-4 py-1.5 text-xs text-[#6E6050] border border-[#DFD3BD] rounded-full"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="craft-press px-4 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion disabled:opacity-60"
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
