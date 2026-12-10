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
  computeAiStockingPlan,
  computeForecastSlotDispatchPlan,
  computeOverviewMetrics,
  computeStoreHeatmap,
  computeStoreSummaries,
  selectReportingDays,
  computeStoreThroughputComparison,
  computeStoreThroughputTrend,
  computeThroughputForecast,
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
  ForecastPrepPriority,
  ForecastUncertaintyLevel,
  LongCycleBaselineMode,
  OverviewMetrics,
  SpeechVoiceDescriptor,
  StoreHeatmapRow,
  StoreSummaryRow,
  ThroughputForecastPoint,
  VoicePresetId,
} from '../lib/adminLogic';
import type {
  AdminDish,
  AdminOrder,
  CollabTask,
  MemberRecord,
  OrderStatus,
  RestockOrderRecord,
  RestockPriority,
  SignageBoard,
  StoreId,
  StoreProfile,
} from '../types/admin';

interface OverviewViewProps {
  stores: StoreProfile[];
  dishes: AdminDish[];
  orders: AdminOrder[];
  archivedReceipts?: import('../types/admin').ArchivedReceipts;
  businessDay: string;
  yesterdayOrders?: AdminOrder[];
  precomputedHeatmapRows?: StoreHeatmapRow[];
  precomputedOverviewMetrics?: OverviewMetrics;
  precomputedStoreSummaries?: StoreSummaryRow[];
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
  待接单: 'text-[var(--brand-primary)] font-semibold',
  炒制中: 'text-[#B45309] font-semibold',
  待取餐: 'text-[#2E7D5B] font-semibold',
  已完成: 'text-[#786D61]',
  已取消: 'text-[#9A8E80] line-through',
};

const EMPTY_SPEECH_VOICES: SpeechVoiceDescriptor[] = [];
const EMPTY_RESTOCK_ORDERS: RestockOrderRecord[] = [];
const EMPTY_ORDERS: AdminOrder[] = [];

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
      className="min-w-[230px] max-w-[285px] rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#DFD3BD] shadow-lg p-2.5 text-xs text-[#1A1715] space-y-2"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#E8DFCE] pb-1.5">
        <span
          data-testid="forecast-tooltip-time"
          className="font-mono-num font-bold text-sm text-[#1A1715]"
        >
          {point.time}
        </span>
        <span
          className={`px-1.5 py-0.2 rounded-full text-[10px] font-serif-sc font-bold ${
            point.isForecastWindow
              ? 'bg-[#B53226] text-[#FAF7F2]'
              : isAnchor
                ? 'bg-[#1A1715] text-[#E2C285]'
                : 'bg-[#EFE8D8] text-[#5C5145]'
          }`}
        >
          {point.isForecastWindow ? 'AI 预测虚线' : isAnchor ? '实测/预测锚点' : '今日实测时段'}
        </span>
      </div>

      <div className="space-y-1 font-mono-num text-[11px]">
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
  dishes,
  orders,
  archivedReceipts,
  businessDay,
  yesterdayOrders = EMPTY_ORDERS,
  precomputedHeatmapRows,
  precomputedOverviewMetrics,
  precomputedStoreSummaries,
  members,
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
  const [trendMetric, setTrendMetric] = useState<'portions' | 'orders'>('portions');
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
  const metrics = useMemo(
    () =>
      precomputedOverviewMetrics ?? computeOverviewMetrics(dishes, orders, members, storeFilter, businessDay, archivedReceipts),
    [precomputedOverviewMetrics, dishes, orders, members, storeFilter, businessDay, archivedReceipts],
  );
  const storeRows = useMemo(
    () => precomputedStoreSummaries ?? computeStoreSummaries(stores, dishes, orders, businessDay, archivedReceipts),
    [precomputedStoreSummaries, stores, dishes, orders, businessDay, archivedReceipts],
  );
  const heatmapRows = useMemo(
    () => precomputedHeatmapRows ?? computeStoreHeatmap(stores, orders, overloadThresholdPct),
    [precomputedHeatmapRows, stores, orders, overloadThresholdPct],
  );
  const overloadRows = useMemo(
    () => heatmapRows.filter((r) => r.busyLevel === 'overload'),
    [heatmapRows],
  );
  const reporting = useMemo(
    () => selectReportingDays(orders, yesterdayOrders, businessDay),
    [orders, yesterdayOrders, businessDay],
  );
  const throughputTrend = useMemo(
    () => computeStoreThroughputTrend(stores, reporting.todayOrders, storeFilter, trendMetric, archivedReceipts?.[businessDay]),
    [stores, reporting.todayOrders, storeFilter, trendMetric, archivedReceipts, businessDay],
  );
  const throughputComparison = useMemo(() => {
    if (!compareMode) return null;
    return computeStoreThroughputComparison(
      stores,
      reporting.todayOrders,
      reporting.yesterdayOrders,
      storeFilter,
      trendMetric,
      archivedReceipts?.[businessDay],
      archivedReceipts?.[reporting.yesterday],
    );
  }, [compareMode, stores, reporting, storeFilter, trendMetric, archivedReceipts, businessDay]);
  const throughputForecast = useMemo(
    () =>
      computeThroughputForecast(
        stores,
        orders,
        yesterdayOrders,
        storeFilter,
        trendMetric,
      ),
    [stores, orders, yesterdayOrders, storeFilter, trendMetric],
  );
  const aiStockingPlan = useMemo(
    () => computeAiStockingPlan(stores, dishes, orders, yesterdayOrders, storeFilter),
    [stores, dishes, orders, yesterdayOrders, storeFilter],
  );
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
    return computeForecastSlotDispatchPlan(
      stores,
      orders,
      yesterdayOrders,
      selectedForecastHour,
      storeFilter,
      overloadThresholdPct,
      throughputForecast.anchorHour,
    );
  }, [
    stores,
    orders,
    yesterdayOrders,
    selectedForecastHour,
    storeFilter,
    overloadThresholdPct,
    throughputForecast.anchorHour,
  ]);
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
    <div className="space-y-5">
      {/* Unified He Shi Liu Banner Header */}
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
        <div className="flex items-center gap-3 relative z-10 min-w-0">
          {activeStore && (
            <img
              src={activeStore.heroImage}
              alt={activeStore.name}
              width={44}
              height={44}
              decoding="async"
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
          loading="lazy"
          decoding="async"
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

      {/* Live Store Throughput Heatmap */}
      <section
        aria-label="门店实时热力图"
        className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] shadow-xs overflow-hidden flex flex-col"
      >
        <div className="px-5 py-3 bg-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-serif-sc text-base font-bold text-[#1A1715] inline-flex items-center gap-1.5">
              <Flame className="w-4 h-4 text-[var(--brand-primary)] shrink-0" strokeWidth={1.8} />
              门店实时热力图
            </h2>
            {overloadRows.length > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[#B53226] text-[#FAF7F2] text-[11px] font-serif-sc font-bold">
                {overloadRows.length} 家超负荷
              </span>
            )}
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
                  ? 'bg-[#1A1715] text-[#FAF7F2] border-[#C9A86A]/50 shadow-xs'
                  : 'bg-[#EFE8D8] text-[#5C5145] border-[#DFD3BD] hover:bg-[#E5DCCB]'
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
                    : 'bg-[#FCFBF8] text-[#786D61]'
                }`}
              >
                {compareMode ? 'ON' : 'OFF'}
              </span>
            </button>
            {onChangeOverloadThreshold && (
              <div
                data-testid="alert-sensitivity-control"
                className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] text-xs"
                title={`当前吞吐量 ≥ ${overloadThresholdPct}% 时触发超负荷语音告警`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#786D61] shrink-0" strokeWidth={1.8} />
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
                  className="px-1.5 py-0.2 rounded-full bg-[#FCFBF8] border border-[#DFD3BD] text-[10px] font-mono-num font-bold text-[#B53226] tabular-nums whitespace-nowrap"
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
                  ? 'bg-[#1A1715] text-[#FAF7F2] border-[#C9A86A]/50 shadow-xs'
                  : 'bg-[#EFE8D8] text-[#5C5145] border-[#DFD3BD] hover:bg-[#E5DCCB]'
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
                    : 'bg-[#FCFBF8] text-[#786D61]'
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
                    ? 'bg-[#1A1715] text-[#FAF7F2] border-[#C9A86A]/50 shadow-xs'
                    : 'bg-[#EFE8D8] text-[#4C3F31] border-[#DFD3BD] hover:bg-[#E5DCCB]'
                }`}
              >
                <AudioLines
                  className={`w-3.5 h-3.5 ${voiceSettingsOpen ? 'text-[#E2C285]' : 'text-[#8E8173]'}`}
                  strokeWidth={1.8}
                />
                <span>语音播报设置</span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-normal ${
                    voiceSettingsOpen
                      ? 'bg-[#2C2621] text-[#E2C285]'
                      : 'bg-[#FCFBF8] text-[#6E6050]'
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
            className="yb-modal-enter px-5 py-3.5 bg-[#FAF6EE] border-b border-[#E5DCCB] space-y-3"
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
                  className="craft-press inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1A1715] hover:bg-[#312B27] text-[#FAF7F2] text-xs font-serif-sc font-bold transition whitespace-nowrap"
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
              className="grid grid-cols-1 sm:grid-cols-3 gap-2"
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
                    className={`craft-press text-left p-2.5 rounded-t-[6px] rounded-b-none border transition ${
                      active
                        ? 'bg-[#FCFBF8] border-2 border-[#B53226] shadow-xs'
                        : 'bg-[#F5EFE3] border-[#DFD3BD] hover:bg-[#FCFBF8]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-serif-sc text-xs font-bold text-[#1A1715]">
                        {preset.label}
                      </span>
                      <span
                        className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono-num ${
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
                  className="flex-1 min-w-[200px] max-w-md px-2.5 py-1.5 rounded-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-xs text-[#1A1715] focus:outline-none focus:border-[#B53226]"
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
                    className="craft-press inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] border border-[#DFD3BD] text-[11px] font-serif-sc font-bold text-[#5C5145] transition whitespace-nowrap"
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

        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 flex-1 content-start">
          {heatmapRows.map((cell) => {
            const isSelected = storeFilter === cell.storeId;
            const snoozeItem = voiceAlertEnabled
              ? snoozeQueue.find((s) => s.storeId === cell.storeId)
              : undefined;
            const heatStyle =
              cell.busyLevel === 'overload'
                ? 'bg-[#FDF1F0] border-[#B53226]/55'
                : cell.busyLevel === 'busy'
                  ? 'bg-[#FEF7E8] border-[#B45309]/40'
                  : cell.busyLevel === 'moderate'
                    ? 'bg-[#FAF6EE] border-[#DFD3BD]'
                    : 'bg-[#EEF7F2] border-[#2E7D5B]/35';
            const badgeStyle =
              cell.busyLevel === 'overload'
                ? 'bg-[#B53226] text-[#FAF7F2]'
                : cell.busyLevel === 'busy'
                  ? 'bg-[#B45309] text-[#FAF7F2]'
                  : cell.busyLevel === 'moderate'
                    ? 'bg-[#EFE8D8] text-[#6E6050]'
                    : 'bg-[#E7F3EC] text-[#2E7D5B]';
            const barStyle =
              cell.busyLevel === 'overload'
                ? 'bg-[#B53226]'
                : cell.busyLevel === 'busy'
                  ? 'bg-[#B45309]'
                  : cell.busyLevel === 'moderate'
                    ? 'bg-[#B68B4C]'
                    : 'bg-[#2E7D5B]';

            const isAnomalyHighlighted = linkedAnomalyStoreIdSet.has(cell.storeId);

            return (
              <button
                key={cell.storeId}
                type="button"
                data-testid={`heatmap-store-card-${cell.storeId}`}
                data-anomaly-highlighted={isAnomalyHighlighted ? 'true' : 'false'}
                onClick={() => onSelectStore(isSelected ? 'all' : cell.storeId)}
                title={`实时在厨 ${cell.activePortionCount} 份 / 门店产能上限 ${cell.kitchenCapacity} · 今日已完成 ${cell.completedCount} 单`}
                className={`craft-press text-left p-3.5 rounded-t-[6px] rounded-b-none border transition ${heatStyle} ${
                  isAnomalyHighlighted
                    ? 'ring-2 ring-[#B53226] border-[#B53226] shadow-md'
                    : isSelected
                      ? 'ring-2 ring-[#B53226]/50'
                      : 'hover:border-[#B68B4C]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif-sc font-bold text-sm text-[#1A1715] truncate">
                    {cell.shortName}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {snoozeItem && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono-num bg-[#EFE8D8] text-[#5C5145] border border-[#DFD3BD]">
                        静音{snoozeItem.remainingMinutes}m
                      </span>
                    )}
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-serif-sc font-bold ${badgeStyle}`}>
                      {cell.busyLabel}
                    </span>
                  </div>
                </div>

                {isAnomalyHighlighted && selectedSlotDispatch && (
                  <div
                    data-testid={`heatmap-anomaly-badge-${cell.storeId}`}
                    className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#B53226] text-[#FAF7F2] text-[10px] font-serif-sc font-bold"
                  >
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    关联待处理异常 · {selectedSlotDispatch.timeLabel}
                  </div>
                )}

                <div className="mt-2.5 flex items-baseline justify-between gap-2">
                  <span className="font-mono-num text-xl font-bold text-[#1A1715]">
                    {cell.rawLoadPct}%
                  </span>
                  <span className="text-[11px] font-mono-num text-[#6E6050]">
                    在厨 {cell.activeCount} 单 · {cell.activePortionCount} 份
                  </span>
                </div>

                <div className="mt-2 h-1.5 w-full rounded-full bg-[#E8DFCE] overflow-hidden">
                  <div
                    style={{ transform: `scaleX(${Math.max(8, Math.min(100, cell.loadPct)) / 100})` }}
                    className={`h-full w-full origin-left rounded-full ${barStyle} transition-transform duration-300 will-change-transform`}
                  />
                </div>

                <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#786D61]">
                  <span>产能 {cell.kitchenCapacity} · 已完 {cell.completedCount}</span>
                  <span>{isSelected ? '当前隔离筛选' : '点击切店'}</span>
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
        className="rounded-t-[6px] rounded-b-none bg-[#FAF6EE]/55 border border-[#E5DCCB] shadow-xs overflow-hidden"
      >
        {/* Unified Forecast Board Header */}
        <div className="px-5 py-3 bg-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-[var(--brand-primary)] shrink-0" strokeWidth={1.8} />
            <h2 className="font-serif-sc text-base font-bold text-[#1A1715]">
              今日吞吐量预测
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-[#1A1715] text-[#E2C285] text-[10px] font-mono-num font-bold shrink-0">
              AI 未来4h
            </span>
            <span className="hidden sm:inline text-xs text-[#786D61]">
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
              className={`craft-press inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-serif-sc font-bold border transition cursor-pointer ${
                longCycleCompareEnabled
                  ? 'bg-[#1A1715] text-[#FAF7F2] border-[#C9A86A]/50 shadow-xs'
                  : 'bg-[#EFE8D8] text-[#5C5145] border-[#DFD3BD] hover:bg-[#E5DCCB]'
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
                    : 'bg-[#FCFBF8] text-[#786D61]'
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
                className={`px-2 py-0.5 rounded-full border text-[10px] font-mono-num font-bold ${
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
              className={`px-2 py-0.5 rounded-full border text-[10px] font-mono-num font-bold ${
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
            <span className="px-2.5 py-0.5 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] text-[11px] font-serif-sc font-bold text-[#4C3F31]">
              {throughputForecast.scopeLabel}
            </span>
          </div>
        </div>

        {/* Two-Row Card Stack */}
        <div className="p-4 space-y-4">
          {/* Row 1 Card: Future 4-Hour Dynamic Throughput Forecast Line Chart */}
          <div
            data-testid="forecast-row-chart"
            className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] overflow-hidden"
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[#E5DCCB] border-b border-[#E5DCCB] bg-[#FCFBF8]">
              <div className="px-4 py-2.5">
                <div className="text-[11px] text-[#786D61]">
                  未来 4h 预估 ({throughputForecast.horizonLabel})
                </div>
                <div className="mt-0.5 flex items-baseline gap-1.5 font-mono-num">
                  <strong className="text-base text-[#B53226]">
                    +{throughputForecast.forecast4hTotal}{' '}
                    {trendMetric === 'portions' ? '份' : '单'}
                  </strong>
                  <span className="text-[11px] text-[#8E8173]">
                    较昨日 {throughputForecast.momentumPct >= 0 ? '+' : ''}
                    {throughputForecast.momentumPct}%
                  </span>
                </div>
              </div>
              <div className="px-4 py-2.5">
                <div className="text-[11px] text-[#786D61]">预测余峰时段</div>
                <div className="mt-0.5 flex items-baseline gap-1.5 font-mono-num">
                  <strong className="text-base text-[#1A1715]">
                    {throughputForecast.peakForecastTime}
                  </strong>
                  <span className="text-[11px] text-[#8E8173]">
                    预估 {throughputForecast.peakForecastValue}{' '}
                    {trendMetric === 'portions' ? '份' : '单'}
                  </span>
                </div>
              </div>
              <div className="px-4 py-2.5">
                <div className="text-[11px] text-[#786D61]">高不确定性时段</div>
                <div className="mt-0.5 text-xs font-mono-num font-bold text-[#A35418] truncate">
                  {throughputForecast.highUncertaintyTimes.length > 0
                    ? throughputForecast.highUncertaintyTimes.join(' / ')
                    : '全时段波动平稳'}
                </div>
              </div>
              <div className="px-4 py-2.5 min-w-0">
                <div className="text-[11px] text-[#786D61]">提前备货重点</div>
                <div className="mt-0.5 text-xs font-medium text-[#1A1715] truncate">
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
              className="w-full h-[230px] px-3 pt-2"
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
              className="border-t border-[#E5DCCB] bg-[#FAF6EE]/75"
            >
              <div className="px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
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
                          : 'bg-[#EEF7F2] text-[#1E5B41] border border-[#2E7D5B]/35'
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
                        className={`craft-press px-2 py-0.5 rounded-full text-[10px] font-mono-num font-bold border transition cursor-pointer ${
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
                      className="px-2 py-0.5 rounded-full text-[10px] text-[#786D61] hover:text-[#1A1715] hover:bg-[#EFE8D8] transition cursor-pointer"
                    >
                      收起
                    </button>
                  )}
                </div>
              </div>

              {selectedSlotDispatch && (
                <div
                  data-testid="forecast-dispatch-priority-list"
                  className="px-4 pb-3 pt-1 space-y-2"
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                    {selectedSlotDispatch.items.map((item) => (
                      <div
                        key={item.storeId}
                        data-testid={`dispatch-priority-row-${item.storeId}`}
                        data-anomaly-linked={item.isAnomalyLinked ? 'true' : 'false'}
                        className={`rounded-[6px] border px-3 py-2.5 flex flex-col justify-between gap-1.5 transition ${
                          item.priority === 'P1'
                            ? 'bg-[#FDF1F0] border-[#B53226]/55 shadow-xs'
                            : item.priority === 'P2'
                              ? 'bg-[#FEF7E8] border-[#C58A2A]/45'
                              : 'bg-[#FCFBF8] border-[#E5DCCB]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`px-1.5 py-0.2 rounded-full text-[10px] font-serif-sc font-bold shrink-0 ${
                                RESTOCK_PRIORITY_BADGE[item.priority]
                              }`}
                            >
                              {item.priorityLabel}
                            </span>
                            <span className="font-serif-sc text-xs font-bold text-[#1A1715] truncate">
                              {item.shortName}
                            </span>
                            {item.isAnomalyLinked && (
                              <span className="px-1.5 py-0.2 rounded-[4px] bg-[#B53226]/12 text-[#B53226] text-[10px] font-serif-sc font-bold shrink-0">
                                待处理异常
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => onSelectStore(item.storeId)}
                            className="text-[10px] font-serif-sc font-bold text-[#B53226] hover:underline shrink-0 cursor-pointer"
                          >
                            切店核查
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono-num text-[#5C5145]">
                          <span>
                            当前 <strong className="text-[#1A1715]">{item.currentLoadPct}%</strong>
                          </span>
                          <span className="text-[#B4A796]">→</span>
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
            className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] overflow-hidden"
          >
            <div className="px-4 py-3 bg-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h3 className="font-serif-sc text-sm font-bold text-[#1A1715] inline-flex items-center gap-1.5">
                  <PackageCheck className="w-4 h-4 text-[var(--brand-primary)] shrink-0" strokeWidth={1.8} />
                  AI 备货方案快照
                </h3>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#EEF7F2] border border-[#2E7D5B]/35 text-[#1E5B41] text-[10px] font-serif-sc font-bold">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#2E7D5B]" />
                  实时更新
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[#1A1715] text-[#E2C285] text-[10px] font-mono-num font-bold">
                  锚定高峰 {aiStockingPlan.peakTimeLabel} · 预估 {aiStockingPlan.peakVolume} 份
                </span>
                <span className="text-xs text-[#6E6050]">
                  核心招牌菜预计消耗{' '}
                  <strong className="font-mono-num text-[#1A1715]">
                    {aiStockingPlan.totalPredictedPortions}
                  </strong>{' '}
                  份（含缓冲补货{' '}
                  <strong className="font-mono-num text-[#B53226]">
                    {aiStockingPlan.totalRestockPortions}
                  </strong>{' '}
                  份 · 成本 ¥{aiStockingPlan.estimatedTotalCost.toLocaleString('zh-CN')}）
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {restockOrders.length > 0 && (
                  <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#EEF7F2] border border-[#2E7D5B]/35 text-[11px] font-mono-num font-bold text-[#1E5B41]">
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
                    className="craft-press inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full yb-btn-vermilion text-xs font-serif-sc font-bold shadow-xs transition disabled:opacity-60 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" strokeWidth={1.9} />
                    {generatingRestock ? '生成补货单中...' : '一键生成补货单'}
                  </button>
                )}
              </div>
            </div>

            {/* Store-by-Store Core Signature Dish Snapshot Cards */}
            <div
              className={`p-4 grid gap-3 ${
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
                  className={`rounded-t-[6px] rounded-b-none bg-[#FAF6EE]/65 border overflow-hidden flex flex-col transition ${
                    isStockingAnomalyLinked
                      ? 'border-[#B53226] ring-2 ring-[#B53226]/55 shadow-sm'
                      : 'border-[#E5DCCB]'
                  }`}
                >
                  <div className="px-3.5 py-2.5 bg-[#FAF6EE] border-b border-[#E5DCCB] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-serif-sc text-sm font-bold text-[#1A1715] truncate">
                          {storePlan.shortName}
                        </span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10px] font-serif-sc font-bold shrink-0 ${
                            RESTOCK_PRIORITY_BADGE[storePlan.priority]
                          }`}
                        >
                          {storePlan.priorityLabel}
                        </span>
                        {isStockingAnomalyLinked && selectedSlotDispatch && (
                          <span
                            data-testid={`stocking-anomaly-badge-${storePlan.storeId}`}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-[#B53226] text-[#FAF7F2] text-[10px] font-serif-sc font-bold shrink-0"
                          >
                            <AlertTriangle className="w-2.5 h-2.5" />
                            {selectedSlotDispatch.timeLabel} 异常关联
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#786D61] font-mono-num mt-0.5">
                        高峰 {storePlan.peakTimeLabel}（{storePlan.peakVolume} 份）· 4h 预估{' '}
                        {storePlan.forecast4hPortions} 份
                      </div>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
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
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-[4px] bg-[#EFE8D8] group-hover:bg-[#E5DCCB] text-[10px] text-[#6E6050] shrink-0 transition">
                                <Calculator className="w-2.5 h-2.5" />
                                算理
                              </span>
                            </div>
                            <div className="text-[10px] text-[#8E8173] truncate mt-0.5">
                              {dishEst.tag} · 预计占比 {dishEst.sharePct}%
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="text-right font-mono-num">
                              <div className="text-xs text-[#1A1715]">
                                预计消耗 <strong>{dishEst.predictedPortions}</strong> 份
                              </div>
                              <div className="text-[10px] text-[#B53226]">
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
                className="mx-4 mb-4 rounded-t-[6px] rounded-b-none bg-[#EEF7F2] border border-[#2E7D5B]/45 overflow-hidden"
              >
                <div className="px-4 py-2.5 bg-[#E4F2EA] border-b border-[#2E7D5B]/25 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 font-serif-sc font-bold text-[#1E5B41]">
                      <CheckCircle2 className="w-4 h-4 text-[#2E7D5B]" />
                      最新补货单已生成
                    </span>
                    <span
                      data-testid="latest-restock-order-id"
                      className="px-2 py-0.5 rounded-full bg-[#1A1715] text-[#E2C285] text-[10px] font-mono-num font-bold"
                    >
                      {latestRestockOrder.id}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[#2E7D5B] text-[#FAF7F2] text-[10px] font-serif-sc font-bold">
                      {latestRestockOrder.status}
                    </span>
                    <span className="text-[11px] text-[#2F5D48] font-mono-num">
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
                    className="craft-press inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FCFBF8] hover:bg-[#FAF6EE] border border-[#2E7D5B]/40 text-[#1E5B41] text-[11px] font-serif-sc font-bold transition whitespace-nowrap"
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

                <div className="px-4 py-2.5 flex flex-wrap gap-1.5">
                  {latestRestockOrder.items.slice(0, 9).map((it) => (
                    <span
                      key={`${latestRestockOrder.id}-${it.storeId}-${it.dishId}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#FCFBF8] border border-[#2E7D5B]/25 text-[11px] text-[#1A1715]"
                    >
                      <span className="font-serif-sc font-bold text-[#1E5B41]">
                        {it.storeShortName}
                      </span>
                      <span className="text-[#8E8173]">·</span>
                      <span>{it.dishName}</span>
                      <strong className="font-mono-num text-[#B53226]">×{it.restockQty}</strong>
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
          } rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] shadow-xs overflow-hidden flex flex-col`}
        >
          <div className="px-5 py-3 bg-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-serif-sc text-base font-bold text-[#1A1715] inline-flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-[var(--brand-primary)] shrink-0" strokeWidth={1.8} />
                今日门店吞吐趋势
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] text-[11px] font-mono-num text-[#4C3F31]">
                高峰 {throughputTrend.peakTimeLabel} · {throughputTrend.peakTimeValue}{' '}
                {trendMetric === 'portions' ? '份' : '单'}
              </span>
              <span className="text-xs text-[#786D61]">
                今日累计{' '}
                <strong className="font-mono-num text-[#1A1715]">{throughputTrend.totalValue}</strong>{' '}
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
                onClick={() => setTrendMetric('portions')}
                className={`px-3 py-1 rounded-full text-xs font-serif-sc font-bold transition ${
                  trendMetric === 'portions'
                    ? 'bg-[#1A1715] text-[#FAF7F2]'
                    : 'text-[#6E6050] hover:text-[#1A1715]'
                }`}
              >
                按份数
              </button>
              <button
                type="button"
                aria-pressed={trendMetric === 'orders'}
                onClick={() => setTrendMetric('orders')}
                className={`px-3 py-1 rounded-full text-xs font-serif-sc font-bold transition ${
                  trendMetric === 'orders'
                    ? 'bg-[#1A1715] text-[#FAF7F2]'
                    : 'text-[#6E6050] hover:text-[#1A1715]'
                }`}
              >
                按单数
              </button>
            </div>
          </div>

          <div className="px-5 pt-3 pb-1 flex flex-wrap items-center gap-2">
            {throughputTrend.series.map((s) => {
              const isSelected = storeFilter === s.storeId;
              return (
                <button
                  key={s.storeId}
                  type="button"
                  onClick={() => onSelectStore(isSelected ? 'all' : s.storeId)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] border transition ${
                    isSelected
                      ? 'bg-[#FAF6EE] border-[#B68B4C] text-[#1A1715] font-bold shadow-2xs'
                      : 'bg-[#FCFBF8] border-[#E8DFCE] text-[#5C5145] hover:border-[#B68B4C]'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="font-serif-sc">{s.shortName}</span>
                  <span className="font-mono-num text-[#786D61]">
                    {s.totalValue}
                    {trendMetric === 'portions' ? '份' : '单'}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="w-full h-[250px] px-3 pb-3 pt-1 flex-1">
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
            className="xl:col-span-5 rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] shadow-xs overflow-hidden flex flex-col"
          >
            <div className="px-4 py-3 bg-[#FAF6EE] border-b border-[#E5DCCB] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <GitCompareArrows className="w-4 h-4 text-[var(--brand-primary)] shrink-0" strokeWidth={1.8} />
                <h2 className="font-serif-sc text-base font-bold text-[#1A1715] truncate">
                  {throughputComparison.scopeLabel} · 今日 vs 昨日同期
                </h2>
              </div>
              {throughputComparison.trafficDeltaPct !== null && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-mono-num font-bold shrink-0 ${
                    throughputComparison.trafficDeltaPct >= 0
                      ? 'bg-[#FDF1F0] text-[#B53226] border border-[#B53226]/35'
                      : 'bg-[#E7F3EC] text-[#2E7D5B] border border-[#2E7D5B]/35'
                  }`}
                >
                  客流 {throughputComparison.trafficDeltaPct >= 0 ? '+' : ''}
                  {throughputComparison.trafficDeltaPct}%
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 divide-x divide-[#E5DCCB] border-b border-[#E5DCCB] bg-[#FCFBF8]">
              <div className="px-4 py-2.5">
                <div className="text-[11px] text-[#786D61]">
                  今日 / 昨日{trendMetric === 'portions' ? '份数' : '单数'}
                </div>
                <div className="mt-0.5 flex items-baseline gap-1.5 font-mono-num">
                  <strong className="text-base text-[#1A1715]">
                    {throughputComparison.todayTotal}
                  </strong>
                  <span className="text-xs text-[#8E8173]">
                    vs {throughputComparison.yesterdayTotal}
                  </span>
                </div>
              </div>
              <div className="px-4 py-2.5">
                <div className="text-[11px] text-[#786D61]">今日 / 昨日营收</div>
                <div className="mt-0.5 flex items-baseline gap-1.5 font-mono-num">
                  <strong className="text-base text-[#1A1715]">
                    ¥{throughputComparison.todayRevenue.toLocaleString('zh-CN')}
                  </strong>
                  <span className="text-xs text-[#8E8173]">
                    vs ¥{throughputComparison.yesterdayRevenue.toLocaleString('zh-CN')}
                  </span>
                  {throughputComparison.revenueDeltaPct !== null && (
                    <span
                      className={`text-[10px] font-bold ${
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

            <div className="w-full h-[215px] px-2 pt-2 flex-1">
              <DualComparisonChart
                points={throughputComparison.points}
                unit={trendMetric === 'portions' ? '份' : '单'}
              />
            </div>

            <div className="px-4 py-2 bg-[#FAF6EE]/70 border-t border-[#E5DCCB] text-[11px] text-[#5C5145]">
              {throughputComparison.surgeSummary}
            </div>
          </section>
        )}
      </div>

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
                    width={44}
                    height={44}
                    loading="lazy"
                    decoding="async"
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
            className="fixed inset-0 z-50 bg-[#1A1715]/50 flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="yb-modal-enter w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-t-[8px] rounded-b-none bg-[#FCFBF8] border border-[#DFD3BD] shadow-2xl"
            >
            {/* Modal Header */}
            <div className="px-5 py-3.5 bg-[#FAF6EE] border-b border-[#E5DCCB] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Calculator className="w-4 h-4 text-[#B53226] shrink-0" strokeWidth={1.9} />
                  <h3
                    data-testid="dish-calc-modal-title"
                    className="font-serif-sc text-base font-bold text-[#1A1715] truncate"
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
                <p className="mt-0.5 text-xs text-[#786D61] font-mono-num">
                  {selectedCalcContext.storePlan.storeName} · 单价 ¥
                  {selectedCalcContext.dishEst.unitPrice} · {selectedCalcContext.dishEst.tag}
                </p>
              </div>
              <button
                type="button"
                data-testid="close-dish-calc-modal"
                aria-label="关闭计算逻辑弹窗"
                onClick={() => setSelectedCalcTarget(null)}
                className="p-1.5 rounded-full text-[#786D61] hover:text-[#1A1715] hover:bg-[#EFE8D8] transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Key Result Strip */}
            <div className="grid grid-cols-3 divide-x divide-[#E5DCCB] border-b border-[#E5DCCB] bg-[#FCFBF8]">
              <div className="px-4 py-3">
                <div className="text-[11px] text-[#786D61]">预计消耗量</div>
                <div className="mt-1 font-mono-num text-lg font-bold text-[#1A1715]">
                  {selectedCalcContext.dishEst.predictedPortions}{' '}
                  <span className="text-xs font-normal text-[#786D61]">份</span>
                </div>
                <div className="text-[10px] text-[#8E8173] font-mono-num">
                  招牌池占比 {selectedCalcContext.dishEst.calculation.sharePct}%
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] text-[#786D61]">安全缓冲量</div>
                <div className="mt-1 font-mono-num text-lg font-bold text-[#A35418]">
                  +{selectedCalcContext.dishEst.safetyBufferPortions}{' '}
                  <span className="text-xs font-normal text-[#786D61]">份</span>
                </div>
                <div className="text-[10px] text-[#8E8173] font-mono-num">
                  缓冲系数 +{selectedCalcContext.dishEst.calculation.bufferRatioPct}%
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[11px] text-[#786D61]">最终建议补货</div>
                <div className="mt-1 font-mono-num text-lg font-bold text-[#B53226]">
                  {selectedCalcContext.dishEst.recommendedRestockQty}{' '}
                  <span className="text-xs font-normal text-[#786D61]">份</span>
                </div>
                <div className="text-[10px] text-[#8E8173] font-mono-num">
                  预估成本 ¥{selectedCalcContext.dishEst.estimatedCost}
                </div>
              </div>
            </div>

            {/* 3-Step Calculation Breakdown */}
            <div className="p-5 space-y-3 bg-[#FCFBF8] text-xs">
              {/* Step 1 */}
              <div className="p-3 rounded-[6px] bg-[#FAF6EE]/80 border border-[#E5DCCB] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif-sc font-bold text-[#1A1715]">
                    步骤 1 · 锚定门店未来 4h 高峰需求池
                  </span>
                  <span className="font-mono-num font-bold text-[#B53226]">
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
              <div className="p-3 rounded-[6px] bg-[#FAF6EE]/80 border border-[#E5DCCB] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif-sc font-bold text-[#1A1715]">
                    步骤 2 · 门店隔离热度权重与点单占比
                  </span>
                  <span className="font-mono-num font-bold text-[#1A1715]">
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
              <div className="p-3 rounded-[6px] bg-[#FAF6EE]/80 border border-[#E5DCCB] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-serif-sc font-bold text-[#1A1715]">
                    步骤 3 · 后厨高峰压力缓冲与成本估算
                  </span>
                  <span className="font-mono-num font-bold text-[#A35418]">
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
                className="px-3.5 py-2.5 rounded-[6px] bg-[#1A1715] text-[#FAF7F2] font-mono-num text-[11px] flex flex-wrap items-center justify-between gap-2"
              >
                <span className="text-[#E2C285] font-serif-sc font-bold shrink-0">推算结论</span>
                <span className="text-[#FAF7F2]">
                  {selectedCalcContext.dishEst.calculation.formulaSummary}
                </span>
              </div>
            </div>

            <div className="px-5 py-3 bg-[#FAF6EE] border-t border-[#E5DCCB] flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#786D61]">
                数据随门店实时订单动态重算，支持按 ESC 关闭
              </span>
              <button
                type="button"
                onClick={() => setSelectedCalcTarget(null)}
                className="craft-press px-4 py-1.5 rounded-full bg-[#1A1715] hover:bg-[#312B27] text-[#FAF7F2] text-xs font-serif-sc font-bold transition cursor-pointer"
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
