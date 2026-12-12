import React, { useCallback, useMemo, useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  Flame,
  Package,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { LayeredTelemetryChart } from './PrecisionCharts';
import {
  DEFAULT_OVERLOAD_THRESHOLD_PCT,
  getNextOrderStatus,
  getOrderActionLabel,
  VOICE_PRESETS,
  type ActiveSnoozeItem,
  type SpeechVoiceDescriptor,
  type VoicePresetId,
} from '../lib/adminLogic';
import type {
  AdminDish,
  AdminOrder,
  CollabTask,
  MemberRecord,
  OrderStatus,
  OverviewMetrics,
  OverviewPrecomputedBundle,
  RestockOrderRecord,
  SignageBoard,
  StoreHeatmapRow,
  StoreId,
  StoreProfile,
  StoreSummaryRow,
  StoreThroughputComparisonResult,
  StoreThroughputForecastResult,
  StoreThroughputTrendResult,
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

const STATUS_BADGE: Record<OrderStatus, string> = {
  待接单: 'bg-vermilion-blush text-vermilion border border-vermilion/25 font-bold',
  炒制中: 'bg-xuan-warm text-gold-deep border border-gold/50 font-bold',
  待取餐: 'bg-jade-soft text-jade-deep border border-jade/25 font-bold',
  已完成: 'bg-xuan-sand text-ink-variant border border-xuan-hairline',
  已取消: 'bg-xuan text-ink-ghost border border-xuan-border line-through',
};

const EMPTY_METRICS: OverviewMetrics = {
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

const EMPTY_TREND: StoreThroughputTrendResult = {
  metric: 'portions',
  points: [],
  series: [],
  peakTimeLabel: '12:00',
  peakTimeValue: 0,
  totalValue: 0,
};

const EMPTY_CMP: StoreThroughputComparisonResult = {
  scopeStoreId: 'all',
  scopeLabel: '全部门店',
  metric: 'portions',
  points: [],
  todayTotal: 0,
  yesterdayTotal: 0,
  trafficDeltaPct: null,
  todayRevenue: 0,
  yesterdayRevenue: 0,
  revenueDeltaPct: null,
  todayPeakTime: '12:00',
  todayPeakValue: 0,
  yesterdayPeakTime: '12:00',
  yesterdayPeakValue: 0,
  surgeSummary: '',
};

const EMPTY_FORECAST: StoreThroughputForecastResult = {
  scopeStoreId: 'all',
  scopeLabel: '全部门店',
  metric: 'portions',
  anchorHour: 12,
  anchorTimeLabel: '12:00',
  horizonLabel: '未来 4 小时',
  points: [],
  forecast4hTotal: 0,
  peakForecastTime: '12:00',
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

export const OverviewView: React.FC<OverviewViewProps> = React.memo(({
  stores,
  orders,
  precomputedBundle,
  precomputedHeatmapRows,
  precomputedOverviewMetrics,
  precomputedStoreSummaries,
  trendMetric = 'portions',
  onChangeTrendMetric,
  collabTasks,
  restockOrders = [],
  generatingRestock = false,
  storeFilter,
  voiceAlertEnabled,
  overloadThresholdPct = DEFAULT_OVERLOAD_THRESHOLD_PCT,
  voicePresetId = 'classic_concise',
  selectedVoiceURI = '',
  speechVoices = [],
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
  const [voicePopoverOpen, setVoicePopoverOpen] = useState(false);
  const [opsTab, setOpsTab] = useState<'stocking' | 'collab' | 'restock'>('stocking');
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  const [advancingId, setAdvancingId] = useState<string | null>(null);

  const metrics = precomputedBundle?.overviewMetrics ?? precomputedOverviewMetrics ?? EMPTY_METRICS;
  const heatmapRows = precomputedBundle?.heatmapRows ?? precomputedHeatmapRows ?? [];
  const storeSummaries = precomputedBundle?.storeSummaries ?? precomputedStoreSummaries ?? [];
  const trend = precomputedBundle?.throughputTrend ?? EMPTY_TREND;
  const comparison = precomputedBundle?.throughputComparison ?? EMPTY_CMP;
  const forecast = precomputedBundle?.throughputForecast ?? EMPTY_FORECAST;
  const stockingPlan = precomputedBundle?.aiStockingPlan;

  const summaryByStore = useMemo(() => {
    const map = new Map<StoreId, StoreSummaryRow>();
    for (const row of storeSummaries) map.set(row.store.id, row);
    return map;
  }, [storeSummaries]);

  const storeShortNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of stores) map[s.id] = s.shortName;
    return map;
  }, [stores]);

  // Live Kitchen Queue (elevated above the fold, top < 850px)
  const liveQueue = useMemo(() => {
    const scoped = storeFilter === 'all' ? orders : orders.filter((o) => o.storeId === storeFilter);
    return scoped
      .filter((o) => o.status === '待接单' || o.status === '炒制中' || o.status === '待取餐')
      .slice(0, 7);
  }, [orders, storeFilter]);

  const handleMetricChange = useCallback(
    (m: 'portions' | 'orders') => {
      onChangeTrendMetric?.(m);
    },
    [onChangeTrendMetric],
  );

  const handleQuickAdvance = async (order: AdminOrder) => {
    const next = getNextOrderStatus(order.status);
    if (!next) return;
    setAdvancingId(order.id);
    try {
      await onAdvanceOrder(order.id, next);
    } finally {
      setAdvancingId(null);
    }
  };

  return (
    <div className="space-y-3.5 pb-4">
      {/* Row 1: Compact KPI Ribbon + Voice TTS Popover Anchor (~64px) */}
      <section className="yb-card-elevated px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 relative">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2 flex-1 min-w-[280px]">
          <div>
            <div className="text-[11px] text-ink-muted">今日实收</div>
            <div className="font-mono-num tabular-nums text-lg font-bold text-ink">
              ¥{metrics.totalRevenue.toLocaleString('zh-CN')}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-ink-muted">有效订单 / 客单</div>
            <div className="font-mono-num tabular-nums text-lg font-bold text-ink">
              {metrics.validOrderCount}
              <span className="text-xs font-normal text-ink-muted ml-1.5">
                ¥{metrics.avgOrderValue}
              </span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-ink-muted">在厨待出</div>
            <div className="font-mono-num tabular-nums text-lg font-bold text-vermilion">
              {metrics.pendingKitchenCount}
              <span className="text-xs font-normal text-ink-muted ml-1">单</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-ink-muted">在售 / 估清 · 储值</div>
            <div className="font-mono-num tabular-nums text-lg font-bold text-jade-deep">
              {metrics.totalDishCount - metrics.soldOutDishCount}
              <span className="text-xs font-normal text-vermilion ml-1">
                /{metrics.soldOutDishCount}估清
              </span>
            </div>
          </div>
        </div>

        {/* Compact Voice TTS & Threshold Popover Trigger */}
        <div className="relative flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleVoiceAlert}
            className={`craft-press inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-serif-sc font-bold border transition-colors ${
              voiceAlertEnabled
                ? 'bg-lacquer text-gold-soft border-gold/50'
                : 'bg-xuan-sand text-ink-variant border-xuan-hairline hover:text-ink'
            }`}
          >
            {voiceAlertEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span>{voiceAlertEnabled ? '语音播报开' : '静音'}</span>
          </button>

          <button
            type="button"
            aria-expanded={voicePopoverOpen}
            onClick={() => setVoicePopoverOpen((v) => !v)}
            className="craft-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs bg-xuan-paper border border-xuan-hairline text-ink-variant hover:text-ink"
            title="预警阈值与语音配置"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-gold" />
            <span className="font-mono-num">{overloadThresholdPct}%</span>
          </button>

          {voicePopoverOpen && (
            <div className="absolute right-0 top-11 z-30 w-72 rounded-[12px] bg-xuan-paper border border-gold/50 shadow-xl p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between border-b border-xuan-sand pb-1.5">
                <span className="font-serif-sc font-bold text-ink">预警阈值与播报设置</span>
                <button
                  type="button"
                  onClick={() => setVoicePopoverOpen(false)}
                  className="text-ink-muted hover:text-ink text-[11px]"
                >
                  关闭
                </button>
              </div>
              <div>
                <div className="flex justify-between text-[11px] text-ink-variant mb-1">
                  <span>超负荷阈值</span>
                  <span className="font-mono-num font-bold text-vermilion">{overloadThresholdPct}%</span>
                </div>
                <input
                  type="range"
                  min={70}
                  max={140}
                  step={5}
                  value={overloadThresholdPct}
                  onChange={(e) => onChangeOverloadThreshold?.(Number(e.target.value))}
                  className="w-full accent-[var(--brand-primary)]"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="播报风格"
                  value={voicePresetId}
                  onChange={(e) => onChangeVoicePreset?.(e.target.value as VoicePresetId)}
                  className="flex-1 px-2 py-1 rounded bg-xuan border border-xuan-hairline text-[11px]"
                >
                  {VOICE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onPreviewVoiceAlert?.()}
                  className="px-2.5 py-1 rounded bg-lacquer text-gold-soft text-[11px] font-bold"
                >
                  试听
                </button>
              </div>
              {speechVoices.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="系统音色"
                    value={selectedVoiceURI}
                    onChange={(e) => onChangeSelectedVoiceURI?.(e.target.value)}
                    className="flex-1 px-2 py-1 rounded bg-xuan border border-xuan-hairline text-[11px] truncate"
                  >
                    <option value="">自动音色</option>
                    {speechVoices.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onRefreshSpeechVoices?.()}
                    className="p-1 rounded bg-xuan-sand text-ink-variant"
                    title="刷新音色"
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Row 2: 1 Compact Interactive 5-Store Command Strip (~88px) */}
      <section aria-label="五店实时指挥带" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {heatmapRows.map((row) => {
          const active = storeFilter === row.storeId;
          const summary = summaryByStore.get(row.storeId);
          const isOverload = row.busyLevel === 'overload';
          return (
            <button
              key={row.storeId}
              type="button"
              onClick={() => onSelectStore(active ? 'all' : row.storeId)}
              className={`craft-press yb-card-interactive text-left rounded-[12px] px-3 py-2.5 border ${
                active
                  ? 'bg-lacquer text-on-lacquer border-gold shadow-md'
                  : isOverload
                    ? 'bg-vermilion-soft border-vermilion/50 text-ink hover:border-vermilion'
                    : 'bg-xuan-paper border-xuan-border text-ink hover:border-gold'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-serif-sc text-xs font-bold truncate">{row.shortName}</span>
                <span
                  className={`font-mono-num tabular-nums text-[11px] font-bold px-1.5 py-0.5 rounded-full ${
                    isOverload
                      ? 'bg-vermilion text-on-lacquer'
                      : active
                        ? 'bg-gold/25 text-gold-soft'
                        : 'bg-xuan-sand text-ink-variant'
                  }`}
                >
                  {row.loadPct}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full rounded-full bg-xuan-sand/50 overflow-hidden">
                <div
                  className={`h-full w-full rounded-full origin-left transition-transform duration-300 ${
                    isOverload ? 'bg-vermilion' : row.loadPct >= 65 ? 'bg-gold' : 'bg-jade'
                  }`}
                  style={{ transform: `scaleX(${Math.min(1, Math.max(0, row.loadPct / 100))})` }}
                />
              </div>
              <div
                className={`mt-1.5 flex items-center justify-between text-[11px] font-mono-num tabular-nums ${
                  active ? 'text-on-lacquer-muted' : 'text-ink-muted'
                }`}
              >
                <span>在厨 {row.activeCount}单</span>
                <span>¥{(summary?.revenue ?? 0).toLocaleString('zh-CN')}</span>
              </div>
            </button>
          );
        })}
      </section>

      {/* Row 3: Above-the-Fold 2-Column Flagship Grid (Chart Left ~62% + Live Kitchen Queue Right ~38%) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
        <div className="lg:col-span-7 flex flex-col">
          <LayeredTelemetryChart
            forecast={forecast}
            comparison={comparison}
            trend={trend}
            metric={trendMetric}
            onMetricChange={handleMetricChange}
            selectedHour={selectedHour}
            onSelectHour={setSelectedHour}
          />
        </div>

        {/* Elevated 实时出菜队列 (top < 850px, immediately visible above the fold) */}
        <section
          aria-label="实时出菜队列"
          className="lg:col-span-5 yb-card-elevated overflow-hidden flex flex-col"
        >
          <div className="px-3.5 py-2 bg-xuan-warm border-b border-xuan-border flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-vermilion" />
              <h2 className="font-serif-sc text-xs font-bold text-ink">实时出菜队列</h2>
              <span className="font-mono-num text-[11px] text-ink-muted">({liveQueue.length})</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="inline-flex items-center gap-0.5 text-[11px] font-serif-sc font-bold text-gold-deep hover:text-vermilion"
            >
              全部KDS
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>

          <div className="divide-y divide-xuan-sand flex-1 overflow-y-auto max-h-[268px]">
            {liveQueue.length === 0 ? (
              <div className="py-10 text-center text-xs text-ink-muted">当前无待出菜订单</div>
            ) : (
              liveQueue.map((order) => {
                const nextStatus = getNextOrderStatus(order.status);
                const actionLabel = getOrderActionLabel(order.status);
                return (
                  <div
                    key={order.id}
                    className="px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-xuan-warm/50 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-num text-xs font-bold text-ink">
                          {order.tableOrCode}
                        </span>
                        <span className="text-[10px] text-ink-muted truncate">
                          {storeShortNameMap[order.storeId] ?? order.storeId}
                        </span>
                        <span className={`px-1.5 py-0 rounded-full text-[10px] ${STATUS_BADGE[order.status]}`}>
                          {order.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-ink-soft truncate mt-0.5">
                        {order.items.map((it) => `${it.name}×${it.qty}`).join('、')}
                      </div>
                    </div>

                    {nextStatus && actionLabel && (
                      <button
                        type="button"
                        disabled={advancingId === order.id}
                        onClick={() => void handleQuickAdvance(order)}
                        className="craft-press shrink-0 px-2.5 py-1 rounded-full text-[11px] font-serif-sc font-bold bg-lacquer text-gold-soft hover:bg-vermilion hover:text-on-lacquer transition-colors disabled:opacity-50"
                      >
                        {actionLabel}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Row 4: Compact Tabbed Operational Panel (AI Stocking | New Dish Collab | Restock Log) */}
      <section className="yb-card-elevated overflow-hidden">
        <div className="px-3.5 py-2 bg-xuan-warm border-b border-xuan-border flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 bg-xuan-sand p-0.5 rounded-full border border-xuan-hairline text-xs">
            <button
              type="button"
              onClick={() => setOpsTab('stocking')}
              className={`px-3 py-1 rounded-full font-serif-sc font-bold transition-colors ${
                opsTab === 'stocking' ? 'bg-lacquer text-gold-soft' : 'text-ink-variant hover:text-ink'
              }`}
            >
              <Sparkles className="w-3 h-3 inline mr-1" />
              AI 备料建议
            </button>
            <span className="yb-badge-ai inline-flex">
              AI 辅助预测 · 人工复核
            </span>
            <button
              type="button"
              onClick={() => setOpsTab('collab')}
              className={`px-3 py-1 rounded-full font-serif-sc font-bold transition-colors ${
                opsTab === 'collab' ? 'bg-lacquer text-gold-soft' : 'text-ink-variant hover:text-ink'
              }`}
            >
              新品研发协同 ({collabTasks.length})
            </button>
            <button
              type="button"
              onClick={() => setOpsTab('restock')}
              className={`px-3 py-1 rounded-full font-serif-sc font-bold transition-colors ${
                opsTab === 'restock' ? 'bg-lacquer text-gold-soft' : 'text-ink-variant hover:text-ink'
              }`}
            >
              <Package className="w-3 h-3 inline mr-1" />
              采购单 ({restockOrders.length})
            </button>
          </div>

          {opsTab === 'stocking' && onGenerateRestockOrder && (
            <button
              type="button"
              disabled={generatingRestock}
              onClick={() => void onGenerateRestockOrder()}
              className="craft-press inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-serif-sc font-bold yb-btn-vermilion disabled:opacity-50"
            >
              {generatingRestock ? '生成中...' : '一键下发采购单'}
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="p-3.5">
          {opsTab === 'stocking' && (
            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
              {(stockingPlan?.storePlans ?? []).slice(0, 5).map((plan) => (
                <div
                  key={plan.storeId}
                  className="rounded-[10px] bg-xuan border border-xuan-border p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-serif-sc font-bold text-ink">{plan.shortName}</span>
                    <span className="font-mono-num text-[11px] font-bold text-vermilion">
                      {plan.priority} · {plan.totalRestockPortions}份
                    </span>
                  </div>
                  <div className="text-[11px] text-ink-muted truncate">
                    高峰 {plan.peakTimeLabel} · 预估 ¥{plan.estimatedCost}
                  </div>
                  <div className="text-[11px] text-ink-soft truncate">
                    {plan.dishes.slice(0, 2).map((d) => `${d.dishName}+${d.recommendedRestockQty}`).join(' / ')}
                  </div>
                </div>
              ))}
              {(!stockingPlan || stockingPlan.storePlans.length === 0) && (
                <div className="col-span-full text-xs text-ink-muted py-4 text-center">
                  暂无备料预测数据
                </div>
              )}
            </div>
          )}

          {opsTab === 'collab' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {collabTasks.slice(0, 6).map((task) => (
                <div
                  key={task.id}
                  className="rounded-[10px] bg-xuan border border-xuan-border p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-serif-sc font-bold text-ink truncate">{task.dishName}</div>
                    <div className="text-[11px] text-ink-muted truncate">
                      {task.owner} · {task.stage}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('content')}
                    className="shrink-0 text-[11px] font-bold text-gold-deep hover:text-vermilion"
                  >
                    查看
                  </button>
                </div>
              ))}
            </div>
          )}

          {opsTab === 'restock' && (
            <div className="space-y-1.5">
              {restockOrders.length === 0 ? (
                <div className="text-xs text-ink-muted py-4 text-center">暂无已下发采购单</div>
              ) : (
                restockOrders.slice(0, 4).map((ro) => (
                  <div
                    key={ro.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-[8px] bg-xuan border border-xuan-border text-xs"
                  >
                    <span className="font-mono-num font-bold text-ink">{ro.id}</span>
                    <span className="text-ink-soft truncate flex-1">
                      {ro.scopeLabel} · 共 {ro.totalRestockPortions} 份 · ¥{ro.estimatedTotalCost}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-jade-soft text-jade-deep text-[10px] font-bold">
                      {ro.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
});
