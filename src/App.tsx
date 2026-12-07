import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChefHat,
  ChevronRight,
  LayoutDashboard,
  MapPin,
  Megaphone,
  Store,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { adminApi } from './lib/api';
import { OverviewView } from './components/OverviewView';
import { OrdersView } from './components/OrdersView';
import { DishesView } from './components/DishesView';
import { MembersView } from './components/MembersView';
import { ContentCollabView } from './components/ContentCollabView';
import { StoresViView } from './components/StoresViView';
import type {
  AdminSnapshot,
  BrandThemeSpec,
  OrderStatus,
  StoreId,
} from './types/admin';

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

function applyBrandThemeToDom(theme: BrandThemeSpec) {
  const root = document.documentElement;
  root.style.setProperty('--brand-primary', theme.seedColor);
  root.style.setProperty('--brand-primary-hover', theme.primaryHover);
  root.style.setProperty('--brand-primary-soft', theme.primarySoft);
}

export function App() {
  const [snapshot, setSnapshot] = useState<AdminSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [storeFilter, setStoreFilter] = useState<StoreId | 'all'>('all');
  const [storeSheetOpen, setStoreSheetOpen] = useState(false);
  const [notice, setNotice] = useState('');

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const fetchBootstrap = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError('');
      const data = await adminApi.bootstrap();
      setSnapshot(data);
      applyBrandThemeToDom(data.themeSpec);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '无法加载数据');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBootstrap();
  }, [fetchBootstrap]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && storeSheetOpen) {
        setStoreSheetOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [storeSheetOpen]);

  const handleAdvanceOrder = async (orderId: string, nextStatus: OrderStatus) => {
    const { order } = await adminApi.advanceOrderStatus(orderId, nextStatus);
    setSnapshot((prev) =>
      prev
        ? { ...prev, orders: prev.orders.map((o) => (o.id === order.id ? order : o)) }
        : prev,
    );
    showNotice(`${order.tableOrCode} 已更新为「${order.status}」`);
  };

  const handleCreateOrder = async (payload: Parameters<typeof adminApi.createOrder>[0]) => {
    const { order } = await adminApi.createOrder(payload);
    setSnapshot((prev) => (prev ? { ...prev, orders: [order, ...prev.orders] } : prev));
    showNotice(`已落单 ${order.tableOrCode}`);
  };

  const handleUpdateDish = async (id: string, patch: Parameters<typeof adminApi.updateDish>[1]) => {
    const { dish } = await adminApi.updateDish(id, patch);
    setSnapshot((prev) =>
      prev
        ? { ...prev, dishes: prev.dishes.map((d) => (d.id === dish.id ? dish : d)) }
        : prev,
    );
    if (patch.available !== undefined) {
      showNotice(`${dish.name} 已${dish.available ? '恢复在售' : '设为估清'}`);
    } else {
      showNotice(`${dish.name} 已保存`);
    }
  };

  const handleBatchUpdateDishAvailability = async (ids: string[], available: boolean) => {
    const { dishes: updatedDishes, updatedCount } = await adminApi.batchUpdateDishAvailability(
      ids,
      available,
    );
    const updatedMap = new Map(updatedDishes.map((d) => [d.id, d]));
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            dishes: prev.dishes.map((d) => updatedMap.get(d.id) ?? d),
          }
        : prev,
    );
    showNotice(`已批量${available ? '恢复' : '估清'} ${updatedCount} 道菜品`);
  };

  const handleCreateDish = async (payload: Parameters<typeof adminApi.createDish>[0]) => {
    const { dish } = await adminApi.createDish(payload);
    setSnapshot((prev) => (prev ? { ...prev, dishes: [dish, ...prev.dishes] } : prev));
    showNotice(`已新增菜品「${dish.name}」`);
  };

  const handleCreateMember = async (payload: Parameters<typeof adminApi.createMember>[0]) => {
    const { member } = await adminApi.createMember(payload);
    setSnapshot((prev) => (prev ? { ...prev, members: [member, ...prev.members] } : prev));
    showNotice(`已登记会员 ${member.name}`);
  };

  const handleReplaceMember = (updated: AdminSnapshot['members'][number]) => {
    setSnapshot((prev) =>
      prev
        ? { ...prev, members: prev.members.map((m) => (m.id === updated.id ? updated : m)) }
        : prev,
    );
  };

  const handleGenerateSignage = async (payload: Parameters<typeof adminApi.generateSignage>[0]) => {
    const { board } = await adminApi.generateSignage(payload);
    setSnapshot((prev) =>
      prev ? { ...prev, signageBoards: [board, ...prev.signageBoards] } : prev,
    );
    return board;
  };

  const handleToggleSignage = async (id: string, activeOnScreen: boolean) => {
    const { board } = await adminApi.updateSignage(id, { activeOnScreen });
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            signageBoards: prev.signageBoards.map((b) => (b.id === board.id ? board : b)),
          }
        : prev,
    );
  };

  const handleCreateCollabTask = async (payload: Parameters<typeof adminApi.createCollabTask>[0]) => {
    const { task } = await adminApi.createCollabTask(payload);
    setSnapshot((prev) => (prev ? { ...prev, collabTasks: [task, ...prev.collabTasks] } : prev));
  };

  const handleUpdateCollabTask = async (
    id: string,
    patch: Parameters<typeof adminApi.updateCollabTask>[1],
  ) => {
    const { task } = await adminApi.updateCollabTask(id, patch);
    setSnapshot((prev) =>
      prev
        ? { ...prev, collabTasks: prev.collabTasks.map((t) => (t.id === task.id ? task : t)) }
        : prev,
    );
  };

  const handleUpdateStore = async (id: StoreId, patch: Parameters<typeof adminApi.updateStore>[1]) => {
    const { store } = await adminApi.updateStore(id, patch);
    setSnapshot((prev) =>
      prev ? { ...prev, stores: prev.stores.map((s) => (s.id === store.id ? store : s)) } : prev,
    );
  };

  const handleUpdateTheme = async (seedColor: string, seedColorName: string) => {
    const { themeSpec } = await adminApi.updateThemeSpec(seedColor, seedColorName);
    applyBrandThemeToDom(themeSpec);
    setSnapshot((prev) => (prev ? { ...prev, themeSpec } : prev));
  };

  const handleExportYanhu = async () => {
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
  };

  const activeNavIndex = Math.max(
    0,
    NAV_ITEMS.findIndex((item) => item.id === activeTab),
  );
  const activeStoreLabel =
    storeFilter === 'all'
      ? '全部门店'
      : snapshot?.stores.find((s) => s.id === storeFilter)?.shortName ?? '全部门店';
  const pendingKitchenCount = snapshot
    ? snapshot.orders.filter(
        (o) =>
          (o.status === '待接单' || o.status === '炒制中') &&
          (storeFilter === 'all' || o.storeId === storeFilter),
      ).length
    : 0;

  return (
    <div className="min-h-dvh flex flex-col bg-[#F7F3EB] text-[#1A1715]">
      {/* Floating Auto-Fade Toast Banner matching CustomerTerminal.tsx */}
      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-16 md:top-20 left-4 right-4 md:left-1/2 md:right-auto md:-translate-x-1/2 md:min-w-[260px] md:max-w-md z-50 px-4 py-2.5 rounded-full bg-[#1A1715]/92 backdrop-blur-md text-[#F7F3EB] text-xs flex items-center justify-between gap-3 shadow-lg border border-[#C9A86A]/30"
        >
          <span className="font-serif-sc truncate">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            aria-label="关闭提示"
            className="text-[#C9A86A] shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Navigation Bar aligned 1:1 with He Shi Liu Customer Ordering Menu */}
      <header className="sticky top-0 z-30 h-14 md:h-16 bg-[#FAF6EE]/95 backdrop-blur-md border-b border-[#E5DCCB]">
        <div className="max-w-[1440px] mx-auto w-full h-full px-4 lg:px-8 flex items-center justify-between gap-2 lg:gap-4">
          {/* Left: Calligraphy Logo + Store Switcher Pill */}
          <div className="flex items-center gap-2 lg:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              aria-label="返回何世榴总览"
              className="flex items-center shrink-0 group py-1"
            >
              <img
                src="/assets/heshiliu-gold-horizontal.png"
                alt="何世榴"
                referrerPolicy="no-referrer"
                className="h-7 lg:h-9 w-auto object-contain group-hover:scale-[1.03] transition-transform"
              />
            </button>
            <div className="hidden lg:block h-5 w-px bg-[#DFD3BD] mx-0.5" />
            <button
              type="button"
              onClick={() => setStoreSheetOpen(true)}
              aria-label="切换门店"
              className="craft-press inline-flex items-center gap-1 lg:gap-1.5 px-2.5 lg:px-3 py-1.5 rounded-full bg-[#EFE8D8]/80 hover:bg-[#E5DCCB] border border-[#DFD3BD] text-[11px] lg:text-xs text-[#4C3F31] transition truncate max-w-[140px] lg:max-w-[200px]"
            >
              <MapPin className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" strokeWidth={1.75} />
              <span className="font-serif-sc font-bold truncate">{activeStoreLabel}</span>
              <ChevronRight className="w-3 h-3 lg:w-3.5 lg:h-3.5 text-[#8E8173] shrink-0" />
            </button>
          </div>

          {/* Center: Sliding Dark-Lacquer Capsule Navigation (Tablet & Desktop) */}
          <nav
            aria-label="主导航"
            className="hidden md:grid relative grid-cols-6 items-center p-1 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] w-[408px] lg:w-[492px] shrink-0"
          >
            <div className="pointer-events-none absolute inset-1 z-0">
              <div
                className="yb-dock-pill w-1/6 h-full"
                style={{ transform: `translateX(${activeNavIndex * 100}%)` }}
              >
                <div className="w-full h-full rounded-full bg-[#1A1715] shadow-md shadow-[#1A1715]/20 border border-[#C9A86A]/35" />
              </div>
            </div>
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative z-10 h-8 lg:h-9 flex items-center justify-center gap-1.5 rounded-full text-xs lg:text-[13px] font-serif-sc font-bold transition-colors whitespace-nowrap ${
                    active ? 'text-[#FAF7F2]' : 'text-[#6E6050] hover:text-[#1A1715]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Live Kitchen Counter Shortcut */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className={`craft-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-serif-sc font-bold transition whitespace-nowrap ${
                pendingKitchenCount > 0
                  ? 'yb-btn-vermilion shadow-xs'
                  : 'bg-[#EFE8D8] border border-[#DFD3BD] text-[#6E6050]'
              }`}
            >
              <ChefHat className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
              <span>待出菜</span>
              <span className="font-mono-num">{pendingKitchenCount}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5 md:py-6 pb-24 md:pb-10">
        {loading ? (
          <div className="space-y-5" aria-busy="true" aria-label="加载中">
            <div className="h-8 w-48 bg-[#EBE3D5] rounded-[6px]" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-24 bg-[#FCFBF8] border border-[#E5DCCB] rounded-t-[6px]"
                />
              ))}
            </div>
            <div className="h-64 bg-[#FCFBF8] border border-[#E5DCCB] rounded-t-[6px]" />
          </div>
        ) : loadError || !snapshot ? (
          <div className="bg-[#FCFBF8] border border-[#E5DCCB] rounded-t-[6px] p-8 text-center">
            <p className="text-sm text-[var(--status-danger)]">{loadError || '数据加载失败'}</p>
            <button
              type="button"
              onClick={fetchBootstrap}
              className="mt-4 px-4 py-2 text-xs font-medium rounded-full yb-btn-vermilion"
            >
              重新加载
            </button>
          </div>
        ) : (
          <div className="yb-view-enter" key={activeTab}>
            {activeTab === 'overview' && (
              <OverviewView
                stores={snapshot.stores}
                dishes={snapshot.dishes}
                orders={snapshot.orders}
                members={snapshot.members}
                signageBoards={snapshot.signageBoards}
                collabTasks={snapshot.collabTasks}
                storeFilter={storeFilter}
                onSelectStore={setStoreFilter}
                onNavigate={setActiveTab}
                onAdvanceOrder={handleAdvanceOrder}
              />
            )}

            {activeTab === 'orders' && (
              <OrdersView
                stores={snapshot.stores}
                dishes={snapshot.dishes}
                orders={snapshot.orders}
                storeFilter={storeFilter}
                onAdvanceOrder={handleAdvanceOrder}
                onCreateOrder={handleCreateOrder}
              />
            )}

            {activeTab === 'dishes' && (
              <DishesView
                stores={snapshot.stores}
                dishes={snapshot.dishes}
                orders={snapshot.orders}
                storeFilter={storeFilter}
                onSelectStore={setStoreFilter}
                onUpdateDish={handleUpdateDish}
                onBatchUpdateAvailability={handleBatchUpdateDishAvailability}
                onCreateDish={handleCreateDish}
              />
            )}

            {activeTab === 'members' && (
              <MembersView
                stores={snapshot.stores}
                members={snapshot.members}
                storeFilter={storeFilter}
                onCreateMember={handleCreateMember}
                onRecharge={async (id, principal, bonus) => {
                  const { member } = await adminApi.rechargeMember(id, principal, bonus);
                  handleReplaceMember(member);
                  showNotice(`${member.name} 储值入账 ¥${principal + bonus}`);
                }}
                onAdjustPoints={async (id, delta, reason) => {
                  const { member } = await adminApi.adjustMemberPoints(id, delta, reason);
                  handleReplaceMember(member);
                  showNotice(`${member.name} 盐晶 ${delta > 0 ? '+' : ''}${delta}`);
                }}
                onIssueCoupon={async (id, payload) => {
                  const { member } = await adminApi.issueMemberCoupon(id, payload);
                  handleReplaceMember(member);
                  showNotice(`已向 ${member.name} 发券`);
                }}
                onAssignPlan={async (id, planId) => {
                  const { member } = await adminApi.assignMemberPlan(id, planId);
                  handleReplaceMember(member);
                  showNotice(`${member.name} 已开通${member.activePlan?.name ?? '盐引卡'}`);
                }}
              />
            )}

            {activeTab === 'content' && (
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
            )}

            {activeTab === 'stores' && (
              <StoresViView
                stores={snapshot.stores}
                themeSpec={snapshot.themeSpec}
                onUpdateStore={handleUpdateStore}
                onUpdateTheme={handleUpdateTheme}
                onExportYanhu={handleExportYanhu}
              />
            )}
          </div>
        )}
      </main>

      {/* Mobile Bottom Dock Bar aligned with He Shi Liu Customer App */}
      <nav
        aria-label="底部导航"
        className="md:hidden fixed bottom-0 inset-x-0 h-[60px] bg-[#FAF6EE]/95 backdrop-blur-md border-t border-[#E5DCCB] px-2 flex items-center z-30"
      >
        <div className="relative grid grid-cols-6 w-full h-11 items-center">
          <div className="pointer-events-none absolute inset-y-0 inset-x-0 z-0">
            <div
              className="yb-dock-pill w-1/6 h-full px-0.5"
              style={{ transform: `translateX(${activeNavIndex * 100}%)` }}
            >
              <div className="w-full h-full rounded-full bg-[#1A1715] border border-[#C9A86A]/35" />
            </div>
          </div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`relative z-10 flex flex-col items-center justify-center gap-0.5 h-full text-[11px] font-serif-sc font-bold transition-colors ${
                  active ? 'text-[#FAF7F2]' : 'text-[#6E6050]'
                }`}
              >
                <Icon className="w-4 h-4" strokeWidth={1.75} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Store Selector Sheet (Aligned with CustomerTerminal.tsx Store Sheet) */}
      {storeSheetOpen && snapshot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="store-sheet-title"
          className="fixed inset-0 bg-black/50 backdrop-blur-[1px] z-50 flex items-end md:items-center md:justify-center md:p-6"
          onClick={(e) => e.target === e.currentTarget && setStoreSheetOpen(false)}
        >
          <div className="w-full md:max-w-lg rounded-t-[13px] md:rounded-t-[10px] md:rounded-b-[6px] bg-[#FAF6EE] text-[#1A1715] p-5 space-y-3 border-t md:border border-[#DFD3BD] shadow-2xl max-h-[80vh] flex flex-col relative overflow-hidden">
            <img
              src="/assets/patterns/keyfret-crest.png"
              alt=""
              className="pointer-events-none select-none absolute right-8 -top-2 w-28 opacity-15"
            />
            <div className="flex items-center justify-between relative z-10">
              <h2 id="store-sheet-title" className="font-serif-sc text-lg font-bold">
                选择门店
              </h2>
              <button
                type="button"
                onClick={() => setStoreSheetOpen(false)}
                aria-label="关闭门店选择"
                className="w-7 h-7 rounded-full bg-[#EAE2D3] flex items-center justify-center text-[#5C5145]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 py-1 relative z-10">
              <button
                type="button"
                onClick={() => {
                  setStoreFilter('all');
                  setStoreSheetOpen(false);
                }}
                className={`w-full text-left p-3.5 rounded-t-[6px] rounded-b-none border transition flex items-center justify-between gap-3 ${
                  storeFilter === 'all'
                    ? 'border-2 border-[var(--brand-primary)] bg-[#FCFBF8] shadow-xs'
                    : 'border-[#E5DCCB] bg-[#F5EFE3] hover:bg-[#FCFBF8]'
                }`}
              >
                <div>
                  <div className="font-serif-sc font-bold text-sm text-[#1A1715]">全部门店</div>
                  <div className="text-xs text-[#786D61] mt-0.5">
                    {snapshot.stores.length} 家门店 · {snapshot.dishes.length} 道菜品
                  </div>
                </div>
                {storeFilter === 'all' && (
                  <Check className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                )}
              </button>

              {snapshot.stores.map((st) => {
                const active = storeFilter === st.id;
                const dishCount = snapshot.dishes.filter((d) => d.storeId === st.id).length;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setStoreFilter(st.id);
                      setStoreSheetOpen(false);
                    }}
                    className={`w-full text-left p-3.5 rounded-t-[6px] rounded-b-none border transition flex items-center justify-between gap-3 ${
                      active
                        ? 'border-2 border-[var(--brand-primary)] bg-[#FCFBF8] shadow-xs'
                        : 'border-[#E5DCCB] bg-[#F5EFE3] hover:bg-[#FCFBF8]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-serif-sc font-bold text-sm text-[#1A1715] truncate">
                        {st.name}
                      </div>
                      <div className="text-xs text-[#786D61] mt-0.5 truncate">
                        {st.city} · {dishCount} 道菜 · 人均 ¥{st.perCapita}
                      </div>
                    </div>
                    {active && <Check className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
