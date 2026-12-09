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
      className="yb-backdrop-enter fixed inset-0 z-[60] flex items-center justify-center p-4 sm:p-6 bg-[#1A1715]/60 backdrop-blur-[2px]"
    >
      <div className="yb-modal-enter relative w-full max-w-2xl max-h-[88vh] flex flex-col rounded-t-[10px] rounded-b-[6px] bg-[#FAF6EE] border border-[#B53226]/55 shadow-2xl overflow-hidden text-[#1A1715]">
        {/* Top Vermilion Warning Bar */}
        <div className="px-5 py-4 bg-[#1A1715] text-[#FAF7F2] border-b border-[#C9A86A]/40 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-full bg-[#B53226] flex items-center justify-center shrink-0 shadow-xs">
              <AlertTriangle className="w-5 h-5 text-[#FAF7F2]" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="emergency-center-title"
                  className="font-serif-sc text-lg font-bold tracking-[0.04em] truncate"
                >
                  门店紧急处理中心
                </h2>
                <span className="px-2 py-0.5 rounded-full bg-[#B53226] text-[#FAF7F2] text-[11px] font-mono-num font-bold">
                  {activeOverloadRows.length > 0
                    ? `${activeOverloadRows.length} 家超负荷`
                    : '告警已响应'}
                </span>
              </div>
              <p className="text-xs text-[#DFD3BD] mt-0.5 truncate">
                语音告警已触发超负荷状态 · 可一键调配机动人手缓解灶头积压
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeOverloadRows.length > 1 && (
              <button
                type="button"
                disabled={dispatchingStoreId !== null}
                onClick={() => void handleDispatchAll()}
                className="craft-press hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#B53226] hover:bg-[#99261C] text-[#FAF7F2] text-xs font-serif-sc font-bold transition disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                一键全部调配
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭紧急处理中心"
              className="w-8 h-8 rounded-full bg-[#2C2621] hover:bg-[#3E352E] text-[#DFD3BD] flex items-center justify-center transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body: Pending Abnormal Stores */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-3.5 bg-[#F7F3EB]">
          {dispatchError && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-t-[6px] bg-[#FDF1F0] border border-[#B53226]/50 text-xs text-[#B53226] font-medium"
            >
              {dispatchError}
            </div>
          )}

          {rows.length > 0 && (
            <div
              data-testid="emergency-filter-bar"
              className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB]"
            >
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按门店繁忙状态筛选">
                <span className="inline-flex items-center gap-1 text-[11px] text-[#786D61] mr-0.5 font-serif-sc">
                  <ListFilter className="w-3.5 h-3.5" />
                  筛选
                </span>
                <button
                  type="button"
                  data-testid="emergency-filter-all"
                  aria-pressed={busyFilter === 'all'}
                  onClick={() => setBusyFilter('all')}
                  className={`px-2.5 py-1 rounded-full text-xs font-serif-sc font-bold transition ${
                    busyFilter === 'all'
                      ? 'bg-[#1A1715] text-[#FAF7F2]'
                      : 'bg-[#F5EFE3] text-[#5C5145] hover:bg-[#EAE1CF]'
                  }`}
                >
                  全部异常 ({rows.length})
                </button>
                <button
                  type="button"
                  data-testid="emergency-filter-overload"
                  aria-pressed={busyFilter === 'overload'}
                  onClick={() => setBusyFilter('overload')}
                  className={`px-2.5 py-1 rounded-full text-xs font-serif-sc font-bold transition ${
                    busyFilter === 'overload'
                      ? 'bg-[#B53226] text-[#FAF7F2]'
                      : 'bg-[#FDF1F0] text-[#B53226] hover:bg-[#F9E0DD]'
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
                    className={`px-2.5 py-1 rounded-full text-xs font-serif-sc font-bold transition ${
                      busyFilter === 'relieved'
                        ? 'bg-[#2E7D5B] text-[#FAF7F2]'
                        : 'bg-[#EEF7F2] text-[#1E5B41] hover:bg-[#DCEFE4]'
                    }`}
                  >
                    已降载 ({relievedCount})
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5" role="group" aria-label="告警门店排序方式">
                <span className="inline-flex items-center gap-1 text-[11px] text-[#786D61] font-serif-sc">
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  排序
                </span>
                <div className="inline-flex items-center p-0.5 rounded-full bg-[#EFE8D8] border border-[#DFD3BD]">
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
            <div className="p-8 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] text-center">
              <CheckCircle2 className="w-8 h-8 text-[#2E7D5B] mx-auto" />
              <div className="mt-2 font-serif-sc font-bold text-sm text-[#1A1715]">
                当前所有门店后厨负载均已恢复正常
              </div>
            </div>
          ) : sortedRows.length === 0 ? (
            <div className="p-6 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] text-center space-y-2.5">
              <div className="font-serif-sc font-bold text-sm text-[#1A1715]">
                当前筛选条件下暂无匹配门店
              </div>
              <button
                type="button"
                onClick={() => setBusyFilter('all')}
                className="craft-press px-3.5 py-1.5 rounded-full bg-[#1A1715] text-[#FAF7F2] text-xs font-serif-sc font-bold hover:bg-[#312B27] transition"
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
                  className={`rounded-t-[6px] rounded-b-none border p-4 shadow-xs transition ${
                    isOverload
                      ? 'bg-[#FCFBF8] border-[#B53226]/55'
                      : 'bg-[#EEF7F2] border-[#2E7D5B]/45'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-serif-sc text-base font-bold text-[#1A1715]">
                          {row.name}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-serif-sc font-bold ${
                            isOverload
                              ? 'bg-[#B53226] text-[#FAF7F2]'
                              : 'bg-[#2E7D5B] text-[#FAF7F2]'
                          }`}
                        >
                          {isOverload ? `超负荷 ${row.rawLoadPct}%` : `已降载 ${row.rawLoadPct}%`}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5C5145] font-mono-num">
                        <span>在厨 {row.activeCount} 单 · {row.activePortionCount} 份</span>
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
                            ? 'bg-[#2E7D5B] text-[#FAF7F2] hover:bg-[#25674A]'
                            : 'yb-btn-vermilion shadow-xs'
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
                        className="craft-press inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#EFE8D8] hover:bg-[#E5DCCB] border border-[#DFD3BD] text-xs font-serif-sc font-bold text-[#4C3F31] transition whitespace-nowrap"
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
                  <div className="mt-3 h-2 w-full rounded-full bg-[#E8DFCE] overflow-hidden">
                    <div
                      style={{ transform: `scaleX(${Math.max(8, Math.min(100, row.loadPct)) / 100})` }}
                      className={`h-full w-full origin-left rounded-full transition-transform duration-300 will-change-transform ${
                        isOverload ? 'bg-[#B53226]' : 'bg-[#2E7D5B]'
                      }`}
                    />
                  </div>

                  {/* Live Dispatch Feedback Confirmation Banner */}
                  {dispatchRec && (
                    <div
                      role="status"
                      data-testid={`dispatch-feedback-${row.storeId}`}
                      className="mt-3 px-3 py-2 rounded-t-[4px] bg-[#E7F3EC] border border-[#2E7D5B]/40 text-xs text-[#1E5B41] flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#2E7D5B] shrink-0" />
                        已反馈调度中心：向 {dispatchRec.shortName} 增援 +{dispatchRec.addedStaff} 名机动厨师，后厨产能 {dispatchRec.previousCapacity} → {dispatchRec.newCapacity}
                      </span>
                      <span className="font-mono-num text-[11px] text-[#2E7D5B]">
                        {dispatchRec.dispatchedAt}
                      </span>
                    </div>
                  )}

                  {/* Auxiliary 30-Min Load Reduction Prediction Module */}
                  {prediction && (
                    <div
                      data-testid={`dispatch-impact-prediction-${row.storeId}`}
                      className="yb-modal-enter mt-2.5 px-3.5 py-3 rounded-t-[6px] bg-[#FCFBF8] border border-[#DFD3BD] space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-serif-sc font-bold text-[#1A1715]">
                          <TrendingDown className="w-3.5 h-3.5 text-[#2E7D5B] shrink-0" />
                          30 分钟后预计负荷趋势 · 决策评估
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#E7F3EC] border border-[#2E7D5B]/35 text-[11px] font-mono-num font-bold text-[#1E5B41]">
                          预计降低 {prediction.dropPctPoints}%（降幅 {prediction.relativeDropPct}%）
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-0.5 text-xs">
                        <div className="px-2.5 py-1.5 rounded-[4px] bg-[#F7F3EB] border border-[#E8DFCE]">
                          <div className="text-[10px] text-[#786D61]">调配前原负荷</div>
                          <div className="font-mono-num font-bold text-[#B53226] mt-0.5">
                            {prediction.baselineLoadPct}%
                          </div>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-[4px] bg-[#F7F3EB] border border-[#E8DFCE]">
                          <div className="text-[10px] text-[#786D61]">调配后当前</div>
                          <div className="font-mono-num font-bold text-[#4C3F31] mt-0.5">
                            {prediction.immediateLoadPct}%
                          </div>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-[4px] bg-[#EEF7F2] border border-[#2E7D5B]/35">
                          <div className="text-[10px] text-[#1E5B41]">30 分钟后预计</div>
                          <div className="font-mono-num font-bold text-[#1E5B41] mt-0.5">
                            {prediction.projectedLoadPct30m}% · {prediction.projectedBusyLabel}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="relative h-1.5 w-full rounded-full bg-[#EFE8D8] overflow-hidden">
                          <div
                            style={{ transform: `scaleX(${Math.min(100, Math.max(6, prediction.baselineLoadPct)) / 100})` }}
                            className="absolute inset-0 origin-left bg-[#E2C285]/70 rounded-full"
                          />
                          <div
                            style={{ transform: `scaleX(${Math.min(100, Math.max(6, prediction.projectedLoadPct30m)) / 100})` }}
                            className="relative h-full w-full origin-left bg-[#2E7D5B] rounded-full transition-transform duration-500 will-change-transform"
                          />
                        </div>
                        <p className="text-[11px] text-[#6E6050] leading-relaxed">
                          {prediction.summaryText}（含历史 {prediction.historicalRefSlot} 预计新进约 {prediction.historicalIncoming30mOrders} 单 / {prediction.historicalIncoming30mPortions} 份）
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}

          {/* Persisted Dispatch Feedback Ledger */}
          {recentDispatches.length > 0 && (
            <div className="rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] overflow-hidden">
              <div className="px-4 py-2 bg-[#FAF6EE] border-b border-[#E5DCCB] flex items-center justify-between text-xs font-serif-sc font-bold text-[#4C3F31]">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#8E8173]" />
                  人手调配反馈记录
                </span>
                <span className="font-mono-num text-[11px] text-[#786D61]">
                  共 {recentDispatches.length} 条
                </span>
              </div>
              <ul className="divide-y divide-[#E8DFCE] text-xs">
                {recentDispatches.slice(0, 3).map((rec) => (
                  <li
                    key={rec.id}
                    className="px-4 py-2 flex items-center justify-between gap-3 text-[#5C5145]"
                  >
                    <span className="truncate">
                      <strong className="font-serif-sc text-[#1A1715]">{rec.shortName}</strong>
                      {' · '}
                      增援 +{rec.addedStaff} 人（产能 {rec.previousCapacity} → {rec.newCapacity}）
                    </span>
                    <span className="font-mono-num text-[11px] text-[#8E8173] shrink-0">
                      {rec.dispatchedAt}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#FAF6EE] border-t border-[#E5DCCB] flex items-center justify-between gap-3">
          <span className="text-xs text-[#786D61]">
            调配结果将实时写入门店调度台并同步至后厨终端
          </span>
          <button
            type="button"
            onClick={onClose}
            className="craft-press px-4 py-1.5 rounded-full bg-[#1A1715] text-[#FAF7F2] text-xs font-serif-sc font-bold hover:bg-[#312B27] transition whitespace-nowrap"
          >
            完成并关闭
          </button>
        </div>
      </div>
    </div>
  );
});
