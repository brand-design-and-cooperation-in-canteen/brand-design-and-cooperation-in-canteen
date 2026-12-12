import React, { useEffect, useMemo, useState } from 'react';
import { Check, Image as ImageIcon, Search, X } from 'lucide-react';
import {
  MEDIA_CATEGORY_META,
  OFFICIAL_MEDIA_CATALOG,
  type MediaAssetCategory,
  type MediaAssetItem,
} from '../data/mediaCatalog';
import { resolveAssetUrl } from '../lib/assetUrl';

interface MediaGalleryPickerModalProps {
  currentUrl: string;
  onSelect: (asset: MediaAssetItem) => void;
  onClose: () => void;
}

const FILTER_TABS: { key: 'all' | MediaAssetCategory; label: string }[] = [
  { key: 'all', label: `全部 (${OFFICIAL_MEDIA_CATALOG.length})` },
  {
    key: 'dish_studio',
    label: `${MEDIA_CATEGORY_META.dish_studio.label} (${OFFICIAL_MEDIA_CATALOG.filter((a) => a.category === 'dish_studio').length})`,
  },
  {
    key: 'dish_card',
    label: `${MEDIA_CATEGORY_META.dish_card.label} (${OFFICIAL_MEDIA_CATALOG.filter((a) => a.category === 'dish_card').length})`,
  },
  {
    key: 'promo',
    label: `${MEDIA_CATEGORY_META.promo.label} (${OFFICIAL_MEDIA_CATALOG.filter((a) => a.category === 'promo').length})`,
  },
];

export const MediaGalleryPickerModal: React.FC<MediaGalleryPickerModalProps> = ({
  currentUrl,
  onSelect,
  onClose,
}) => {
  const [category, setCategory] = useState<'all' | MediaAssetCategory>('dish_studio');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(24);

  useEffect(() => {
    setVisibleCount(24);
  }, [category, query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return OFFICIAL_MEDIA_CATALOG.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.zhName.toLowerCase().includes(q) ||
        item.slug.toLowerCase().includes(q) ||
        item.notes.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="media-gallery-title"
      className="yb-backdrop-enter fixed inset-0 z-[60] flex items-center justify-center bg-[#14100E]/65 backdrop-blur-[4px] p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="yb-modal-enter w-full max-w-4xl max-h-[88dvh] flex flex-col overflow-hidden bg-xuan-warm border border-xuan-hairline rounded-[20px] shadow-[0_28px_70px_-16px_rgba(12,9,7,0.62)]">
        {/* Lacquer Header */}
        <div className="yb-card-lacquer rounded-none border-0 border-b border-gold-soft/25 px-6 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-[10px] bg-gold/10 border border-gold-soft/25 flex items-center justify-center text-gold-soft shrink-0">
              <ImageIcon className="w-4 h-4" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <div className="text-[10px] font-serif-sc tracking-[0.14em] text-gold-light">
                何世榴官方 WebP 视觉素材库 · 已去重压缩（83 张）
              </div>
              <h2 id="media-gallery-title" className="font-serif-sc text-base font-bold text-on-lacquer truncate">
                选择菜品与品牌配图
              </h2>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭素材图库"
            onClick={onClose}
            className="craft-press w-8 h-8 rounded-full bg-white/10 hover:bg-white/25 border border-gold-soft/25 flex items-center justify-center text-gold-soft transition shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Filter & Search Bar */}
        <div className="px-5 py-3 bg-xuan-paper/80 border-b border-xuan-border flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTER_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setCategory(tab.key)}
                className={`px-3 py-1 rounded-full text-xs font-serif-sc font-semibold transition ${
                  category === tab.key
                    ? 'bg-lacquer text-on-lacquer shadow-xs'
                    : 'bg-xuan-sand text-ink-variant hover:text-lacquer border border-xuan-hairline/80'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-56">
            <Search
              className="w-3.5 h-3.5 text-ink-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.8}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜菜名、虾、牛肉、鱼..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-xuan-warm border border-xuan-hairline rounded-full text-lacquer placeholder:text-ink-ghost focus:outline-none focus:border-gold focus:ring-2 focus:ring-gold/25"
            />
          </div>
        </div>

        {/* Gallery Grid */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-5">
          {filtered.length === 0 ? (
            <div className="py-16 text-center text-sm font-serif-sc text-ink-faint">
              未找到匹配的官方素材，请换个关键词试试
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
              {filtered.slice(0, visibleCount).map((item) => {
                const selected = item.url === currentUrl || resolveAssetUrl(item.url) === currentUrl;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelect(item)}
                    className={`group text-left rounded-[12px] overflow-hidden border transition-transform duration-150 bg-xuan-paper ${
                      selected
                        ? 'border-[var(--brand-primary)] ring-2 ring-[var(--brand-primary)]/25 shadow-md'
                        : 'border-xuan-border hover:border-gold hover:shadow-sm'
                    }`}
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-lacquer/80">
                      <img
                        src={resolveAssetUrl(item.url)}
                        alt={item.zhName}
                        loading="lazy"
                        decoding="async"
                        width={item.width}
                        height={item.height}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      {selected && (
                        <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-[var(--brand-primary)] text-on-lacquer flex items-center justify-center shadow">
                          <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                        </span>
                      )}
                      <span className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono-num tabular-nums bg-lacquer/80 text-gold-soft">
                        {(item.bytes / 1024).toFixed(0)} KB
                      </span>
                    </div>
                    <div className="px-2.5 py-2">
                      <div className="font-serif-sc text-xs font-bold text-lacquer truncate">
                        {item.zhName}
                      </div>
                      <div className="mt-0.5 text-[10px] text-ink-muted truncate">
                        {MEDIA_CATEGORY_META[item.category].label} · {item.width}×{item.height}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            {filtered.length > visibleCount && (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((n) => n + 24)}
                  className="craft-press px-5 py-2 rounded-full text-xs font-serif-sc font-bold bg-xuan-paper border border-xuan-hairline text-ink-variant hover:text-ink hover:border-gold"
                >
                  加载更多素材（已展示 {visibleCount}/{filtered.length}）
                </button>
              </div>
            )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
