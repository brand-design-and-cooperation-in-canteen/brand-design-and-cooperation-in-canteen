import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Coffee,
  Crown,
  Flame,
  LayoutGrid,
  MessageSquareQuote,
  Plus,
  RotateCcw,
  Search,
  Soup,
  Sparkles,
  X,
} from 'lucide-react';
import { CATEGORY_LABELS, computeDishSalesTrends } from '../lib/adminLogic';
import type { AdminDish, AdminOrder, DishCategory, StoreId, StoreProfile } from '../types/admin';

import type { DishSalesTrend } from '../lib/adminLogic';

interface DishesViewProps {
  stores: StoreProfile[];
  dishes: AdminDish[];
  orders: AdminOrder[];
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

function formatDishUpdatedAt(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const isoMatch = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(trimmed);
  if (isoMatch) return `${isoMatch[1]} ${isoMatch[2]}`;
  return trimmed;
}

const SPICY_SEAL_STYLE: Record<AdminDish['spicyLevel'], string> = {
  清鲜不辣: 'bg-[#EEF6F1] text-[#24664A] border border-[#2E7D5B]/25',
  微辛提鲜: 'bg-[#FBF4E4] text-[#8E6524] border border-[#B68B4C]/35',
  盐帮鲜辣: 'bg-[#FEF3E6] text-[#A84D0C] border border-[#B45309]/35',
  自贡烈焰: 'bg-[#FDF0EE] text-[#9E261C] border border-[#B53226]/40',
};

const SPARKLINE_POS_GRAD_ID = 'hsl-spark-grad-pos';
const SPARKLINE_NEG_GRAD_ID = 'hsl-spark-grad-neg';

const Sparkline: React.FC<{
  values: number[];
  positive: boolean;
  hasSales: boolean;
  label: string;
}> = React.memo(({ values, positive, hasSales, label }) => {
  const width = 92;
  const height = 28;
  const padX = 4;
  const padY = 5;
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
      ? `M ${points[0].x.toFixed(1)},${height - 2} L ${points
          .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
          .join(' L ')} L ${points[points.length - 1].x.toFixed(1)},${height - 2} Z`
      : '';
  const last = points[points.length - 1];
  const stroke = !hasSales ? '#C9BCAA' : positive ? '#B53226' : '#2E7D5B';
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
      <line
        x1={padX}
        y1={height - 2}
        x2={width - padX}
        y2={height - 2}
        stroke="#E5DCCB"
        strokeWidth="1"
        strokeDasharray="2 2"
      />
      {hasSales && areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth={hasSales ? '1.8' : '1.3'}
        strokeDasharray={hasSales ? undefined : '3 2.5'}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={polyline}
      />
      {last && hasSales && (
        <>
          <circle cx={last.x} cy={last.y} r="4.2" fill={stroke} fillOpacity="0.18" />
          <circle cx={last.x} cy={last.y} r="2.2" fill={stroke} />
        </>
      )}
    </svg>
  );
});

export const DishesView: React.FC<DishesViewProps> = React.memo(({
  stores,
  dishes,
  orders,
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
    () => precomputedSalesTrends ?? computeDishSalesTrends(dishes, orders, storeFilter),
    [precomputedSalesTrends, dishes, orders, storeFilter],
  );

  const dishCountByStore = useMemo(() => {
    const counts = new Map<StoreId, number>();
    for (let i = 0; i < dishes.length; i++) {
      const sid = dishes[i].storeId;
      counts.set(sid, (counts.get(sid) ?? 0) + 1);
    }
    return counts;
  }, [dishes]);

  const selectedDishTrend = selectedDish ? salesTrends[selectedDish.id] : undefined;

  return (
    <div className="space-y-4">
      {/* Top Store Filter & Culinary Toolbar */}
      <div className="yb-card-elevated yb-paper-sheen relative px-4 py-3.5 overflow-hidden">
        <img
          src="/assets/patterns/pomegranate-line.png"
          alt=""
          className="pointer-events-none select-none absolute -right-6 -top-8 w-40 opacity-[0.06] mix-blend-multiply"
        />
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 relative z-10">
          {/* Store filter pills */}
          <div className="inline-flex items-center gap-1 p-1 bg-[#EFE8D8]/90 border border-[#DFD3BD] rounded-full shadow-[inset_0_1px_2px_rgba(26,23,21,0.06)] overflow-x-auto max-w-full self-start">
            <button
              type="button"
              onClick={() => onSelectStore('all')}
              className={`px-3 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap shrink-0 transition-all ${
                storeFilter === 'all'
                  ? 'bg-[#1A1715] text-[#FAF7F2] shadow-xs'
                  : 'text-[#6E6050] hover:text-[#1A1715] hover:bg-[#FCFBF8]/60'
              }`}
            >
              全部{' '}
              <span
                className={`font-mono-num tabular-nums ml-0.5 ${
                  storeFilter === 'all' ? 'text-[#E2C285]' : 'opacity-75'
                }`}
              >
                {dishes.length}
              </span>
            </button>
            {stores.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onSelectStore(s.id)}
                className={`px-3 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap shrink-0 transition-all ${
                  storeFilter === s.id
                    ? 'bg-[#1A1715] text-[#FAF7F2] shadow-xs'
                    : 'text-[#6E6050] hover:text-[#1A1715] hover:bg-[#FCFBF8]/60'
                }`}
              >
                {s.shortName}{' '}
                <span
                  className={`font-mono-num tabular-nums ml-0.5 ${
                    storeFilter === s.id ? 'text-[#E2C285]' : 'opacity-75'
                  }`}
                >
                  {dishCountByStore.get(s.id) ?? 0}
                </span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#EFE8D8]/90 border border-[#DFD3BD] rounded-full shadow-[inset_0_1px_2px_rgba(26,23,21,0.06)]">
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
                  className={`px-2.5 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap transition-all ${
                    stockFilter === item.id
                      ? 'bg-[#1A1715] text-[#FAF7F2] shadow-xs'
                      : 'text-[#6E6050] hover:text-[#1A1715]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 h-9 px-3 rounded-full bg-[#FCFBF8] border border-[#DFD3BD] shadow-[inset_0_1px_2px_rgba(26,23,21,0.04)] focus-within:border-[#B68B4C] focus-within:ring-2 focus-within:ring-[#B68B4C]/20 transition flex-1 sm:flex-none sm:w-52">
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
                  className="text-[#8E8173] hover:text-[#1A1715]"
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
              className="craft-press inline-flex items-center gap-1.5 px-4 py-1.5 h-9 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              新增菜品
            </button>
          </div>
        </div>
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-25 pointer-events-none" />
      </div>

      {/* Main 3-Zone Culinary Catalog: Concave Sidebar + Gallery Dish Cards + Editorial Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-8 flex rounded-[14px] border border-[#E2D9C8] bg-[#F7F3EB] shadow-[var(--shadow-xuan-md)] overflow-hidden min-h-[560px] max-h-[740px]">
          <aside className="yb-sidebar shrink-0 flex flex-col border-r border-[#E2D9C8]/70">
            <div className="flex-1 py-3.5 overflow-y-auto">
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
                      <span className="font-mono-num tabular-nums text-[10px] opacity-75">
                        {categoryCounts[cat.key]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>

          <div className="flex-1 min-w-0 overflow-y-auto p-3.5 md:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-3 border-b border-[#E5DCCB]">
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs font-serif-sc font-semibold text-[#5C5145] cursor-pointer select-none">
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
                <span className="h-3.5 w-px bg-[#DFD3BD]" />
                <span className="font-serif-sc text-sm font-bold text-[#1A1715]">
                  {SIDEBAR_CATEGORIES[activeCatIndex]?.title}
                </span>
              </div>
              <div className="flex items-center gap-14 sm:gap-20 text-xs text-[#786D61]">
                <span className="hidden sm:inline font-serif-sc font-bold text-[#6E6050]">
                  今日销量趋势
                </span>
                <span className="font-mono-num tabular-nums px-2 py-0.5 rounded-full bg-[#EFE8D8]/85 text-[#5C5145]">
                  共 {filteredDishes.length} 道
                </span>
              </div>
            </div>

            {undoStates && undoStates.length > 0 && checkedIds.length === 0 && (
              <div
                role="region"
                aria-label="撤销批量修改"
                className="yb-card-lacquer sticky top-0 z-20 mb-3 px-3.5 py-2.5 rounded-[12px] flex items-center justify-between gap-2 text-xs"
              >
                <span className="font-serif-sc text-[#FAF7F2]">
                  已修改{' '}
                  <strong className="font-mono-num tabular-nums text-[#E2C285]">
                    {undoStates.length}
                  </strong>{' '}
                  道菜品状态
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={batchBusy}
                    onClick={handleUndoBatch}
                    className="craft-press inline-flex items-center gap-1 h-7 px-3 rounded-full yb-btn-vermilion font-serif-sc font-bold transition"
                  >
                    <RotateCcw className="w-3 h-3" />
                    撤销刚才操作
                  </button>
                  <button
                    type="button"
                    onClick={() => setUndoStates(null)}
                    className="text-[#E2C285] hover:text-white px-1.5"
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
                className="yb-frost-light sticky top-0 z-20 mb-3 px-3.5 py-2.5 rounded-[12px] border-[#B68B4C]/45 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 text-xs text-[#4C3F31]">
                  <span className="font-serif-sc font-bold">
                    已选{' '}
                    <span className="font-mono-num tabular-nums text-[var(--brand-primary)]">
                      {checkedIds.length}
                    </span>{' '}
                    道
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
                        className="craft-press h-7 px-3 rounded-full text-xs font-serif-sc font-bold bg-[#E7F3EC] text-[#1E5B41] border border-[#2E7D5B]/40 hover:bg-[#D8EDE1] disabled:opacity-60 whitespace-nowrap transition"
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
              <div className="py-16 text-center text-sm font-serif-sc text-[#8E8173]">暂无菜品</div>
            ) : (
              <div className="space-y-2.5">
                {/* Shared SVG gradient defs (2 defs total instead of 73 per-card defs) */}
                <svg width="0" height="0" className="absolute pointer-events-none" aria-hidden="true">
                  <defs>
                    <linearGradient id={SPARKLINE_POS_GRAD_ID} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#B53226" stopOpacity="0.26" />
                      <stop offset="100%" stopColor="#B53226" stopOpacity="0.01" />
                    </linearGradient>
                    <linearGradient id={SPARKLINE_NEG_GRAD_ID} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="#2E7D5B" stopOpacity="0.24" />
                      <stop offset="100%" stopColor="#2E7D5B" stopOpacity="0.01" />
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
                  const hasSales = trend.todayTotal > 0;

                  return (
                    <div
                      key={dish.id}
                      className={`yb-list-item-contain group p-3 rounded-[12px] border transition-all duration-200 flex flex-wrap sm:flex-nowrap gap-3 items-center relative overflow-hidden ${
                        isChecked
                          ? 'bg-[#FDF6F4] border-[#B53226]/55 ring-1 ring-[#B53226]/20 shadow-xs'
                          : isSelected
                            ? 'bg-gradient-to-r from-[#FDFCF9] to-[#FBF5E8] border-[#B68B4C] ring-1 ring-[#B68B4C]/30 shadow-[0_8px_20px_-12px_rgba(43,31,25,0.22)]'
                            : 'bg-[#FCFBF8] border-[#E6DEC9] shadow-[0_1px_2px_rgba(26,23,21,0.03)] hover:border-[#B68B4C]/70 hover:shadow-[0_6px_16px_-10px_rgba(43,31,25,0.16)]'
                      }`}
                    >
                      {isSelected && (
                        <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-[#B68B4C]" />
                      )}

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
                        className="relative z-10 flex items-center gap-3 min-w-0 flex-1 text-left"
                      >
                        {/* Gallery Culinary Photo Frame */}
                        <div className="relative w-[82px] h-[66px] sm:w-[90px] sm:h-[72px] rounded-[9px] shrink-0 overflow-hidden craft-photo-frame bg-[#EFE8D8]">
                          <img
                            src={dish.photo}
                            alt={dish.name}
                            width={90}
                            height={72}
                            referrerPolicy="no-referrer"
                            decoding="async"
                            className={`w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-105 ${
                              dish.available ? '' : 'grayscale-[35%] opacity-75'
                            }`}
                            loading={idx < 8 ? 'eager' : 'lazy'}
                          />
                          {!dish.available && (
                            <span className="absolute inset-x-1 bottom-1 py-0.5 rounded-[4px] bg-[#1A1715]/82 text-[#FAF7F2] text-[9px] font-serif-sc font-bold text-center tracking-[0.08em]">
                              已估清
                            </span>
                          )}
                        </div>

                        {/* Editorial Dish Identity & Culinary Seals */}
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-serif-sc font-bold text-[15px] leading-snug truncate text-[#1A1715] group-hover:text-[var(--brand-primary)] transition-colors">
                              {dish.name}
                            </div>
                            <span className="shrink-0 font-mono-num tabular-nums font-bold text-xs px-2 py-0.5 rounded-full bg-[#FDF3F1] border border-[#B53226]/20 text-[var(--brand-primary)]">
                              ¥{dish.price}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 max-w-full">
                            <span className="yb-seal-gold text-[10px] !py-0 !px-2">
                              {storeNameMap[dish.storeId]}
                            </span>
                            <span
                              className={`inline-flex items-center px-1.5 py-0 rounded-full text-[10px] font-serif-sc font-semibold leading-relaxed ${
                                SPICY_SEAL_STYLE[dish.spicyLevel]
                              }`}
                            >
                              {dish.spicyLevel}
                            </span>
                            <span
                              className={`text-[10px] font-serif-sc font-bold shrink-0 ${
                                dish.available
                                  ? 'yb-seal-jade !py-0 !px-2'
                                  : 'yb-seal-badge !py-0 !px-1.5'
                              }`}
                            >
                              {dish.available ? '在售' : '估清'}
                            </span>
                          </div>

                          <p className="text-[11px] text-[#786D61] truncate leading-snug">
                            {dish.desc || dish.fohScript}
                          </p>
                        </div>
                      </button>

                      {/* Today Sales Trend Sparkline Telemetry */}
                      <div
                        className="relative z-10 flex items-center gap-2.5 pl-2.5 sm:pl-3.5 sm:border-l border-[#EAE0CE] shrink-0"
                        title={`今日点单 ${trend.todayTotal} 份（时段走势 ${trend.hourlySeries.join(' → ')}）`}
                      >
                        <Sparkline
                          values={trend.hourlySeries}
                          positive={trendPositive}
                          hasSales={hasSales}
                          label={`${dish.name}今日销量趋势 ${trend.todayTotal}份`}
                        />
                        <div className="text-right min-w-[62px]">
                          <div className="font-mono-num tabular-nums text-xs font-bold text-[#1A1715]">
                            {trend.todayTotal}{' '}
                            <span className="text-[10px] font-normal font-sans text-[#786D61]">份</span>
                          </div>
                          <div
                            className={`text-[10px] font-mono-num tabular-nums ${
                              !hasSales
                                ? 'text-[#9A8E80]'
                                : trendPositive
                                  ? 'text-[var(--brand-primary)] font-semibold'
                                  : 'text-[#2E7D5B] font-semibold'
                            }`}
                          >
                            {!hasSales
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
                        className={`relative z-10 craft-press h-7.5 px-3 rounded-full text-[11px] font-serif-sc font-bold whitespace-nowrap shrink-0 transition ${
                          dish.available
                            ? 'bg-[#EFE8D8] text-[#5C5145] border border-[#DFD3BD] hover:bg-[var(--brand-primary)] hover:border-[var(--brand-primary)] hover:text-[#FAF7F2]'
                            : 'bg-[#E7F3EC] text-[#1E5B41] border border-[#2E7D5B]/40 hover:bg-[#2E7D5B] hover:text-[#FAF7F2]'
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

        {/* Right Editorial Dish Inspector & Bilingual FOH Showcase Card */}
        <aside className="xl:col-span-4 xl:sticky xl:top-20 yb-card-elevated overflow-hidden">
          {selectedDish ? (
            <>
              <div className="p-4 bg-[#FAF6EE]/90 border-b border-[#E8DFCE] flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-serif-sc font-semibold text-[#8E6D3B]">
                      {storeNameMap[selectedDish.storeId]}
                    </span>
                    <span className="text-[#D4C5AE]">·</span>
                    <span className="text-[11px] text-[#786D61]">
                      {CATEGORY_LABELS[selectedDish.category]}
                    </span>
                  </div>
                  <h2 className="mt-0.5 font-serif-sc text-lg font-bold text-[#1A1715] truncate">
                    {selectedDish.name}
                  </h2>
                </div>

                <div className="flex items-center p-1 bg-[#EFE8D8] border border-[#DFD3BD] rounded-full shadow-[inset_0_1px_2px_rgba(26,23,21,0.06)] shrink-0">
                  <button
                    type="button"
                    onClick={() => setInspectorMode('edit')}
                    className={`px-3 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap transition-all ${
                      inspectorMode === 'edit'
                        ? 'bg-[#1A1715] text-[#FAF7F2] shadow-xs'
                        : 'text-[#6E6050] hover:text-[#1A1715]'
                    }`}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorMode('bilingual')}
                    className={`px-3 py-1 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap transition-all ${
                      inspectorMode === 'bilingual'
                        ? 'bg-[#1A1715] text-[#FAF7F2] shadow-xs'
                        : 'text-[#6E6050] hover:text-[#1A1715]'
                    }`}
                  >
                    图卡
                  </button>
                </div>
              </div>

              {inspectorMode === 'bilingual' ? (
                <div className="p-4 space-y-4">
                  {/* Gallery Photography Showcase with Pure CSS Frosted Overlays */}
                  <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[12px] craft-photo-frame bg-[#EFE8D8] group">
                    <img
                      src={selectedDish.photo}
                      alt={selectedDish.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#1A1715]/70 via-[#1A1715]/20 to-transparent" />
                    <div className="absolute top-2.5 right-2.5">
                      <span
                        className={`text-[10px] font-serif-sc font-bold px-2.5 py-0.5 rounded-full ${
                          selectedDish.available
                            ? 'yb-frost-dark text-[#A7F3D0]'
                            : 'bg-[#B53226]/90 text-[#FAF7F2] border border-[#F5B7B1]/30'
                        }`}
                      >
                        {selectedDish.available ? '在售中' : '已估清'}
                      </span>
                    </div>
                    <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                      <span className="yb-frost-dark px-2.5 py-1 rounded-full text-[11px] font-serif-sc text-[#FAF7F2]">
                        {CATEGORY_LABELS[selectedDish.category]} · {selectedDish.spicyLevel}
                      </span>
                      {selectedDishTrend && selectedDishTrend.todayTotal > 0 && (
                        <span className="yb-frost-dark px-2.5 py-1 rounded-full text-[11px] font-mono-num tabular-nums text-[#E2C285]">
                          今日 {selectedDishTrend.todayTotal} 份
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Editorial Xuan-Paper Bilingual Placard */}
                  <div className="space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-serif-sc text-xl font-bold text-[#1A1715] tracking-[0.03em]">
                          {selectedDish.name}
                        </h3>
                        <div className="mt-0.5 text-xs font-medium text-[#7D5B29] tracking-wide">
                          {selectedDish.bilingualName}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono-num tabular-nums text-xl font-bold text-[var(--brand-primary)]">
                        <span className="text-xs mr-0.5">¥</span>
                        {selectedDish.price}
                      </span>
                    </div>

                    <div className="yb-gold-rule-left" />

                    {/* FOH 3-Second Script Pull-Quote Card */}
                    {selectedDish.fohScript && (
                      <div className="rounded-[10px] bg-[#FAF6EE] border border-[#E5DCCB] border-l-[3px] border-l-[#B68B4C] p-3 space-y-1">
                        <div className="inline-flex items-center gap-1.5 text-[10px] font-serif-sc font-bold tracking-[0.08em] text-[#8E6D3B]">
                          <MessageSquareQuote className="w-3.5 h-3.5 text-[#B68B4C]" strokeWidth={1.8} />
                          前厅三秒说菜词
                        </div>
                        <p className="font-serif-sc text-xs leading-relaxed text-[#2C241E] body-pretty">
                          {selectedDish.fohScript}
                        </p>
                      </div>
                    )}

                    {/* Bilingual Guide Card */}
                    <div className="rounded-[10px] bg-[#FCFBF8] border border-[#E8DFCE] p-3 space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-[10px] font-serif-sc font-bold tracking-[0.08em] text-[#786D61]">
                        <Sparkles className="w-3 h-3 text-[#B68B4C]" strokeWidth={1.8} />
                        双语品鉴导览
                      </div>
                      <p className="text-xs leading-relaxed text-[#5C5145] body-pretty">
                        {selectedDish.bilingualGuide}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSaveDish} className="p-4 sm:p-5 space-y-4">
                  <div className="flex items-center gap-3.5">
                    <div className="relative w-20 h-20 rounded-[10px] overflow-hidden shrink-0 craft-photo-frame bg-[#EFE8D8]">
                      <img
                        src={selectedDish.photo}
                        alt={selectedDish.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex-1 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="dish-price-input"
                          className="block text-xs font-serif-sc font-bold text-[#5C5145]"
                        >
                          单价（元）
                        </label>
                        {selectedDishTrend && selectedDishTrend.todayTotal > 0 && (
                          <span className="text-[10px] font-mono-num tabular-nums text-[#8E6D3B]">
                            今日售 {selectedDishTrend.todayTotal} 份
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label="减 2 元"
                          onClick={() =>
                            setEditPrice((prev) => String(Math.max(1, (Number(prev) || 0) - 2)))
                          }
                          className="craft-press h-9 px-2.5 text-xs font-mono-num tabular-nums font-bold bg-[#EFE8D8] hover:bg-[#E5DCCB] border border-[#DFD3BD] rounded-[9px] text-[#4C3F31] transition"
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
                          className="w-full h-9 px-2.5 font-mono-num tabular-nums font-bold text-base sm:text-sm bg-[#FCFBF8] border border-[#DFD3BD] rounded-[9px] text-center text-[#1A1715] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                        />
                        <button
                          type="button"
                          aria-label="加 2 元"
                          onClick={() =>
                            setEditPrice((prev) => String((Number(prev) || 0) + 2))
                          }
                          className="craft-press h-9 px-2.5 text-xs font-mono-num tabular-nums font-bold bg-[#EFE8D8] hover:bg-[#E5DCCB] border border-[#DFD3BD] rounded-[9px] text-[#4C3F31] transition"
                        >
                          +2
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="dish-spicy-select"
                        className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5"
                      >
                        辣度
                      </label>
                      <select
                        id="dish-spicy-select"
                        value={editSpicy}
                        onChange={(e) => setEditSpicy(e.target.value as AdminDish['spicyLevel'])}
                        className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[9px] text-[#1A1715] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                      >
                        <option value="清鲜不辣">清鲜不辣</option>
                        <option value="微辛提鲜">微辛提鲜</option>
                        <option value="盐帮鲜辣">盐帮鲜辣</option>
                        <option value="自贡烈焰">自贡烈焰</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 self-end h-[34px] px-3 rounded-[9px] bg-[#FAF6EE] border border-[#E5DCCB] text-xs font-serif-sc font-semibold text-[#5C5145] cursor-pointer hover:border-[#B68B4C]/60 transition">
                      <input
                        type="checkbox"
                        checked={editPriceVerified}
                        onChange={(e) => setEditPriceVerified(e.target.checked)}
                        className="accent-[var(--brand-primary)] w-3.5 h-3.5"
                      />
                      价格已核实
                    </label>
                  </div>

                  <div>
                    <label
                      htmlFor="dish-foh-script"
                      className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5"
                    >
                      说菜词
                    </label>
                    <textarea
                      id="dish-foh-script"
                      rows={2}
                      value={editFohScript}
                      onChange={(e) => setEditFohScript(e.target.value)}
                      className="w-full px-3 py-2 text-base sm:text-xs font-serif-sc leading-relaxed bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="dish-desc"
                      className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5"
                    >
                      菜品简介
                    </label>
                    <textarea
                      id="dish-desc"
                      rows={2}
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      className="w-full px-3 py-2 text-base sm:text-xs leading-relaxed bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                    />
                  </div>

                  {editError && (
                    <p
                      role="alert"
                      className="px-3 py-2 rounded-[8px] bg-[#FDF1F0] border border-[#B53226]/30 text-xs text-[var(--status-danger)] font-medium"
                    >
                      {editError}
                    </p>
                  )}
                  {saveMessage && (
                    <p
                      role="status"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#E7F3EC] border border-[#2E7D5B]/30 text-xs text-[#1E5B41] font-serif-sc font-bold"
                    >
                      <Check className="w-3.5 h-3.5" strokeWidth={2.2} />
                      {saveMessage}
                    </p>
                  )}

                  <div className="pt-2 border-t border-[#E8DFCE] flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono-num tabular-nums text-[#8E8173]">
                      更新于 {formatDishUpdatedAt(selectedDish.updatedAt)}
                    </span>
                    <button
                      type="submit"
                      disabled={saving}
                      className="craft-press px-5 py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion disabled:opacity-60"
                    >
                      {saving ? '保存中...' : '保存修改'}
                    </button>
                  </div>
                </form>
              )}
            </>
          ) : (
            <div className="p-10 text-center text-sm font-serif-sc text-[#8E8173]">
              选择菜品编辑
            </div>
          )}
        </aside>
      </div>

      {/* Add Dish Modal */}
      {showAddModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-dish-title"
          className="yb-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-[#14100E]/60 backdrop-blur-[4px] p-4"
        >
          <div className="yb-modal-enter w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden bg-[#FAF6EE] border border-[#D4C5AE] rounded-[20px] shadow-[0_28px_70px_-16px_rgba(12,9,7,0.58)]">
            <div className="yb-card-lacquer rounded-none border-0 border-b border-[#E2C285]/25 px-6 py-4 flex items-center justify-between shrink-0">
              <div>
                <div className="text-[10px] font-serif-sc tracking-[0.14em] text-[#D7B477]">
                  时令食单建档
                </div>
                <h2 id="add-dish-title" className="font-serif-sc text-lg font-bold text-[#FAF7F2]">
                  新增菜品
                </h2>
              </div>
              <button
                type="button"
                aria-label="关闭新增菜品弹窗"
                onClick={() => setShowAddModal(false)}
                className="craft-press w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 border border-[#E2C285]/25 flex items-center justify-center text-[#E2C285] transition"
              >
                <X className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <form
              onSubmit={handleCreateSubmit}
              className="p-6 overflow-y-auto overscroll-contain space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-dish-store" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                    门店
                  </label>
                  <select
                    id="new-dish-store"
                    value={newStoreId}
                    onChange={(e) => setNewStoreId(e.target.value as StoreId)}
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
                  <label htmlFor="new-dish-cat" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                    分类
                  </label>
                  <select
                    id="new-dish-cat"
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as DishCategory)}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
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
                  <label htmlFor="new-dish-name" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                    菜名 *
                  </label>
                  <input
                    id="new-dish-name"
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="如：嫩仔姜鲜椒兔肚"
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] placeholder:text-[#9A8E80] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                  />
                </div>
                <div>
                  <label htmlFor="new-dish-price" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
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
                    className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] placeholder:text-[#9A8E80] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label htmlFor="new-dish-spicy" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                    辣度
                  </label>
                  <select
                    id="new-dish-spicy"
                    value={newSpicy}
                    onChange={(e) => setNewSpicy(e.target.value as AdminDish['spicyLevel'])}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                  >
                    <option value="清鲜不辣">清鲜不辣</option>
                    <option value="微辛提鲜">微辛提鲜</option>
                    <option value="盐帮鲜辣">盐帮鲜辣</option>
                    <option value="自贡烈焰">自贡烈焰</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="new-dish-photo" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                    配图
                  </label>
                  <div className="flex items-center gap-2">
                    <img
                      src={newPhoto}
                      alt=""
                      className="w-9 h-9 rounded-[8px] object-cover craft-photo-frame bg-[#EFE8D8] shrink-0"
                    />
                    <select
                      id="new-dish-photo"
                      value={newPhoto}
                      onChange={(e) => setNewPhoto(e.target.value)}
                      className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                    >
                      {PHOTO_PRESETS.map((p) => (
                        <option key={p.path} value={p.path}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="new-dish-foh" className="block text-xs font-serif-sc font-bold text-[#5C5145] mb-1.5">
                  说菜词
                </label>
                <input
                  id="new-dish-foh"
                  type="text"
                  value={newFohScript}
                  onChange={(e) => setNewFohScript(e.target.value)}
                  placeholder="一句话介绍卖点"
                  className="w-full px-3 py-2 text-base sm:text-xs bg-[#FCFBF8] border border-[#DFD3BD] rounded-[10px] text-[#1A1715] placeholder:text-[#9A8E80] focus:outline-none focus:border-[#B68B4C] focus:ring-2 focus:ring-[#B68B4C]/20 transition"
                />
              </div>

              {addError && (
                <p
                  role="alert"
                  className="px-3 py-2 rounded-[8px] bg-[#FDF1F0] border border-[#B53226]/30 text-xs text-[var(--status-danger)] font-medium"
                >
                  {addError}
                </p>
              )}

              <div className="flex justify-end gap-2.5 pt-3 border-t border-[#E8DFCE]">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="craft-press px-4 py-2 text-xs font-serif-sc font-semibold text-[#6E6050] bg-[#FCFBF8] border border-[#DFD3BD] hover:border-[#B68B4C] rounded-full transition"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={adding}
                  className="craft-press px-5 py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion disabled:opacity-60"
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
