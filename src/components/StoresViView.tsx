import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { VI_PRESETS } from '../lib/adminLogic';
import type { BrandThemeSpec, StoreId, StoreProfile } from '../types/admin';

interface StoresViViewProps {
  stores: StoreProfile[];
  themeSpec: BrandThemeSpec;
  onUpdateStore: (id: StoreId, patch: Partial<StoreProfile>) => Promise<void>;
  onUpdateTheme: (seedColor: string, seedColorName: string) => Promise<void>;
  onExportYanhu: () => Promise<void>;
}

export const StoresViView: React.FC<StoresViViewProps> = React.memo(({
  stores,
  themeSpec,
  onUpdateStore,
  onUpdateTheme,
  onExportYanhu,
}) => {
  const [customHex, setCustomHex] = useState(themeSpec.seedColor);
  const [customName, setCustomName] = useState(themeSpec.seedColorName);
  const [themeError, setThemeError] = useState('');
  const [themeStatus, setThemeStatus] = useState('');
  const [editingStoreId, setEditingStoreId] = useState<StoreId | null>(null);
  const [hoursDraft, setHoursDraft] = useState('');
  const [welcomeDraft, setWelcomeDraft] = useState('');
  const [perCapitaDraft, setPerCapitaDraft] = useState('');
  const [exportMsg, setExportMsg] = useState('');

  const handleApplyTheme = async (hex: string, name: string) => {
    setThemeError('');
    setThemeStatus('');
    try {
      await onUpdateTheme(hex, name);
      setCustomHex(hex);
      setCustomName(name);
      setThemeStatus(`全站品牌主色已切换为「${name} ${hex.toUpperCase()}」`);
    } catch (err) {
      setThemeError(err instanceof Error ? err.message : '切换品牌色失败');
    }
  };

  const handleStartEditStore = (store: StoreProfile) => {
    setEditingStoreId(store.id);
    setHoursDraft(store.hours);
    setWelcomeDraft(store.welcome);
    setPerCapitaDraft(String(store.perCapita));
  };

  const handleSaveStore = async (storeId: StoreId) => {
    await onUpdateStore(storeId, {
      hours: hoursDraft,
      welcome: welcomeDraft,
      perCapita: Number(perCapitaDraft) || undefined,
    });
    setEditingStoreId(null);
  };

  const handleExportClick = async () => {
    setExportMsg('');
    await onExportYanhu();
    setExportMsg('已导出五店品牌资产、菜品价目与分镜数据包（兼容盐火视频剪辑助手）');
  };

  return (
    <div className="space-y-5">
      <div className="relative overflow-hidden rounded-t-[6px] bg-[#FAF6EE] border border-[#E5DCCB] px-5 py-4 flex items-center justify-between gap-3">
        <img
          src="/assets/cloud-arch-left.png"
          alt=""
          decoding="async"
          className="pointer-events-none select-none absolute -left-4 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <img
          src="/assets/cloud-arch-right.png"
          alt=""
          decoding="async"
          className="pointer-events-none select-none absolute -right-4 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <h1 className="font-serif-sc text-xl sm:text-2xl font-bold tracking-[0.06em] text-[#1A1715] relative z-10">
          门店与品牌色
        </h1>

        <button
          type="button"
          onClick={handleExportClick}
          className="craft-press relative z-10 inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" strokeWidth={2} />
          导出数据包
        </button>
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-30 pointer-events-none" />
      </div>

      {exportMsg && (
        <p role="status" className="text-xs font-medium text-[var(--status-success)]">
          {exportMsg}
        </p>
      )}

      {/* Brand VI Seed Color Engine per design.md §2.1 */}
      <section className="bg-[var(--surface-lowest)] border border-[var(--outline-variant)] rounded-[var(--radius-card)] divide-y divide-[var(--outline-variant)]">
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-serif-sc text-base font-bold text-[var(--on-surface-strong)]">
            品牌主题色
          </h2>
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono-num text-[var(--on-surface-variant)]">
            <span>{themeSpec.seedColorName} ({themeSpec.seedColor})</span>
            <span>对比度 {themeSpec.contrastOnSurface}:1</span>
          </div>
        </div>

        <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {VI_PRESETS.map((preset) => {
              const active = themeSpec.seedColor.toUpperCase() === preset.hex.toUpperCase();
              return (
                <button
                  key={preset.hex}
                  type="button"
                  onClick={() => handleApplyTheme(preset.hex, preset.name)}
                  className={`craft-press p-3.5 text-left rounded-[var(--radius-card)] border flex items-start gap-3.5 ${
                    active
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)]/50'
                      : 'border-[var(--outline-variant)] bg-[var(--surface)]/50 hover:border-[var(--outline-strong)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="w-10 h-10 rounded-[4px] shrink-0 craft-photo-frame"
                    style={{ backgroundColor: preset.hex }}
                  />
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2">
                      <span className="text-sm font-semibold text-[var(--on-surface-strong)]">
                        {preset.name}
                      </span>
                      <span className="font-mono-num text-xs text-[var(--on-surface-muted)]">
                        {preset.hex}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[var(--on-surface-variant)] leading-relaxed">
                      {preset.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleApplyTheme(customHex, customName);
            }}
            className="lg:col-span-4 space-y-3"
          >
            <div className="text-xs font-medium text-[var(--on-surface-strong)]">
              自定义企业 VI 色值
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="vi-hex" className="block text-xs text-[var(--on-surface-muted)] mb-1">
                  Hex 种子色
                </label>
                <input
                  id="vi-hex"
                  type="text"
                  value={customHex}
                  onChange={(e) => setCustomHex(e.target.value)}
                  placeholder="#6D2D17"
                  className="w-full px-3 py-2 font-mono-num text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                />
              </div>
              <div>
                <label htmlFor="vi-name" className="block text-xs text-[var(--on-surface-muted)] mb-1">
                  色名标注
                </label>
                <input
                  id="vi-name"
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  className="w-full px-3 py-2 text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                />
              </div>
            </div>
            <button
              type="submit"
              className="craft-press w-full py-2 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion"
            >
              应用品牌色
            </button>
            {themeError && (
              <p role="alert" className="text-xs text-[var(--status-danger)]">
                {themeError}
              </p>
            )}
            {themeStatus && (
              <p role="status" className="text-xs text-[var(--status-success)]">
                {themeStatus}
              </p>
            )}
          </form>
        </div>
      </section>

      {/* 5 Direct Stores Configuration Grid */}
      <section className="space-y-4">
        <h2 className="font-serif-sc text-lg font-bold text-[var(--on-surface-strong)]">
          直营门店
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {stores.map((store) => {
            const isEditing = editingStoreId === store.id;
            return (
              <article
                key={store.id}
                className="bg-[var(--surface-lowest)] border border-[var(--outline-variant)] rounded-[var(--radius-card)] overflow-hidden flex flex-col"
              >
                {/* Clean real store hero photo with zero overlay text */}
                <div className="aspect-[16/9] w-full overflow-hidden craft-photo-frame bg-[var(--surface-low)]">
                  <img
                    src={store.heroImage}
                    alt={store.name}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-serif-sc text-lg font-bold text-[var(--on-surface-strong)]">
                        {store.name}
                      </h3>
                      <span className="font-mono-num text-xs text-[var(--brand-primary)] font-semibold">
                        人均 ¥{store.perCapita}
                      </span>
                    </div>
                    <div className="text-xs text-[var(--on-surface-muted)]">
                      {store.city} · 印章「{store.seal}」 · 包厢 {store.privateRooms} 间
                    </div>

                    {isEditing ? (
                      <div className="pt-2 space-y-2.5">
                        <div>
                          <label className="block text-[11px] text-[var(--on-surface-muted)] mb-1">
                            营业时间
                          </label>
                          <input
                            type="text"
                            value={hoursDraft}
                            onChange={(e) => setHoursDraft(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[var(--on-surface-muted)] mb-1">
                            开席迎宾礼遇
                          </label>
                          <input
                            type="text"
                            value={welcomeDraft}
                            onChange={(e) => setWelcomeDraft(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[var(--on-surface-muted)] mb-1">
                            人均参考（元）
                          </label>
                          <input
                            type="number"
                            value={perCapitaDraft}
                            onChange={(e) => setPerCapitaDraft(e.target.value)}
                            className="w-full px-2.5 py-1.5 font-mono-num text-base sm:text-xs bg-[var(--surface)] border border-[var(--outline-variant)] rounded-[var(--radius-control)]"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="pt-1 space-y-1 text-xs text-[var(--on-surface-variant)]">
                        <div>营业：{store.hours}</div>
                        <div>地址：{store.address}</div>
                        <div className="text-[var(--on-surface-muted)]">迎宾：{store.welcome}</div>
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-[var(--outline-variant)] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onUpdateStore(store.id, { dineInOpen: !store.dineInOpen })}
                        className={`craft-press px-2.5 py-1 text-xs border rounded-[var(--radius-control)] whitespace-nowrap ${
                          store.dineInOpen
                            ? 'border-[var(--status-success)] text-[var(--status-success)] bg-[var(--status-success-bg)]'
                            : 'border-[var(--outline-variant)] text-[var(--on-surface-muted)]'
                        }`}
                      >
                        {store.dineInOpen ? '堂食营业中' : '堂食已暂停'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateStore(store.id, { pickupOpen: !store.pickupOpen })}
                        className={`craft-press px-2.5 py-1 text-xs border rounded-[var(--radius-control)] whitespace-nowrap ${
                          store.pickupOpen
                            ? 'border-[var(--status-success)] text-[var(--status-success)] bg-[var(--status-success-bg)]'
                            : 'border-[var(--outline-variant)] text-[var(--on-surface-muted)]'
                        }`}
                      >
                        {store.pickupOpen ? '自提开启' : '自提暂停'}
                      </button>
                    </div>

                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingStoreId(null)}
                          className="px-2.5 py-1 text-xs text-[var(--on-surface-variant)]"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveStore(store.id)}
                          className="craft-press px-3 py-1 text-xs font-medium text-[#FFFDF8] bg-[var(--brand-primary)] rounded-[var(--radius-control)]"
                        >
                          保存
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleStartEditStore(store)}
                        className="craft-press text-xs font-medium text-[var(--brand-primary)] hover:underline whitespace-nowrap"
                      >
                        编辑门店信息
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
});
