import React, { useMemo, useState } from 'react';
import {
  Building2,
  Check,
  Clock,
  Download,
  Flame,
  MapPin,
  Palette,
  ShieldCheck,
  Sparkles,
  Store,
} from 'lucide-react';
import { VI_PRESETS } from '../lib/adminLogic';
import type { BrandThemeSpec, StoreId, StoreProfile } from '../types/admin';

interface StoresViViewProps {
  stores: StoreProfile[];
  themeSpec: BrandThemeSpec;
  onUpdateStore: (id: StoreId, patch: Partial<StoreProfile>) => Promise<void>;
  onUpdateTheme: (seedColor: string, seedColorName: string) => Promise<void>;
  onExportYanhu: () => Promise<void>;
}

function getWcagGrade(ratio: number): { label: string; pass: boolean } {
  if (ratio >= 7) return { label: 'WCAG AAA', pass: true };
  if (ratio >= 4.5) return { label: 'WCAG AA', pass: true };
  return { label: '大字合规', pass: false };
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

  const storeStats = useMemo(() => {
    const dineInOpenCount = stores.filter((s) => s.dineInOpen).length;
    const totalRooms = stores.reduce((sum, s) => sum + s.privateRooms, 0);
    const totalCapacity = stores.reduce((sum, s) => sum + s.kitchenCapacity, 0);
    return { dineInOpenCount, totalRooms, totalCapacity };
  }, [stores]);

  const surfaceGrade = getWcagGrade(themeSpec.contrastOnSurface);
  const primaryGrade = getWcagGrade(themeSpec.contrastOnPrimary);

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

  const derivedTokens = [
    {
      label: '品牌主色',
      varName: '--brand-primary',
      hex: themeSpec.seedColor.toUpperCase(),
      swatch: themeSpec.seedColor,
    },
    {
      label: '交互悬停',
      varName: '--brand-primary-hover',
      hex: themeSpec.primaryHover.toUpperCase(),
      swatch: themeSpec.primaryHover,
    },
    {
      label: '浅宣辅底',
      varName: '--brand-primary-soft',
      hex: themeSpec.primarySoft.toUpperCase(),
      swatch: themeSpec.primarySoft,
    },
    {
      label: '乌漆压舱',
      varName: '--surface-lacquer',
      hex: '#1A1715',
      swatch: '#1A1715',
    },
    {
      label: '盐商鎏金',
      varName: '--brand-gold',
      hex: '#B68B4C',
      swatch: '#B68B4C',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Unified Editorial Header */}
      <div className="yb-card-elevated yb-paper-sheen relative overflow-hidden px-5 py-4 flex items-center justify-between gap-3">
        <img
          src="/assets/cloud-arch-left.png"
          alt=""
          decoding="async"
          className="pointer-events-none select-none absolute -left-3 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <img
          src="/assets/cloud-arch-right.png"
          alt=""
          decoding="async"
          className="pointer-events-none select-none absolute -right-3 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <div className="relative z-10 flex flex-wrap items-center gap-3">
          <h1 className="font-serif-sc text-xl sm:text-2xl font-bold tracking-[0.06em] text-[#1A1715]">
            门店与品牌色
          </h1>
          <span className="yb-seal-gold text-[11px]">
            <Building2 className="w-3 h-3" strokeWidth={1.85} />
            五店空间 · VI 令牌系统
          </span>
        </div>

        <button
          type="button"
          onClick={handleExportClick}
          className="craft-press relative z-10 inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" strokeWidth={2} />
          导出数据包
        </button>
        <div className="wave-strip absolute bottom-0 left-0 right-0 h-2 opacity-35 pointer-events-none" />
      </div>

      {exportMsg && (
        <p
          role="status"
          className="px-4 py-2.5 rounded-[10px] bg-[#E7F3EC] border border-[#2E7D5B]/30 text-xs font-medium text-[#1E5B41]"
        >
          {exportMsg}
        </p>
      )}

      {/* Executive-Grade WCAG Color & Brand VI Token Showcase Panel */}
      <section className="yb-card-elevated overflow-hidden">
        {/* Obsidian-Lacquer Telemetry Bar */}
        <div className="yb-card-lacquer rounded-none border-0 border-b border-[#B68B4C]/35 px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-[8px] shrink-0 ring-1 ring-[#E2C285]/50 shadow-sm"
              style={{ backgroundColor: themeSpec.seedColor }}
            />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-serif-sc text-base font-bold tracking-[0.04em] text-[#FAF7F2]">
                  品牌主题色
                </h2>
                <span className="font-mono-num tabular-nums text-[11px] px-2 py-0.5 rounded-full bg-[#E2C285]/14 border border-[#E2C285]/35 text-[#E2C285]">
                  {themeSpec.seedColorName} · {themeSpec.seedColor.toUpperCase()}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-[#B5A999]">
                乌漆压舱 · 朱砂点睛（≤10% 规则）· 实时衍生全站视觉令牌
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-num tabular-nums">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-[#E2C285]/28 text-[#EAE0D0]">
              <ShieldCheck
                className={`w-3.5 h-3.5 ${surfaceGrade.pass ? 'text-[#6EE7B7]' : 'text-[#E2C285]'}`}
                strokeWidth={1.85}
              />
              <span>宣纸对比度 {themeSpec.contrastOnSurface}:1</span>
              <span className="text-[#E2C285] font-semibold">{surfaceGrade.label}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-[#E2C285]/28 text-[#EAE0D0]">
              <span>白字对比度 {themeSpec.contrastOnPrimary}:1</span>
              <span className="text-[#E2C285] font-semibold">{primaryGrade.label}</span>
            </span>
          </div>
        </div>

        <div className="p-5 space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Curated VI Swatch Cards */}
            <div className="lg:col-span-8 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {VI_PRESETS.map((preset) => {
                  const active = themeSpec.seedColor.toUpperCase() === preset.hex.toUpperCase();
                  return (
                    <button
                      key={preset.hex}
                      type="button"
                      onClick={() => handleApplyTheme(preset.hex, preset.name)}
                      className={`craft-press yb-card-interactive p-3.5 text-left rounded-[12px] border flex items-start gap-3.5 ${
                        active
                          ? 'bg-gradient-to-br from-[#FAF3E6] to-[#FCFBF8] border-[#B68B4C] ring-1 ring-[#B68B4C]/30 shadow-sm'
                          : 'bg-[#FCFBF8] border-[#E5DCCB] hover:border-[#B68B4C]/70'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="relative w-11 h-11 rounded-[8px] shrink-0 craft-photo-frame flex items-center justify-center shadow-xs"
                        style={{ backgroundColor: preset.hex }}
                      >
                        {active && (
                          <Check className="w-4 h-4 text-[#FAF7F2] drop-shadow" strokeWidth={2.5} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-serif-sc text-sm font-bold text-[#1A1715]">
                            {preset.name}
                          </span>
                          <span className="font-mono-num tabular-nums text-[11px] text-[#786D61]">
                            {preset.hex}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#6E6050] leading-relaxed">
                          {preset.desc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Live Derived VI Token Strip */}
              <div className="yb-card-xuan p-3.5">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-serif-sc font-bold text-[#4C3F31]">
                    <Palette className="w-3.5 h-3.5 text-[#B68B4C]" strokeWidth={1.8} />
                    当前全站实时衍生色阶
                  </span>
                  <span className="font-mono-num tabular-nums text-[10px] text-[#8E8173]">
                    {themeSpec.brandName} · {themeSpec.companyName}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {derivedTokens.map((token) => (
                    <div
                      key={token.varName}
                      className="rounded-[8px] bg-[#F7F3EB] border border-[#E5DCCB] p-2 flex items-center gap-2 min-w-0"
                    >
                      <span
                        aria-hidden="true"
                        className="w-6 h-6 rounded-[5px] shrink-0 craft-photo-frame"
                        style={{ backgroundColor: token.swatch }}
                      />
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-[#1A1715] truncate">
                          {token.label}
                        </div>
                        <div className="font-mono-num tabular-nums text-[10px] text-[#786D61] truncate">
                          {token.hex}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Custom Enterprise VI Seed Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleApplyTheme(customHex, customName);
              }}
              className="lg:col-span-4 yb-card-xuan p-4 space-y-3.5"
            >
              <div className="flex items-center justify-between">
                <span className="font-serif-sc text-xs font-bold text-[#1A1715]">
                  自定义企业 VI 色值
                </span>
                <span
                  aria-hidden="true"
                  className="w-5 h-5 rounded-full craft-photo-frame"
                  style={{ backgroundColor: /^#[0-9a-fA-F]{6}$/.test(customHex) ? customHex : themeSpec.seedColor }}
                />
              </div>
              <div className="yb-gold-rule-left opacity-65" />

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="vi-hex" className="block text-xs text-[#6E6050] mb-1">
                    Hex 种子色
                  </label>
                  <input
                    id="vi-hex"
                    type="text"
                    value={customHex}
                    onChange={(e) => setCustomHex(e.target.value)}
                    placeholder="#6D2D17"
                    className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-xs bg-[#F7F3EB] border border-[#DFD3BD] focus:border-[#B68B4C] rounded-[var(--radius-control)] transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="vi-name" className="block text-xs text-[#6E6050] mb-1">
                    色名标注
                  </label>
                  <input
                    id="vi-name"
                    type="text"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-[#F7F3EB] border border-[#DFD3BD] focus:border-[#B68B4C] rounded-[var(--radius-control)] transition-colors"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="craft-press w-full py-2 text-xs font-serif-sc font-bold tracking-[0.04em] rounded-full yb-btn-vermilion"
              >
                应用品牌色
              </button>

              {themeError && (
                <p
                  role="alert"
                  className="px-3 py-1.5 rounded-[8px] bg-[#FDECEB] border border-[#B53226]/30 text-xs text-[var(--status-danger)]"
                >
                  {themeError}
                </p>
              )}
              {themeStatus && (
                <p
                  role="status"
                  className="px-3 py-1.5 rounded-[8px] bg-[#E7F3EC] border border-[#2E7D5B]/30 text-xs text-[#1E5B41]"
                >
                  {themeStatus}
                </p>
              )}
            </form>
          </div>
        </div>
      </section>

      {/* 5 Direct Stores Architectural Gallery */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="font-serif-sc text-lg font-bold tracking-[0.04em] text-[#1A1715]">
              直营门店
            </h2>
            <span className="yb-seal-gold text-[11px]">
              <Store className="w-3 h-3" strokeWidth={1.85} />
              <span className="font-mono-num tabular-nums">{stores.length}</span> 店实景风物
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono-num tabular-nums text-[#6E6050]">
            <span className="px-2.5 py-1 rounded-full bg-[#FCFBF8] border border-[#E5DCCB]">
              堂食在营 {storeStats.dineInOpenCount}/{stores.length}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-[#FCFBF8] border border-[#E5DCCB]">
              雅席包厢 {storeStats.totalRooms} 间
            </span>
            <span className="px-2.5 py-1 rounded-full bg-[#FCFBF8] border border-[#E5DCCB]">
              总灶口产能 {storeStats.totalCapacity} 份/刻
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {stores.map((store) => {
            const isEditing = editingStoreId === store.id;

            return (
              <article
                key={store.id}
                className="yb-card-elevated yb-card-interactive yb-stagger-item group overflow-hidden flex flex-col"
              >
                {/* Cinematic Hero Photography with Pure CSS Frosted-Glass Overlays */}
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#1A1715]">
                  <img
                    src={store.heroImage}
                    alt={store.name}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04]"
                  />

                  {/* Soft Dark Vignette for Crisp Overlay Contrast */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#120E0B]/75 via-[#120E0B]/15 to-transparent"
                  />

                  {/* Top-Left Pure CSS Frosted Seal & City Pill */}
                  <div className="yb-frost-dark absolute top-3 left-3 rounded-full px-2.5 py-1 text-[11px] inline-flex items-center gap-1.5">
                    <span className="text-[#FAF7F2] font-medium">{store.city}</span>
                    <span className="text-[#B68B4C]">·</span>
                    <span className="font-serif-sc text-[#E2C285]">印「{store.seal}」</span>
                  </div>

                  {/* Top-Right Live Operating Telemetry Pill */}
                  <div className="yb-frost-dark absolute top-3 right-3 rounded-full px-2.5 py-1 text-[11px] inline-flex items-center gap-1.5">
                    <span
                      className={
                        store.dineInOpen
                          ? 'yb-live-dot text-[#6EE7B7] bg-[#6EE7B7]'
                          : 'w-1.5 h-1.5 rounded-full bg-[#B5A999]'
                      }
                    />
                    <span className={store.dineInOpen ? 'text-[#E7F8EF]' : 'text-[#C8BEB0]'}>
                      {store.dineInOpen ? '堂食营业中' : '堂食暂停'}
                    </span>
                  </div>

                  {/* Bottom Pure CSS Frosted-Glass Architectural Caption Placard */}
                  <div className="yb-frost-dark absolute inset-x-3 bottom-3 rounded-[10px] px-3.5 py-2.5 flex items-end justify-between gap-2.5">
                    <div className="min-w-0">
                      <h3 className="font-serif-sc text-base font-bold tracking-[0.03em] text-[#FAF7F2] truncate">
                        {store.name}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-[#D8CFC2] truncate">
                        {store.tagline || store.brandLine}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-[10px] text-[#B5A999]">人均参考</div>
                      <div className="font-mono-num tabular-nums text-sm font-bold yb-text-gold-foil">
                        ¥{store.perCapita}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-3.5">
                    {/* Architectural Spec Grid */}
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-[8px] bg-[#F7F3EB] border border-[#E6DDCB] px-2.5 py-2">
                        <div className="text-[10px] text-[#786D61]">雅席包厢</div>
                        <div className="mt-0.5 font-mono-num tabular-nums text-xs font-bold text-[#1A1715]">
                          {store.privateRooms} 间
                        </div>
                      </div>
                      <div className="rounded-[8px] bg-[#F7F3EB] border border-[#E6DDCB] px-2.5 py-2">
                        <div className="text-[10px] text-[#786D61]">灶口产能</div>
                        <div className="mt-0.5 font-mono-num tabular-nums text-xs font-bold text-[#1A1715]">
                          {store.kitchenCapacity} 份/刻
                        </div>
                      </div>
                      <div className="rounded-[8px] bg-[#F7F3EB] border border-[#E6DDCB] px-2.5 py-2 min-w-0">
                        <div className="text-[10px] text-[#786D61]">空间主色</div>
                        <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
                          <span
                            aria-hidden="true"
                            className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10"
                            style={{ backgroundColor: store.seedColor }}
                          />
                          <span className="text-xs font-semibold text-[#1A1715] truncate">
                            {store.seedColorName}
                          </span>
                        </div>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="space-y-2.5 pt-1">
                        <div>
                          <label className="block text-[11px] font-medium text-[#6E6050] mb-1">
                            营业时间
                          </label>
                          <input
                            type="text"
                            value={hoursDraft}
                            onChange={(e) => setHoursDraft(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-base sm:text-xs bg-[#F7F3EB] border border-[#DFD3BD] focus:border-[#B68B4C] rounded-[var(--radius-control)] transition-colors"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#6E6050] mb-1">
                            开席迎宾礼遇
                          </label>
                          <input
                            type="text"
                            value={welcomeDraft}
                            onChange={(e) => setWelcomeDraft(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-base sm:text-xs bg-[#F7F3EB] border border-[#DFD3BD] focus:border-[#B68B4C] rounded-[var(--radius-control)] transition-colors"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#6E6050] mb-1">
                            人均参考（元）
                          </label>
                          <input
                            type="number"
                            value={perCapitaDraft}
                            onChange={(e) => setPerCapitaDraft(e.target.value)}
                            className="w-full px-2.5 py-1.5 font-mono-num tabular-nums text-base sm:text-xs bg-[#F7F3EB] border border-[#DFD3BD] focus:border-[#B68B4C] rounded-[var(--radius-control)] transition-colors"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2 text-xs text-[#4C4034]">
                        <div className="flex items-start gap-2">
                          <Clock
                            className="w-3.5 h-3.5 text-[#B68B4C] shrink-0 mt-0.5"
                            strokeWidth={1.75}
                          />
                          <span className="font-mono-num tabular-nums">{store.hours}</span>
                        </div>
                        <div className="flex items-start gap-2">
                          <MapPin
                            className="w-3.5 h-3.5 text-[#B68B4C] shrink-0 mt-0.5"
                            strokeWidth={1.75}
                          />
                          <span className="leading-relaxed">{store.address}</span>
                        </div>
                        <div className="flex items-start gap-2 text-[#6E6050]">
                          <Sparkles
                            className="w-3.5 h-3.5 text-[#B68B4C] shrink-0 mt-0.5"
                            strokeWidth={1.75}
                          />
                          <span className="leading-relaxed">迎宾：{store.welcome}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Store Controls Footer */}
                  <div className="pt-3 border-t border-[#ECE3D3] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdateStore(store.id, { dineInOpen: !store.dineInOpen })}
                        className={`craft-press inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-full whitespace-nowrap ${
                          store.dineInOpen
                            ? 'yb-seal-jade'
                            : 'bg-[#F2ECE0] border border-[#DDD1BC] text-[#786D61]'
                        }`}
                      >
                        <Flame className="w-3 h-3" strokeWidth={1.8} />
                        {store.dineInOpen ? '堂食营业中' : '堂食已暂停'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateStore(store.id, { pickupOpen: !store.pickupOpen })}
                        className={`craft-press px-2.5 py-1 text-[11px] rounded-full whitespace-nowrap ${
                          store.pickupOpen
                            ? 'yb-seal-jade'
                            : 'bg-[#F2ECE0] border border-[#DDD1BC] text-[#786D61]'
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
                          className="craft-press px-2.5 py-1 text-xs text-[#6E6050] hover:text-[#1A1715]"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveStore(store.id)}
                          className="craft-press px-3.5 py-1 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion"
                        >
                          保存
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleStartEditStore(store)}
                        className="craft-press text-xs font-serif-sc font-bold text-[#7D5B29] hover:text-[var(--brand-primary)] transition-colors whitespace-nowrap"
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
