import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Coffee, Crown, Flame, LayoutGrid, Plus, RotateCcw, Search, Soup, X } from 'lucide-react';
import { CATEGORY_LABELS, computeDishSalesTrends } from '../lib/adminLogic';
import type { AdminDish, AdminOrder, DishCategory, StoreId, StoreProfile } from '../types/admin';

import type { DishSalesTrend } from '../lib/adminLogic';

interface DishesViewProps {
  stores: StoreProfile[];
  dishes: AdminDish[];
  orders: AdminOrder[];
  businessDay: string;
  precomputedSalesTrends?: Record<string, DishSalesTrend>;
  storeFilter: StoreId | 'all';
  onSelectStore: (storeId: StoreId | 'all') => void;
  onUpdateDish: (id: string, patch: Partial<AdminDish>) => Promise<void>;
  onBatchUpdateAvailability: (
    ids: string[],
    available: boolean,
  ) => Promise<{
    updatedCount: number;
    skippedCount: number;
    previousStates: { id: string; available: boolean }[];
  }>;
  onRestoreBatchAvailability: (
    restoreStates: { id: string; available: boolean }[],
  ) => Promise<void>;
  onCreateDish: (payload: {
    storeId: StoreId;
    category: DishCategory;
    name: string;
    price: number;
    priceVerified: boolean;
    spicyLevel: AdminDish['spicyLevel'];
    desc: string;
    fohScript: string;
    bilingualName: string;
    bilingualGuide: string;
    photo: string;
  }) => Promise<void>;
}

const SIDEBAR_CATEGORIES: {
  key: 'all' | DishCategory;
  title: string;
  Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { key: 'all', title: '全部', Icon: LayoutGrid },
  { key: 'signature', title: '招牌宴', Icon: Crown },
  { key: 'wok', title: '猛火炒', Icon: Flame },
  { key: 'braise', title: '古法烧', Icon: Soup },
  { key: 'cold_dessert', title: '汤点凉', Icon: Coffee },
];

const PHOTO_PRESETS = [
  { label: '鲜锅兔', path: '/assets/dishes/hsl-63.jpg' },
  { label: '开水白菜', path: '/assets/dishes/hsl-01.jpg' },
  { label: '脆皮乳鸽', path: '/assets/dishes/hsl-02.jpg' },
  { label: '脆皮兔卷', path: '/assets/dishes/hsl-08.jpg' },
  { label: '火爆脆鳝', path: '/assets/dishes/hsl-85.jpg' },
  { label: '松茸鸡汤', path: '/assets/dishes/hsl-25.jpg' },
];

const SPARKLINE_POS_GRAD_ID = 'hsl-spark-grad-pos';
const SPARKLINE_NEG_GRAD_ID = 'hsl-spark-grad-neg';

const Sparkline: React.FC<{ values: number[]; positive: boolean; label: string }> = React.memo(({
  values,
  positive,
  label,
}) => {
  const width = 88;
  const height = 26;
  const padX = 3;
  const padY = 4;
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 1);
  const span = Math.max(1, max - min);
  const stepX = values.length > 1 ? (width - padX * 2) / (values.length - 1) : 0;

  const points = values.map((v, i) => {
    const x = padX + i * stepX;
    const y = height - padY - ((v - min) / span) * (height - padY * 2);
    return { x, y };
  });

  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    points.length > 0
      ? `M ${points[0].x.toFixed(1)},${height} L ${points
          .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
          .join(' L ')} L ${points[points.length - 1].x.toFixed(1)},${height} Z`
      : '';
  const last = points[points.length - 1];
  const stroke = positive ? '#B53226' : '#2E7D5B';
  const gradId = positive ? SPARKLINE_POS_GRAD_ID : SPARKLINE_NEG_GRAD_ID;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      className="shrink-0 overflow-visible"
    >
      {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={polyline}
      />
      {last && <circle cx={last.x} cy={last.y} r="2.2" fill={stroke} />}
    </svg>
  );
});

export const DishesView: React.FC<DishesViewProps> = React.memo(({
  stores,
  dishes,
  orders,
  businessDay,
  precomputedSalesTrends,
  storeFilter,
  onSelectStore,
  onUpdateDish,
  onBatchUpdateAvailability,
  onRestoreBatchAvailability,
  onCreateDish,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'all' | DishCategory>('all');
  const [stockFilter, setStockFilter] = useState<'all' | 'available' | 'soldout'>('all');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [selectedDishId, setSelectedDishId] = useState<string | null>(dishes[0]?.id ?? null);
  const [inspectorMode, setInspectorMode] = useState<'edit' | 'bilingual'>('edit');
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchError, setBatchError] = useState('');
  const [confirmSoldOutAll, setConfirmSoldOutAll] = useState(false);
  const [undoStates, setUndoStates] = useState<{ id: string; available: boolean }[] | null>(null);

  // Edit form fields
  const [editPrice, setEditPrice] = useState('');
  const [editPriceVerified, setEditPriceVerified] = useState(true);
  const [editSpicy, setEditSpicy] = useState<AdminDish['spicyLevel']>('盐帮鲜辣');
  const [editFohScript, setEditFohScript] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editBilingualName, setEditBilingualName] = useState('');
  const [editBilingualGuide, setEditBilingualGuide] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [editError, setEditError] = useState('');
  const [saving, setSaving] = useState(false);

  // Create dish modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newStoreId, setNewStoreId] = useState<StoreId>(
    storeFilter === 'all' ? 'zigong-yan' : storeFilter,
  );
  const [newCategory, setNewCategory] = useState<DishCategory>('signature');
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newSpicy, setNewSpicy] = useState<AdminDish['spicyLevel']>('盐帮鲜辣');
  const [newFohScript, setNewFohScript] = useState('');
  const [newPhoto, setNewPhoto] = useState(PHOTO_PRESETS[0].path);
  const [addError, setAddError] = useState('');
  const [adding, setAdding] = useState(false);

  const filteredDishes = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return dishes.filter((d) => {
      if (storeFilter !== 'all' && d.storeId !== storeFilter) return false;
      if (categoryFilter !== 'all' && d.category !== categoryFilter) return false;
      if (stockFilter === 'available' && !d.available) return false;
      if (stockFilter === 'soldout' && d.available) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.bilingualName.toLowerCase().includes(q) ||
        d.tag.toLowerCase().includes(q)
      );
    });
  }, [dishes, storeFilter, categoryFilter, stockFilter, deferredQuery]);

  const selectedDish =
    filteredDishes.find((d) => d.id === selectedDishId) ?? filteredDishes[0] ?? null;

  const checkedSet = useMemo(() => new Set(checkedIds), [checkedIds]);
  const visibleIds = useMemo(() => filteredDishes.map((d) => d.id), [filteredDishes]);
  const allVisibleChecked =
    visibleIds.length > 0 && visibleIds.every((id) => checkedSet.has(id));

  useEffect(() => {
    setCheckedIds([]);
    setBatchError('');
    setConfirmSoldOutAll(false);
  }, [storeFilter]);

  useEffect(() => {
    if (!undoStates) return;
    const timer = window.setTimeout(() => setUndoStates(null), 6000);
    return () => window.clearTimeout(timer);
  }, [undoStates]);

  useEffect(() => {
    const validIds = new Set(dishes.map((d) => d.id));
    setCheckedIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [dishes]);

  const toggleCheck = (id: string) => {
    setBatchError('');
    setConfirmSoldOutAll(false);
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectAllVisible = () => {
    setBatchError('');
    setConfirmSoldOutAll(false);
    if (allVisibleChecked) {
      const visibleSet = new Set(visibleIds);
      setCheckedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setCheckedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleBatchAction = async (available: boolean, forceConfirm = false) => {
    if (checkedIds.length === 0 || batchBusy) return;
    if (!available && !forceConfirm) {
      const scopedAvailable = dishes.filter(
        (d) => d.available && (storeFilter === 'all' || d.storeId === storeFilter),
      );
      const checkedAvailableCount = scopedAvailable.filter((d) => checkedSet.has(d.id)).length;
      if (
        checkedAvailableCount >= 4 &&
        scopedAvailable.length > 0 &&
        checkedAvailableCount / scopedAvailable.length >= 0.5
      ) {
        setConfirmSoldOutAll(true);
        return;
      }
    }

    setConfirmSoldOutAll(false);
    setBatchError('');
    try {
      setBatchBusy(true);
      const result = await onBatchUpdateAvailability(checkedIds, available);
      setCheckedIds([]);
      if (result.previousStates.length > 0) {
        setUndoStates(result.previousStates);
      }
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : '批量更新失败');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleUndoBatch = async () => {
    if (!undoStates || undoStates.length === 0 || batchBusy) return;
    try {
      setBatchBusy(true);
      await onRestoreBatchAvailability(undoStates);
      setUndoStates(null);
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : '撤销失败');
    } finally {
      setBatchBusy(false);
    }
  };

  useEffect(() => {
    if (!selectedDish) return;
    setEditPrice(String(selectedDish.price));
    setEditPriceVerified(selectedDish.priceVerified);
    setEditSpicy(selectedDish.spicyLevel);
    setEditFohScript(selectedDish.fohScript);
    setEditDesc(selectedDish.desc);
    setEditBilingualName(selectedDish.bilingualName);
    setEditBilingualGuide(selectedDish.bilingualGuide);
    setSaveMessage('');
    setEditError('');
  }, [selectedDish?.id]);

  const handleSaveDish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDish) return;
    setEditError('');
    setSaveMessage('');
    const parsed = Number(editPrice);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setEditError('请输入大于 0 的价格');
      return;
    }
    try {
      setSaving(true);
      await onUpdateDish(selectedDish.id, {
        price: parsed,
        priceVerified: editPriceVerified,
        spicyLevel: editSpicy,
        fohScript: editFohScript,
        desc: editDesc,
        bilingualName: editBilingualName,
        bilingualGuide: editBilingualGuide,
      });
      setSaveMessage('已保存');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError('');
    if (newName.trim().length < 2) {
      setAddError('请输入至少 2 个字的菜品名称');
      return;
    }
    const parsedPrice = Number(newPrice);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setAddError('请输入大于 0 的单价');
      return;
    }
    try {
      setAdding(true);
      await onCreateDish({
        storeId: newStoreId,
        category: newCategory,
        name: newName.trim(),
        price: parsedPrice,
        priceVerified: true,
        spicyLevel: newSpicy,
        desc: '现烹现上。',
        fohScript: newFohScript.trim() || `「${newName.trim()}，趁热品尝。」`,
        bilingualName: `${newName.trim()} · House Special`,
        bilingualGuide: 'Freshly prepared Zigong specialty.',
        photo: newPhoto,
      });
      setShowAddModal(false);
      setNewName('');
      setNewPrice('');
      setNewFohScript('');
    } catch (err) {
      setAddError(err instanceof Error ? err.message : '新增失败');
    } finally {
      setAdding(false);
    }
  };

  const storeNameMap = useMemo(
    () => Object.fromEntries(stores.map((s) => [s.id, s.shortName])) as Record<StoreId, string>,
    [stores],
  );

  const activeCatIndex = Math.max(
    0,
    SIDEBAR_CATEGORIES.findIndex((c) => c.key === categoryFilter),
  );

  const categoryCounts = useMemo(() => {
    const scoped = storeFilter === 'all' ? dishes : dishes.filter((d) => d.storeId === storeFilter);
    return {
      all: scoped.length,
      signature: scoped.filter((d) => d.category === 'signature').length,
      wok: scoped.filter((d) => d.category === 'wok').length,
      braise: scoped.filter((d) => d.category === 'braise').length,
      cold_dessert: scoped.filter((d) => d.category === 'cold_dessert').length,
    } as Record<'all' | DishCategory, number>;
  }, [dishes, storeFilter]);

  const salesTrends = useMemo(
    () => precomputedSalesTrends ?? computeDishSalesTrends(dishes, orders, storeFilter, businessDay),
    [precomputedSalesTrends, dishes, orders, storeFilter, businessDay],
  );

  const dishCountByStore = useMemo(() => {
    const counts = new Map<StoreId, number>();
    for (let i = 0; i < dishes.length; i++) {
      const sid = dishes[i].storeId;
      counts.set(sid, (counts.get(sid) ?? 0) + 1);
    }
    return counts;
  }, [dishes]);

  return (
    <div className="space-y-4">
      {/* Top Search & Store Bar matching Customer Ordering Menu */}
      <div className="relative rounded-t-[6px] bg-[#FAF6EE] border border-[#E5DCCB] px-4 py-3.5 overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 relative z-10">
          {/* Store filter pills */}
          <div className="flex items-center gap-1 p-1 bg-[#EFE8D8] border border-[#DFD3BD] rounded-full overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => onSelectStore('all')}
              className={`px-3 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap shrink-0 transition ${
                storeFilter === 'all'
                  ? 'bg-[#1A1715] text-[#FAF7F2]'
                  : 'text-[#6E6050] hover:text-[#1A1715]'
              }`}
            >
              全部 <span className="font-mono-num opacity-80">{dishes.length}</span>
            </button>
            {stores.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onSelectStore(s.id)}
                className={`px-3 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap shrink-0 transition ${
                  storeFilter === s.id
                    ? 'bg-[#1A1715] text-[#FAF7F2]'
                    : 'text-[#6E6050] hover:text-[#1A1715]'
                }`}
              >
                {s.shortName}{' '}
                <span className="font-mono-num opacity-80">
                  {dishCountByStore.get(s.id) ?? 0}
                </span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#EFE8D8] border border-[#DFD3BD] rounded-full">
              {(
                [
                  { id: 'all', label: '全部' },
                  { id: 'available', label: '在售' },
                  { id: 'soldout', label: '估清' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStockFilter(item.id)}
                  className={`px-2.5 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                    stockFilter === item.id
                      ? 'bg-[#1A1715] text-[#FAF7F2]'
                      : 'text-[#6E6050]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 h-8.5 px-3 rounded-full bg-[#F2ECE0] border border-[#E2D9C8] flex-1 sm:flex-none sm:w-52">
              <Search className="w-3.5 h-3.5 text-[#8E8173] shrink-0" />
              <input
                type="search"
                aria-label="搜索菜品"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索菜品..."
                className="w-full bg-transparent text-xs text-[#1A1715] placeholder:text-[#9A8E80] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setQuery('')}
                  className="text-[#8E8173]"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setNewStoreId(storeFilter === 'all' ? 'zigong-yan' : storeFilter);
                setAddError('');
                setShowAddModal(true);
              }}
              className="craft-press inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              新增菜品
            </button>
          </div>
        </div>
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-30 pointer-events-none" />
      </div>

      {/* Main 3-zone Ordering-Menu Layout: Left Concave Sidebar + Center Dish Cards + Right Editor */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left Concave Category Sidebar + Dish Cards (Matches CustomerTerminal.tsx) */}
        <section className="xl:col-span-8 flex rounded-t-[6px] border border-[#E5DCCB] bg-[#F7F3EB] overflow-hidden min-h-[540px] max-h-[700px]">
          <aside className="yb-sidebar shrink-0 flex flex-col border-r border-[#E5DCCB]/60">
            <div className="flex-1 py-3 overflow-y-auto">
              <div
                className="relative flex flex-col gap-1.5"
                role="tablist"
                aria-label="菜品分类"
              >
                <div
                  className="yb-active-pill"
                  style={{ transform: `translateY(${activeCatIndex * 48}px)` }}
                />
                {SIDEBAR_CATEGORIES.map((cat) => {
                  const Icon = cat.Icon;
                  const active = categoryFilter === cat.key;
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setCategoryFilter(cat.key)}
                      className={`yb-nav-item justify-between pr-2.5 text-xs font-serif-sc font-bold ${
                        active ? 'is-active' : ''
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
                        <span>{cat.title}</span>
                      </span>
                      <span className="font-mono-num text-[10px] opacity-70">
                        {categoryCounts[cat.key]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>

          <div className="flex-1 min-w-0 overflow-y-auto p-3 md:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2.5 border-b border-[#E8DFCE]/80">
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs font-serif-sc text-[#5C5145] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    aria-label="全选当前菜品"
                    checked={allVisibleChecked}
                    disabled={visibleIds.length === 0}
                    onChange={toggleSelectAllVisible}
                    className="w-3.5 h-3.5 accent-[var(--brand-primary)] rounded cursor-pointer disabled:opacity-40"
                  />
                  <span>全选当前</span>
                </label>
                <span className="h-3 w-px bg-[#DFD3BD]" />
                <span className="font-serif-sc text-xs md:text-sm font-bold text-[#6E6050]">
                  {SIDEBAR_CATEGORIES[activeCatIndex]?.title}
                </span>
              </div>
              <div className="flex items-center gap-14 sm:gap-20 text-xs text-[#8E8173]">
                <span className="hidden sm:inline font-serif-sc font-bold text-[#6E6050]">
                  今日销量趋势
                </span>
                <span className="font-mono-num">共 {filteredDishes.length} 道</span>
              </div>
            </div>

            {undoStates && undoStates.length > 0 && checkedIds.length === 0 && (
              <div
                role="region"
                aria-label="撤销批量修改"
                className="sticky top-0 z-20 mb-3 px-3 py-2 rounded-[6px] bg-[#1A1715] text-[#FAF7F2] border border-[#C9A86A]/45 shadow-xs flex items-center justify-between gap-2 text-xs"
              >
                <span className="font-serif-sc">
                  已修改 <strong className="font-mono-num text-[#E2C285]">{undoStates.length}</strong> 道菜品状态
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={handleUndoBatch}
                    className="craft-press inline-flex items-center gap-1 h-7 px-3 rounded-full bg-[#B53226] text-[#FAF7F2] font-serif-sc font-bold hover:bg-[#9E2A20] transition"
                  >
                    <RotateCcw className="w-3 h-3" />
                    撤销刚才操作
                  </button>
                  <button
                    type="button"
                    onClick={() => setUndoStates(null)}
                    className="text-[#C9A86A] px-1.5"
                    aria-label="关闭撤销条"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {checkedIds.length > 0 && (
              <div
                role="region"
                aria-label="批量操作栏"
                className="sticky top-0 z-20 mb-3 px-3 py-2 rounded-[6px] bg-[#FAF6EE] border border-[#DFD3BD] shadow-xs flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 text-xs text-[#4C3F31]">
                  <span className="font-serif-sc font-bold">
                    已选 <span className="font-mono-num text-[var(--brand-primary)]">{checkedIds.length}</span> 道
                  </span>
                  {confirmSoldOutAll && (
                    <span className="text-[var(--brand-primary)] font-medium">
                      将估清半数以上在售菜品，请确认
                    </span>
                  )}
                  {batchError && (
                    <span role="alert" className="text-[var(--status-danger)] font-medium">
                      {batchError}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {confirmSoldOutAll ? (
                    <>
                      <button
                        type="button"
                        disabled={batchBusy}
                        onClick={() => handleBatchAction(false, true)}
                        className="craft-press h-7 px-3 rounded-full text-xs font-serif-sc font-bold yb-btn-vermilion disabled:opacity-60 whitespace-nowrap"
                      >
                        确认批量估清
                      </button>
                      <button
                        type="button"
                        disabled={batchBusy}
                        onClick={() => setConfirmSoldOutAll(false)}
                        className="craft-press h-7 px-2.5 rounded-full text-xs text-[#6E6050] border border-[#DFD3BD] bg-[#FCFBF8] whitespace-nowrap"
                      >
                        返回
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={batchBusy}
                        onClick={() => handleBatchAction(false)}
                        className="craft-press h-7 px-3 rounded-full text-xs font-serif-sc font-bold yb-btn-vermilion disabled:opacity-60 whitespace-nowrap"
                      >
                        批量估清
                      </button>
                      <button
                        type="button"
                        disabled={batchBusy}
                        onClick={() => handleBatchAction(true)}
                        className="craft-press h-7 px-3 rounded-full text-xs font-serif-sc font-bold bg-[#E7F3EC] text-[#2E7D5B] border border-[#2E7D5B]/40 hover:bg-[#D8EDE1] disabled:opacity-60 whitespace-nowrap transition"
                      >
                        批量恢复
                      </button>
                      <button
                        type="button"
                        disabled={batchBusy}
                        onClick={() => {
                          setCheckedIds([]);
                          setBatchError('');
                          setConfirmSoldOutAll(false);
                        }}
                        className="craft-press h-7 px-2.5 rounded-full text-xs text-[#6E6050] hover:text-[#1A1715] border border-[#DFD3BD] bg-[#FCFBF8] whitespace-nowrap transition"
                      >
                        取消
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {filteredDishes.length === 0 ? (
              <div className="py-16 text-center text-sm text-[#8E8173]">暂无菜品</div>
            ) : (
              <div className="space-y-2">
                {/* Shared SVG gradient defs (2 defs total instead of 73 per-card defs) */}
                <svg width="0" height="0" className="absolute pointer-events-none" aria-hidden="true">
                  <defs>
                    <linearGradient id={SPARKLINE_POS_GRAD_ID} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#B53226" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#B53226" stopOpacity="0.02" />
                    </linearGradient>
                    <linearGradient id={SPARKLINE_NEG_GRAD_ID} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#2E7D5B" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#2E7D5B" stopOpacity="0.02" />
                    </linearGradient>
                  </defs>
                </svg>
                {filteredDishes.map((dish, idx) => {
                  const isSelected = selectedDish?.id === dish.id;
                  const isChecked = checkedSet.has(dish.id);
                  const trend = salesTrends[dish.id] ?? {
                    dishId: dish.id,
                    todayTotal: 0,
                    crossStoreTotal: 0,
                    showCrossStore: false,
                    hourlySeries: [0, 0, 0, 0, 0, 0],
                    deltaPct: 0,
                  };
                  const trendPositive = trend.deltaPct >= 0;

                  return (
                    <div
                      key={dish.id}
                      className={`yb-list-item-contain p-2.5 rounded-t-[6px] rounded-b-none border transition shadow-xs flex flex-wrap sm:flex-nowrap gap-2.5 items-center relative overflow-hidden ${
                        isChecked
                          ? 'bg-[#FBF6EA] border-[#B53226]/50 ring-1 ring-[#B53226]/20'
                          : isSelected
                            ? 'bg-[#FCFBF8] border-[#B68B4C] ring-1 ring-[#B68B4C]/30'
                            : 'bg-[#FCFBF8] border-[#E6DEC9] hover:border-[#B68B4C]/70'
                      }`}
                    >
                      <label className="relative z-10 shrink-0 flex items-center justify-center p-1 cursor-pointer">
                        <input
                          type="checkbox"
                          aria-label={`选择 ${dish.name}`}
                          checked={isChecked}
                          onChange={() => toggleCheck(dish.id)}
                          className="w-4 h-4 accent-[var(--brand-primary)] rounded cursor-pointer"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() => setSelectedDishId(dish.id)}
                        className="relative z-10 flex items-center gap-2.5 min-w-0 flex-1 text-left"
                      >
                        <div className="w-14 h-14 rounded-t-[5px] rounded-b-none shrink-0 overflow-hidden border border-[#E2D6C1] bg-[#EFE8D8]">
                          <img
                            src={dish.photo}
                            alt={dish.name}
                            width={56}
                            height={56}
                            referrerPolicy="no-referrer"
                            decoding="async"
                            className="w-full h-full object-cover"
                            loading={idx < 8 ? 'eager' : 'lazy'}
                          />
                        </div>
                        <div className="flex-1 min-w-0 space-y-0.5">
                          <div className="font-serif-sc font-bold text-sm truncate text-[#1A1715]">
                            {dish.name}
                          </div>
                          <div className="inline-flex items-center gap-1.5 max-w-full">
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EFE8D8] text-[#8E6D3B] truncate">
                              {storeNameMap[dish.storeId]}
                            </span>
                            <span
                              className={`text-[10px] font-medium shrink-0 ${
                                dish.available ? 'text-[#2E7D5B]' : 'text-[var(--brand-primary)]'
                              }`}
                            >
                              {dish.available ? '在售' : '估清'}
                            </span>
                            <span className="font-mono-num font-bold text-xs text-[var(--brand-primary)] ml-1">
                              ¥{dish.price}
                            </span>
                          </div>
                        </div>
                      </button>

                      {/* Today Sales Trend Sparkline Column */}
                      <div
                        className="relative z-10 flex items-center gap-2.5 pl-2 sm:pl-3 sm:border-l border-[#E8DFCE] shrink-0"
                        title={`今日点单 ${trend.todayTotal} 份（时段走势 ${trend.hourlySeries.join(' → ')}）`}
                      >
                        <Sparkline
                          values={trend.hourlySeries}
                          positive={trendPositive}
                          label={`${dish.name}今日销量趋势 ${trend.todayTotal}份`}
                        />
                        <div className="text-right min-w-[64px]">
                          <div className="font-mono-num text-xs font-bold text-[#1A1715]">
                            {trend.todayTotal} <span className="text-[10px] font-normal text-[#786D61]">份</span>
                          </div>
                          <div
                            className={`text-[10px] font-mono-num ${
                              trend.todayTotal === 0
                                ? 'text-[#8E8173]'
                                : trendPositive
                                  ? 'text-[var(--brand-primary)]'
                                  : 'text-[#2E7D5B]'
                            }`}
                          >
                            {trend.todayTotal === 0
                              ? '暂无点单'
                              : trend.showCrossStore && trend.crossStoreTotal > trend.todayTotal
                                ? `全店 ${trend.crossStoreTotal}`
                                : `${trend.deltaPct >= 0 ? '+' : ''}${trend.deltaPct}%`}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        aria-label={dish.available ? `估清 ${dish.name}` : `恢复 ${dish.name}`}
                        onClick={() => onUpdateDish(dish.id, { available: !dish.available })}
                        className={`relative z-10 craft-press h-7 px-2.5 rounded-full text-[11px] font-serif-sc font-bold whitespace-nowrap shrink-0 transition ${
                          dish.available
                            ? 'bg-[#EFE8D8] text-[#5C5145] hover:bg-[var(--brand-primary)] hover:text-[#FAF7F2]'
                            : 'bg-[#E7F3EC] text-[#2E7D5B] border border-[#2E7D5B]/40'
                        }`}
                      >
                        {dish.available ? '估清' : '恢复'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right Dish Inspector */}
        <aside className="xl:col-span-4 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] divide-y divide-[#E5DCCB] shadow-xs">
          {selectedDish ? (
            <>
              <div className="p-4 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-[#8E6D3B]">{storeNameMap[selectedDish.storeId]}</div>
                  <h2 className="font-serif-sc text-lg font-bold text-[#1A1715] truncate">
                    {selectedDish.name}
                  </h2>
                </div>

                <div className="flex items-center p-0.5 bg-[#EFE8D8] border border-[#DFD3BD] rounded-full shrink-0">
                  <button
                    type="button"
                    onClick={() => setInspectorMode('edit')}
                    className={`px-2.5 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                      inspectorMode === 'edit'
                        ? 'bg-[#1A1715] text-[#FAF7F2]'
                        : 'text-[#6E6050]'
                    }`}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorMode('bilingual')}
                    className={`px-2.5 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                      inspectorMode === 'bilingual'
                        ? 'bg-[#1A1715] text-[#FAF7F2]'
                        : 'text-[#6E6050]'
                    }`}
                  >
                    图卡
                  </button>
                </div>
              </div>

              {inspectorMode === 'bilingual' ? (
                <div className="p-4 space-y-3">
                  <div className="aspect-[4/3] w-full overflow-hidden rounded-t-[5px] border border-[#E2D6C1] bg-[#EFE8D8]">
                    <img
                      src={selectedDish.photo}
                      alt={selectedDish.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-serif-sc text-lg font-bold text-[#1A1715]">
                        {selectedDish.name}
                      </h3>
                      <span className="font-mono-num text-base font-bold text-[var(--brand-primary)]">
                        ¥{selectedDish.price}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-[#5C5145]">
                      {selectedDish.bilingualName}
                    </div>
                    <div className="text-[11px] text-[#8E8173]">
                      {CATEGORY_LABELS[selectedDish.category]} · {selectedDish.spicyLevel}
                    </div>
                    <p className="text-xs text-[#6E6050] pt-2 border-t border-[#E5DCCB]">
                      {selectedDish.bilingualGuide}
                    </p>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSaveDish} className="p-4 space-y-3.5">
                  <div className="flex items-center gap-3">
                    <img
                      src={selectedDish.photo}
                      alt={selectedDish.name}
                      referrerPolicy="no-referrer"
                      className="w-18 h-18 rounded-t-[5px] object-cover shrink-0 border border-[#E2D6C1] bg-[#EFE8D8]"
                    />
                    <div className="flex-1 space-y-1.5">
                      <label htmlFor="dish-price-input" className="block text-xs text-[#6E6050]">
                        单价（元）
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label="减 2 元"
                          onClick={() =>
                            setEditPrice((prev) => String(Math.max(1, (Number(prev) || 0) - 2)))
                          }
                          className="craft-press h-8 px-2 text-xs font-mono-num bg-[#EFE8D8] border border-[#DFD3BD] rounded-[6px] text-[#4C3F31]"
                        >
                          -2
                        </button>
                        <input
                          id="dish-price-input"
                          type="number"
                          step="0.5"
                          min="1"
                          value={editPrice}
                          onChange={(e) => setEditPrice(e.target.value)}
                          className="w-full px-2.5 py-1.5 font-mono-num text-base sm:text-sm bg-[#F7F3EB] border border-[#E2D9C8] rounded-[6px] text-center"
                        />
                        <button
                          type="button"
                          aria-label="加 2 元"
                          onClick={() =>
                            setEditPrice((prev) => String((Number(prev) || 0) + 2))
                          }
                          className="craft-press h-8 px-2 text-xs font-mono-num bg-[#EFE8D8] border border-[#DFD3BD] rounded-[6px] text-[#4C3F31]"
                        >
                          +2
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="dish-spicy-select" className="block text-xs text-[#6E6050] mb-1">
                        辣度
                      </label>
                      <select
                        id="dish-spicy-select"
                        value={editSpicy}
                        onChange={(e) => setEditSpicy(e.target.value as AdminDish['spicyLevel'])}
                        className="w-full px-2.5 py-1.5 text-base sm:text-xs bg-[#F7F3EB] border border-[#E2D9C8] rounded-[6px]"
                      >
                        <option value="清鲜不辣">清鲜不辣</option>
                        <option value="微辛提鲜">微辛提鲜</option>
                        <option value="盐帮鲜辣">盐帮鲜辣</option>
                        <option value="自贡烈焰">自贡烈焰</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-1.5 self-end py-1.5 text-xs text-[#6E6050] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editPriceVerified}
                        onChange={(e) => setEditPriceVerified(e.target.checked)}
                        className="accent-[var(--brand-primary)]"
                      />
                      价格已核实
                    </label>
                  </div>

                  <div>
                    <label htmlFor="dish-foh-script" className="block text-xs text-[#6E6050] mb-1">
                      说菜词
                    </label>
                    <textarea
                      id="dish-foh-script"
                      rows={2}
                      value={editFohScript}
                      onChange={(e) => setEditFohScript(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-base sm:text-xs bg-[#F7F3EB] border border-[#E2D9C8] rounded-[6px]"
                    />
                  </div>

                  <div>
                    <label htmlFor="dish-desc" className="block text-xs text-[#6E6050] mb-1">
                      菜品简介
                    </label>
                    <textarea
                      id="dish-desc"
                      rows={2}
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-base sm:text-xs bg-[#F7F3EB] border border-[#E2D9C8] rounded-[6px]"
                    />
                  </div>

                  {editError && (
                    <p role="alert" className="text-xs text-[var(--status-danger)] font-medium">
                      {editError}
                    </p>
                  )}
                  {saveMessage && (
                    <p role="status" className="text-xs text-[#2E7D5B] font-medium">
                      {saveMessage}
                    </p>
                  )}

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={saving}
                      className="craft-press px-5 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion disabled:opacity-60"
                    >
                      {saving ? '保存中...' : '保存修改'}
                    </button>
                  </div>
                </form>
              )}
            </>
          ) : (
            <div className="p-8 text-center text-sm text-[#8E8173]">选择菜品编辑</div>
          )}
        </aside>
      </div>

      {/* Add Dish Modal */}
      {showAddModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-dish-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px] p-4"
        >
          <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto overscroll-contain bg-[#FAF6EE] border border-[#DFD3BD] rounded-t-[10px] rounded-b-[6px] p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5DCCB]">
              <h2 id="add-dish-title" className="font-serif-sc text-lg font-bold text-[#1A1715]">
                新增菜品
              </h2>
              <button
                type="button"
                aria-label="关闭新增菜品弹窗"
                onClick={() => setShowAddModal(false)}
                className="w-7 h-7 rounded-full bg-[#EAE2D3] flex items-center justify-center text-[#5C5145]"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-dish-store" className="block text-xs text-[#6E6050] mb-1">
                    门店
                  </label>
                  <select
                    id="new-dish-store"
                    value={newStoreId}
                    onChange={(e) => setNewStoreId(e.target.value as StoreId)}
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
                  <label htmlFor="new-dish-cat" className="block text-xs text-[#6E6050] mb-1">
                    分类
                  </label>
                  <select
                    id="new-dish-cat"
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as DishCategory)}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                  >
                    {(Object.keys(CATEGORY_LABELS) as DishCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-dish-name" className="block text-xs text-[#6E6050] mb-1">
                    菜名 *
                  </label>
                  <input
                    id="new-dish-name"
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="如：嫩仔姜鲜椒兔肚"
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                  />
                </div>
                <div>
                  <label htmlFor="new-dish-price" className="block text-xs text-[#6E6050] mb-1">
                    单价（元）*
                  </label>
                  <input
                    id="new-dish-price"
                    type="number"
                    min="1"
                    step="0.5"
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                    placeholder="如：78"
                    className="w-full px-3 py-2 font-mono-num text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-dish-spicy" className="block text-xs text-[#6E6050] mb-1">
                    辣度
                  </label>
                  <select
                    id="new-dish-spicy"
                    value={newSpicy}
                    onChange={(e) => setNewSpicy(e.target.value as AdminDish['spicyLevel'])}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                  >
                    <option value="清鲜不辣">清鲜不辣</option>
                    <option value="微辛提鲜">微辛提鲜</option>
                    <option value="盐帮鲜辣">盐帮鲜辣</option>
                    <option value="自贡烈焰">自贡烈焰</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="new-dish-photo" className="block text-xs text-[#6E6050] mb-1">
                    配图
                  </label>
                  <select
                    id="new-dish-photo"
                    value={newPhoto}
                    onChange={(e) => setNewPhoto(e.target.value)}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                  >
                    {PHOTO_PRESETS.map((p) => (
                      <option key={p.path} value={p.path}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="new-dish-foh" className="block text-xs text-[#6E6050] mb-1">
                  说菜词
                </label>
                <input
                  id="new-dish-foh"
                  type="text"
                  value={newFohScript}
                  onChange={(e) => setNewFohScript(e.target.value)}
                  placeholder="一句话介绍卖点"
                  className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#E2D9C8] rounded-[6px]"
                />
              </div>

              {addError && (
                <p role="alert" className="text-xs text-[var(--status-danger)] font-medium">
                  {addError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E5DCCB]">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="craft-press px-4 py-1.5 text-xs text-[#6E6050] border border-[#DFD3BD] rounded-full"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={adding}
                  className="craft-press px-4 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion disabled:opacity-60"
                >
                  {adding ? '保存中...' : '确认新增'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
});
