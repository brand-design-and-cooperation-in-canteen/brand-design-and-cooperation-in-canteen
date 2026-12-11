import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BellOff,
  CheckCircle2,
  ChefHat,
  Clock,
  ListFilter,
  Send,
  TrendingDown,
  UserPlus,
  X,
} from 'lucide-react';
import {
  computeDispatchLoadReductionPrediction,
  sortAndFilterEmergencyRows,
  type EmergencyBusyFilter,
  type EmergencySortMode,
  type StaffDispatchImpactPrediction,
  type StoreHeatmapRow,
} from '../lib/adminLogic';
import { resolveAssetUrl } from '../lib/assetUrl';
import type { AdminDish, AdminOrder, StaffDispatchRecord, StoreId } from '../types/admin';

const EMPTY_DISHES: AdminDish[] = [];

interface EmergencyCenterModalProps {
  open: boolean;
  rows: StoreHeatmapRow[];
  todayOrders: AdminOrder[];
  yesterdayOrders: AdminOrder[];
  dishes?: AdminDish[];
  serverOffsetMs?: number;
  dispatchedInSession: Partial<Record<StoreId, StaffDispatchRecord>>;
  recentDispatches: StaffDispatchRecord[];
  dispatchingStoreId: StoreId | null;
  dispatchError: string;
  onDispatchStaff: (storeId: StoreId, shortName: string) => Promise<void>;
  onInspectOverdueOrders: (storeId: StoreId, shortName: string) => void;
  onSnoozeStore: (storeId: StoreId, shortName: string) => void;
  onClose: () => void;
}

export const EmergencyCenterModal: React.FC<EmergencyCenterModalProps> = React.memo(({
  open,
  rows,
  todayOrders,
  yesterdayOrders,
  dishes = EMPTY_DISHES,
  serverOffsetMs = 0,
  dispatchedInSession,
  recentDispatches,
  dispatchingStoreId,
  dispatchError,
  onDispatchStaff,
  onInspectOverdueOrders,
  onSnoozeStore,
  onClose,
}) => {
  const [sortBy, setSortBy] = useState<EmergencySortMode>('busyLevel');
  const [busyFilter, setBusyFilter] = useState<EmergencyBusyFilter>('all');

  const sortedRows = useMemo(() => {
    if (!open) return [];
    return sortAndFilterEmergencyRows(rows, todayOrders, {
      sortBy,
      busyFilter,
      nowMs: Date.now() + serverOffsetMs,
      dishes,
    });
  }, [open, rows, todayOrders, sortBy, busyFilter, serverOffsetMs, dishes]);

  const predictionByStore = useMemo(() => {
    const map = new Map<StoreId, StaffDispatchImpactPrediction>();
    if (!open) return map;
    for (const row of rows) {
      const dispatchRec = dispatchedInSession[row.storeId];
      if (!dispatchRec) continue;
      map.set(
        row.storeId,
        computeDispatchLoadReductionPrediction(row, todayOrders, yesterdayOrders, {
          dispatchRecord: dispatchRec,
        }),
      );
    }
    return map;
  }, [open, rows, todayOrders, yesterdayOrders, dispatchedInSession]);

  if (!open) return null;

  const activeOverloadRows = rows.filter((r) => r.busyLevel === 'overload');
  const relievedCount = Math.max(0, rows.length - activeOverloadRows.length);

  const handleDispatchAll = async () => {
    for (const row of activeOverloadRows) {
      if (!dispatchedInSession[row.storeId]) {
        await onDispatchStaff(row.storeId, row.shortName);
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="emergency-center-title"
      data-testid="emergency-center-modal"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="yb-backdrop-enter fixed inset-0 z-[60] flex items-center justify-center p-4 sm:p-6 bg-[#120F0D]/68 backdrop-blur-[6px]"
    >
      <div className="yb-modal-enter relative w-full max-w-2xl max-h-[88vh] flex flex-col rounded-[18px] bg-[#FAF6EE] border border-[#C9A86A]/48 shadow-[0_14px_34px_rgba(10,8,6,0.38),0_32px_72px_-16px_rgba(10,8,6,0.68)] overflow-hidden text-[#1A1715]">
        {/* Top Obsidian-Lacquer & Antique-Gold Command Masthead */}
        <div className="relative px-5 py-4 bg-gradient-to-r from-[#1A1715] via-[#241D18] to-[#1A1715] text-[#FAF7F2] flex items-center justify-between gap-3 overflow-hidden">
          <img
            src={resolveAssetUrl('/assets/patterns/keyfret-crest.png')}
            alt=""
            aria-hidden="true"
            decoding="async"
            className="pointer-events-none select-none absolute -right-4 -top-4 w-36 opacity-[0.09] mix-blend-screen"
          />
          <div className="relative z-10 flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#CA4032] to-[#982218] ring-2 ring-[#E2C285]/35 flex items-center justify-center shrink-0 shadow-md">
              <AlertTriangle className="w-5 h-5 text-[#FAF7F2]" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="emergency-center-title"
                  className="font-serif-sc text-lg font-bold tracking-[0.05em] text-[#FAF7F2] truncate"
                >
                  门店紧急处理中心
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono-num tabular-nums font-bold ${
                    activeOverloadRows.length > 0
                      ? 'bg-[#B53226] text-[#FAF7F2] ring-1 ring-[#F59B92]/30'
                      : 'bg-[#2E7D5B] text-[#FAF7F2] ring-1 ring-[#98D9B8]/30'
                  }`}
                >
                  {activeOverloadRows.length > 0
                    ? `${activeOverloadRows.length} 家超负荷`
                    : '告警已响应'}
                </span>
              </div>
              <p className="text-xs text-[#CFC3B2] mt-0.5 truncate">
                语音告警已触发超负荷状态 · 可一键调配机动人手缓解灶头积压
              </p>
            </div>
          </div>

          <div className="relative z-10 flex items-center gap-2 shrink-0">
            {activeOverloadRows.length > 1 && (
              <button
                type="button"
                disabled={dispatchingStoreId !== null}
                onClick={() => void handleDispatchAll()}
                className="craft-press hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full yb-btn-vermilion text-xs font-serif-sc font-bold transition disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                一键全部调配
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭紧急处理中心"
              className="craft-press w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-[#E2C285]/25 text-[#E2C285] flex items-center justify-center transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="yb-gold-rule absolute bottom-0 left-0 right-0" />
        </div>

        {/* Body: Pending Abnormal Stores */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-3.5 bg-[#F7F3EB]">
          {dispatchError && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-[10px] bg-[#FDF1F0] border border-[#B53226]/45 text-xs text-[#9E261C] font-medium shadow-xs"
            >
              {dispatchError}
            </div>
          )}

          {rows.length > 0 && (
            <div
              data-testid="emergency-filter-bar"
              className="yb-card-elevated flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-[12px]"
            >
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按门店繁忙状态筛选">
                <span className="inline-flex items-center gap-1 text-[11px] text-[#786D61] mr-0.5 font-serif-sc">
                  <ListFilter className="w-3.5 h-3.5 text-[#B68B4C]" />
                  筛选
                </span>
                <button
                  type="button"
                  data-testid="emergency-filter-all"
                  aria-pressed={busyFilter === 'all'}
                  onClick={() => setBusyFilter('all')}
                  className={`craft-press px-2.5 py-1 rounded-full text-xs font-serif-sc font-bold transition ${
                    busyFilter === 'all'
                      ? 'yb-btn-lacquer'
                      : 'bg-[#F3ECE0] text-[#5C5145] hover:bg-[#EAE1CF] border border-[#E2D9C8]'
                  }`}
                >
                  全部异常 ({rows.length})
                </button>
                <button
                  type="button"
                  data-testid="emergency-filter-overload"
                  aria-pressed={busyFilter === 'overload'}
                  onClick={() => setBusyFilter('overload')}
                  className={`craft-press px-2.5 py-1 rounded-full text-xs font-serif-sc font-bold transition ${
                    busyFilter === 'overload'
                      ? 'yb-btn-vermilion'
                      : 'bg-[#FDF1F0] text-[#B53226] hover:bg-[#F9E0DD] border border-[#B53226]/25'
                  }`}
                >
                  超负荷 ({activeOverloadRows.length})
                </button>
                {(relievedCount > 0 || busyFilter === 'relieved') && (
                  <button
                    type="button"
                    data-testid="emergency-filter-relieved"
                    aria-pressed={busyFilter === 'relieved'}
                    onClick={() => setBusyFilter('relieved')}
                    className={`craft-press px-2.5 py-1 rounded-full text-xs font-serif-sc font-bold transition ${
                      busyFilter === 'relieved'
                        ? 'bg-[#2E7D5B] text-[#FAF7F2] shadow-xs'
                        : 'bg-[#EEF7F2] text-[#1E5B41] hover:bg-[#DCEFE4] border border-[#2E7D5B]/25'
                    }`}
                  >
                    已降载 ({relievedCount})
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5" role="group" aria-label="告警门店排序方式">
                <span className="inline-flex items-center gap-1 text-[11px] text-[#786D61] font-serif-sc">
                  <ArrowUpDown className="w-3.5 h-3.5 text-[#B68B4C]" />
                  排序
                </span>
                <div className="inline-flex items-center p-0.5 rounded-full bg-[#EFE8D8] border border-[#DFD3BD] shadow-inner">
                  <button
                    type="button"
                    data-testid="emergency-sort-busyLevel"
                    aria-pressed={sortBy === 'busyLevel'}
                    onClick={() => setSortBy('busyLevel')}
                    className={`px-2.5 py-1 rounded-full text-xs font-serif-sc font-bold transition whitespace-nowrap ${
                      sortBy === 'busyLevel'
                        ? 'bg-[#1A1715] text-[#FAF7F2] shadow-xs'
                        : 'text-[#5C5145] hover:text-[#1A1715]'
                    }`}
                  >
                    按繁忙等级
                  </button>
                  <button
                    type="button"
                    data-testid="emergency-sort-overdueMinutes"
                    aria-pressed={sortBy === 'overdueMinutes'}
                    onClick={() => setSortBy('overdueMinutes')}
                    className={`px-2.5 py-1 rounded-full text-xs font-serif-sc font-bold transition whitespace-nowrap ${
                      sortBy === 'overdueMinutes'
                        ? 'bg-[#B53226] text-[#FAF7F2] shadow-xs'
                        : 'text-[#5C5145] hover:text-[#1A1715]'
                    }`}
                  >
                    按预估超时时长
                  </button>
                </div>
              </div>
            </div>
          )}

          {rows.length === 0 ? (
            <div className="yb-card-elevated p-8 rounded-[14px] text-center">
              <div className="w-11 h-11 rounded-full bg-[#E7F3EC] border border-[#2E7D5B]/30 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6 text-[#2E7D5B]" />
              </div>
              <div className="mt-3 font-serif-sc font-bold text-sm text-[#1A1715]">
                当前所有门店后厨负载均已恢复正常
              </div>
            </div>
          ) : sortedRows.length === 0 ? (
            <div className="yb-card-elevated p-6 rounded-[14px] text-center space-y-2.5">
              <div className="font-serif-sc font-bold text-sm text-[#1A1715]">
                当前筛选条件下暂无匹配门店
              </div>
              <button
                type="button"
                onClick={() => setBusyFilter('all')}
                className="craft-press px-4 py-1.5 rounded-full yb-btn-lacquer text-xs font-serif-sc font-bold transition"
              >
                查看全部异常门店 ({rows.length})
              </button>
            </div>
          ) : (
            sortedRows.map((row) => {
              const dispatchRec = dispatchedInSession[row.storeId];
              const prediction = predictionByStore.get(row.storeId);
              const isOverload = row.busyLevel === 'overload';
              const isDispatching = dispatchingStoreId === row.storeId;

              return (
                <div
                  key={row.storeId}
                  data-testid={`emergency-store-row-${row.storeId}`}
                  className={`relative rounded-[14px] border overflow-hidden transition shadow-[var(--shadow-xuan-md)] ${
                    isOverload
                      ? 'bg-gradient-to-b from-[#FDFCF9] to-[#FAF5EC] border-[#B53226]/42'
                      : 'bg-gradient-to-b from-[#F4FAF6] to-[#EAF5EE] border-[#2E7D5B]/40'
                  }`}
                >
                  {/* Top Semantic Accent Strip */}
                  <div
                    aria-hidden="true"
                    className={`h-[3px] w-full ${
                      isOverload
                        ? 'bg-gradient-to-r from-[#B53226] via-[#D8604F] to-[#B68B4C]/40'
                        : 'bg-gradient-to-r from-[#2E7D5B] via-[#4CA07B] to-[#B68B4C]/40'
                    }`}
                  />

                  <div className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-serif-sc text-base font-bold text-[#1A1715] tracking-[0.02em]">
                            {row.name}
                          </span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-serif-sc font-bold font-mono-num tabular-nums ${
                              isOverload
                                ? 'bg-[#B53226] text-[#FAF7F2] shadow-xs'
                                : 'bg-[#2E7D5B] text-[#FAF7F2] shadow-xs'
                            }`}
                          >
                            {isOverload ? `超负荷 ${row.rawLoadPct}%` : `已降载 ${row.rawLoadPct}%`}
                          </span>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5C5145] font-mono-num tabular-nums">
                          <span className="px-2 py-0.5 rounded-[6px] bg-[#EFE8D8]/75 text-[#3A3129]">
                            在厨 {row.activeCount} 单 · {row.activePortionCount} 份
                          </span>
                          <span>后厨产能 {row.kitchenCapacity}</span>
                          <span
                            data-testid={`emergency-row-overdue-${row.storeId}`}
                            className={
                              row.estimatedOverdueMinutes > 0
                                ? 'text-[#B53226] font-bold'
                                : 'text-[#2E7D5B] font-medium'
                            }
                          >
                            {row.estimatedOverdueMinutes > 0
                              ? `预估超时 +${row.estimatedOverdueMinutes}m`
                              : '预估超时 0m'}
                            {row.overdueOrderCount > 0 ? `（已超时 ${row.overdueOrderCount} 单）` : ''}
                          </span>
                          <span>今日已完成 {row.completedCount} 单</span>
                        </div>
                      </div>

                      {/* Quick Feedback & Dispatch Actions */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          data-testid={`dispatch-staff-${row.storeId}`}
                          disabled={isDispatching}
                          onClick={() => void onDispatchStaff(row.storeId, row.shortName)}
                          className={`craft-press inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-serif-sc font-bold transition whitespace-nowrap disabled:opacity-60 ${
                            dispatchRec && !isOverload
                              ? 'bg-[#2E7D5B] text-[#FAF7F2] hover:bg-[#25674A] shadow-xs'
                              : 'yb-btn-vermilion'
                          }`}
                        >
                          <UserPlus className="w-3.5 h-3.5" strokeWidth={2} />
                          {isDispatching
                            ? '调配中...'
                            : dispatchRec
                              ? '继续增援 +2 人'
                              : '一键调配人手 (+2人)'}
                        </button>

                        <button
                          type="button"
                          onClick={() => onInspectOverdueOrders(row.storeId, row.shortName)}
                          className="craft-press inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] border border-[#D7C9B0] text-xs font-serif-sc font-bold text-[#3F342A] transition whitespace-nowrap"
                        >
                          <ChefHat className="w-3.5 h-3.5 text-[#B53226]" />
                          看超时订单
                        </button>

                        {isOverload && (
                          <button
                            type="button"
                            onClick={() => onSnoozeStore(row.storeId, row.shortName)}
                            className="craft-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#FCFBF8] hover:bg-[#EFE8D8] border border-[#DFD3BD] text-xs font-serif-sc font-bold text-[#6E6050] transition whitespace-nowrap"
                          >
                            <BellOff className="w-3.5 h-3.5" />
                            静音15m
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Capacity Bar */}
                    <div className="mt-3.5 h-2 w-full rounded-full bg-[#E8DFCE] overflow-hidden shadow-inner">
                      <div
                        style={{ transform: `scaleX(${Math.max(8, Math.min(100, row.loadPct)) / 100})` }}
                        className={`h-full w-full origin-left rounded-full transition-transform duration-300 will-change-transform ${
                          isOverload
                            ? 'bg-gradient-to-r from-[#D45042] to-[#B53226]'
                            : 'bg-gradient-to-r from-[#409A73] to-[#2E7D5B]'
                        }`}
                      />
                    </div>

                    {/* Live Dispatch Feedback Confirmation Banner */}
                    {dispatchRec && (
                      <div
                        role="status"
                        data-testid={`dispatch-feedback-${row.storeId}`}
                        className="mt-3 px-3.5 py-2.5 rounded-[10px] bg-[#E7F3EC] border border-[#2E7D5B]/35 text-xs text-[#1E5B41] flex flex-wrap items-center justify-between gap-2"
                      >
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#2E7D5B] shrink-0" />
                          已反馈调度中心：向 {dispatchRec.shortName} 增援 +{dispatchRec.addedStaff} 名机动厨师，后厨产能 {dispatchRec.previousCapacity} → {dispatchRec.newCapacity}
                        </span>
                        <span className="font-mono-num tabular-nums text-[11px] text-[#2E7D5B]">
                          {dispatchRec.dispatchedAt}
                        </span>
                      </div>
                    )}

                    {/* Auxiliary 30-Min Load Reduction Prediction Module */}
                    {prediction && (
                      <div
                        data-testid={`dispatch-impact-prediction-${row.storeId}`}
                        className="yb-modal-enter mt-3 px-3.5 py-3 rounded-[12px] bg-[#FCFBF8] border border-[#DFD3BD] shadow-xs space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-serif-sc font-bold text-[#1A1715]">
                            <TrendingDown className="w-3.5 h-3.5 text-[#2E7D5B] shrink-0" />
                            30 分钟后预计负荷趋势 · 决策评估
                          </span>
                          <span className="yb-seal-jade text-[11px] font-mono-num tabular-nums">
                            预计降低 {prediction.dropPctPoints}%（降幅 {prediction.relativeDropPct}%）
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 pt-0.5 text-xs">
                          <div className="px-2.5 py-2 rounded-[8px] bg-[#F7F3EB] border border-[#E6DCCB]">
                            <div className="text-[10px] text-[#786D61] font-serif-sc">调配前原负荷</div>
                            <div className="font-mono-num tabular-nums font-bold text-[#B53226] mt-0.5 text-sm">
                              {prediction.baselineLoadPct}%
                            </div>
                          </div>
                          <div className="px-2.5 py-2 rounded-[8px] bg-[#F7F3EB] border border-[#E6DCCB]">
                            <div className="text-[10px] text-[#786D61] font-serif-sc">调配后当前</div>
                            <div className="font-mono-num tabular-nums font-bold text-[#3F342A] mt-0.5 text-sm">
                              {prediction.immediateLoadPct}%
                            </div>
                          </div>
                          <div className="px-2.5 py-2 rounded-[8px] bg-[#EEF7F2] border border-[#2E7D5B]/35">
                            <div className="text-[10px] text-[#1E5B41] font-serif-sc">30 分钟后预计</div>
                            <div className="font-mono-num tabular-nums font-bold text-[#1E5B41] mt-0.5 text-sm">
                              {prediction.projectedLoadPct30m}% · {prediction.projectedBusyLabel}
                            </div>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="relative h-2 w-full rounded-full bg-[#EFE8D8] overflow-hidden">
                            <div
                              style={{ transform: `scaleX(${Math.min(100, Math.max(6, prediction.baselineLoadPct)) / 100})` }}
                              className="absolute inset-0 origin-left bg-[#E2C285]/75 rounded-full"
                            />
                            <div
                              style={{ transform: `scaleX(${Math.min(100, Math.max(6, prediction.projectedLoadPct30m)) / 100})` }}
                              className="relative h-full w-full origin-left bg-gradient-to-r from-[#3D966F] to-[#2E7D5B] rounded-full transition-transform duration-500 will-change-transform"
                            />
                          </div>
                          <p className="text-[11px] text-[#6E6050] leading-relaxed">
                            {prediction.summaryText}（含历史 {prediction.historicalRefSlot} 预计新进约 {prediction.historicalIncoming30mOrders} 单 / {prediction.historicalIncoming30mPortions} 份）
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {/* Persisted Dispatch Feedback Ledger */}
          {recentDispatches.length > 0 && (
            <div className="yb-card-elevated rounded-[14px] overflow-hidden">
              <div className="px-4 py-2.5 bg-[#F4EDE0]/90 border-b border-[#E5DCCB] flex items-center justify-between text-xs font-serif-sc font-bold text-[#3F342A]">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#B68B4C]" />
                  人手调配反馈记录
                </span>
                <span className="font-mono-num tabular-nums text-[11px] text-[#786D61]">
                  共 {recentDispatches.length} 条
                </span>
              </div>
              <ul className="divide-y divide-[#EAE1D0] text-xs">
                {recentDispatches.slice(0, 3).map((rec) => (
                  <li
                    key={rec.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-3 text-[#5C5145]"
                  >
                    <span className="truncate">
                      <strong className="font-serif-sc text-[#1A1715]">{rec.shortName}</strong>
                      {' · '}
                      增援 +{rec.addedStaff} 人（产能 {rec.previousCapacity} → {rec.newCapacity}）
                    </span>
                    <span className="font-mono-num tabular-nums text-[11px] text-[#8E8173] shrink-0">
                      {rec.dispatchedAt}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="relative px-5 py-3.5 bg-[#FAF6EE] border-t border-[#E2D9C8] flex items-center justify-between gap-3">
          <span className="text-xs text-[#786D61] font-serif-sc">
            调配结果将实时写入门店调度台并同步至后厨终端
          </span>
          <button
            type="button"
            onClick={onClose}
            className="craft-press px-4.5 py-1.5 rounded-full yb-btn-lacquer text-xs font-serif-sc font-bold transition whitespace-nowrap"
          >
            完成并关闭
          </button>
        </div>
      </div>
    </div>
  );
});
