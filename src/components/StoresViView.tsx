import React, { useMemo, useState } from 'react';
import {
  Award,
  Building2,
  Check,
  Clock,
  Copy,
  Download,
  Flame,
  MapPin,
  Palette,
  Phone,
  ShieldCheck,
  Sparkles,
  Store,
} from 'lucide-react';
import { OFFICIAL_BRAND_SPEC, OFFICIAL_STORE_PHONES } from '../data/officialBrandSpec';
import { computeContrastRatio, VI_PRESETS } from '../lib/adminLogic';
import { resolveAssetUrl } from '../lib/assetUrl';
import type { BrandThemeSpec, StoreId, StoreProfile } from '../types/admin';
import { HeShiLiuSeal } from './HeShiLiuSeal';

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
  const [subTab, setSubTab] = useState<'stores' | 'vi'>('stores');
  const [editingStoreId, setEditingStoreId] = useState<StoreId | null>(null);
  const [hoursDraft, setHoursDraft] = useState('');
  const [phoneDraft, setPhoneDraft] = useState('');
  const [welcomeDraft, setWelcomeDraft] = useState('');
  const [perCapitaDraft, setPerCapitaDraft] = useState('');
  const [kitchenCapacityDraft, setKitchenCapacityDraft] = useState('');
  const [exportMsg, setExportMsg] = useState('');
  const [copiedHex, setCopiedHex] = useState<string | null>(null);

  const storeStats = useMemo(() => {
    const dineInOpenCount = stores.filter((s) => s.dineInOpen).length;
    const totalRooms = stores.reduce((sum, s) => sum + s.privateRooms, 0);
    const totalCapacity = stores.reduce((sum, s) => sum + s.kitchenCapacity, 0);
    return { dineInOpenCount, totalRooms, totalCapacity };
  }, [stores]);

  const surfaceGrade = getWcagGrade(themeSpec.contrastOnSurface);
  const primaryGrade = getWcagGrade(themeSpec.contrastOnPrimary);

  const customHexValid = /^#[0-9a-fA-F]{6}$/.test(customHex.trim());
  const customWcagCheck = useMemo(() => {
    if (!customHexValid) return null;
    const hex = customHex.trim();
    const onSurface = computeContrastRatio(hex, '#F7F3EB');
    const onPrimary = computeContrastRatio(hex, '#FFFDF8');
    const ok = onSurface >= 4.5 && onPrimary >= 4.5;
    return { onSurface, onPrimary, ok };
  }, [customHex, customHexValid]);

  const handleApplyTheme = async (hex: string, name: string) => {
    setThemeError('');
    setThemeStatus('');
    const trimmed = hex.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
      const onSurface = computeContrastRatio(trimmed, '#F7F3EB');
      const onPrimary = computeContrastRatio(trimmed, '#FFFDF8');
      if (onSurface < 4.5 || onPrimary < 4.5) {
        setThemeError(
          `对比度未达 WCAG AA 标准（4.5:1）：宣纸底 ${onSurface}:1、白字 ${onPrimary}:1，请改用更沉稳的深色种子色。`,
        );
        return;
      }
    }
    try {
      await onUpdateTheme(trimmed, name);
      setCustomHex(trimmed);
      setCustomName(name);
      setThemeStatus(`全站品牌主色已切换为「${name} ${trimmed.toUpperCase()}」`);
    } catch (err) {
      setThemeError(err instanceof Error ? err.message : '切换品牌色失败');
    }
  };

  const handleStartEditStore = (store: StoreProfile) => {
    setEditingStoreId(store.id);
    setHoursDraft(store.hours);
    setPhoneDraft(store.phone ?? OFFICIAL_STORE_PHONES[store.id] ?? '');
    setWelcomeDraft(store.welcome);
    setPerCapitaDraft(String(store.perCapita));
    setKitchenCapacityDraft(String(store.kitchenCapacity));
  };

  const handleSaveStore = async (storeId: StoreId) => {
    const parsedCap = Number(kitchenCapacityDraft);
    await onUpdateStore(storeId, {
      hours: hoursDraft,
      phone: phoneDraft.trim(),
      welcome: welcomeDraft,
      perCapita: Number(perCapitaDraft) || undefined,
      kitchenCapacity: Number.isFinite(parsedCap) && parsedCap > 0 ? Math.round(parsedCap) : undefined,
    });
    setEditingStoreId(null);
  };

  const handleCopyHex = async (hex: string) => {
    try {
      await navigator.clipboard?.writeText(hex);
      setCopiedHex(hex);
      window.setTimeout(() => setCopiedHex((curr) => (curr === hex ? null : curr)), 1600);
    } catch {
      setCopiedHex(null);
    }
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
          src={resolveAssetUrl('/assets/cloud-arch-left.webp')}
          alt=""
          decoding="async"
          className="pointer-events-none select-none absolute -left-3 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <img
          src={resolveAssetUrl('/assets/cloud-arch-right.webp')}
          alt=""
          decoding="async"
          className="pointer-events-none select-none absolute -right-3 -top-2 w-28 opacity-[0.14] mix-blend-multiply"
        />
        <div className="relative z-10 flex flex-wrap items-center gap-3">
          <h1 className="font-serif-sc text-xl sm:text-2xl font-bold tracking-[0.06em] text-ink">
            门店与品牌色
          </h1>
          <div className="inline-flex items-center rounded-full bg-xuan-sand p-0.5 border border-xuan-border text-xs">
            <button
              type="button"
              onClick={() => setSubTab('stores')}
              className={`px-3 py-1 rounded-full font-serif-sc font-bold transition-colors ${
                subTab === 'stores' ? 'bg-lacquer text-gold-soft' : 'text-ink-variant hover:text-ink'
              }`}
            >
              门店运营 ({stores.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('vi')}
              className={`px-3 py-1 rounded-full font-serif-sc font-bold transition-colors ${
                subTab === 'vi' ? 'bg-lacquer text-gold-soft' : 'text-ink-variant hover:text-ink'
              }`}
            >
              品牌 VI
            </button>
          </div>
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
          className="px-4 py-2.5 rounded-[10px] bg-jade-soft border border-jade/25 text-xs font-medium text-jade-deep"
        >
          {exportMsg}
        </p>
      )}

      {/* Executive-Grade WCAG Color & Brand VI Token Showcase Panel */}
      {subTab === 'vi' && (
      <div className="space-y-6">
      <section className="yb-card-elevated overflow-hidden">
        {/* Obsidian-Lacquer Telemetry Bar */}
        <div className="yb-card-lacquer rounded-none border-0 border-b border-gold/25 px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-[8px] shrink-0 ring-1 ring-gold-soft/50 shadow-sm"
              style={{ backgroundColor: themeSpec.seedColor }}
            />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-serif-sc text-base font-bold tracking-[0.04em] text-on-lacquer">
                  品牌主题色
                </h2>
                <span className="font-mono-num tabular-nums text-[11px] px-2 py-0.5 rounded-full bg-gold-soft/14 border border-gold-soft/25 text-gold-soft">
                  {themeSpec.seedColorName} · {themeSpec.seedColor.toUpperCase()}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-on-lacquer-faint">
                乌漆压舱 · 朱砂点睛（≤10% 规则）· 实时衍生全站视觉令牌
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-num tabular-nums">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-gold-soft/25 text-on-lacquer">
              <ShieldCheck
                className={`w-3.5 h-3.5 ${surfaceGrade.pass ? 'text-jade-bright' : 'text-gold-soft'}`}
                strokeWidth={1.85}
              />
              <span>宣纸对比度 {themeSpec.contrastOnSurface}:1</span>
              <span className="text-gold-soft font-semibold">{surfaceGrade.label}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-gold-soft/25 text-on-lacquer">
              <span>白字对比度 {themeSpec.contrastOnPrimary}:1</span>
              <span className="text-gold-soft font-semibold">{primaryGrade.label}</span>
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
                          ? 'bg-gradient-to-br from-xuan-warm to-xuan-paper border-gold ring-1 ring-gold/25 shadow-sm'
                          : 'bg-xuan-paper border-xuan-border hover:border-gold/80'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="relative w-11 h-11 rounded-[8px] shrink-0 craft-photo-frame flex items-center justify-center shadow-xs"
                        style={{ backgroundColor: preset.hex }}
                      >
                        {active && (
                          <Check className="w-4 h-4 text-on-lacquer drop-shadow" strokeWidth={2.5} />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-serif-sc text-sm font-bold text-lacquer">
                            {preset.name}
                          </span>
                          <span className="font-mono-num tabular-nums text-[11px] text-ink-muted">
                            {preset.hex}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-ink-variant leading-relaxed">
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
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-serif-sc font-bold text-ink-strong">
                    <Palette className="w-3.5 h-3.5 text-gold" strokeWidth={1.8} />
                    当前全站实时衍生色阶
                  </span>
                  <span className="font-mono-num tabular-nums text-[10px] text-ink-faint">
                    {themeSpec.brandName} · {themeSpec.companyName}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {derivedTokens.map((token) => (
                    <div
                      key={token.varName}
                      className="rounded-[8px] bg-xuan border border-xuan-border p-2 flex items-center gap-2 min-w-0"
                    >
                      <span
                        aria-hidden="true"
                        className="w-6 h-6 rounded-[5px] shrink-0 craft-photo-frame"
                        style={{ backgroundColor: token.swatch }}
                      />
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-lacquer truncate">
                          {token.label}
                        </div>
                        <div className="font-mono-num tabular-nums text-[10px] text-ink-muted truncate">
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
                <span className="font-serif-sc text-xs font-bold text-lacquer">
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
                  <label htmlFor="vi-hex" className="block text-xs text-ink-variant mb-1">
                    Hex 种子色
                  </label>
                  <input
                    id="vi-hex"
                    type="text"
                    value={customHex}
                    onChange={(e) => setCustomHex(e.target.value)}
                    placeholder="#6D2D17"
                    className="w-full px-3 py-2 font-mono-num tabular-nums text-base sm:text-xs bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="vi-name" className="block text-xs text-ink-variant mb-1">
                    色名标注
                  </label>
                  <input
                    id="vi-name"
                    type="text"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    className="w-full px-3 py-2 text-base sm:text-xs bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                  />
                </div>
              </div>

              {customWcagCheck && (
                <div
                  role={customWcagCheck.ok ? 'status' : 'alert'}
                  data-testid="custom-vi-wcag-preview"
                  className={`px-2.5 py-1.5 rounded-[8px] text-[11px] font-mono-num tabular-nums border ${
                    customWcagCheck.ok
                      ? 'bg-jade-soft border-jade/25 text-jade-deep'
                      : 'bg-vermilion-soft border-vermilion/50 text-vermilion'
                  }`}
                >
                  {customWcagCheck.ok
                    ? `WCAG AA 通过 · 宣纸底 ${customWcagCheck.onSurface}:1 · 白字 ${customWcagCheck.onPrimary}:1`
                    : `未达 AA（需 ≥4.5:1）· 宣纸底 ${customWcagCheck.onSurface}:1 · 白字 ${customWcagCheck.onPrimary}:1`}
                </div>
              )}

              <button
                type="submit"
                className="craft-press w-full py-2 text-xs font-serif-sc font-bold tracking-[0.04em] rounded-full yb-btn-vermilion"
              >
                应用品牌色
              </button>

              {themeError && (
                <p
                  role="alert"
                  className="px-3 py-1.5 rounded-[8px] bg-[#FDECEB] border border-vermilion/25 text-xs text-[var(--status-danger)]"
                >
                  {themeError}
                </p>
              )}
              {themeStatus && (
                <p
                  role="status"
                  className="px-3 py-1.5 rounded-[8px] bg-jade-soft border border-jade/25 text-xs text-jade-deep"
                >
                  {themeStatus}
                </p>
              )}
            </form>
          </div>
        </div>
      </section>

      {/* Official Print Menu Black-Gold VI & Brand Heritage Specimen (sourced from 何世榴.pdf P1–P27) */}
      <section className="yb-card-elevated overflow-hidden border-gold-deep/50">
        <div className="bg-lacquer-deep text-on-lacquer px-5 py-4 border-b border-gold-deep/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <HeShiLiuSeal className="w-8 h-8 shrink-0" color="#EB1D25" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-serif-sc text-base font-bold tracking-[0.06em] text-gold-soft">
                  官方黑金精装 VI 与品牌档案
                </h2>
                <span className="px-2 py-0.5 rounded-sm bg-gold-deep text-white text-[10px] font-serif-sc tracking-[0.06em]">
                  {OFFICIAL_BRAND_SPEC.cuisineTag}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-on-lacquer-faint">
                同步自官方 27 页黑金精装菜谱（何世榴.pdf）实测色板、印章规范、品牌故事与荣誉背书
              </p>
            </div>
          </div>
          <span className="font-serif-sc text-xs tracking-[0.08em] text-gold-soft">
            {OFFICIAL_BRAND_SPEC.primarySlogan}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12">
          {/* Left: Authentic P2 Black-Gold Brand Specimen Card */}
          <div className="lg:col-span-5 bg-lacquer-deep p-6 sm:p-7 flex flex-col justify-between gap-5 relative overflow-hidden border-b lg:border-b-0 lg:border-r border-gold-deep/25">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-10 -right-10 w-44 h-44 rounded-full border border-gold-soft/10"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-4 -right-4 w-28 h-28 rounded-full border border-gold-soft/25"
            />

            <div className="relative z-10 text-center space-y-2.5">
              <div className="flex justify-center">
                <HeShiLiuSeal className="w-12 h-12" color="#EB1D25" />
              </div>
              <div>
                <div className="font-serif-sc text-2xl font-bold tracking-[0.2em] text-gold-soft">
                  {OFFICIAL_BRAND_SPEC.brandZh}
                </div>
                <div className="mt-0.5 font-serif-sc text-[11px] tracking-[0.28em] uppercase text-[#C4A874]">
                  {OFFICIAL_BRAND_SPEC.brandEn}
                </div>
              </div>
              <div className="mx-auto w-20 h-px bg-gradient-to-r from-transparent via-gold-deep to-transparent" />
              <p className="font-serif-sc text-xs tracking-[0.12em] text-gold-soft">
                {OFFICIAL_BRAND_SPEC.primarySlogan}
              </p>
            </div>

            <div className="relative z-10 space-y-3 text-xs leading-relaxed text-[#B6A584]">
              <p>{OFFICIAL_BRAND_SPEC.originStory}</p>
              <div className="pt-2 border-t border-gold-deep/25">
                <div className="font-serif-sc text-xs font-bold tracking-[0.1em] text-gold-soft mb-1">
                  {OFFICIAL_BRAND_SPEC.secondarySlogan}
                </div>
                <p className="text-[11px] text-on-lacquer-faint">{OFFICIAL_BRAND_SPEC.hospitalityPoem}</p>
              </div>
            </div>

            <div className="relative z-10 pt-3 border-t border-gold-deep/25 grid grid-cols-1 sm:grid-cols-3 gap-2 text-center">
              {[
                { label: '温江店', phone: OFFICIAL_STORE_PHONES['wenjiang-yazhouwan'] },
                { label: '院子店', phone: OFFICIAL_STORE_PHONES['wenjiang-yuanzi'] },
                { label: '自贡店', phone: OFFICIAL_STORE_PHONES['zigong-yan'] },
              ].map((item) => (
                <div key={item.label} className="rounded-[6px] bg-white/[0.04] border border-gold-deep/25 px-2 py-2">
                  <div className="font-serif-sc text-[11px] text-gold-soft">{item.label}</div>
                  <div className="mt-0.5 font-mono-num tabular-nums text-[10px] text-[#D6C7AA] whitespace-nowrap">
                    {item.phone}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Right: Sampled Official Palette + Honors + Culinary Provenance */}
          <div className="lg:col-span-7 p-5 space-y-5 bg-xuan-paper">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-serif-sc font-bold text-lacquer">
                  <Palette className="w-3.5 h-3.5 text-gold" strokeWidth={1.85} />
                  精装菜单实测色板（点击复制或一键应用）
                </span>
                <span className="text-[11px] text-ink-muted">
                  封面酱褐 + 黑金内页 + 朱红海棠印章
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {OFFICIAL_BRAND_SPEC.blackGoldPalette.map((swatch) => (
                  <div
                    key={swatch.id}
                    className="rounded-[10px] bg-xuan border border-xuan-border p-2.5 flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        className="w-8 h-8 rounded-[6px] shrink-0 craft-photo-frame"
                        style={{ backgroundColor: swatch.hex }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-serif-sc text-xs font-bold text-lacquer truncate">
                            {swatch.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyHex(swatch.hex)}
                            title={`复制 ${swatch.hex}`}
                            className="inline-flex items-center gap-0.5 font-mono-num tabular-nums text-[10px] text-ink-muted hover:text-lacquer transition-colors"
                          >
                            <span>{copiedHex === swatch.hex ? '已复制' : swatch.hex}</span>
                            <Copy className="w-2.5 h-2.5" strokeWidth={1.8} />
                          </button>
                        </div>
                        <p className="mt-0.5 text-[11px] text-ink-variant leading-snug">
                          {swatch.usage}
                        </p>
                      </div>
                    </div>
                    {swatch.applyHex && swatch.applyName && (
                      <button
                        type="button"
                        onClick={() => handleApplyTheme(swatch.applyHex!, swatch.applyName!)}
                        className="craft-press w-full py-1 rounded-[6px] bg-xuan-paper hover:bg-xuan-sand border border-xuan-hairline text-[11px] font-serif-sc font-bold text-gold-deep hover:text-lacquer transition-colors"
                      >
                        应用「{swatch.applyName}」主色
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Official Honors */}
            <div className="yb-card-xuan p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-serif-sc font-bold text-lacquer">
                <Award className="w-3.5 h-3.5 text-gold" strokeWidth={1.85} />
                官方荣誉与权威背书（PDF P2 核验）
              </div>
              <div className="flex flex-wrap gap-2">
                {OFFICIAL_BRAND_SPEC.honors.map((honor) => (
                  <span
                    key={honor}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-xuan-paper border border-gold/25 text-[11px] font-medium text-ink-strong"
                  >
                    <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-gold shrink-0" />
                    {honor}
                  </span>
                ))}
              </div>
            </div>

            {/* Provenance Highlights */}
            <div className="space-y-2">
              <div className="text-xs font-serif-sc font-bold text-lacquer">
                核心非遗与地理标志食材背书
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {OFFICIAL_BRAND_SPEC.provenanceNotes.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-[8px] bg-xuan border border-xuan-border p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-serif-sc text-xs font-bold text-lacquer truncate">
                        {item.dishName}
                      </span>
                      <span className="font-mono-num tabular-nums text-[10px] font-bold text-gold-deep shrink-0">
                        {item.priceLabel}
                      </span>
                    </div>
                    <div className="inline-block px-1.5 py-0.5 rounded bg-lacquer-mid text-gold-foil text-[10px] font-medium">
                      {item.sourceBadge}
                    </div>
                    <p className="text-[11px] text-ink-variant leading-relaxed">
                      {item.summary}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
      </div>
      )}

      {/* 5 Direct Stores Architectural Gallery */}
      {subTab === 'stores' && (
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="font-serif-sc text-lg font-bold tracking-[0.04em] text-lacquer">
              直营门店
            </h2>
            <span className="yb-seal-gold text-[11px]">
              <Store className="w-3 h-3" strokeWidth={1.85} />
              <span className="font-mono-num tabular-nums">{stores.length}</span> 店实景风物
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono-num tabular-nums text-ink-variant">
            <span className="px-2.5 py-1 rounded-full bg-xuan-paper border border-xuan-border">
              堂食在营 {storeStats.dineInOpenCount}/{stores.length}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-xuan-paper border border-xuan-border">
              雅席包厢 {storeStats.totalRooms} 间
            </span>
            <span className="px-2.5 py-1 rounded-full bg-xuan-paper border border-xuan-border">
              总灶口产能 {storeStats.totalCapacity} 份/刻
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {stores.map((store) => {
            const isEditing = editingStoreId === store.id;

            return (
              <article
                key={store.id}
                className="yb-card-elevated yb-card-interactive yb-stagger-item group overflow-hidden flex flex-col"
              >
                {/* Cinematic Hero Photography with Pure CSS Frosted-Glass Overlays */}
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-lacquer">
                  <img
                    src={resolveAssetUrl(store.heroImage)}
                    alt={store.name}
                    width={640}
                    height={400}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04]"
                  />

                  {/* Soft Dark Vignette for Crisp Overlay Contrast */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-gradient-to-t from-lacquer-deep/80 via-lacquer-deep/10 to-transparent"
                  />

                  {/* Top-Left High-Contrast Lacquer Seal & City Pill (Zero backdrop-filter) */}
                  <div
                    style={{ backgroundColor: 'rgba(22,18,15,0.82)' }}
                    className="absolute top-3 left-3 rounded-full px-2.5 py-1 text-[11px] inline-flex items-center gap-1.5 border border-gold-soft/25"
                  >
                    <span className="text-on-lacquer font-medium">{store.city}</span>
                    <span className="text-gold">·</span>
                    <span className="font-serif-sc text-gold-soft">印「{store.seal}」</span>
                  </div>

                  {/* Top-Right Live Operating Telemetry Pill (Zero backdrop-filter) */}
                  <div
                    style={{ backgroundColor: 'rgba(22,18,15,0.82)' }}
                    className="absolute top-3 right-3 rounded-full px-2.5 py-1 text-[11px] inline-flex items-center gap-1.5 border border-gold-soft/25"
                  >
                    <span
                      className={
                        store.dineInOpen
                          ? 'yb-live-dot text-jade-bright bg-jade-bright'
                          : 'w-1.5 h-1.5 rounded-full bg-on-lacquer-faint'
                      }
                    />
                    <span className={store.dineInOpen ? 'text-jade-soft' : 'text-on-lacquer-muted'}>
                      {store.dineInOpen ? '堂食营业中' : '堂食暂停'}
                    </span>
                  </div>

                  {/* Bottom High-Contrast Lacquer Architectural Caption Placard (Zero backdrop-filter) */}
                  <div
                    style={{ backgroundColor: 'rgba(22,18,15,0.82)' }}
                    className="absolute inset-x-3 bottom-3 rounded-[10px] px-3.5 py-2.5 flex items-end justify-between gap-2.5 border border-gold-soft/25"
                  >
                    <div className="min-w-0">
                      <h3 className="font-serif-sc text-base font-bold tracking-[0.03em] text-on-lacquer truncate">
                        {store.name}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-on-lacquer-muted truncate">
                        {store.tagline || store.brandLine}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-[10px] text-on-lacquer-faint">人均参考</div>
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
                      <div className="rounded-[8px] bg-xuan border border-xuan-border px-2.5 py-2">
                        <div className="text-[10px] text-ink-muted">雅席包厢</div>
                        <div className="mt-0.5 font-mono-num tabular-nums text-xs font-bold text-lacquer">
                          {store.privateRooms} 间
                        </div>
                      </div>
                      <div className="rounded-[8px] bg-xuan border border-xuan-border px-2.5 py-2">
                        <div className="text-[10px] text-ink-muted">灶口产能</div>
                        <div className="mt-0.5 font-mono-num tabular-nums text-xs font-bold text-lacquer">
                          {store.kitchenCapacity} 份/刻
                        </div>
                      </div>
                      <div className="rounded-[8px] bg-xuan border border-xuan-border px-2.5 py-2 min-w-0">
                        <div className="text-[10px] text-ink-muted">空间主色</div>
                        <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
                          <span
                            aria-hidden="true"
                            className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/10"
                            style={{ backgroundColor: store.seedColor }}
                          />
                          <span className="text-xs font-semibold text-lacquer truncate">
                            {store.seedColorName}
                          </span>
                        </div>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="space-y-2.5 pt-1">
                        <div>
                          <label className="block text-[11px] font-medium text-ink-variant mb-1">
                            营业时间
                          </label>
                          <input
                            type="text"
                            value={hoursDraft}
                            onChange={(e) => setHoursDraft(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-base sm:text-xs bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-ink-variant mb-1">
                            订座电话
                          </label>
                          <input
                            type="text"
                            value={phoneDraft}
                            onChange={(e) => setPhoneDraft(e.target.value)}
                            placeholder="如 028-65484646"
                            className="w-full px-2.5 py-1.5 font-mono-num tabular-nums text-base sm:text-xs bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-ink-variant mb-1">
                            开席迎宾礼遇
                          </label>
                          <input
                            type="text"
                            value={welcomeDraft}
                            onChange={(e) => setWelcomeDraft(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-base sm:text-xs bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-medium text-ink-variant mb-1">
                              人均参考（元）
                            </label>
                            <input
                              type="number"
                              value={perCapitaDraft}
                              onChange={(e) => setPerCapitaDraft(e.target.value)}
                              className="w-full px-2.5 py-1.5 font-mono-num tabular-nums text-base sm:text-xs bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-ink-variant mb-1">
                              后厨承载力（份/刻）
                            </label>
                            <input
                              type="number"
                              min={1}
                              data-testid={`kitchen-capacity-input-${store.id}`}
                              value={kitchenCapacityDraft}
                              onChange={(e) => setKitchenCapacityDraft(e.target.value)}
                              className="w-full px-2.5 py-1.5 font-mono-num tabular-nums text-base sm:text-xs bg-xuan border border-xuan-hairline focus:border-gold rounded-[var(--radius-control)] transition-colors"
                            />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2 text-xs text-ink-strong">
                        <div className="flex items-start gap-2">
                          <Clock
                            className="w-3.5 h-3.5 text-gold shrink-0 mt-0.5"
                            strokeWidth={1.75}
                          />
                          <span className="font-mono-num tabular-nums">{store.hours}</span>
                        </div>
                        {(store.phone ?? OFFICIAL_STORE_PHONES[store.id]) && (
                          <div className="flex items-start gap-2">
                            <Phone
                              className="w-3.5 h-3.5 text-gold shrink-0 mt-0.5"
                              strokeWidth={1.75}
                            />
                            <a
                              href={`tel:${store.phone ?? OFFICIAL_STORE_PHONES[store.id]}`}
                              className="font-mono-num tabular-nums font-medium text-lacquer hover:text-[var(--brand-primary)] transition-colors"
                            >
                              订座：{store.phone ?? OFFICIAL_STORE_PHONES[store.id]}
                            </a>
                          </div>
                        )}
                        <div className="flex items-start gap-2">
                          <MapPin
                            className="w-3.5 h-3.5 text-gold shrink-0 mt-0.5"
                            strokeWidth={1.75}
                          />
                          <span className="leading-relaxed">{store.address}</span>
                        </div>
                        <div className="flex items-start gap-2 text-ink-variant">
                          <Sparkles
                            className="w-3.5 h-3.5 text-gold shrink-0 mt-0.5"
                            strokeWidth={1.75}
                          />
                          <span className="leading-relaxed">迎宾：{store.welcome}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Store Controls Footer */}
                  <div className="pt-3 border-t border-xuan-border flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdateStore(store.id, { dineInOpen: !store.dineInOpen })}
                        className={`craft-press inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-full whitespace-nowrap ${
                          store.dineInOpen
                            ? 'yb-seal-jade'
                            : 'bg-xuan-sand border border-xuan-hairline text-ink-muted'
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
                            : 'bg-xuan-sand border border-xuan-hairline text-ink-muted'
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
                          className="craft-press px-2.5 py-1 text-xs text-ink-variant hover:text-lacquer"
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
                        className="craft-press text-xs font-serif-sc font-bold text-gold-deep hover:text-[var(--brand-primary)] transition-colors whitespace-nowrap"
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
      )}
    </div>
  );
});
