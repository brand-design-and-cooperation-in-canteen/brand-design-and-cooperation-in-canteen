import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Command,
  Plus,
  Search,
  Store,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type { AdminDish, StoreHeatmapRow, StoreId, StoreProfile } from '../types/admin';

export type PaletteNavTab = 'overview' | 'orders' | 'dishes' | 'members' | 'content' | 'stores';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  activeTab: PaletteNavTab;
  onSelectTab: (tab: PaletteNavTab) => void;
  storeFilter: StoreId | 'all';
  stores: StoreProfile[];
  heatmapRows: StoreHeatmapRow[];
  dishes: AdminDish[];
  overdueCount: number;
  overloadedCount: number;
  onSelectStore: (storeId: StoreId | 'all') => void;
  onToggleDishSoldOut: (dish: AdminDish) => void;
  onOpenNewOrder: () => void;
  onBatchUrge: () => void;
  onOpenEmergency: () => void;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  badge?: string;
  badgeTone?: 'gold' | 'vermilion' | 'jade' | 'muted';
  keywords: string;
  run: () => void;
}

const TAB_ITEMS: Array<{ id: PaletteNavTab; label: string; keyHint: string }> = [
  { id: 'overview', label: '总览概览', keyHint: '1' },
  { id: 'orders', label: '订单队列 (KDS)', keyHint: '2' },
  { id: 'dishes', label: '菜品管理', keyHint: '3' },
  { id: 'members', label: '会员储值', keyHint: '4' },
  { id: 'content', label: '内容协同', keyHint: '5' },
  { id: 'stores', label: '门店与 VI', keyHint: '6' },
];

export const CommandPalette: React.FC<CommandPaletteProps> = React.memo(({
  open,
  onClose,
  activeTab,
  onSelectTab,
  storeFilter,
  stores,
  heatmapRows,
  dishes,
  overdueCount,
  overloadedCount,
  onSelectStore,
  onToggleDishSoldOut,
  onOpenNewOrder,
  onBatchUrge,
  onOpenEmergency,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const heatmapByStore = useMemo(() => {
    const map = new Map<StoreId, StoreHeatmapRow>();
    for (const r of heatmapRows) map.set(r.storeId, r);
    return map;
  }, [heatmapRows]);

  const items = useMemo<PaletteItem[]>(() => {
    const raw = query.trim();
    const lower = raw.toLowerCase();
    const is86Mode = lower.startsWith('86 ') || lower === '86';
    const dishQuery = is86Mode ? lower.slice(2).trim() : lower;

    const list: PaletteItem[] = [];

    if (!is86Mode) {
      list.push(
        {
          id: 'action-new-order',
          group: '高频操作',
          label: '新建手工订单 / 补录',
          hint: 'N',
          keywords: 'new order 补录 新建 订单 手工',
          run: () => {
            onClose();
            onOpenNewOrder();
          },
        },
        {
          id: 'action-batch-urge',
          group: '高频操作',
          label: '批量催单（全部在炒/超时）',
          hint: 'U',
          badge: overdueCount > 0 ? `${overdueCount} 超时` : undefined,
          badgeTone: overdueCount > 0 ? 'vermilion' : 'muted',
          keywords: 'urge 催单 批量 超时',
          run: () => {
            onClose();
            onBatchUrge();
          },
        },
        {
          id: 'action-emergency',
          group: '高频操作',
          label: '打开紧急调配中心',
          hint: 'Alt+E',
          badge: overloadedCount > 0 ? `${overloadedCount} 店超负荷` : '正常',
          badgeTone: overloadedCount > 0 ? 'vermilion' : 'jade',
          keywords: 'emergency 紧急 调配 超负荷 预警',
          run: () => {
            onClose();
            onOpenEmergency();
          },
        },
      );

      for (const tab of TAB_ITEMS) {
        list.push({
          id: `tab-${tab.id}`,
          group: '视图切换',
          label: tab.label,
          hint: tab.keyHint,
          badge: activeTab === tab.id ? '当前' : undefined,
          badgeTone: 'gold',
          keywords: `${tab.label} ${tab.id} ${tab.keyHint}`,
          run: () => {
            onSelectTab(tab.id);
            onClose();
          },
        });
      }

      list.push({
        id: 'store-all',
        group: '门店切换',
        label: '全部门店（五店总览）',
        hint: 'Alt+0',
        badge: storeFilter === 'all' ? '当前' : undefined,
        badgeTone: 'gold',
        keywords: 'all 全部 门店 五店',
        run: () => {
          onSelectStore('all');
          onClose();
        },
      });

      stores.forEach((store, idx) => {
        const hm = heatmapByStore.get(store.id);
        list.push({
          id: `store-${store.id}`,
          group: '门店切换',
          label: `${store.shortName} · ${store.name}`,
          hint: `Alt+${idx + 1}`,
          badge: hm ? `${hm.loadPct}% · ${hm.activeCount}单` : undefined,
          badgeTone: hm && hm.busyLevel === 'overload' ? 'vermilion' : storeFilter === store.id ? 'gold' : 'muted',
          keywords: `${store.shortName} ${store.name} ${store.city} ${store.id}`,
          run: () => {
            onSelectStore(store.id);
            onClose();
          },
        });
      });
    }

    const matchingDishes = dishes
      .filter((d) => {
        if (!dishQuery) return is86Mode;
        return d.name.toLowerCase().includes(dishQuery) || d.id.toLowerCase().includes(dishQuery);
      })
      .slice(0, is86Mode ? 12 : 6);

    for (const dish of matchingDishes) {
      list.push({
        id: `dish-86-${dish.id}`,
        group: '86 快速估清 / 恢复',
        label: `${dish.available ? '估清 (86)' : '恢复在售'} · ${dish.name}`,
        badge: dish.available ? '在售' : '已估清',
        badgeTone: dish.available ? 'jade' : 'vermilion',
        keywords: `86 估清 恢复 ${dish.name} ${dish.id}`,
        run: () => {
          onToggleDishSoldOut(dish);
          onClose();
        },
      });
    }

    if (!lower || is86Mode) return list;
    return list.filter(
      (item) =>
        item.label.toLowerCase().includes(lower) ||
        item.keywords.toLowerCase().includes(lower) ||
        item.group.toLowerCase().includes(lower),
    );
  }, [
    query,
    activeTab,
    storeFilter,
    stores,
    heatmapByStore,
    dishes,
    overdueCount,
    overloadedCount,
    onClose,
    onSelectTab,
    onSelectStore,
    onToggleDishSoldOut,
    onOpenNewOrder,
    onBatchUrge,
    onOpenEmergency,
  ]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => (items.length > 0 ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) => (items.length > 0 ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[selectedIdx]) {
      e.preventDefault();
      items[selectedIdx].run();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
      data-testid="command-palette"
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4"
      style={{ backgroundColor: 'rgba(18, 14, 11, 0.58)' }}
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        className="w-full max-w-xl rounded-[16px] bg-xuan-paper border border-gold/45 shadow-[0_24px_60px_-16px_rgba(16,12,9,0.55)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 bg-lacquer text-on-lacquer border-b border-gold/30">
          <Search className="w-4 h-4 text-gold-soft shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入命令、门店、或「86 菜名」快速估清..."
            className="w-full bg-transparent text-sm text-on-lacquer placeholder:text-on-lacquer-faint focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭命令面板"
            className="p-1 rounded-full text-on-lacquer-muted hover:text-on-lacquer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[56vh] overflow-y-auto divide-y divide-xuan-sand p-2">
          {items.length === 0 ? (
            <div className="py-10 text-center text-xs text-ink-muted">
              未找到匹配命令，试试输入「86 菜名」或门店名
            </div>
          ) : (
            items.map((item, idx) => {
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={item.run}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-[10px] text-left transition-colors ${
                    active ? 'bg-lacquer text-on-lacquer' : 'text-ink hover:bg-xuan-warm'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.group === '高频操作' ? (
                      item.id.includes('new') ? (
                        <Plus className="w-3.5 h-3.5 text-vermilion shrink-0" />
                      ) : item.id.includes('urge') ? (
                        <BellRing className="w-3.5 h-3.5 text-gold shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-vermilion shrink-0" />
                      )
                    ) : item.group === '门店切换' ? (
                      <Store className="w-3.5 h-3.5 text-gold shrink-0" />
                    ) : item.group.startsWith('86') ? (
                      <UtensilsCrossed className="w-3.5 h-3.5 text-vermilion shrink-0" />
                    ) : (
                      <Command className="w-3.5 h-3.5 text-gold shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-serif-sc font-bold truncate">{item.label}</div>
                      <div className={`text-[10px] ${active ? 'text-on-lacquer-faint' : 'text-ink-faint'}`}>
                        {item.group}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.badge && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono-num ${
                          item.badgeTone === 'vermilion'
                            ? 'bg-vermilion text-on-lacquer'
                            : item.badgeTone === 'jade'
                              ? 'bg-jade-soft text-jade-deep'
                              : item.badgeTone === 'gold'
                                ? 'bg-gold/20 text-gold-deep'
                                : 'bg-xuan-sand text-ink-muted'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                    {item.hint && (
                      <kbd
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono-num border ${
                          active
                            ? 'border-gold-soft/40 text-gold-soft'
                            : 'border-xuan-hairline text-ink-muted bg-xuan'
                        }`}
                      >
                        {item.hint}
                      </kbd>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 bg-xuan-warm border-t border-xuan-border flex items-center justify-between text-[10px] text-ink-muted">
          <span>↑↓ 选择 · Enter 执行 · Esc 关闭</span>
          <span className="font-mono-num">Cmd/Ctrl+K</span>
        </div>
      </div>
    </div>
  );
});
