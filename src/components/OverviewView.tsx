import React from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import {
  COLLAB_STAGES,
  computeOverviewMetrics,
  computeStoreSummaries,
  getNextOrderStatus,
  getOrderActionLabel,
} from '../lib/adminLogic';
import type {
  AdminDish,
  AdminOrder,
  CollabTask,
  MemberRecord,
  OrderStatus,
  SignageBoard,
  StoreId,
  StoreProfile,
} from '../types/admin';

interface OverviewViewProps {
  stores: StoreProfile[];
  dishes: AdminDish[];
  orders: AdminOrder[];
  members: MemberRecord[];
  signageBoards: SignageBoard[];
  collabTasks: CollabTask[];
  storeFilter: StoreId | 'all';
  onSelectStore: (storeId: StoreId | 'all') => void;
  onNavigate: (tab: 'overview' | 'orders' | 'dishes' | 'members' | 'content' | 'stores') => void;
  onAdvanceOrder: (orderId: string, nextStatus: OrderStatus) => Promise<void>;
}

const STATUS_TEXT_CLASS: Record<OrderStatus, string> = {
  待接单: 'text-[var(--brand-primary)] font-semibold',
  炒制中: 'text-[#B45309] font-semibold',
  待取餐: 'text-[#2E7D5B] font-semibold',
  已完成: 'text-[#786D61]',
  已取消: 'text-[#9A8E80] line-through',
};

export const OverviewView: React.FC<OverviewViewProps> = ({
  stores,
  dishes,
  orders,
  members,
  signageBoards,
  collabTasks,
  storeFilter,
  onSelectStore,
  onNavigate,
  onAdvanceOrder,
}) => {
  const metrics = computeOverviewMetrics(dishes, orders, members, storeFilter);
  const storeRows = computeStoreSummaries(stores, dishes, orders);
  const scopedOrders =
    storeFilter === 'all' ? orders : orders.filter((o) => o.storeId === storeFilter);
  const liveKitchenOrders = scopedOrders
    .filter((o) => o.status === '待接单' || o.status === '炒制中' || o.status === '待取餐')
    .slice(0, 5);
  const scopedTasks = (
    storeFilter === 'all' ? collabTasks : collabTasks.filter((t) => t.storeId === storeFilter)
  ).slice(0, 4);
  const activeSignageCount = signageBoards.filter(
    (b) => b.activeOnScreen && (storeFilter === 'all' || b.storeId === storeFilter),
  ).length;

  const activeStore = storeFilter === 'all' ? null : stores.find((s) => s.id === storeFilter);

  return (
    <div className="space-y-5">
      {/* Unified He Shi Liu Banner Header */}
      <div className="relative overflow-hidden rounded-t-[6px] bg-[#FAF6EE] border border-[#E5DCCB] px-5 py-4 flex items-center justify-between gap-3">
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
        <div className="flex items-center gap-3 relative z-10 min-w-0">
          {activeStore && (
            <img
              src={activeStore.heroImage}
              alt={activeStore.name}
              referrerPolicy="no-referrer"
              className="w-11 h-11 rounded-t-[5px] object-cover border border-[#E2D6C1] shrink-0"
            />
          )}
          <div className="min-w-0">
            <h1 className="font-serif-sc text-xl sm:text-2xl font-bold tracking-[0.06em] text-[#1A1715] truncate">
              {activeStore ? activeStore.name : '经营总览'}
            </h1>
            {activeStore && (
              <div className="text-xs text-[#786D61] truncate mt-0.5">
                {activeStore.city} · {activeStore.hours}
              </div>
            )}
          </div>
        </div>
        {storeFilter !== 'all' && (
          <button
            type="button"
            onClick={() => onSelectStore('all')}
            className="craft-press relative z-10 px-3.5 py-1.5 text-xs font-serif-sc font-bold text-[#4C3F31] border border-[#DFD3BD] bg-[#EFE8D8] rounded-full hover:bg-[#E5DCCB] whitespace-nowrap shrink-0"
          >
            全部门店
          </button>
        )}
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-30 pointer-events-none" />
      </div>

      {/* Single-elevation 4-column KPI strip matching Xuan-paper cards */}
      <section
        aria-label="核心经营指标"
        className="relative overflow-hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-[#FCFBF8] border border-[#E5DCCB] rounded-t-[6px] divide-y sm:divide-y-0 sm:divide-x divide-[#E5DCCB] shadow-xs"
      >
        <img
          src="/assets/patterns/fangsheng-line.png"
          alt=""
          className="pointer-events-none select-none absolute -right-4 -bottom-4 w-24 opacity-[0.07]"
        />
        <div className="p-5">
          <div className="text-xs text-[#786D61]">今日营收</div>
          <div className="mt-1.5 font-mono-num text-2xl font-bold text-[#1A1715]">
            ¥{metrics.totalRevenue.toLocaleString('zh-CN', { minimumFractionDigits: 0 })}
          </div>
          <div className="mt-1.5 text-xs text-[#8E8173]">
            {metrics.validOrderCount} 单 · 均价 ¥{metrics.avgOrderValue}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-[#786D61]">后厨待出</div>
          <div className="mt-1.5 font-mono-num text-2xl font-bold text-[var(--brand-primary)]">
            {metrics.pendingKitchenCount} 单
          </div>
          <div className="mt-1.5 text-xs text-[#8E8173]">
            在投水牌 {activeSignageCount} 块
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs text-[#786D61]">在售菜品</div>
          <div className="mt-1.5 font-mono-num text-2xl font-bold text-[#1A1715]">
            {metrics.totalDishCount - metrics.soldOutDishCount} / {metrics.totalDishCount}
          </div>
          <div className="mt-1.5 text-xs text-[#8E8173]">
            {metrics.soldOutDishCount > 0 ? (
              <span className="text-[var(--brand-primary)]">估清 {metrics.soldOutDishCount} 道</span>
            ) : (
              '全部在售'
            )}
          </div>
        </div>

        <div className="p-5 relative z-10">
          <div className="text-xs text-[#786D61]">储值余额</div>
          <div className="mt-1.5 font-mono-num text-2xl font-bold text-[#1A1715]">
            ¥{metrics.totalStoredBalance.toLocaleString('zh-CN')}
          </div>
          <div className="mt-1.5 text-xs text-[#8E8173]">
            会员 {metrics.memberCount} 位 · 盐引卡 {metrics.activeSaltPassCount} 位
          </div>
        </div>
      </section>

      {/* 5-store operational comparison table */}
      <section className="bg-[var(--surface-lowest)] border border-[var(--outline-variant)] rounded-t-[6px] overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-[var(--outline-variant)]">
          <h2 className="font-serif-sc text-base font-bold text-[var(--on-surface-strong)]">
            门店对照
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('stores')}
            className="craft-press inline-flex items-center gap-1 text-xs font-serif-sc font-bold text-[var(--brand-primary)] hover:underline whitespace-nowrap shrink-0"
          >
            门店配置
            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--outline-variant)] bg-[var(--surface-low)]/60 text-xs text-[var(--on-surface-variant)]">
                <th className="py-3 px-5 font-medium">门店名称</th>
                <th className="py-3 px-4 font-medium">城市与定位</th>
                <th className="py-3 px-4 font-medium text-right">人均参考</th>
                <th className="py-3 px-4 font-medium text-right">在售 / 总菜品</th>
                <th className="py-3 px-4 font-medium text-right">在厨订单</th>
                <th className="py-3 px-4 font-medium text-right">今日实收</th>
                <th className="py-3 px-5 font-medium text-right">营业通道</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--outline-variant)] text-sm">
              {storeRows.map(({ store, dishCount, soldOutCount, activeOrders, revenue }) => {
                const isSelected = storeFilter === store.id;
                return (
                  <tr
                    key={store.id}
                    className={`transition-colors ${
                      isSelected ? 'bg-[var(--brand-primary-soft)]/50' : 'hover:bg-[var(--surface-low)]/40'
                    }`}
                  >
                    <td className="py-3.5 px-5">
                      <button
                        type="button"
                        onClick={() => onSelectStore(isSelected ? 'all' : store.id)}
                        className="text-left group"
                      >
                        <div className="font-medium text-[var(--on-surface-strong)] group-hover:text-[var(--brand-primary)]">
                          {store.name}
                        </div>
                        <div className="text-xs text-[var(--on-surface-muted)] mt-0.5">
                          {store.seal} · 包厢 {store.privateRooms} 间
                        </div>
                      </button>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[var(--on-surface-variant)]">
                      {store.city} · {store.tagline.split('·')[0].trim()}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num text-sm text-[var(--on-surface)]">
                      ¥{store.perCapita}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num text-sm text-[var(--on-surface)]">
                      {dishCount - soldOutCount} / {dishCount}
                      {soldOutCount > 0 && (
                        <span className="ml-1.5 text-xs text-[var(--status-danger)]">
                          (估清 {soldOutCount})
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num text-sm">
                      <span className={activeOrders > 0 ? 'text-[var(--brand-primary)] font-semibold' : 'text-[var(--on-surface-muted)]'}>
                        {activeOrders} 单
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num text-sm font-medium text-[var(--on-surface-strong)]">
                      ¥{revenue.toLocaleString('zh-CN')}
                    </td>
                    <td className="py-3.5 px-5 text-right text-xs text-[var(--on-surface-variant)] whitespace-nowrap">
                      <span className={store.dineInOpen ? 'text-[var(--status-success)]' : 'text-[var(--on-surface-muted)]'}>
                        {store.dineInOpen ? '堂食开启' : '堂食暂停'}
                      </span>
                      <span className="mx-1.5 text-[var(--outline-strong)]">/</span>
                      <span className={store.pickupOpen ? 'text-[var(--status-success)]' : 'text-[var(--on-surface-muted)]'}>
                        {store.pickupOpen ? '自提开启' : '自提暂停'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Two-column operational detail strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Live Kitchen Dispatch */}
        <section className="lg:col-span-7 bg-[#FCFBF8] border border-[#E5DCCB] rounded-t-[6px] flex flex-col shadow-xs">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E5DCCB]">
            <h2 className="font-serif-sc text-base font-bold text-[#1A1715]">
              实时出菜队列
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="craft-press inline-flex items-center gap-1 text-xs font-serif-sc font-bold text-[var(--brand-primary)] hover:underline whitespace-nowrap shrink-0"
            >
              全部订单
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>

          {liveKitchenOrders.length === 0 ? (
            <div className="p-8 text-center text-sm text-[var(--on-surface-muted)]">
              当前门店暂无待处理订单，灶头空闲。
            </div>
          ) : (
            <ul className="divide-y divide-[var(--outline-variant)]">
              {liveKitchenOrders.map((order) => {
                const nextStatus = getNextOrderStatus(order.status);
                const actionLabel = getOrderActionLabel(order.status);
                return (
                  <li
                    key={order.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                        <span className="font-mono-num font-semibold text-[var(--on-surface-strong)]">
                          {order.tableOrCode}
                        </span>
                        <span className="text-[var(--outline-strong)]">·</span>
                        <span className="text-[var(--on-surface-variant)]">{order.storeName}</span>
                        <span className="text-[var(--outline-strong)]">·</span>
                        <span className={`text-xs ${STATUS_TEXT_CLASS[order.status]}`}>
                          {order.status}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-[var(--on-surface-muted)] truncate">
                        {order.items.map((it) => `${it.name}×${it.qty}`).join('、')}
                        {order.note ? ` · 备注：${order.note}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <span className="font-mono-num text-sm font-semibold text-[var(--on-surface-strong)]">
                        ¥{order.total}
                      </span>
                      {nextStatus && actionLabel && (
                        <button
                          type="button"
                          onClick={() => onAdvanceOrder(order.id, nextStatus)}
                          className="craft-press inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap"
                        >
                          {order.status === '炒制中' && (
                            <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                          )}
                          {actionLabel}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* FOH / BOH Collaboration summary */}
        <section className="lg:col-span-5 bg-[#FCFBF8] border border-[#E5DCCB] rounded-t-[6px] flex flex-col shadow-xs">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E5DCCB]">
            <h2 className="font-serif-sc text-base font-bold text-[#1A1715]">
              新品协同
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('content')}
              className="craft-press inline-flex items-center gap-1 text-xs font-serif-sc font-bold text-[var(--brand-primary)] hover:underline whitespace-nowrap shrink-0"
            >
              查看全部
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>

          <ul className="divide-y divide-[var(--outline-variant)]">
            {scopedTasks.map((task) => {
              const stageMeta = COLLAB_STAGES.find((s) => s.id === task.stage);
              const store = stores.find((s) => s.id === task.storeId);
              return (
                <li key={task.id} className="px-5 py-3.5 flex items-center gap-3.5">
                  <img
                    src={task.photo}
                    alt={task.dishName}
                    referrerPolicy="no-referrer"
                    className="w-11 h-11 rounded-[var(--radius-control)] object-cover shrink-0 craft-photo-frame bg-[var(--surface-low)]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-[var(--on-surface-strong)] truncate">
                      {task.dishName}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--on-surface-muted)]">
                      {store?.shortName} · {task.owner} · 截止 {task.targetDate}
                    </div>
                  </div>
                  <div className="text-xs font-medium text-[var(--brand-primary)] whitespace-nowrap shrink-0">
                    {stageMeta ? `${stageMeta.index} ${stageMeta.label}` : task.stage}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
};
