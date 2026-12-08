import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Clock, Flame, Plus, Search, X } from 'lucide-react';
import {
  computeOrderStatusDistribution,
  computeStoreEfficiencyInsights,
  getNextOrderStatus,
  getOrderActionLabel,
} from '../lib/adminLogic';
import type { AdminDish, AdminOrder, OrderStatus, StoreId, StoreProfile } from '../types/admin';

interface OrdersViewProps {
  stores: StoreProfile[];
  dishes: AdminDish[];
  orders: AdminOrder[];
  storeFilter: StoreId | 'all';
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
}

const STATUS_TABS: ('全部' | OrderStatus)[] = ['全部', '待接单', '炒制中', '待取餐', '已完成', '已取消'];

const STATUS_COLOR: Record<OrderStatus, string> = {
  待接单: 'text-[var(--brand-primary)] font-semibold',
  炒制中: 'text-[#B45309] font-semibold',
  待取餐: 'text-[#2E7D5B] font-semibold',
  已完成: 'text-[#786D61]',
  已取消: 'text-[#9A8E80] line-through',
};

export const OrdersView: React.FC<OrdersViewProps> = ({
  stores,
  dishes,
  orders,
  storeFilter,
  onAdvanceOrder,
  onCreateOrder,
}) => {
  const [statusFilter, setStatusFilter] = useState<'全部' | OrderStatus>('全部');
  const [diningFilter, setDiningFilter] = useState<'全部' | '堂食' | '自提'>('全部');
  const [query, setQuery] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(orders[0]?.id ?? null);
  const [showNewModal, setShowNewModal] = useState(false);
  const [efficiencyPanelOpen, setEfficiencyPanelOpen] = useState(true);

  // New order form state
  const [newStoreId, setNewStoreId] = useState<StoreId>(
    storeFilter === 'all' ? 'zigong-yan' : storeFilter,
  );
  const [newDiningType, setNewDiningType] = useState<'堂食' | '自提'>('堂食');
  const [newTableOrCode, setNewTableOrCode] = useState('');
  const [newGuestName, setNewGuestName] = useState('');
  const [newNote, setNewNote] = useState('');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const filteredOrders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((o) => {
      if (storeFilter !== 'all' && o.storeId !== storeFilter) return false;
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
  }, [orders, storeFilter, statusFilter, diningFilter, query]);

  const selectedOrder =
    filteredOrders.find((o) => o.id === selectedOrderId) ?? filteredOrders[0] ?? null;

  const storeDishesForModal = useMemo(
    () => dishes.filter((d) => d.storeId === newStoreId && d.available),
    [dishes, newStoreId],
  );

  const pickedDishes = storeDishesForModal.filter((dish) => quantities[dish.id] > 0);
  const portionCount = pickedDishes.reduce((sum, dish) => sum + quantities[dish.id], 0);
  const totalCents = pickedDishes.reduce(
    (sum, dish) => sum + Math.round(dish.price * 100) * quantities[dish.id], 0,
  );

  const changeQuantity = (id: string, delta: number) => {
    setQuantities((previous) => ({
      ...previous,
      [id]: Math.max(0, (previous[id] ?? 0) + delta),
    }));
  };

  const handleOpenNewModal = () => {
    const targetStore = storeFilter === 'all' ? 'zigong-yan' : storeFilter;
    setNewStoreId(targetStore);
    setNewDiningType('堂食');
    setNewTableOrCode('');
    setNewGuestName('');
    setNewNote('');
    setQuantities({});
    setFormError('');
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
    if (pickedDishes.length === 0) {
      setFormError('请至少选择一道菜品');
      return;
    }
    const items = pickedDishes.map((d) => ({
        dishId: d.id,
        name: d.name,
        photo: d.photo,
        spec: `${d.spicyLevel} · 标准份`,
        price: d.price,
        qty: quantities[d.id],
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
      setShowNewModal(false);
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
    () => computeStoreEfficiencyInsights(stores, orders),
    [stores, orders],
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
        <h1 className="font-serif-sc text-xl sm:text-2xl font-bold tracking-[0.06em] text-[#1A1715] relative z-10">
          订单列表
        </h1>
        <button
          type="button"
          onClick={handleOpenNewModal}
          className="craft-press relative z-10 inline-flex items-center gap-1.5 self-start sm:self-auto px-4 py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={2} />
          补录订单
        </button>
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-30 pointer-events-none" />
      </div>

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
                onClick={() => setStatusFilter(tab)}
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

      {/* Main split: Order cards matching customer app + Receipt inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-8 space-y-2.5">
          {filteredOrders.length === 0 ? (
            <div className="rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] p-12 text-center">
              <p className="text-sm text-[#786D61]">暂无订单</p>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('全部');
                  setDiningFilter('全部');
                  setQuery('');
                }}
                className="mt-3 px-4 py-1.5 text-xs font-medium text-[var(--brand-primary)] border border-[#E2D9C8] rounded-full"
              >
                重置筛选
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredOrders.map((order) => {
                const isSelected = selectedOrder?.id === order.id;
                const nextStatus = getNextOrderStatus(order.status);
                const actionLabel = getOrderActionLabel(order.status);
                const isCooking = order.status === '炒制中';

                return (
                  <article
                    key={order.id}
                    className={`rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border p-4 space-y-2.5 shadow-xs relative overflow-hidden transition ${
                      isSelected
                        ? 'border-[#B68B4C] ring-1 ring-[#B68B4C]/30'
                        : 'border-[#E5DCCB] hover:border-[#B68B4C]/60'
                    }`}
                  >
                    <img
                      src="/assets/patterns/fangsheng-line.png"
                      alt=""
                      className="pointer-events-none select-none absolute -right-4 -bottom-4 w-24 opacity-[0.08]"
                    />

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
                        <div className="text-[#1A1715] font-bold">¥{item.price * item.qty}</div>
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
                onClick={() => setShowNewModal(false)}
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
                      setQuantities({});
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
                <div className="text-xs text-[#6E6050] mb-1.5">
                  选择菜品 *（{pickedDishes.length} 道，共 {portionCount} 份，合计 ¥{(totalCents / 100).toFixed(2)}）
                </div>
                <div className="max-h-48 overflow-y-auto border border-[#E2D9C8] rounded-[6px] divide-y divide-[#E5DCCB] bg-[#FCFBF8]">
                  {storeDishesForModal.map((dish) => {
                    const qty = quantities[dish.id] ?? 0;
                    return (
                      <div key={dish.id} className="flex items-center gap-2 px-3 py-2 text-xs hover:bg-[#F7F3EB]">
                        <label className="flex flex-1 items-center gap-2.5 min-w-0 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={qty > 0}
                            onChange={(event) => {
                              const value = event.target.checked ? 1 : 0;
                              setQuantities((previous) => ({ ...previous, [dish.id]: value }));
                            }}
                            className="accent-[var(--brand-primary)]"
                          />
                          <span className="truncate font-serif-sc text-[#1A1715]">{dish.name}</span>
                        </label>
                        {qty > 0 && (
                          <div className="flex items-center gap-1">
                            <button type="button" aria-label={`减少一份${dish.name}`} onClick={() => changeQuantity(dish.id, -1)} className="h-8 w-8 rounded border border-[#E2D9C8]">−</button>
                            <span className="min-w-5 text-center tabular-nums">{qty}</span>
                            <button type="button" aria-label={`增加一份${dish.name}`} onClick={() => changeQuantity(dish.id, 1)} className="h-8 w-8 rounded border border-[#E2D9C8]">+</button>
                          </div>
                        )}
                        <span className="font-mono-num text-[var(--brand-primary)] font-bold shrink-0">
                          ¥{dish.price}
                        </span>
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

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E5DCCB]">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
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
            </form>
          </div>
        </div>
      )}

      {/* Floating Store Efficiency & Peak Alert Panel */}
      <aside
        aria-label="门店人效与高峰预警"
        className="fixed bottom-[72px] md:bottom-5 right-4 md:right-6 z-40"
      >
        {!efficiencyPanelOpen ? (
          <button
            type="button"
            onClick={() => setEfficiencyPanelOpen(true)}
            aria-expanded="false"
            className="craft-press inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#1A1715]/95 backdrop-blur-md text-[#FAF7F2] border border-[#C9A86A]/45 shadow-lg text-xs font-serif-sc font-bold"
          >
            <Clock className="w-3.5 h-3.5 text-[#E2C285]" strokeWidth={1.8} />
            <span>人效分析 · 均值 {efficiency.overallAvgMinutes}m</span>
            {efficiency.peakAlertLevel !== 'normal' && (
              <span className="px-1.5 py-0.5 rounded-full bg-[#B53226] text-[10px] text-[#FAF7F2]">
                {efficiency.peakWindow.slice(0, 5)} 高峰
              </span>
            )}
            <ChevronUp className="w-3.5 h-3.5 text-[#C9A86A]" />
          </button>
        ) : (
          <div className="w-[336px] max-w-[calc(100vw-24px)] rounded-t-[8px] rounded-b-[6px] bg-[#FAF6EE]/96 backdrop-blur-md border border-[#DFD3BD] shadow-2xl overflow-hidden">
            {/* Dark-Lacquer Header */}
            <div className="px-3.5 py-2.5 bg-[#1A1715] text-[#FAF7F2] flex items-center justify-between gap-2 border-b border-[#C9A86A]/30">
              <div className="flex items-center gap-2 min-w-0">
                <Clock className="w-3.5 h-3.5 text-[#E2C285] shrink-0" strokeWidth={1.8} />
                <span className="font-serif-sc text-xs font-bold truncate">
                  人效分析 · 平均处理时间
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono-num text-[11px] text-[#E2C285]">
                  均 {efficiency.overallAvgMinutes} 分钟
                </span>
                <button
                  type="button"
                  aria-label="收起人效分析面板"
                  aria-expanded="true"
                  onClick={() => setEfficiencyPanelOpen(false)}
                  className="w-5 h-5 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-[#E2C285] transition"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Peak Period Warning Strip */}
            <div
              className={`px-3.5 py-2 border-b text-[11px] flex items-start gap-2 ${
                efficiency.peakAlertLevel === 'high'
                  ? 'bg-[#B53226]/10 border-[#B53226]/25 text-[#8A2218]'
                  : efficiency.peakAlertLevel === 'watch'
                    ? 'bg-[#B45309]/10 border-[#B45309]/25 text-[#92400E]'
                    : 'bg-[#E7F3EC] border-[#2E7D5B]/25 text-[#2E7D5B]'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={1.9} />
              <div className="min-w-0 leading-relaxed">
                <span className="font-serif-sc font-bold mr-1">
                  {efficiency.peakAlertLevel === 'high'
                    ? '高峰段预警'
                    : efficiency.peakAlertLevel === 'watch'
                      ? '高峰临近'
                      : '节奏平稳'}
                </span>
                <span>{efficiency.alertMessage}</span>
              </div>
            </div>

            {/* Per-store Avg Process Time Rows */}
            <div className="p-2.5 space-y-1.5">
              {efficiency.stores.map((row) => {
                const isSelectedStore = storeFilter === row.storeId;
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
                    className={`px-2.5 py-1.5 rounded-[5px] border transition ${
                      isSelectedStore
                        ? 'bg-[#FBF6EA] border-[#B68B4C]'
                        : 'bg-[#FCFBF8] border-[#E8DFCE]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-serif-sc font-bold text-[#1A1715] truncate">
                          {row.shortName}
                        </span>
                        {row.activeCount > 0 && (
                          <span className="text-[10px] px-1 py-0.2 rounded bg-[#EFE8D8] text-[#6E6050] shrink-0">
                            {row.activeCount} 在厨
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] text-[#8E8173]">
                          {row.peakWindow.slice(0, 5)} 高峰
                        </span>
                        <span className={`font-mono-num font-bold ${textColor} w-10 text-right`}>
                          {row.avgProcessMinutes}m
                        </span>
                      </div>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="flex-1 h-1 rounded-full bg-[#EFE8D8] overflow-hidden">
                        <div
                          style={{ width: `${barWidth}%` }}
                          className={`h-full rounded-full ${barColor} transition-all duration-300`}
                        />
                      </div>
                      <span className="text-[10px] text-[#786D61] shrink-0">
                        {row.suggestion}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
