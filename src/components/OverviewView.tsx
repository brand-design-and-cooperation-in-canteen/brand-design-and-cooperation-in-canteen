import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  AudioLines,
  BellOff,
  Calculator,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  ClipboardCopy,
  Flame,
  GitCompareArrows,
  PackageCheck,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  DualComparisonChart,
  ForecastPrecisionChart,
  MultiStoreTrendChart,
} from './PrecisionCharts';
import {
  COLLAB_STAGES,
  DEFAULT_OVERLOAD_THRESHOLD_PCT,
  DEFAULT_VOICE_PRESET_ID,
  getNextOrderStatus,
  getOrderActionLabel,
  getVoicePresetSpec,
  MAX_OVERLOAD_THRESHOLD_PCT,
  MIN_OVERLOAD_THRESHOLD_PCT,
  rankAndFilterSpeechVoices,
  resolveSpeechSynthesisConfig,
  VOICE_PRESETS,
} from '../lib/adminLogic';
import type {
  ActiveSnoozeItem,
  SpeechVoiceDescriptor,
  VoicePresetId,
} from '../lib/adminLogic';
import type {
  AdminDish,
  AdminOrder,
  AiStockingPlanResult,
  CollabTask,
  ForecastPrepPriority,
  ForecastUncertaintyLevel,
  LongCycleBaselineMode,
  MemberRecord,
  OrderStatus,
  OverviewMetrics,
  OverviewPrecomputedBundle,
  RestockOrderRecord,
  RestockPriority,
  SignageBoard,
  StoreHeatmapRow,
  StoreId,
  StoreProfile,
  StoreSummaryRow,
  StoreThroughputForecastResult,
  StoreThroughputTrendResult,
  ThroughputForecastPoint,
} from '../types/admin';

interface OverviewViewProps {
  stores: StoreProfile[];
  dishes: AdminDish[];
  orders: AdminOrder[];
  yesterdayOrders?: AdminOrder[];
  precomputedBundle?: OverviewPrecomputedBundle;
  precomputedHeatmapRows?: StoreHeatmapRow[];
  precomputedOverviewMetrics?: OverviewMetrics;
  precomputedStoreSummaries?: StoreSummaryRow[];
  trendMetric?: 'portions' | 'orders';
  onChangeTrendMetric?: (metric: 'portions' | 'orders') => void;
  onRequestFullOverviewBundle?: () => void;
  members: MemberRecord[];
  signageBoards: SignageBoard[];
  collabTasks: CollabTask[];
  restockOrders?: RestockOrderRecord[];
  generatingRestock?: boolean;
  storeFilter: StoreId | 'all';
  voiceAlertEnabled: boolean;
  overloadThresholdPct?: number;
  voicePresetId?: VoicePresetId;
  selectedVoiceURI?: string;
  speechVoices?: SpeechVoiceDescriptor[];
  lastSpokenText: string;
  snoozeQueue: ActiveSnoozeItem[];
  onToggleVoiceAlert: () => void;
  onChangeOverloadThreshold?: (nextThresholdPct: number) => void;
  onChangeVoicePreset?: (presetId: VoicePresetId) => void;
  onChangeSelectedVoiceURI?: (voiceURI: string) => void;
  onRefreshSpeechVoices?: () => void;
  onPreviewVoiceAlert?: () => void;
  onGenerateRestockOrder?: () => Promise<void>;
  onSelectStore: (storeId: StoreId | 'all') => void;
  onNavigate: (tab: 'overview' | 'orders' | 'dishes' | 'members' | 'content' | 'stores') => void;
  onAdvanceOrder: (orderId: string, nextStatus: OrderStatus) => Promise<void>;
}

const STATUS_TEXT_CLASS: Record<OrderStatus, string> = {
  待接单: 'bg-[#FDECE9] text-[#A6281D] border border-[#B53226]/30 font-semibold',
  炒制中: 'bg-[#FEF6E6] text-[#9A470A] border border-[#C58A2A]/35 font-semibold',
  待取餐: 'bg-[#E9F5EE] text-[#1E5B41] border border-[#2E7D5B]/30 font-semibold',
  已完成: 'bg-[#EFE8D8] text-[#6E6050] border border-[#DFD3BD]',
  已取消: 'bg-[#F3EFE8] text-[#9A8E80] border border-[#E2D9C8] line-through',
};

const EMPTY_SPEECH_VOICES: SpeechVoiceDescriptor[] = [];
const EMPTY_RESTOCK_ORDERS: RestockOrderRecord[] = [];
const EMPTY_HEATMAP_ROWS: StoreHeatmapRow[] = [];
const EMPTY_STORE_SUMMARIES: StoreSummaryRow[] = [];
const EMPTY_OVERVIEW_METRICS: OverviewMetrics = {
  totalRevenue: 0,
  validOrderCount: 0,
  pendingKitchenCount: 0,
  avgOrderValue: 0,
  totalDishCount: 0,
  soldOutDishCount: 0,
  memberCount: 0,
  totalStoredBalance: 0,
  activeSaltPassCount: 0,
};
const EMPTY_THROUGHPUT_TREND: StoreThroughputTrendResult = {
  metric: 'portions',
  points: [],
  series: [],
  peakTimeLabel: '12:00',
  peakTimeValue: 0,
  totalValue: 0,
};
const EMPTY_THROUGHPUT_FORECAST: StoreThroughputForecastResult = {
  scopeStoreId: 'all',
  scopeLabel: '全部门店',
  metric: 'portions',
  anchorHour: 12,
  anchorTimeLabel: '12:00',
  horizonLabel: '13:00–16:00',
  points: [],
  forecast4hTotal: 0,
  peakForecastTime: '18:00',
  peakForecastValue: 0,
  momentumPct: 0,
  historicalVolatilityPct: 0,
  highUncertaintyTimes: [],
  lastWeekTotal: 0,
  lastYearTotal: 0,
  vsLastWeekPct: 0,
  vsLastYearPct: 0,
  prepTargets: [],
  prepSummary: '',
};
const EMPTY_AI_STOCKING_PLAN: AiStockingPlanResult = {
  scopeStoreId: 'all',
  scopeLabel: '全部门店',
  horizonLabel: '未来4h',
  peakTimeLabel: '18:00',
  peakVolume: 0,
  totalPredictedPortions: 0,
  totalRestockPortions: 0,
  estimatedTotalCost: 0,
  storePlans: [],
};

const RESTOCK_PRIORITY_BADGE: Record<RestockPriority, string> = {
  P1: 'bg-[#B53226] text-[#FAF7F2]',
  P2: 'bg-[#B45309] text-[#FAF7F2]',
  P3: 'bg-[#2E7D5B] text-[#FAF7F2]',
};

const FORECAST_PRIORITY_STYLE: Record<
  ForecastPrepPriority,
  { badge: string; box: string }
> = {
  urgent: {
    badge: 'bg-[#B53226] text-[#FAF7F2]',
    box: 'bg-[#FDF1F0] border-[#B53226]/40 text-[#8A2218]',
  },
  high: {
    badge: 'bg-[#B45309] text-[#FAF7F2]',
    box: 'bg-[#FEF7E8] border-[#B45309]/35 text-[#7C3A06]',
  },
  normal: {
    badge: 'bg-[#2E7D5B] text-[#FAF7F2]',
    box: 'bg-[#EEF7F2] border-[#2E7D5B]/35 text-[#1E5B41]',
  },
  low: {
    badge: 'bg-[#6E6050] text-[#FAF7F2]',
    box: 'bg-[#F5EFE3] border-[#DFD3BD] text-[#5C5145]',
  },
};

const FORECAST_UNCERTAINTY_STYLE: Record<ForecastUncertaintyLevel, string> = {
  low: 'bg-[#EEF7F2] border-[#2E7D5B]/35 text-[#1E5B41]',
  medium: 'bg-[#FDF4E5] border-[#C58A2A]/40 text-[#8A5A12]',
  high: 'bg-[#FDECE9] border-[#B53226]/40 text-[#9B271D]',
};

interface ForecastTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: ThroughputForecastPoint }>;
  unit: string;
  anchorTimeLabel: string;
  longCycleCompareEnabled?: boolean;
  longCycleMode?: LongCycleBaselineMode;
}

const ForecastHoverTooltip: React.FC<ForecastTooltipProps> = ({
  active,
  payload,
  unit,
  anchorTimeLabel,
  longCycleCompareEnabled = false,
  longCycleMode = 'lastWeek',
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const isAnchor = point.time === anchorTimeLabel;
  const hasForecast = point.forecast !== null && point.forecast !== undefined;
  const hasConfidenceBand =
    point.isForecastWindow &&
    point.confidenceLower !== null &&
    point.confidenceUpper !== null;
  const priorityStyle =
    point.prepPriority ? FORECAST_PRIORITY_STYLE[point.prepPriority] : FORECAST_PRIORITY_STYLE.normal;
  const uncertaintyBadgeStyle =
    point.uncertaintyLevel
      ? FORECAST_UNCERTAINTY_STYLE[point.uncertaintyLevel]
      : FORECAST_UNCERTAINTY_STYLE.low;
  const longCycleVal =
    longCycleMode === 'lastWeek' ? point.lastWeekBaseline : point.lastYearBaseline;
  const referenceVal = point.actual !== null ? point.actual : point.forecast ?? 0;
  const longCycleDiff = referenceVal - longCycleVal;

  return (
    <div
      data-testid="forecast-hover-tooltip"
      className="min-w-[238px] max-w-[292px] rounded-xl yb-frost-light p-3 text-xs text-[#1A1715] space-y-2"
    >
      <div className="flex items-center justify-between gap-2 pb-1.5">
        <span
          data-testid="forecast-tooltip-time"
          className="font-mono-num tabular-nums font-bold text-sm text-[#1A1715]"
        >
          {point.time}
        </span>
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-serif-sc font-bold ${
            point.isForecastWindow
              ? 'bg-[#B53226] text-[#FAF7F2]'
              : isAnchor
                ? 'bg-[#1A1715] text-[#E2C285] border border-[#E2C285]/30'
                : 'bg-[#EFE8D8] text-[#5C5145]'
          }`}
        >
          {point.isForecastWindow ? 'AI 预测虚线' : isAnchor ? '实测/预测锚点' : '今日实测时段'}
        </span>
      </div>
      <div className="yb-gold-rule-left" />

      <div className="space-y-1.5 font-mono-num tabular-nums text-[11px]">
        {hasForecast && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-[#5C5145] font-serif-sc">预估吞吐量</span>
            <strong
              data-testid="forecast-tooltip-value"
              className="text-xs text-[#B53226]"
            >
              {point.forecast} {unit}
            </strong>
          </div>
        )}
        {hasConfidenceBand && (
          <div
            data-testid="forecast-tooltip-ci"
            className="flex items-center justify-between gap-2 pt-0.5"
          >
            <span className="text-[#5C5145] font-serif-sc">置信区间</span>
            <span className="inline-flex items-center gap-1.5">
              <strong className="text-[#8E2B22]">
                {point.confidenceLower}–{point.confidenceUpper} {unit}
              </strong>
              {point.uncertaintyLabel && (
                <span
                  className={`px-1.5 py-0.2 rounded-full border text-[10px] font-serif-sc font-bold ${uncertaintyBadgeStyle}`}
                >
                  {point.uncertaintyLabel}
                  {typeof point.volatilityPct === 'number' ? ` ±${point.volatilityPct}%` : ''}
                </span>
              )}
            </span>
          </div>
        )}
        {point.actual !== null && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-[#5C5145] font-serif-sc">今日实测</span>
            <span className="font-bold text-[#1A1715]">
              {point.actual} {unit}
            </span>
          </div>
        )}
        {longCycleCompareEnabled && (
          <div
            data-testid="forecast-tooltip-longcycle"
            className="flex items-center justify-between gap-2 pt-0.5"
          >
            <span
              className={`font-serif-sc font-bold ${
                longCycleMode === 'lastWeek' ? 'text-[#3B5B8C]' : 'text-[#2E7D5B]'
              }`}
            >
              {longCycleMode === 'lastWeek' ? '上周同期实际' : '去年同期实际'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <strong
                className={
                  longCycleMode === 'lastWeek' ? 'text-[#3B5B8C]' : 'text-[#2E7D5B]'
                }
              >
                {longCycleVal} {unit}
              </strong>
              <span className="text-[10px] text-[#786D61]">
                ({longCycleDiff > 0 ? `+${longCycleDiff}` : longCycleDiff === 0 ? '持平' : longCycleDiff})
              </span>
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <span className="text-[#786D61] font-serif-sc">昨日同期参考</span>
          <span className="text-[#786D61]">
            {point.historical} {unit}
          </span>
        </div>
      </div>

      {hasForecast && point.prepPriorityLabel && (
        <div
          data-testid="forecast-tooltip-priority"
          className={`rounded-[4px] border p-2 space-y-1 ${priorityStyle.box}`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[10px] font-serif-sc opacity-85">建议备货调配优先级</span>
            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-serif-sc font-bold ${priorityStyle.badge}`}>
              {point.prepPriorityLabel}
            </span>
          </div>
          {point.prepActionHint && (
            <p className="text-[10px] leading-snug font-sans">{point.prepActionHint}</p>
          )}
        </div>
      )}
    </div>
  );
};

export const OverviewView: React.FC<OverviewViewProps> = React.memo(({
  stores,
  orders,
  precomputedBundle,
  precomputedHeatmapRows,
  precomputedOverviewMetrics,
  precomputedStoreSummaries,
  trendMetric: controlledTrendMetric,
  onChangeTrendMetric,
  onRequestFullOverviewBundle,
  signageBoards,
  collabTasks,
  restockOrders = EMPTY_RESTOCK_ORDERS,
  generatingRestock = false,
  storeFilter,
  voiceAlertEnabled,
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
  voicePresetId = DEFAULT_VOICE_PRESET_ID,
  selectedVoiceURI = 'auto',
  speechVoices = EMPTY_SPEECH_VOICES,
  lastSpokenText,
  snoozeQueue,
  onToggleVoiceAlert,
  onChangeOverloadThreshold,
  onChangeVoicePreset,
  onChangeSelectedVoiceURI,
  onRefreshSpeechVoices,
  onPreviewVoiceAlert,
  onGenerateRestockOrder,
  onSelectStore,
  onNavigate,
  onAdvanceOrder,
}) => {
  const [localTrendMetric, setLocalTrendMetric] = useState<'portions' | 'orders'>('portions');
  const trendMetric = controlledTrendMetric ?? localTrendMetric;
  const handleChangeTrendMetric = useCallback(
    (nextMetric: 'portions' | 'orders') => {
      setLocalTrendMetric(nextMetric);
      onChangeTrendMetric?.(nextMetric);
    },
    [onChangeTrendMetric],
  );
  const [compareMode, setCompareMode] = useState(false);
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
  const [copiedRestockId, setCopiedRestockId] = useState<string | null>(null);
  const [selectedCalcTarget, setSelectedCalcTarget] = useState<{
    storeId: StoreId;
    dishId: string;
  } | null>(null);
  const [selectedForecastHour, setSelectedForecastHour] = useState<number | null>(null);
  const [longCycleCompareEnabled, setLongCycleCompareEnabled] = useState(false);
  const [longCycleMode, setLongCycleMode] = useState<LongCycleBaselineMode>('lastWeek');

  useEffect(() => {
    if (!selectedCalcTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedCalcTarget(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedCalcTarget]);

  const activeVoicePreset = useMemo(
    () => getVoicePresetSpec(voicePresetId),
    [voicePresetId],
  );
  const rankedVoices = useMemo(
    () => rankAndFilterSpeechVoices(speechVoices, voicePresetId),
    [speechVoices, voicePresetId],
  );
  const resolvedSpeechConfig = useMemo(
    () => resolveSpeechSynthesisConfig(voicePresetId, selectedVoiceURI, speechVoices),
    [voicePresetId, selectedVoiceURI, speechVoices],
  );
  const metrics =
    precomputedOverviewMetrics ?? precomputedBundle?.overviewMetrics ?? EMPTY_OVERVIEW_METRICS;
  const storeRows =
    precomputedStoreSummaries ?? precomputedBundle?.storeSummaries ?? EMPTY_STORE_SUMMARIES;
  const heatmapRows =
    precomputedHeatmapRows ?? precomputedBundle?.heatmapRows ?? EMPTY_HEATMAP_ROWS;
  const overloadRows = useMemo(
    () => heatmapRows.filter((r) => r.busyLevel === 'overload'),
    [heatmapRows],
  );
  const throughputTrend = precomputedBundle?.throughputTrend ?? EMPTY_THROUGHPUT_TREND;
  const throughputComparison = compareMode ? (precomputedBundle?.throughputComparison ?? null) : null;
  const throughputForecast = precomputedBundle?.throughputForecast ?? EMPTY_THROUGHPUT_FORECAST;
  const aiStockingPlan = precomputedBundle?.aiStockingPlan ?? EMPTY_AI_STOCKING_PLAN;
  const selectedCalcContext = useMemo(() => {
    if (!selectedCalcTarget) return null;
    const storePlan = aiStockingPlan.storePlans.find(
      (sp) => sp.storeId === selectedCalcTarget.storeId,
    );
    if (!storePlan) return null;
    const dishEst = storePlan.dishes.find((d) => d.dishId === selectedCalcTarget.dishId);
    if (!dishEst) return null;
    return { storePlan, dishEst };
  }, [aiStockingPlan, selectedCalcTarget]);
  const forecastWindowPoints = useMemo(
    () => throughputForecast.points.filter((pt) => pt.isForecastWindow),
    [throughputForecast.points],
  );
  const selectedSlotDispatch = useMemo(() => {
    if (selectedForecastHour === null) return null;
    return precomputedBundle?.forecastSlotDispatch?.[selectedForecastHour] ?? null;
  }, [precomputedBundle?.forecastSlotDispatch, selectedForecastHour]);

  useEffect(() => {
    if (selectedForecastHour !== null && !selectedSlotDispatch && onRequestFullOverviewBundle) {
      onRequestFullOverviewBundle();
    }
  }, [selectedForecastHour, selectedSlotDispatch, onRequestFullOverviewBundle]);
  const linkedAnomalyStoreIdSet = useMemo(
    () => new Set<StoreId>(selectedSlotDispatch?.linkedAnomalyStoreIds ?? []),
    [selectedSlotDispatch],
  );
  const handleSelectForecastHour = useCallback((hour: number) => {
    setSelectedForecastHour((prev) => (prev === hour ? null : hour));
  }, []);
  const forecastUnit = trendMetric === 'portions' ? '份' : '单';
  const renderForecastTooltip = useCallback(
    (pt: ThroughputForecastPoint) => (
      <ForecastHoverTooltip
        active
        payload={[{ payload: pt }]}
        unit={forecastUnit}
        anchorTimeLabel={throughputForecast.anchorTimeLabel}
        longCycleCompareEnabled={longCycleCompareEnabled}
        longCycleMode={longCycleMode}
      />
    ),
    [forecastUnit, throughputForecast.anchorTimeLabel, longCycleCompareEnabled, longCycleMode],
  );
  const latestRestockOrder = restockOrders[0] ?? null;

  const handleCopyRestockList = (record: RestockOrderRecord) => {
    const lines = [
      `【何世榴 · AI 峰值补货单 ${record.id}】`,
      `适用范围：${record.scopeLabel}｜高峰窗口：${record.peakTimeLabel}（${record.horizonLabel}）`,
      `预计消耗：${record.totalPredictedPortions} 份｜建议补货：${record.totalRestockPortions} 份｜预估成本：¥${record.estimatedTotalCost}`,
      ...record.items.map(
        (it) =>
          `- [${it.priority}] ${it.storeShortName} · ${it.dishName}：预计消耗 ${it.predictedPortions} 份，补货 ${it.restockQty} 份（含缓冲 +${it.safetyBufferPortions}）`,
      ),
    ];
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(lines.join('\n')).catch(() => {});
    }
    setCopiedRestockId(record.id);
    window.setTimeout(() => {
      setCopiedRestockId((curr) => (curr === record.id ? null : curr));
    }, 2200);
  };

  const liveKitchenOrders = useMemo(() => {
    const scoped = storeFilter === 'all' ? orders : orders.filter((o) => o.storeId === storeFilter);
    return scoped
      .filter((o) => o.status === '待接单' || o.status === '炒制中' || o.status === '待取餐')
      .slice(0, 5);
  }, [orders, storeFilter]);

  const scopedTasks = useMemo(
    () =>
      (storeFilter === 'all'
        ? collabTasks
        : collabTasks.filter((t) => t.storeId === storeFilter)
      ).slice(0, 4),
    [collabTasks, storeFilter],
  );

  const activeSignageCount = useMemo(
    () =>
      signageBoards.filter(
        (b) => b.activeOnScreen && (storeFilter === 'all' || b.storeId === storeFilter),
      ).length,
    [signageBoards, storeFilter],
  );

  const activeStore = storeFilter === 'all' ? null : stores.find((s) => s.id === storeFilter);

  return (
    <div className="space-y-6">
      {/* Flagship Obsidian-Lacquer & Antique-Gold Executive Command Monument */}
      <section
        aria-label="核心经营指标"
        className="yb-card-lacquer yb-stagger-item relative overflow-hidden"
      >
        {/* Subtle Eastern Cloud & Motif Watermarks on Lacquer (Inline SVG — 0 network bytes, non-LCP) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 160 80"
          fill="none"
          className="pointer-events-none select-none absolute -left-6 -top-4 w-36 h-auto text-[#FAF7F2] opacity-[0.07]"
        >
          <path
            d="M8 56c12-18 28-24 44-16 8-14 26-20 42-12 10-8 26-8 38 4 8 8 16 14 22 24H8z"
            stroke="currentColor"
            strokeWidth="2.2"
          />
          <path
            d="M22 68c14-12 28-14 42-6 10-10 26-12 40-4 10-6 22-4 32 10"
            stroke="currentColor"
            strokeWidth="1.6"
          />
        </svg>
        <svg
          aria-hidden="true"
          viewBox="0 0 160 80"
          fill="none"
          className="pointer-events-none select-none absolute -right-6 -top-4 w-36 h-auto text-[#FAF7F2] opacity-[0.07]"
        >
          <path
            d="M152 56c-12-18-28-24-44-16-8-14-26-20-42-12-10-8-26-8-38 4-8 8-16 14-22 24h146z"
            stroke="currentColor"
            strokeWidth="2.2"
          />
          <path
            d="M138 68c-14-12-28-14-42-6-10-10-26-12-40-4-10-6-22-4-32 10"
            stroke="currentColor"
            strokeWidth="1.6"
          />
        </svg>
        <svg
          aria-hidden="true"
          viewBox="0 0 120 84"
          fill="none"
          className="pointer-events-none select-none absolute -right-3 -bottom-5 w-28 h-auto text-[#FAF7F2] opacity-[0.06]"
        >
          <path
            d="M42 10l32 32-32 32-32-32 32-32zm36 0l32 32-32 32-32-32 32-32z"
            stroke="currentColor"
            strokeWidth="2"
          />
        </svg>

        {/* Editorial Top Band */}
        <div className="relative z-10 px-6 pt-5 pb-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {activeStore && (
              <img
                src={activeStore.heroImage}
                alt={activeStore.name}
                width={52}
                height={52}
                decoding="async"
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-xl object-cover ring-1 ring-[#E2C285]/45 shadow-md shrink-0"
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#D7B477] tracking-[0.12em]">
                <span className="inline-flex items-center gap-1.5 font-serif-sc">
                  <span
                    className={`yb-live-dot ${
                      overloadRows.length > 0
                        ? 'bg-[#F07163] text-[#F07163]'
                        : 'bg-[#46B883] text-[#46B883]'
                    }`}
                  />
                  {activeStore ? `${activeStore.city} · ${activeStore.hours}` : '盐帮直营五店 · 实时运营中枢'}
                </span>
                {activeStore && (
                  <span className="px-2 py-0.5 rounded-full bg-[#E2C285]/14 border border-[#E2C285]/35 text-[10px] font-serif-sc text-[#F3DFAF] tracking-normal">
                    {activeStore.seal}
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
                <h1 className="font-serif-sc text-2xl sm:text-[26px] font-bold tracking-[0.06em] text-[#FAF7F2] truncate">
                  {activeStore ? activeStore.name : '经营总览'}
                </h1>
                {!activeStore && (
                  <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full bg-[#E2C285]/12 border border-[#E2C285]/28 text-[10.5px] font-mono-num text-[#E2C285]">
                    {stores.length} 店实时联控
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {overloadRows.length > 0 ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#B53226]/26 border border-[#F07163]/45 text-[#FFD7D2] text-xs font-serif-sc font-bold">
                <Flame className="w-3.5 h-3.5 text-[#F07163]" strokeWidth={2} />
                {overloadRows.length} 家门店超负荷预警
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#2E7D5B]/22 border border-[#46B883]/35 text-[#BFEAD5] text-xs font-serif-sc font-bold">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#46B883]" strokeWidth={2} />
                全线出餐平稳
              </span>
            )}

            {storeFilter !== 'all' ? (
              <button
                type="button"
                onClick={() => onSelectStore('all')}
                className="craft-press inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-serif-sc font-bold text-[#F3DFAF] border border-[#E2C285]/40 bg-[#E2C285]/12 rounded-full hover:bg-[#E2C285]/22 whitespace-nowrap"
              >
                返回全部门店
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('orders')}
                className="craft-press inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-serif-sc font-bold rounded-full yb-btn-vermilion whitespace-nowrap"
              >
                调度后厨
                <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            )}
          </div>
        </div>

        {/* Antique-Gold Hairline Divider */}
        <div className="yb-gold-rule relative z-10 opacity-85" />

        {/* 4-Column Monumental KPI Band */}
        <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2C285]/16">
          <div className="px-6 py-5 group">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-serif-sc tracking-[0.06em] text-[#C6B8A6]">今日营收</span>
              <span className="text-[10px] font-mono-num uppercase tracking-[0.14em] text-[#B68B4C]">
                GMV · CNY
              </span>
            </div>
            <div className="mt-2 font-mono-num tabular-nums text-[30px] leading-tight font-bold yb-text-gold-foil">
              ¥{metrics.totalRevenue.toLocaleString('zh-CN', { minimumFractionDigits: 0 })}
            </div>
            <div className="mt-2 flex items-center gap-2 text-xs text-[#B6A896] font-mono-num tabular-nums">
              <span>{metrics.validOrderCount} 单有效</span>
              <span className="text-[#E2C285]/35">·</span>
              <span>均价 ¥{metrics.avgOrderValue}</span>
            </div>
          </div>

          <div className="px-6 py-5 group">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-serif-sc tracking-[0.06em] text-[#C6B8A6]">后厨待出</span>
              {metrics.pendingKitchenCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#B53226]/30 border border-[#F07163]/40 text-[10px] font-serif-sc font-bold text-[#FFC9C2]">
                  待调度
                </span>
              )}
            </div>
            <div className="mt-2 font-mono-num tabular-nums text-[30px] leading-tight font-bold flex items-baseline gap-1.5">
              <span className={metrics.pendingKitchenCount > 0 ? 'text-[#F27A6C]' : 'text-[#FAF7F2]'}>
                {metrics.pendingKitchenCount}
              </span>
              <span className="text-sm font-serif-sc font-normal text-[#B6A896]">单</span>
            </div>
            <div className="mt-2 text-xs text-[#B6A896]">
              在投水牌 <span className="font-mono-num tabular-nums text-[#E2C285] font-semibold">{activeSignageCount}</span> 块
            </div>
          </div>

          <div className="px-6 py-5 group">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-serif-sc tracking-[0.06em] text-[#C6B8A6]">在售菜品</span>
              <span className="text-[10px] font-mono-num text-[#B68B4C]">SKU</span>
            </div>
            <div className="mt-2 font-mono-num tabular-nums text-[30px] leading-tight font-bold text-[#FAF7F2] flex items-baseline gap-1">
              <span>{metrics.totalDishCount - metrics.soldOutDishCount}</span>
              <span className="text-base font-normal text-[#8E8173]">/ {metrics.totalDishCount}</span>
            </div>
            <div className="mt-2 text-xs">
              {metrics.soldOutDishCount > 0 ? (
                <span className="inline-flex items-center gap-1 text-[#F2B366] font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#F2B366]" />
                  估清 {metrics.soldOutDishCount} 道
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[#6BD0A2] font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#46B883]" />
                  全部在售
                </span>
              )}
            </div>
          </div>

          <div className="px-6 py-5 group">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-serif-sc tracking-[0.06em] text-[#C6B8A6]">储值余额</span>
              <span className="text-[10px] font-serif-sc text-[#D7B477]">盐引池</span>
            </div>
            <div className="mt-2 font-mono-num tabular-nums text-[30px] leading-tight font-bold text-[#FAF7F2]">
              ¥{metrics.totalStoredBalance.toLocaleString('zh-CN')}
            </div>
            <div className="mt-2 flex items-center gap-2 text-xs text-[#B6A896] font-mono-num tabular-nums">
              <span>会员 {metrics.memberCount} 位</span>
              <span className="text-[#E2C285]/35">·</span>
              <span className="text-[#E2C285]">盐引卡 {metrics.activeSaltPassCount} 位</span>
            </div>
          </div>
        </div>
      </section>

      {/* Live Store Throughput Heatmap */}
      <section
        aria-label="门店实时热力图"
        className="yb-card-elevated yb-stagger-item overflow-hidden flex flex-col"
      >
        <div className="px-5 py-3.5 bg-gradient-to-r from-[#FAF6EE] via-[#FDFBF6] to-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-[#1A1715] text-[#E2C285] flex items-center justify-center shadow-xs shrink-0">
              <Flame className="w-3.5 h-3.5" strokeWidth={2} />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-serif-sc text-base font-bold tracking-[0.03em] text-[#1A1715]">
                  门店实时热力图
                </h2>
                {overloadRows.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#B53226] text-[#FAF7F2] text-[11px] font-serif-sc font-bold shadow-xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#FFD2CC]" />
                    {overloadRows.length} 家超负荷
                  </span>
                )}
              </div>
            </div>
            {voiceAlertEnabled && lastSpokenText && (
              <span
                role="status"
                aria-live="polite"
                className="text-xs text-[var(--brand-primary)] font-medium"
              >
                {lastSpokenText}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {voiceAlertEnabled && snoozeQueue.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-serif-sc font-bold border border-[#DFD3BD] bg-[#EFE8D8] text-[#5C5145]">
                <BellOff className="w-3 h-3 text-[#8E8173]" />
                静音队列 {snoozeQueue.length} 家
              </span>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={compareMode}
              aria-label="对比视角开关"
              onClick={() => setCompareMode((prev) => !prev)}
              className={`craft-press inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-serif-sc font-bold border transition ${
                compareMode
                  ? 'yb-btn-lacquer'
                  : 'bg-[#F3ECE0] text-[#4C3F31] border-[#DFD3BD] hover:bg-[#EAE0CE] hover:border-[#C5AD85]'
              }`}
            >
              <GitCompareArrows
                className={`w-3.5 h-3.5 ${compareMode ? 'text-[#E2C285]' : 'text-[#8E8173]'}`}
                strokeWidth={1.8}
              />
              <span>对比视角</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono-num ${
                  compareMode
                    ? 'bg-[#B53226] text-[#FAF7F2]'
                    : 'bg-[#FCFBF8] text-[#786D61] border border-[#E5DCCB]'
                }`}
              >
                {compareMode ? 'ON' : 'OFF'}
              </span>
            </button>
            {onChangeOverloadThreshold && (
              <div
                data-testid="alert-sensitivity-control"
                className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F3ECE0] border border-[#DFD3BD] text-xs"
                title={`当前吞吐量 ≥ ${overloadThresholdPct}% 时触发超负荷语音告警`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#8C6429] shrink-0" strokeWidth={1.8} />
                <label
                  htmlFor="alert-sensitivity-slider"
                  className="font-serif-sc font-bold text-[#4C3F31] whitespace-nowrap cursor-pointer"
                >
                  告警灵敏度
                </label>
                <input
                  id="alert-sensitivity-slider"
                  type="range"
                  min={MIN_OVERLOAD_THRESHOLD_PCT}
                  max={MAX_OVERLOAD_THRESHOLD_PCT}
                  step={5}
                  value={overloadThresholdPct}
                  onChange={(e) => onChangeOverloadThreshold(Number(e.target.value))}
                  aria-label="告警灵敏度阈值百分比"
                  data-testid="alert-sensitivity-slider"
                  className="w-20 sm:w-24 h-1.5 accent-[#B53226] cursor-pointer"
                />
                <span
                  data-testid="alert-sensitivity-value"
                  className="px-2 py-0.5 rounded-full bg-[#FCFBF8] border border-[#DFD3BD] text-[10px] font-mono-num font-bold text-[#B53226] tabular-nums whitespace-nowrap"
                >
                  ≥{overloadThresholdPct}%
                </span>
                <span className="hidden sm:inline text-[10px] font-serif-sc text-[#786D61] whitespace-nowrap">
                  {overloadThresholdPct <= 80
                    ? '高敏'
                    : overloadThresholdPct <= 105
                      ? '标准'
                      : '防误报'}
                </span>
              </div>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={voiceAlertEnabled}
              aria-label="语音播报开关"
              onClick={onToggleVoiceAlert}
              className={`craft-press inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-serif-sc font-bold border transition ${
                voiceAlertEnabled
                  ? 'yb-btn-lacquer'
                  : 'bg-[#F3ECE0] text-[#4C3F31] border-[#DFD3BD] hover:bg-[#EAE0CE] hover:border-[#C5AD85]'
              }`}
            >
              {voiceAlertEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-[#E2C285]" strokeWidth={1.8} />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-[#8E8173]" strokeWidth={1.8} />
              )}
              <span>语音播报</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono-num ${
                  voiceAlertEnabled
                    ? 'bg-[#B53226] text-[#FAF7F2]'
                    : 'bg-[#FCFBF8] text-[#786D61] border border-[#E5DCCB]'
                }`}
              >
                {voiceAlertEnabled ? 'ON' : 'OFF'}
              </span>
            </button>
            {onChangeVoicePreset && (
              <button
                type="button"
                data-testid="voice-settings-toggle"
                aria-expanded={voiceSettingsOpen}
                aria-label="语音播报设置"
                onClick={() => setVoiceSettingsOpen((prev) => !prev)}
                className={`craft-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-serif-sc font-bold border transition ${
                  voiceSettingsOpen
                    ? 'yb-btn-lacquer'
                    : 'bg-[#F3ECE0] text-[#4C3F31] border-[#DFD3BD] hover:bg-[#EAE0CE] hover:border-[#C5AD85]'
                }`}
              >
                <AudioLines
                  className={`w-3.5 h-3.5 ${voiceSettingsOpen ? 'text-[#E2C285]' : 'text-[#8E8173]'}`}
                  strokeWidth={1.8}
                />
                <span>语音播报设置</span>
                <span
                  className={`px-2 py-0.2 rounded-full text-[10px] font-normal ${
                    voiceSettingsOpen
                      ? 'bg-[#2C2621] text-[#E2C285]'
                      : 'bg-[#FCFBF8] text-[#6E6050] border border-[#E5DCCB]'
                  }`}
                >
                  {activeVoicePreset.label}
                </span>
              </button>
            )}
          </div>
        </div>

        {voiceSettingsOpen && onChangeVoicePreset && (
          <div
            data-testid="voice-settings-panel"
            aria-label="语音播报设置"
            className="yb-modal-enter px-5 py-4 bg-[#F7F1E5]/85 border-b border-[#E5DCCB] space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-serif-sc text-xs font-bold text-[#1A1715]">
                    语音播报设置 · 音色预设
                  </span>
                  <span className="text-[11px] text-[#786D61]">
                    {activeVoicePreset.tagline}
                  </span>
                </div>
              </div>
              {onPreviewVoiceAlert && (
                <button
                  type="button"
                  data-testid="voice-preview-btn"
                  onClick={onPreviewVoiceAlert}
                  className="craft-press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full yb-btn-lacquer text-xs font-serif-sc font-bold transition whitespace-nowrap"
                >
                  <Play className="w-3 h-3 text-[#E2C285]" />
                  试听当前音色
                </button>
              )}
            </div>

            {/* Voice Style Presets */}
            <div
              data-testid="voice-preset-group"
              role="radiogroup"
              aria-label="音色预设"
              className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
            >
              {VOICE_PRESETS.map((preset) => {
                const active = preset.id === voicePresetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`voice-preset-${preset.id}`}
                    onClick={() => onChangeVoicePreset(preset.id)}
                    className={`craft-press text-left p-3 rounded-xl border transition ${
                      active
                        ? 'bg-[#FCFBF8] border-[#B53226] ring-1 ring-[#B53226]/30 shadow-xs'
                        : 'bg-[#FAF6EE] border-[#DFD3BD] hover:bg-[#FCFBF8] hover:border-[#B68B4C]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-serif-sc text-xs font-bold text-[#1A1715]">
                        {preset.label}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono-num tabular-nums ${
                          active
                            ? 'bg-[#B53226] text-[#FAF7F2]'
                            : 'bg-[#EFE8D8] text-[#6E6050]'
                        }`}
                      >
                        {preset.rate.toFixed(2)}x · {preset.pitch.toFixed(2)}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[#786D61] leading-snug">
                      {preset.tagline}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Web Speech API Voice Enumeration */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                <label
                  htmlFor="voice-api-select"
                  className="text-xs font-serif-sc font-bold text-[#4C3F31] whitespace-nowrap"
                >
                  系统音色 (Web Speech)
                </label>
                <select
                  id="voice-api-select"
                  data-testid="voice-select"
                  value={selectedVoiceURI}
                  onChange={(e) => onChangeSelectedVoiceURI?.(e.target.value)}
                  className="flex-1 min-w-[200px] max-w-md px-3 py-1.5 rounded-lg bg-[#FCFBF8] border border-[#DFD3BD] text-xs text-[#1A1715] focus:outline-none focus:border-[#B53226]"
                >
                  <option value="auto">
                    自动匹配推荐音色（{resolvedSpeechConfig.matchedVoiceName}）
                  </option>
                  {rankedVoices.map((voice) => (
                    <option key={voice.voiceURI} value={voice.voiceURI}>
                      {voice.displayLabel}
                    </option>
                  ))}
                </select>
                {onRefreshSpeechVoices && (
                  <button
                    type="button"
                    data-testid="voice-refresh-btn"
                    onClick={onRefreshSpeechVoices}
                    className="craft-press inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] border border-[#DFD3BD] text-[11px] font-serif-sc font-bold text-[#5C5145] transition whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3" />
                    刷新音色
                  </button>
                )}
              </div>
              <span
                data-testid="voice-count-status"
                className="text-[11px] text-[#786D61] font-mono-num"
              >
                {rankedVoices.length > 0
                  ? `已枚举 ${rankedVoices.length} 个系统音色`
                  : '当前浏览器未暴露系统音色，已启用语速音调调制与提示音兜底'}
              </span>
            </div>
          </div>
        )}

        <div className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3.5 flex-1 content-start">
          {heatmapRows.map((cell) => {
            const isSelected = storeFilter === cell.storeId;
            const snoozeItem = voiceAlertEnabled
              ? snoozeQueue.find((s) => s.storeId === cell.storeId)
              : undefined;
            const heatStyle =
              cell.busyLevel === 'overload'
                ? 'bg-gradient-to-b from-[#FFF6F5] to-[#FDF2F0] border-[#B53226]/45'
                : cell.busyLevel === 'busy'
                  ? 'bg-gradient-to-b from-[#FFFCF5] to-[#FDF6E8] border-[#C58A2A]/40'
                  : cell.busyLevel === 'moderate'
                    ? 'bg-gradient-to-b from-[#FDFCF9] to-[#F8F2E7] border-[#E2D6C1]'
                    : 'bg-gradient-to-b from-[#FAFDFB] to-[#F0F7F3] border-[#2E7D5B]/30';
            const topAccent =
              cell.busyLevel === 'overload'
                ? 'bg-gradient-to-r from-[#C83E30] via-[#B53226] to-[#E0685A]'
                : cell.busyLevel === 'busy'
                  ? 'bg-gradient-to-r from-[#C58A2A] to-[#E2C285]'
                  : cell.busyLevel === 'moderate'
                    ? 'bg-gradient-to-r from-[#B68B4C] to-[#D9BC84]'
                    : 'bg-gradient-to-r from-[#2E7D5B] to-[#56A884]';
            const badgeStyle =
              cell.busyLevel === 'overload'
                ? 'bg-[#B53226] text-[#FAF7F2] shadow-2xs'
                : cell.busyLevel === 'busy'
                  ? 'bg-[#B45309] text-[#FAF7F2]'
                  : cell.busyLevel === 'moderate'
                    ? 'bg-[#EFE8D8] text-[#6E6050] border border-[#DFD3BD]'
                    : 'bg-[#E5F3EB] text-[#1E5B41] border border-[#2E7D5B]/25';
            const barStyle =
              cell.busyLevel === 'overload'
                ? 'bg-gradient-to-r from-[#C83E30] to-[#B53226]'
                : cell.busyLevel === 'busy'
                  ? 'bg-gradient-to-r from-[#C58A2A] to-[#B45309]'
                  : cell.busyLevel === 'moderate'
                    ? 'bg-gradient-to-r from-[#C9A66B] to-[#B68B4C]'
                    : 'bg-gradient-to-r from-[#3D966F] to-[#2E7D5B]';
            const pctTextColor =
              cell.busyLevel === 'overload'
                ? 'text-[#B53226]'
                : cell.busyLevel === 'busy'
                  ? 'text-[#9A470A]'
                  : 'text-[#1A1715]';

            const isAnomalyHighlighted = linkedAnomalyStoreIdSet.has(cell.storeId);

            return (
              <button
                key={cell.storeId}
                type="button"
                data-testid={`heatmap-store-card-${cell.storeId}`}
                data-anomaly-highlighted={isAnomalyHighlighted ? 'true' : 'false'}
                onClick={() => onSelectStore(isSelected ? 'all' : cell.storeId)}
                title={`实时在厨 ${cell.activePortionCount} 份 / 门店产能上限 ${cell.kitchenCapacity} · 今日已完成 ${cell.completedCount} 单`}
                className={`yb-card-interactive yb-shimmer-accent relative overflow-hidden text-left p-4 pt-4.5 rounded-xl border ${heatStyle} ${
                  isAnomalyHighlighted
                    ? 'ring-2 ring-[#B53226] border-[#B53226] shadow-md'
                    : isSelected
                      ? 'ring-2 ring-[#B68B4C] border-[#B68B4C] shadow-sm'
                      : ''
                }`}
              >
                <span className={`absolute top-0 left-0 right-0 h-[3px] ${topAccent}`} />

                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif-sc font-bold text-[15px] text-[#1A1715] truncate">
                    {cell.shortName}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {snoozeItem && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono-num bg-[#EFE8D8] text-[#5C5145] border border-[#DFD3BD]">
                        静音{snoozeItem.remainingMinutes}m
                      </span>
                    )}
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-serif-sc font-bold ${badgeStyle}`}>
                      {cell.busyLevel === 'overload' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[#FFD2CC]" />
                      )}
                      {cell.busyLabel}
                    </span>
                  </div>
                </div>

                {isAnomalyHighlighted && selectedSlotDispatch && (
                  <div
                    data-testid={`heatmap-anomaly-badge-${cell.storeId}`}
                    className="mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#B53226] text-[#FAF7F2] text-[10px] font-serif-sc font-bold"
                  >
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    关联待处理异常 · {selectedSlotDispatch.timeLabel}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span className={`font-mono-num tabular-nums text-2xl font-bold tracking-tight ${pctTextColor}`}>
                    {cell.rawLoadPct}%
                  </span>
                  <span className="text-[11px] font-mono-num tabular-nums text-[#6E6050] whitespace-nowrap">
                    在厨 <strong className="text-[#1A1715]">{cell.activeCount}</strong> 单 · {cell.activePortionCount} 份
                  </span>
                </div>

                <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#E8DFCE]/90 overflow-hidden">
                  <div
                    style={{ transform: `scaleX(${Math.max(8, Math.min(100, cell.loadPct)) / 100})` }}
                    className={`h-full w-full origin-left rounded-full ${barStyle} transition-transform duration-300 will-change-transform`}
                  />
                </div>

                <div className="mt-2.5 pt-2 border-t border-[#E5DCCB]/65 flex items-center justify-between gap-2 text-[11px] text-[#786D61]">
                  <span className="font-mono-num tabular-nums whitespace-nowrap">
                    产能 {cell.kitchenCapacity} · 已完 {cell.completedCount}
                  </span>
                  <span
                    className={`whitespace-nowrap shrink-0 ${
                      isSelected
                        ? 'text-[#8C6429] font-serif-sc font-bold'
                        : 'text-[#8E8173] font-serif-sc'
                    }`}
                  >
                    {isSelected ? '当前隔离筛选' : '点击切店'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Unified Two-Row 今日吞吐量预测 Board: Row 1 = Dynamic 4h Forecast Chart, Row 2 = Live AI Stocking Plan Snapshot */}
      <section
        aria-label="今日吞吐量预测"
        data-testid="throughput-forecast-panel"
        className="yb-card-elevated yb-stagger-item overflow-hidden"
      >
        {/* Unified Forecast Board Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-[#FAF6EE] via-[#FDFBF6] to-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[#1A1715] text-[#E2C285] flex items-center justify-center shadow-xs shrink-0">
              <Sparkles className="w-3.5 h-3.5" strokeWidth={2} />
            </span>
            <h2 className="font-serif-sc text-base font-bold tracking-[0.03em] text-[#1A1715]">
              今日吞吐量预测
            </h2>
            <span className="px-2.5 py-0.5 rounded-full bg-[#1A1715] text-[#E2C285] border border-[#E2C285]/35 text-[10.5px] font-mono-num font-bold shrink-0">
              AI 未来4h
            </span>
            <span className="hidden xl:inline text-xs text-[#786D61]">
              折线预测与 AI 备货方案实时联动 · 点击菜品可查预计消耗算理
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Long-Cycle Period Comparison Toggle (上周同期 / 去年同期) */}
            <button
              type="button"
              role="switch"
              aria-checked={longCycleCompareEnabled}
              aria-label="同期对比开关"
              data-testid="forecast-period-compare-toggle"
              onClick={() => setLongCycleCompareEnabled((prev) => !prev)}
              className={`craft-press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-serif-sc font-bold border transition cursor-pointer ${
                longCycleCompareEnabled
                  ? 'yb-btn-lacquer'
                  : 'bg-[#F3ECE0] text-[#4C3F31] border-[#DFD3BD] hover:bg-[#EAE0CE] hover:border-[#C5AD85]'
              }`}
            >
              <GitCompareArrows
                className={`w-3.5 h-3.5 ${
                  longCycleCompareEnabled ? 'text-[#E2C285]' : 'text-[#8E8173]'
                }`}
                strokeWidth={1.8}
              />
              <span>同期对比</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono-num ${
                  longCycleCompareEnabled
                    ? 'bg-[#B53226] text-[#FAF7F2]'
                    : 'bg-[#FCFBF8] text-[#786D61] border border-[#E5DCCB]'
                }`}
              >
                {longCycleCompareEnabled ? 'ON' : 'OFF'}
              </span>
            </button>

            {longCycleCompareEnabled && (
              <div
                role="radiogroup"
                aria-label="长周期对比维度"
                data-testid="forecast-period-mode-group"
                className="inline-flex items-center rounded-full bg-[#EFE8D8] border border-[#DFD3BD] p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={longCycleMode === 'lastWeek'}
                  data-testid="forecast-period-lastWeek"
                  onClick={() => setLongCycleMode('lastWeek')}
                  className={`px-2.5 py-0.5 rounded-full font-serif-sc font-bold transition cursor-pointer ${
                    longCycleMode === 'lastWeek'
                      ? 'bg-[#3B5B8C] text-[#FAF7F2] shadow-xs'
                      : 'text-[#5C5145] hover:text-[#1A1715]'
                  }`}
                >
                  上周同期
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={longCycleMode === 'lastYear'}
                  data-testid="forecast-period-lastYear"
                  onClick={() => setLongCycleMode('lastYear')}
                  className={`px-2.5 py-0.5 rounded-full font-serif-sc font-bold transition cursor-pointer ${
                    longCycleMode === 'lastYear'
                      ? 'bg-[#2E7D5B] text-[#FAF7F2] shadow-xs'
                      : 'text-[#5C5145] hover:text-[#1A1715]'
                  }`}
                >
                  去年同期
                </button>
              </div>
            )}

            {longCycleCompareEnabled && (
              <span
                data-testid="forecast-period-delta-badge"
                className={`px-2.5 py-0.5 rounded-full border text-[10.5px] font-mono-num font-bold tabular-nums ${
                  longCycleMode === 'lastWeek'
                    ? 'bg-[#EEF3FA] border-[#3B5B8C]/35 text-[#2D4770]'
                    : 'bg-[#EEF7F2] border-[#2E7D5B]/35 text-[#1E5B41]'
                }`}
              >
                {longCycleMode === 'lastWeek'
                  ? `较上周 ${throughputForecast.vsLastWeekPct >= 0 ? '+' : ''}${throughputForecast.vsLastWeekPct}%`
                  : `较去年 ${throughputForecast.vsLastYearPct >= 0 ? '+' : ''}${throughputForecast.vsLastYearPct}%`}
              </span>
            )}

            <span
              data-testid="forecast-volatility-badge"
              className={`px-2.5 py-0.5 rounded-full border text-[10.5px] font-mono-num font-bold tabular-nums ${
                throughputForecast.highUncertaintyTimes.length > 0
                  ? 'bg-[#FDF4E5] border-[#C58A2A]/40 text-[#8A5A12]'
                  : 'bg-[#EEF7F2] border-[#2E7D5B]/35 text-[#1E5B41]'
              }`}
              title={
                throughputForecast.highUncertaintyTimes.length > 0
                  ? `不确定性较高时段：${throughputForecast.highUncertaintyTimes.join('、')}`
                  : '历史吞吐波动平稳，预测置信区间收敛'
              }
            >
              波动率 ±{throughputForecast.historicalVolatilityPct}%
            </span>
            <span className="yb-seal-gold text-[11px]">
              {throughputForecast.scopeLabel}
            </span>
          </div>
        </div>

        {/* Two-Row Card Stack */}
        <div className="p-4 sm:p-5 space-y-4 bg-[#F7F3EB]/45">
          {/* Row 1 Card: Future 4-Hour Dynamic Throughput Forecast Line Chart */}
          <div
            data-testid="forecast-row-chart"
            className="yb-card-xuan overflow-hidden"
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[#E8DFCE] border-b border-[#E5DCCB] bg-[#FAF6EE]/65">
              <div className="px-4 py-3">
                <div className="text-[11px] font-serif-sc text-[#786D61]">
                  未来 4h 预估 ({throughputForecast.horizonLabel})
                </div>
                <div className="mt-1 flex items-baseline gap-2 font-mono-num tabular-nums">
                  <strong className="text-lg text-[#B53226]">
                    +{throughputForecast.forecast4hTotal}{' '}
                    {trendMetric === 'portions' ? '份' : '单'}
                  </strong>
                  <span className="text-[11px] text-[#8E8173]">
                    较昨日 {throughputForecast.momentumPct >= 0 ? '+' : ''}
                    {throughputForecast.momentumPct}%
                  </span>
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] font-serif-sc text-[#786D61]">预测余峰时段</div>
                <div className="mt-1 flex items-baseline gap-2 font-mono-num tabular-nums">
                  <strong className="text-lg text-[#1A1715]">
                    {throughputForecast.peakForecastTime}
                  </strong>
                  <span className="text-[11px] text-[#8E8173]">
                    预估 {throughputForecast.peakForecastValue}{' '}
                    {trendMetric === 'portions' ? '份' : '单'}
                  </span>
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] font-serif-sc text-[#786D61]">高不确定性时段</div>
                <div className="mt-1.5 text-xs font-mono-num tabular-nums font-bold text-[#A35418] truncate">
                  {throughputForecast.highUncertaintyTimes.length > 0
                    ? throughputForecast.highUncertaintyTimes.join(' / ')
                    : '全时段波动平稳'}
                </div>
              </div>
              <div className="px-4 py-3 min-w-0">
                <div className="text-[11px] font-serif-sc text-[#786D61]">提前备货重点</div>
                <div className="mt-1.5 text-xs font-medium text-[#1A1715] truncate">
                  {throughputForecast.prepTargets.length > 0
                    ? throughputForecast.prepTargets
                        .slice(0, 2)
                        .map((p) => `${p.name}×${p.suggestedQty}`)
                        .join(' · ')
                    : '按常规晚市备料'}
                </div>
              </div>
            </div>

            <div
              data-testid="forecast-chart-container"
              className="w-full h-[256px] px-3 pt-2 pb-1 bg-[#FCFBF8]"
            >
              <ForecastPrecisionChart
                points={throughputForecast.points}
                anchorTimeLabel={throughputForecast.anchorTimeLabel}
                selectedHour={selectedSlotDispatch?.targetHour ?? null}
                unit={forecastUnit}
                longCycleCompareEnabled={longCycleCompareEnabled}
                longCycleMode={longCycleMode}
                onSelectHour={handleSelectForecastHour}
                renderTooltip={renderForecastTooltip}
              />
            </div>

            {/* Interactive AI Forecast Slot Strip & Synchronized Dispatch Priority Recommendation List */}
            <div
              data-testid="forecast-dispatch-priority-panel"
              className="border-t border-[#E5DCCB] bg-[#FAF6EE]/80"
            >
              <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-2 min-w-0 text-[#5C5145]">
                  <span className="font-serif-sc font-bold text-[#1A1715]">
                    {selectedSlotDispatch
                      ? `调配优先级推荐列表 · ${selectedSlotDispatch.timeLabel}`
                      : '点击上方 AI 虚线节点，高亮待处理异常门店并生成调配优先级推荐'}
                  </span>
                  {selectedSlotDispatch && (
                    <span
                      data-testid="dispatch-linked-anomaly-count"
                      className={`px-2 py-0.5 rounded-full text-[10px] font-serif-sc font-bold ${
                        selectedSlotDispatch.anomalyCount > 0
                          ? 'bg-[#B53226] text-[#FAF7F2]'
                          : 'yb-seal-jade'
                      }`}
                    >
                      {selectedSlotDispatch.anomalyCount > 0
                        ? `关联 ${selectedSlotDispatch.anomalyCount} 家待处理异常门店`
                        : '该时段暂无异常积压'}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {forecastWindowPoints.map((pt) => {
                    const isPicked = selectedSlotDispatch?.targetHour === pt.hour;
                    return (
                      <button
                        key={pt.hour}
                        type="button"
                        data-testid={`forecast-slot-pill-${pt.hour}`}
                        onClick={() => handleSelectForecastHour(pt.hour)}
                        className={`craft-press px-2.5 py-0.5 rounded-full text-[10.5px] font-mono-num tabular-nums font-bold border transition cursor-pointer ${
                          isPicked
                            ? 'bg-[#B53226] text-[#FAF7F2] border-[#B53226] shadow-xs'
                            : 'bg-[#FCFBF8] text-[#5C5145] border-[#DFD3BD] hover:border-[#B53226]/55 hover:text-[#B53226]'
                        }`}
                      >
                        {pt.time}
                      </button>
                    );
                  })}
                  {selectedSlotDispatch && (
                    <button
                      type="button"
                      data-testid="clear-forecast-slot-btn"
                      onClick={() => setSelectedForecastHour(null)}
                      className="px-2 py-0.5 rounded-full text-[10.5px] text-[#786D61] hover:text-[#1A1715] hover:bg-[#EFE8D8] transition cursor-pointer"
                    >
                      收起
                    </button>
                  )}
                </div>
              </div>

              {selectedSlotDispatch && (
                <div
                  data-testid="forecast-dispatch-priority-list"
                  className="px-4 pb-3.5 pt-1 space-y-2"
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                    {selectedSlotDispatch.items.map((item) => (
                      <div
                        key={item.storeId}
                        data-testid={`dispatch-priority-row-${item.storeId}`}
                        data-anomaly-linked={item.isAnomalyLinked ? 'true' : 'false'}
                        className={`rounded-xl border px-3.5 py-3 flex flex-col justify-between gap-2 transition ${
                          item.priority === 'P1'
                            ? 'bg-[#FFF5F4] border-[#B53226]/50 shadow-xs'
                            : item.priority === 'P2'
                              ? 'bg-[#FFFBF1] border-[#C58A2A]/45'
                              : 'bg-[#FCFBF8] border-[#E5DCCB]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-serif-sc font-bold shrink-0 ${
                                RESTOCK_PRIORITY_BADGE[item.priority]
                              }`}
                            >
                              {item.priorityLabel}
                            </span>
                            <span className="font-serif-sc text-xs font-bold text-[#1A1715] truncate">
                              {item.shortName}
                            </span>
                            {item.isAnomalyLinked && (
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[#B53226]/12 text-[#B53226] text-[10px] font-serif-sc font-bold shrink-0">
                                待处理异常
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => onSelectStore(item.storeId)}
                            className="text-[10.5px] font-serif-sc font-bold text-[#B53226] hover:underline shrink-0 cursor-pointer"
                          >
                            切店核查
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono-num tabular-nums text-[#5C5145]">
                          <span>
                            当前 <strong className="text-[#1A1715]">{item.currentLoadPct}%</strong>
                          </span>
                          <span className="text-[#B68B4C]">→</span>
                          <span>
                            {selectedSlotDispatch.timeLabel} 预估{' '}
                            <strong
                              className={
                                item.priority === 'P1'
                                  ? 'text-[#B53226]'
                                  : item.priority === 'P2'
                                    ? 'text-[#A35418]'
                                    : 'text-[#1E5B41]'
                              }
                            >
                              {item.projectedLoadPct}%
                            </strong>
                          </span>
                          <span className="text-[#8E8173]">
                            (新增 {item.slotForecastPortions} 份 · 上限 {item.confidenceUpperPortions})
                          </span>
                        </div>

                        <p className="text-[11px] text-[#4C3F31] leading-snug">
                          {item.recommendedAction}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Row 2 Card: Live-Updated AI Stocking Plan Snapshot (Clickable Dishes for Calculation Logic) */}
          <div
            aria-label="AI 备货方案快照"
            data-testid="ai-stocking-plan-board"
            className="yb-card-xuan overflow-hidden"
          >
            <div className="px-4 py-3.5 bg-gradient-to-r from-[#FAF6EE] via-[#FDFBF6] to-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h3 className="font-serif-sc text-sm font-bold text-[#1A1715] inline-flex items-center gap-1.5">
                  <PackageCheck className="w-4 h-4 text-[var(--brand-primary)] shrink-0" strokeWidth={1.8} />
                  AI 备货方案快照
                </h3>
                <span className="yb-seal-jade text-[10px]">
                  <span className="yb-live-dot bg-[#2E7D5B] text-[#2E7D5B]" />
                  实时更新
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#1A1715] text-[#E2C285] border border-[#E2C285]/30 text-[10.5px] font-mono-num tabular-nums font-bold">
                  锚定高峰 {aiStockingPlan.peakTimeLabel} · 预估 {aiStockingPlan.peakVolume} 份
                </span>
                <span className="text-xs text-[#6E6050]">
                  核心招牌菜预计消耗{' '}
                  <strong className="font-mono-num tabular-nums text-[#1A1715]">
                    {aiStockingPlan.totalPredictedPortions}
                  </strong>{' '}
                  份（含缓冲补货{' '}
                  <strong className="font-mono-num tabular-nums text-[#B53226]">
                    {aiStockingPlan.totalRestockPortions}
                  </strong>{' '}
                  份 · 成本 ¥{aiStockingPlan.estimatedTotalCost.toLocaleString('zh-CN')}）
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {restockOrders.length > 0 && (
                  <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full yb-seal-jade text-[11px] font-mono-num tabular-nums">
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    已生成 {restockOrders.length} 单
                  </span>
                )}
                {onGenerateRestockOrder && (
                  <button
                    type="button"
                    data-testid="generate-restock-order-btn"
                    disabled={generatingRestock || aiStockingPlan.storePlans.length === 0}
                    onClick={() => void onGenerateRestockOrder()}
                    className="craft-press inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full yb-btn-vermilion text-xs font-serif-sc font-bold transition disabled:opacity-60 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" strokeWidth={1.9} />
                    {generatingRestock ? '生成补货单中...' : '一键生成补货单'}
                  </button>
                )}
              </div>
            </div>

            {/* Store-by-Store Core Signature Dish Snapshot Cards */}
            <div
              className={`p-4 grid gap-3.5 ${
                aiStockingPlan.storePlans.length === 1
                  ? 'grid-cols-1'
                  : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
              }`}
            >
              {aiStockingPlan.storePlans.map((storePlan) => {
                const isStockingAnomalyLinked = linkedAnomalyStoreIdSet.has(storePlan.storeId);
                return (
                <div
                  key={storePlan.storeId}
                  data-testid={`stocking-store-card-${storePlan.storeId}`}
                  data-anomaly-highlighted={isStockingAnomalyLinked ? 'true' : 'false'}
                  className={`rounded-xl bg-[#FCFBF8] border overflow-hidden flex flex-col transition shadow-2xs ${
                    isStockingAnomalyLinked
                      ? 'border-[#B53226] ring-2 ring-[#B53226]/45 shadow-sm'
                      : 'border-[#E5DCCB] hover:border-[#C9B38C]'
                  }`}
                >
                  <div className="px-3.5 py-3 bg-[#FAF6EE]/90 border-b border-[#E5DCCB] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-serif-sc text-sm font-bold text-[#1A1715] truncate">
                          {storePlan.shortName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-serif-sc font-bold shrink-0 ${
                            RESTOCK_PRIORITY_BADGE[storePlan.priority]
                          }`}
                        >
                          {storePlan.priorityLabel}
                        </span>
                        {isStockingAnomalyLinked && selectedSlotDispatch && (
                          <span
                            data-testid={`stocking-anomaly-badge-${storePlan.storeId}`}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#B53226] text-[#FAF7F2] text-[10px] font-serif-sc font-bold shrink-0"
                          >
                            <AlertTriangle className="w-2.5 h-2.5" />
                            {selectedSlotDispatch.timeLabel} 异常关联
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#786D61] font-mono-num tabular-nums mt-0.5">
                        高峰 {storePlan.peakTimeLabel}（{storePlan.peakVolume} 份）· 4h 预估{' '}
                        {storePlan.forecast4hPortions} 份
                      </div>
                    </div>
                    <div className="text-right font-mono-num tabular-nums shrink-0">
                      <div className="text-xs font-bold text-[#B53226]">
                        补货 {storePlan.totalRestockPortions} 份
                      </div>
                      <div className="text-[10px] text-[#786D61]">
                        成本 ¥{storePlan.estimatedCost}
                      </div>
                    </div>
                  </div>

                  <div className="divide-y divide-[#EDE4D4] bg-[#FCFBF8] flex-1">
                    {storePlan.dishes.map((dishEst) => {
                      const isActiveDish =
                        selectedCalcTarget?.storeId === storePlan.storeId &&
                        selectedCalcTarget?.dishId === dishEst.dishId;
                      return (
                        <button
                          key={dishEst.dishId}
                          type="button"
                          data-testid={`stocking-dish-btn-${storePlan.storeId}-${dishEst.dishId}`}
                          aria-label={`查看 ${storePlan.shortName} ${dishEst.dishName} 预计消耗计算逻辑`}
                          onClick={() =>
                            setSelectedCalcTarget({
                              storeId: storePlan.storeId,
                              dishId: dishEst.dishId,
                            })
                          }
                          className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs transition cursor-pointer group ${
                            isActiveDish
                              ? 'bg-[#FDF4E5]/85 ring-1 ring-inset ring-[#C58A2A]/45'
                              : 'hover:bg-[#FAF6EE]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-[#1A1715] group-hover:text-[#B53226] truncate transition">
                                {dishEst.dishName}
                              </span>
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-[5px] bg-[#EFE8D8] group-hover:bg-[#E5DCCB] text-[10px] text-[#7D5B29] shrink-0 transition">
                                <Calculator className="w-2.5 h-2.5" />
                                算理
                              </span>
                            </div>
                            <div className="text-[10.5px] text-[#8E8173] truncate mt-0.5">
                              {dishEst.tag} · 预计占比 {dishEst.sharePct}%
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="text-right font-mono-num tabular-nums">
                              <div className="text-xs text-[#1A1715]">
                                预计消耗 <strong>{dishEst.predictedPortions}</strong> 份
                              </div>
                              <div className="text-[10.5px] text-[#B53226]">
                                建议补货 {dishEst.recommendedRestockQty} 份 (+{dishEst.safetyBufferPortions} 缓冲)
                              </div>
                            </div>
                            <ChevronRight className="w-3.5 h-3.5 text-[#B4A796] group-hover:text-[#B53226] group-hover:translate-x-0.5 transition shrink-0" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
                );
              })}
            </div>

            {/* Persisted One-Click Restock Order Confirmation & Ledger */}
            {latestRestockOrder && (
              <div
                data-testid="latest-restock-order"
                className="mx-4 mb-4 rounded-xl bg-[#F0F8F3] border border-[#2E7D5B]/35 overflow-hidden shadow-2xs"
              >
                <div className="px-4 py-3 bg-[#E5F3EB] border-b border-[#2E7D5B]/20 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-serif-sc font-bold text-[#1E5B41]">
                      <CheckCircle2 className="w-4 h-4 text-[#2E7D5B]" />
                      最新补货单已生成
                    </span>
                    <span
                      data-testid="latest-restock-order-id"
                      className="px-2.5 py-0.5 rounded-full bg-[#1A1715] text-[#E2C285] text-[10px] font-mono-num font-bold"
                    >
                      {latestRestockOrder.id}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#2E7D5B] text-[#FAF7F2] text-[10px] font-serif-sc font-bold">
                      {latestRestockOrder.status}
                    </span>
                    <span className="text-[11px] text-[#2F5D48] font-mono-num tabular-nums">
                      {latestRestockOrder.scopeLabel} · {latestRestockOrder.storeCount} 店 · 共{' '}
                      {latestRestockOrder.totalRestockPortions} 份（预估 ¥
                      {latestRestockOrder.estimatedTotalCost.toLocaleString('zh-CN')}）·{' '}
                      {latestRestockOrder.createdAt}
                    </span>
                  </div>

                  <button
                    type="button"
                    data-testid="copy-restock-order-btn"
                    onClick={() => handleCopyRestockList(latestRestockOrder)}
                    className="craft-press inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FCFBF8] hover:bg-[#FAF6EE] border border-[#2E7D5B]/40 text-[#1E5B41] text-[11px] font-serif-sc font-bold transition whitespace-nowrap"
                  >
                    {copiedRestockId === latestRestockOrder.id ? (
                      <>
                        <ClipboardCheck className="w-3.5 h-3.5 text-[#2E7D5B]" />
                        已复制采购单
                      </>
                    ) : (
                      <>
                        <ClipboardCopy className="w-3.5 h-3.5" />
                        复制采购清单
                      </>
                    )}
                  </button>
                </div>

                <div className="px-4 py-3 flex flex-wrap gap-2">
                  {latestRestockOrder.items.slice(0, 9).map((it) => (
                    <span
                      key={`${latestRestockOrder.id}-${it.storeId}-${it.dishId}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FCFBF8] border border-[#2E7D5B]/25 text-[11px] text-[#1A1715]"
                    >
                      <span className="font-serif-sc font-bold text-[#1E5B41]">
                        {it.storeShortName}
                      </span>
                      <span className="text-[#B6A896]">·</span>
                      <span>{it.dishName}</span>
                      <strong className="font-mono-num tabular-nums text-[#B53226]">×{it.restockQty}</strong>
                    </span>
                  ))}
                  {latestRestockOrder.items.length > 9 && (
                    <span className="inline-flex items-center px-2 py-1 text-[11px] text-[#2F5D48] font-mono-num">
                      +{latestRestockOrder.items.length - 9} 项明细已同步采购端
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Today's Store Throughput Trend Line Chart + Optional Side-by-Side Today vs Yesterday Comparison */}
      <div
        className={
          compareMode
            ? 'grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch'
            : ''
        }
      >
        <section
          aria-label="今日门店吞吐趋势"
          data-testid="store-throughput-trend-section"
          className={`${
            compareMode ? 'xl:col-span-7' : ''
          } yb-card-elevated yb-stagger-item overflow-hidden flex flex-col`}
        >
          <div className="px-5 py-3.5 bg-gradient-to-r from-[#FAF6EE] via-[#FDFBF6] to-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-[#1A1715] text-[#E2C285] flex items-center justify-center shadow-xs shrink-0">
                <TrendingUp className="w-3.5 h-3.5" strokeWidth={2} />
              </span>
              <h2 className="font-serif-sc text-base font-bold tracking-[0.03em] text-[#1A1715]">
                今日门店吞吐趋势
              </h2>
              <span className="yb-seal-gold text-[11px] font-mono-num tabular-nums">
                高峰 {throughputTrend.peakTimeLabel} · {throughputTrend.peakTimeValue}{' '}
                {trendMetric === 'portions' ? '份' : '单'}
              </span>
              <span className="text-xs text-[#786D61]">
                今日累计{' '}
                <strong className="font-mono-num tabular-nums text-[#1A1715]">{throughputTrend.totalValue}</strong>{' '}
                {trendMetric === 'portions' ? '份菜品' : '笔订单'}
              </span>
            </div>

            <div
              role="group"
              aria-label="吞吐趋势统计口径"
              className="flex items-center gap-1 p-0.5 rounded-full bg-[#EFE8D8] border border-[#DFD3BD]"
            >
              <button
                type="button"
                aria-pressed={trendMetric === 'portions'}
                onClick={() => handleChangeTrendMetric('portions')}
                className={`px-3 py-1 rounded-full text-xs font-serif-sc font-bold transition ${
                  trendMetric === 'portions'
                    ? 'bg-[#1A1715] text-[#FAF7F2] shadow-2xs'
                    : 'text-[#6E6050] hover:text-[#1A1715]'
                }`}
              >
                按份数
              </button>
              <button
                type="button"
                aria-pressed={trendMetric === 'orders'}
                onClick={() => handleChangeTrendMetric('orders')}
                className={`px-3 py-1 rounded-full text-xs font-serif-sc font-bold transition ${
                  trendMetric === 'orders'
                    ? 'bg-[#1A1715] text-[#FAF7F2] shadow-2xs'
                    : 'text-[#6E6050] hover:text-[#1A1715]'
                }`}
              >
                按单数
              </button>
            </div>
          </div>

          <div className="px-5 pt-3.5 pb-1 flex flex-wrap items-center gap-2 bg-[#FCFBF8]">
            {throughputTrend.series.map((s) => {
              const isSelected = storeFilter === s.storeId;
              return (
                <button
                  key={s.storeId}
                  type="button"
                  onClick={() => onSelectStore(isSelected ? 'all' : s.storeId)}
                  className={`craft-press inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] border transition ${
                    isSelected
                      ? 'bg-[#FAF6EE] border-[#B68B4C] text-[#1A1715] font-bold ring-1 ring-[#B68B4C]/30 shadow-2xs'
                      : 'bg-[#FCFBF8] border-[#E8DFCE] text-[#5C5145] hover:border-[#B68B4C]/70 hover:bg-[#FAF6EE]/60'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 ring-2 ring-[#FCFBF8]"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="font-serif-sc">{s.shortName}</span>
                  <span className="font-mono-num tabular-nums text-[#786D61]">
                    {s.totalValue}
                    {trendMetric === 'portions' ? '份' : '单'}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="w-full h-[260px] px-3 pb-3 pt-1 flex-1 bg-[#FCFBF8]">
            <MultiStoreTrendChart
              points={throughputTrend.points}
              series={throughputTrend.series}
              unit={trendMetric === 'portions' ? '份' : '单'}
            />
          </div>
        </section>

        {compareMode && throughputComparison && (
          <section
            aria-label="今日与昨日同期吞吐对比"
            data-testid="throughput-comparison-panel"
            className="xl:col-span-5 yb-card-elevated yb-stagger-item overflow-hidden flex flex-col"
          >
            <div className="px-4 py-3.5 bg-gradient-to-r from-[#FAF6EE] via-[#FDFBF6] to-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-lg bg-[#1A1715] text-[#E2C285] flex items-center justify-center shrink-0">
                  <GitCompareArrows className="w-3.5 h-3.5" strokeWidth={2} />
                </span>
                <h2 className="font-serif-sc text-base font-bold text-[#1A1715] truncate">
                  {throughputComparison.scopeLabel} · 今日 vs 昨日同期
                </h2>
              </div>
              {throughputComparison.trafficDeltaPct !== null && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono-num tabular-nums font-bold shrink-0 ${
                    throughputComparison.trafficDeltaPct >= 0
                      ? 'bg-[#FDF1F0] text-[#B53226] border border-[#B53226]/35'
                      : 'yb-seal-jade'
                  }`}
                >
                  客流 {throughputComparison.trafficDeltaPct >= 0 ? '+' : ''}
                  {throughputComparison.trafficDeltaPct}%
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 divide-x divide-[#E8DFCE] border-b border-[#E5DCCB] bg-[#FAF6EE]/55">
              <div className="px-4 py-3">
                <div className="text-[11px] font-serif-sc text-[#786D61]">
                  今日 / 昨日{trendMetric === 'portions' ? '份数' : '单数'}
                </div>
                <div className="mt-1 flex items-baseline gap-1.5 font-mono-num tabular-nums">
                  <strong className="text-lg text-[#1A1715]">
                    {throughputComparison.todayTotal}
                  </strong>
                  <span className="text-xs text-[#8E8173]">
                    vs {throughputComparison.yesterdayTotal}
                  </span>
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] font-serif-sc text-[#786D61]">今日 / 昨日营收</div>
                <div className="mt-1 flex items-baseline gap-1.5 font-mono-num tabular-nums flex-wrap">
                  <strong className="text-lg text-[#1A1715]">
                    ¥{throughputComparison.todayRevenue.toLocaleString('zh-CN')}
                  </strong>
                  <span className="text-xs text-[#8E8173]">
                    vs ¥{throughputComparison.yesterdayRevenue.toLocaleString('zh-CN')}
                  </span>
                  {throughputComparison.revenueDeltaPct !== null && (
                    <span
                      className={`text-[10.5px] font-bold ${
                        throughputComparison.revenueDeltaPct >= 0
                          ? 'text-[#B53226]'
                          : 'text-[#2E7D5B]'
                      }`}
                    >
                      ({throughputComparison.revenueDeltaPct >= 0 ? '+' : ''}
                      {throughputComparison.revenueDeltaPct}%)
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="w-full h-[232px] px-2 pt-2 flex-1 bg-[#FCFBF8]">
              <DualComparisonChart
                points={throughputComparison.points}
                unit={trendMetric === 'portions' ? '份' : '单'}
              />
            </div>

            <div className="px-4 py-2.5 bg-[#FAF6EE]/80 border-t border-[#E5DCCB] text-[11px] text-[#5C5145]">
              {throughputComparison.surgeSummary}
            </div>
          </section>
        )}
      </div>

      {/* 5-store operational comparison table */}
      <section className="yb-card-elevated yb-stagger-item overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 bg-gradient-to-r from-[#FAF6EE] via-[#FDFBF6] to-[#FAF6EE] border-b border-[#E5DCCB]">
          <div className="flex items-center gap-2.5">
            <h2 className="font-serif-sc text-base font-bold tracking-[0.03em] text-[#1A1715]">
              门店对照
            </h2>
            <span className="text-[11px] text-[#8E8173] font-serif-sc hidden sm:inline">
              五店实时营收、菜品估清与堂食自提状态一览
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('stores')}
            className="craft-press inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#F3ECE0] hover:bg-[#EAE0CE] border border-[#DFD3BD] text-xs font-serif-sc font-bold text-[#4C3F31] hover:text-[#1A1715] whitespace-nowrap shrink-0"
          >
            门店配置
            <ArrowRight className="w-3.5 h-3.5 text-[#B68B4C]" strokeWidth={1.85} />
          </button>
        </div>

        <div className="overflow-x-auto bg-[#FCFBF8]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5DCCB] bg-[#FAF6EE]/75 text-[11.5px] font-serif-sc text-[#6E6050]">
                <th className="py-3 px-5 font-bold">门店名称</th>
                <th className="py-3 px-4 font-bold">城市与定位</th>
                <th className="py-3 px-4 font-bold text-right">人均参考</th>
                <th className="py-3 px-4 font-bold text-right">在售 / 总菜品</th>
                <th className="py-3 px-4 font-bold text-right">在厨订单</th>
                <th className="py-3 px-4 font-bold text-right">今日实收</th>
                <th className="py-3 px-5 font-bold text-right">营业通道</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EDE4D4] text-sm">
              {storeRows.map(({ store, dishCount, soldOutCount, activeOrders, revenue }) => {
                const isSelected = storeFilter === store.id;
                return (
                  <tr
                    key={store.id}
                    className={`transition-colors ${
                      isSelected
                        ? 'bg-[#FDF4E5]/70'
                        : 'hover:bg-[#FAF6EE]/80'
                    }`}
                  >
                    <td className="py-3.5 px-5">
                      <button
                        type="button"
                        onClick={() => onSelectStore(isSelected ? 'all' : store.id)}
                        className="text-left group"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-serif-sc font-bold text-[#1A1715] group-hover:text-[var(--brand-primary)] transition-colors">
                            {store.name}
                          </span>
                          {isSelected && (
                            <span className="px-1.5 py-0.2 rounded-full bg-[#1A1715] text-[#E2C285] text-[10px] font-serif-sc">
                              当前
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#8E8173] mt-0.5 flex items-center gap-1.5">
                          <span className="text-[#8C6429] font-serif-sc">{store.seal}</span>
                          <span>·</span>
                          <span className="font-mono-num tabular-nums">包厢 {store.privateRooms} 间</span>
                        </div>
                      </button>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#6E6050]">
                      {store.city} · {store.tagline.split('·')[0].trim()}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num tabular-nums text-sm text-[#1A1715]">
                      ¥{store.perCapita}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num tabular-nums text-sm text-[#1A1715]">
                      {dishCount - soldOutCount} / {dishCount}
                      {soldOutCount > 0 && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-[#FDECE9] text-[10.5px] font-bold text-[var(--status-danger)]">
                          估清 {soldOutCount}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num tabular-nums text-sm">
                      <span
                        className={
                          activeOrders > 0
                            ? 'inline-flex items-center px-2 py-0.5 rounded-full bg-[#FDECE9] text-[#B53226] font-bold text-xs'
                            : 'text-[#9A8E80]'
                        }
                      >
                        {activeOrders} 单
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num tabular-nums text-sm font-bold text-[#1A1715]">
                      ¥{revenue.toLocaleString('zh-CN')}
                    </td>
                    <td className="py-3.5 px-5 text-right text-xs whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 ${
                          store.dineInOpen ? 'text-[#1E5B41] font-medium' : 'text-[#9A8E80]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            store.dineInOpen ? 'bg-[#2E7D5B]' : 'bg-[#C4B7A6]'
                          }`}
                        />
                        {store.dineInOpen ? '堂食开启' : '堂食暂停'}
                      </span>
                      <span className="mx-2 text-[#DFD3BD]">/</span>
                      <span
                        className={`inline-flex items-center gap-1 ${
                          store.pickupOpen ? 'text-[#1E5B41] font-medium' : 'text-[#9A8E80]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            store.pickupOpen ? 'bg-[#2E7D5B]' : 'bg-[#C4B7A6]'
                          }`}
                        />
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
        <section className="lg:col-span-7 yb-card-elevated yb-stagger-item overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-3.5 bg-gradient-to-r from-[#FAF6EE] via-[#FDFBF6] to-[#FAF6EE] border-b border-[#E5DCCB]">
            <div className="flex items-center gap-2">
              <h2 className="font-serif-sc text-base font-bold tracking-[0.03em] text-[#1A1715]">
                实时出菜队列
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] text-[10.5px] font-mono-num tabular-nums text-[#5C5145]">
                {liveKitchenOrders.length} 笔在厨
              </span>
            </div>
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
            <div className="p-10 text-center text-sm text-[#8E8173] bg-[#FCFBF8] flex-1 flex flex-col items-center justify-center gap-1">
              <span className="font-serif-sc text-[#5C5145]">当前门店暂无待处理订单</span>
              <span className="text-xs text-[#9A8E80]">灶头空闲，随时可响应新单</span>
            </div>
          ) : (
            <ul className="divide-y divide-[#EDE4D4] bg-[#FCFBF8] flex-1">
              {liveKitchenOrders.map((order) => {
                const nextStatus = getNextOrderStatus(order.status);
                const actionLabel = getOrderActionLabel(order.status);
                return (
                  <li
                    key={order.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-[#FAF6EE]/70 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="px-2 py-0.5 rounded-md bg-[#1A1715] text-[#FAF7F2] font-mono-num tabular-nums text-xs font-bold">
                          {order.tableOrCode}
                        </span>
                        <span className="text-xs font-serif-sc font-bold text-[#5C5145]">
                          {order.storeName}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-serif-sc ${STATUS_TEXT_CLASS[order.status]}`}>
                          {order.status}
                        </span>
                      </div>
                      <div className="mt-1.5 text-xs text-[#6E6050] truncate">
                        {order.items.map((it) => `${it.name}×${it.qty}`).join('、')}
                        {order.note ? ` · 备注：${order.note}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-3.5 shrink-0">
                      <span className="font-mono-num tabular-nums text-sm font-bold text-[#1A1715]">
                        ¥{order.total}
                      </span>
                      {nextStatus && actionLabel && (
                        <button
                          type="button"
                          onClick={() => onAdvanceOrder(order.id, nextStatus)}
                          className={`craft-press inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-serif-sc font-bold rounded-full whitespace-nowrap ${
                            order.status === '待接单'
                              ? 'yb-btn-vermilion'
                              : 'yb-btn-lacquer'
                          }`}
                        >
                          {order.status === '炒制中' && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#E2C285]" strokeWidth={2} />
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
        <section className="lg:col-span-5 yb-card-elevated yb-stagger-item overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-5 py-3.5 bg-gradient-to-r from-[#FAF6EE] via-[#FDFBF6] to-[#FAF6EE] border-b border-[#E5DCCB]">
            <h2 className="font-serif-sc text-base font-bold tracking-[0.03em] text-[#1A1715]">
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

          <ul className="divide-y divide-[#EDE4D4] bg-[#FCFBF8] flex-1">
            {scopedTasks.map((task) => {
              const stageMeta = COLLAB_STAGES.find((s) => s.id === task.stage);
              const store = stores.find((s) => s.id === task.storeId);
              return (
                <li key={task.id} className="px-5 py-3.5 flex items-center gap-3.5 hover:bg-[#FAF6EE]/70 transition-colors">
                  <img
                    src={task.photo}
                    alt={task.dishName}
                    width={46}
                    height={46}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-11 h-11 rounded-lg object-cover shrink-0 craft-photo-frame bg-[#EFE8D8]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-serif-sc font-bold text-[#1A1715] truncate">
                      {task.dishName}
                    </div>
                    <div className="mt-0.5 text-xs text-[#786D61] truncate">
                      {store?.shortName} · {task.owner} · 截止 {task.targetDate}
                    </div>
                  </div>
                  <div className="yb-seal-gold text-[11px] whitespace-nowrap shrink-0">
                    {stageMeta ? `${stageMeta.index} ${stageMeta.label}` : task.stage}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      {/* Detailed Dish Predicted Consumption Calculation Logic Modal */}
      {selectedCalcContext &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${selectedCalcContext.dishEst.dishName} 预计消耗计算逻辑`}
            data-testid="dish-calc-logic-modal"
            onClick={() => setSelectedCalcTarget(null)}
            className="fixed inset-0 z-50 bg-[#1A1715]/58 backdrop-blur-[4px] flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="yb-modal-enter w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-[20px] bg-[#FCFBF8] border border-[#D9CBB4] shadow-[0_28px_64px_-18px_rgba(15,11,8,0.58)]"
            >
            {/* Obsidian-Lacquer Modal Header */}
            <div className="px-6 py-4 bg-gradient-to-r from-[#1A1715] via-[#241D18] to-[#1A1715] border-b border-[#E2C285]/25 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-[#E2C285]/16 border border-[#E2C285]/35 flex items-center justify-center shrink-0">
                    <Calculator className="w-3.5 h-3.5 text-[#E2C285]" strokeWidth={1.9} />
                  </span>
                  <h3
                    data-testid="dish-calc-modal-title"
                    className="font-serif-sc text-base font-bold text-[#FAF7F2] truncate"
                  >
                    {selectedCalcContext.dishEst.dishName} · 预计消耗计算逻辑
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-serif-sc font-bold ${
                      RESTOCK_PRIORITY_BADGE[selectedCalcContext.storePlan.priority]
                    }`}
                  >
                    {selectedCalcContext.storePlan.priorityLabel}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#C6B8A6] font-mono-num tabular-nums">
                  {selectedCalcContext.storePlan.storeName} · 单价 ¥
                  {selectedCalcContext.dishEst.unitPrice} · {selectedCalcContext.dishEst.tag}
                </p>
              </div>
              <button
                type="button"
                data-testid="close-dish-calc-modal"
                aria-label="关闭计算逻辑弹窗"
                onClick={() => setSelectedCalcTarget(null)}
                className="p-1.5 rounded-full text-[#C6B8A6] hover:text-[#FAF7F2] hover:bg-[#FAF7F2]/10 transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Key Result Strip */}
            <div className="grid grid-cols-3 divide-x divide-[#E8DFCE] border-b border-[#E5DCCB] bg-[#FAF6EE]/80">
              <div className="px-4 py-3.5">
                <div className="text-[11px] font-serif-sc text-[#786D61]">预计消耗量</div>
                <div className="mt-1 font-mono-num tabular-nums text-xl font-bold text-[#1A1715]">
                  {selectedCalcContext.dishEst.predictedPortions}{' '}
                  <span className="text-xs font-normal text-[#786D61]">份</span>
                </div>
                <div className="text-[10.5px] text-[#8E8173] font-mono-num tabular-nums">
                  招牌池占比 {selectedCalcContext.dishEst.calculation.sharePct}%
                </div>
              </div>
              <div className="px-4 py-3.5">
                <div className="text-[11px] font-serif-sc text-[#786D61]">安全缓冲量</div>
                <div className="mt-1 font-mono-num tabular-nums text-xl font-bold text-[#A35418]">
                  +{selectedCalcContext.dishEst.safetyBufferPortions}{' '}
                  <span className="text-xs font-normal text-[#786D61]">份</span>
                </div>
                <div className="text-[10.5px] text-[#8E8173] font-mono-num tabular-nums">
                  缓冲系数 +{selectedCalcContext.dishEst.calculation.bufferRatioPct}%
                </div>
              </div>
              <div className="px-4 py-3.5">
                <div className="text-[11px] font-serif-sc text-[#786D61]">最终建议补货</div>
                <div className="mt-1 font-mono-num tabular-nums text-xl font-bold text-[#B53226]">
                  {selectedCalcContext.dishEst.recommendedRestockQty}{' '}
                  <span className="text-xs font-normal text-[#786D61]">份</span>
                </div>
                <div className="text-[10.5px] text-[#8E8173] font-mono-num tabular-nums">
                  预估成本 ¥{selectedCalcContext.dishEst.estimatedCost}
                </div>
              </div>
            </div>

            {/* 3-Step Calculation Breakdown */}
            <div className="p-5 space-y-3 bg-[#FCFBF8] text-xs">
              {/* Step 1 */}
              <div className="p-3.5 rounded-xl bg-[#FAF6EE]/85 border border-[#E5DCCB] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif-sc font-bold text-[#1A1715] inline-flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-[#1A1715] text-[#E2C285] font-mono-num text-[10px]">
                      01
                    </span>
                    步骤 1 · 锚定门店未来 4h 高峰需求池
                  </span>
                  <span className="font-mono-num tabular-nums font-bold text-[#B53226]">
                    目标池 {selectedCalcContext.dishEst.calculation.signatureVolumeTarget} 份
                  </span>
                </div>
                <p className="text-[#5C5145] leading-relaxed font-mono-num">
                  该店未来 4h 预估 {selectedCalcContext.dishEst.calculation.forecast4hPortions} 份，预测余峰{' '}
                  {selectedCalcContext.dishEst.calculation.peakTimeLabel}（
                  {selectedCalcContext.dishEst.calculation.peakVolume} 份）。按核心招牌菜占高峰出菜{' '}
                  {selectedCalcContext.dishEst.calculation.signatureShareFactorPct}% 系数计算：
                  max({selectedCalcContext.dishEst.calculation.forecast4hPortions},{' '}
                  {selectedCalcContext.dishEst.calculation.peakVolume}×2) ×{' '}
                  {selectedCalcContext.dishEst.calculation.signatureShareFactorPct}% →{' '}
                  <strong className="text-[#1A1715]">
                    {selectedCalcContext.dishEst.calculation.signatureVolumeTarget} 份
                  </strong>
                  （下限保底不低于招牌菜道数）。
                </p>
              </div>

              {/* Step 2 */}
              <div className="p-3.5 rounded-xl bg-[#FAF6EE]/85 border border-[#E5DCCB] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif-sc font-bold text-[#1A1715] inline-flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-[#1A1715] text-[#E2C285] font-mono-num text-[10px]">
                      02
                    </span>
                    步骤 2 · 门店隔离热度权重与点单占比
                  </span>
                  <span className="font-mono-num tabular-nums font-bold text-[#1A1715]">
                    占比 {selectedCalcContext.dishEst.calculation.sharePct}%
                  </span>
                </div>
                <p className="text-[#5C5145] leading-relaxed font-mono-num">
                  仅统计「{selectedCalcContext.dishEst.calculation.storeShortName}」实测：今日{' '}
                  {selectedCalcContext.dishEst.calculation.todayOrderQty} 份 × 1.35 + 历史同期{' '}
                  {selectedCalcContext.dishEst.calculation.yesterdayOrderQty} 份 × 1.0 = 热度分{' '}
                  <strong className="text-[#1A1715]">
                    {selectedCalcContext.dishEst.calculation.orderAffinityScore}
                  </strong>
                  ；综合权重 = 招牌加成 {selectedCalcContext.dishEst.calculation.signatureBoost} + 热度分×1.4 + 客单结构{' '}
                  {selectedCalcContext.dishEst.calculation.priceWeight} ={' '}
                  <strong className="text-[#1A1715]">
                    {selectedCalcContext.dishEst.calculation.dishWeight}
                  </strong>{' '}
                  / 本店总权重 {selectedCalcContext.dishEst.calculation.storeTotalWeight}。
                </p>
              </div>

              {/* Step 3 */}
              <div className="p-3.5 rounded-xl bg-[#FAF6EE]/85 border border-[#E5DCCB] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif-sc font-bold text-[#1A1715] inline-flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-[#1A1715] text-[#E2C285] font-mono-num text-[10px]">
                      03
                    </span>
                    步骤 3 · 后厨高峰压力缓冲与成本估算
                  </span>
                  <span className="font-mono-num tabular-nums font-bold text-[#A35418]">
                    缓冲 +{selectedCalcContext.dishEst.calculation.bufferRatioPct}%
                  </span>
                </div>
                <p className="text-[#5C5145] leading-relaxed font-mono-num">
                  当前后厨产能 {selectedCalcContext.dishEst.calculation.kitchenCapacity} 份，高峰压力{' '}
                  {selectedCalcContext.dishEst.calculation.peakPressurePct}%，归类为「
                  {selectedCalcContext.dishEst.calculation.priorityLabel}」，叠加 +
                  {selectedCalcContext.dishEst.calculation.bufferRatioPct}% 安全备料缓冲（+
                  {selectedCalcContext.dishEst.safetyBufferPortions} 份防高峰估清）；食材成本按菜价 ¥
                  {selectedCalcContext.dishEst.unitPrice} ×{' '}
                  {selectedCalcContext.dishEst.calculation.costRatePct}% ×{' '}
                  {selectedCalcContext.dishEst.recommendedRestockQty} 份 ≈{' '}
                  <strong className="text-[#1A1715]">
                    ¥{selectedCalcContext.dishEst.estimatedCost}
                  </strong>
                  。
                </p>
              </div>

              {/* Formula Summary Bar */}
              <div
                data-testid="dish-calc-formula-summary"
                className="px-4 py-3 rounded-xl bg-gradient-to-r from-[#1A1715] to-[#28211C] border border-[#E2C285]/30 text-[#FAF7F2] font-mono-num tabular-nums text-[11px] flex flex-wrap items-center justify-between gap-2"
              >
                <span className="text-[#E2C285] font-serif-sc font-bold shrink-0">推算结论</span>
                <span className="text-[#FAF7F2]">
                  {selectedCalcContext.dishEst.calculation.formulaSummary}
                </span>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-[#FAF6EE] border-t border-[#E5DCCB] flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#786D61]">
                数据随门店实时订单动态重算，支持按 ESC 关闭
              </span>
              <button
                type="button"
                onClick={() => setSelectedCalcTarget(null)}
                className="craft-press px-5 py-1.5 rounded-full yb-btn-lacquer text-xs font-serif-sc font-bold transition cursor-pointer"
              >
                我知道了
              </button>
            </div>
          </div>
        </div>,
          document.body,
        )}
    </div>
  );
});
