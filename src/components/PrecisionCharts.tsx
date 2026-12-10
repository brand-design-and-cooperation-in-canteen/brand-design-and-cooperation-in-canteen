import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildLinearBandPath,
  buildMonotonePath,
  computeNiceAxisTicks,
} from '../lib/chartMath';
import type { ChartPoint2D } from '../lib/chartMath';
import type {
  LongCycleBaselineMode,
  StoreThroughputSeriesMeta,
  ThroughputComparisonPoint,
  ThroughputForecastPoint,
} from '../lib/adminLogic';

export { buildLinearBandPath, buildMonotonePath, computeNiceAxisTicks };
export type { ChartPoint2D };

const SVG_W = 1000;
const SVG_H = 400;

function getXRatio(index: number, count: number): number {
  if (count <= 1) return 0.5;
  return index / (count - 1);
}

/**
 * Closes a Fritsch-Carlson monotone curve down to the chart baseline for seamless SVG area gradients.
 */
function buildMonotoneAreaPath(pts: ChartPoint2D[], baselineY = SVG_H): string {
  if (pts.length < 2) return '';
  const lineD = buildMonotonePath(pts);
  const first = pts[0];
  const last = pts[pts.length - 1];
  return `${lineD} L ${last.x.toFixed(1)},${baselineY.toFixed(1)} L ${first.x.toFixed(1)},${baselineY.toFixed(1)} Z`;
}

function readCachedPlotBounds(
  el: HTMLDivElement | null,
  cacheRef: React.MutableRefObject<{ left: number; width: number } | null>,
): { left: number; width: number } | null {
  if (cacheRef.current && cacheRef.current.width > 0) {
    return cacheRef.current;
  }
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0) return null;
  const bounds = { left: r.left, width: r.width };
  cacheRef.current = bounds;
  return bounds;
}

/* -------------------------------------------------------------------------- */
/* 1. ForecastPrecisionChart (120fps direct-DOM crosshair + isolated tooltip) */
/* -------------------------------------------------------------------------- */

interface StaticForecastSvgLayerProps {
  yMax: number;
  yTicks: number[];
  pointCount: number;
  anchorIdx: number;
  selectedIdx: number;
  bandPath: string;
  upperPath: string;
  lowerPath: string;
  histPath: string;
  longCycleCompareEnabled: boolean;
  longCycleMode: LongCycleBaselineMode;
  longCyclePath: string;
  actualPath: string;
  actualAreaPath: string;
  forecastPath: string;
  forecastAreaPath: string;
}

const StaticForecastSvgLayer: React.FC<StaticForecastSvgLayerProps> = React.memo(
  ({
    yMax,
    yTicks,
    pointCount,
    anchorIdx,
    selectedIdx,
    bandPath,
    upperPath,
    lowerPath,
    histPath,
    longCycleCompareEnabled,
    longCycleMode,
    longCyclePath,
    actualPath,
    actualAreaPath,
    forecastPath,
    forecastAreaPath,
  }) => (
    <>
      <defs>
        {/* Warm ink-to-gold veil under today's realized curve fading into Xuan paper */}
        <linearGradient id="precisionActualAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#B68B4C" stopOpacity={0.22} />
          <stop offset="48%" stopColor="#1A1715" stopOpacity={0.07} />
          <stop offset="100%" stopColor="#FCFBF8" stopOpacity={0} />
        </linearGradient>
        {/* Multi-stop vermilion-to-gold confidence band for future 4h AI forecast */}
        <linearGradient id="precisionForecastConfidenceGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#B53226" stopOpacity={0.22} />
          <stop offset="55%" stopColor="#C98A54" stopOpacity={0.1} />
          <stop offset="100%" stopColor="#FCFBF8" stopOpacity={0.02} />
        </linearGradient>
        {/* Whisper vermilion area under the AI forecast curve */}
        <linearGradient id="precisionForecastAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#B53226" stopOpacity={0.09} />
          <stop offset="65%" stopColor="#B53226" stopOpacity={0.025} />
          <stop offset="100%" stopColor="#FCFBF8" stopOpacity={0} />
        </linearGradient>
      </defs>

      {yTicks.map((tick) => {
        const y = SVG_H - (tick / yMax) * SVG_H;
        return (
          <line
            key={tick}
            x1={0}
            y1={y}
            x2={SVG_W}
            y2={y}
            stroke={tick === 0 ? '#D8CCB6' : '#E7DEC9'}
            strokeDasharray={tick === 0 ? undefined : '2 4'}
            strokeWidth={tick === 0 ? 1.15 : 1}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}

      {anchorIdx >= 0 && (
        <line
          x1={getXRatio(anchorIdx, pointCount) * SVG_W}
          y1={0}
          x2={getXRatio(anchorIdx, pointCount) * SVG_W}
          y2={SVG_H}
          stroke="#B68B4C"
          strokeOpacity={0.72}
          strokeDasharray="3 3"
          strokeWidth={1.3}
          vectorEffect="non-scaling-stroke"
        />
      )}
      {selectedIdx >= 0 && (
        <line
          x1={getXRatio(selectedIdx, pointCount) * SVG_W}
          y1={0}
          x2={getXRatio(selectedIdx, pointCount) * SVG_W}
          y2={SVG_H}
          stroke="#B53226"
          strokeOpacity={0.8}
          strokeWidth={1.75}
          vectorEffect="non-scaling-stroke"
        />
      )}

      {actualAreaPath && (
        <path d={actualAreaPath} fill="url(#precisionActualAreaGrad)" stroke="none" />
      )}
      {forecastAreaPath && (
        <path d={forecastAreaPath} fill="url(#precisionForecastAreaGrad)" stroke="none" />
      )}
      {bandPath && (
        <path d={bandPath} fill="url(#precisionForecastConfidenceGrad)" stroke="none" />
      )}
      {upperPath && (
        <path
          d={upperPath}
          fill="none"
          stroke="#B53226"
          strokeOpacity={0.28}
          strokeDasharray="2 3"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      )}
      {lowerPath && (
        <path
          d={lowerPath}
          fill="none"
          stroke="#B53226"
          strokeOpacity={0.26}
          strokeDasharray="2 3"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
      )}

      {histPath && (
        <path
          d={histPath}
          fill="none"
          stroke="#B68B4C"
          strokeOpacity={0.62}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}

      {longCycleCompareEnabled && longCyclePath && (
        <path
          d={longCyclePath}
          fill="none"
          stroke={longCycleMode === 'lastWeek' ? '#3B5B8C' : '#2E7D5B'}
          strokeWidth={2}
          strokeDasharray={longCycleMode === 'lastWeek' ? '4 2.5' : '6 3'}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      )}

      {actualPath && (
        <path
          d={actualPath}
          fill="none"
          stroke="#1A1715"
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}

      {forecastPath && (
        <path
          d={forecastPath}
          fill="none"
          stroke="#B53226"
          strokeWidth={2.5}
          strokeDasharray="5 4"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </>
  ),
);

interface ForecastCoord {
  pt: ThroughputForecastPoint;
  xPct: number;
  actualYPct: number | null;
  forecastYPct: number | null;
  longCycleYPct: number;
}

/**
 * Isolated leaf tooltip overlay: only this tiny leaf updates when hovered index changes;
 * the chart SVG, static dots, and parent OverviewView do ZERO React reconciliation on pointermove.
 */
const ForecastTooltipLeaf: React.FC<{
  coords: ForecastCoord[];
  registerSetter: (setter: ((idx: number | null) => void) | null) => void;
  renderTooltip: (point: ThroughputForecastPoint) => React.ReactNode;
}> = React.memo(({ coords, registerSetter, renderTooltip }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  useEffect(() => {
    registerSetter(setHoveredIdx);
    return () => registerSetter(null);
  }, [registerSetter]);

  if (hoveredIdx === null) return null;
  const coord = coords[hoveredIdx];
  if (!coord) return null;
  const tooltipOnLeft = hoveredIdx > coords.length * 0.55;

  return (
    <div
      style={{
        left: tooltipOnLeft ? undefined : `calc(${coord.xPct}% + 12px)`,
        right: tooltipOnLeft ? `calc(${100 - coord.xPct}% + 12px)` : undefined,
        top: '4px',
      }}
      className="pointer-events-none absolute z-30"
    >
      {renderTooltip(coord.pt)}
    </div>
  );
});

interface ForecastPrecisionChartProps {
  points: ThroughputForecastPoint[];
  anchorTimeLabel: string;
  selectedHour: number | null;
  unit: string;
  longCycleCompareEnabled: boolean;
  longCycleMode: LongCycleBaselineMode;
  onSelectHour: (hour: number) => void;
  renderTooltip: (point: ThroughputForecastPoint) => React.ReactNode;
}

export const ForecastPrecisionChart: React.FC<ForecastPrecisionChartProps> = React.memo(({
  points,
  anchorTimeLabel,
  selectedHour,
  longCycleCompareEnabled,
  longCycleMode,
  onSelectHour,
  renderTooltip,
}) => {
  const plotRef = useRef<HTMLDivElement>(null);
  const crosshairRef = useRef<HTMLDivElement>(null);
  const activeDotRef = useRef<HTMLSpanElement>(null);
  const rectCacheRef = useRef<{ left: number; width: number } | null>(null);
  const hoveredIdxRef = useRef<number | null>(null);
  const rafRef = useRef<number>(0);
  const pendingClientXRef = useRef<number | null>(null);
  const tooltipSetterRef = useRef<((idx: number | null) => void) | null>(null);

  const registerTooltipSetter = useMemo(
    () => (setter: ((idx: number | null) => void) | null) => {
      tooltipSetterRef.current = setter;
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const {
    yMax,
    yTicks,
    anchorIdx,
    selectedIdx,
    bandPath,
    upperPath,
    lowerPath,
    actualPath,
    actualAreaPath,
    forecastPath,
    forecastAreaPath,
    histPath,
    longCyclePath,
    coords,
  } =
    useMemo(() => {
      let maxVal = 2;
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (p.actual !== null && p.actual > maxVal) maxVal = p.actual;
        if (p.forecast !== null && p.forecast > maxVal) maxVal = p.forecast;
        if (p.historical > maxVal) maxVal = p.historical;
        if (p.confidenceUpper !== null && p.confidenceUpper > maxVal) maxVal = p.confidenceUpper;
        if (longCycleCompareEnabled) {
          const lc = longCycleMode === 'lastWeek' ? p.lastWeekBaseline : p.lastYearBaseline;
          if (lc > maxVal) maxVal = lc;
        }
      }
      const nice = computeNiceAxisTicks(maxVal, 4);
      const n = points.length;
      const xOf = (i: number) => getXRatio(i, n) * SVG_W;
      const yOf = (val: number) => SVG_H - (Math.max(0, val) / nice.max) * SVG_H;

      const actualPts: ChartPoint2D[] = [];
      const forecastPts: ChartPoint2D[] = [];
      const histPts: ChartPoint2D[] = [];
      const longCyclePts: ChartPoint2D[] = [];
      const bandUpper: ChartPoint2D[] = [];
      const bandLower: ChartPoint2D[] = [];
      const mappedCoords: ForecastCoord[] = [];

      let aIdx = -1;
      let sIdx = -1;

      for (let i = 0; i < n; i++) {
        const p = points[i];
        const x = xOf(i);
        const xPct = getXRatio(i, n) * 100;
        if (p.time === anchorTimeLabel) aIdx = i;
        if (selectedHour !== null && p.hour === selectedHour && p.forecast !== null) sIdx = i;

        histPts.push({ x, y: yOf(p.historical) });
        const lcVal = longCycleMode === 'lastWeek' ? p.lastWeekBaseline : p.lastYearBaseline;
        longCyclePts.push({ x, y: yOf(lcVal) });

        let actualYPct: number | null = null;
        if (p.actual !== null) {
          const ay = yOf(p.actual);
          actualPts.push({ x, y: ay });
          actualYPct = (ay / SVG_H) * 100;
        }

        let forecastYPct: number | null = null;
        if (p.forecast !== null) {
          const fy = yOf(p.forecast);
          forecastPts.push({ x, y: fy });
          forecastYPct = (fy / SVG_H) * 100;
        }

        if (p.confidenceLower !== null && p.confidenceUpper !== null) {
          bandUpper.push({ x, y: yOf(p.confidenceUpper) });
          bandLower.push({ x, y: yOf(p.confidenceLower) });
        }

        mappedCoords.push({
          pt: p,
          xPct,
          actualYPct,
          forecastYPct,
          longCycleYPct: (yOf(lcVal) / SVG_H) * 100,
        });
      }

      return {
        yMax: nice.max,
        yTicks: nice.ticks,
        anchorIdx: aIdx,
        selectedIdx: sIdx,
        bandPath: buildLinearBandPath(bandUpper, bandLower),
        upperPath: buildMonotonePath(bandUpper),
        lowerPath: buildMonotonePath(bandLower),
        actualPath: buildMonotonePath(actualPts),
        actualAreaPath: buildMonotoneAreaPath(actualPts),
        forecastPath: buildMonotonePath(forecastPts),
        forecastAreaPath: buildMonotoneAreaPath(forecastPts),
        histPath: buildMonotonePath(histPts),
        longCyclePath: longCycleCompareEnabled ? buildMonotonePath(longCyclePts) : '',
        coords: mappedCoords,
      };
    }, [points, anchorTimeLabel, selectedHour, longCycleCompareEnabled, longCycleMode]);

  const applyHoverDom = (idx: number | null) => {
    if (hoveredIdxRef.current === idx) return;
    hoveredIdxRef.current = idx;

    const crosshair = crosshairRef.current;
    const activeDot = activeDotRef.current;

    if (idx === null || !coords[idx]) {
      if (crosshair) crosshair.style.opacity = '0';
      if (activeDot) activeDot.style.opacity = '0';
      tooltipSetterRef.current?.(null);
      return;
    }

    const c = coords[idx];
    if (crosshair) {
      crosshair.style.left = `${c.xPct}%`;
      crosshair.style.opacity = '1';
    }
    if (activeDot) {
      const yPct = c.forecastYPct ?? c.actualYPct;
      if (yPct !== null) {
        const isForecast = c.forecastYPct !== null;
        activeDot.style.left = `${c.xPct}%`;
        activeDot.style.top = `${yPct}%`;
        activeDot.style.borderColor = isForecast ? '#B53226' : '#1A1715';
        activeDot.style.backgroundColor = isForecast ? 'rgba(181,50,38,0.18)' : 'rgba(182,139,76,0.22)';
        activeDot.style.boxShadow = isForecast
          ? '0 0 0 5px rgba(181,50,38,0.14)'
          : '0 0 0 5px rgba(182,139,76,0.18)';
        activeDot.style.opacity = '1';
      } else {
        activeDot.style.opacity = '0';
      }
    }
    tooltipSetterRef.current?.(idx);
  };

  const schedulePointerResolve = (clientX: number) => {
    pendingClientXRef.current = clientX;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const cx = pendingClientXRef.current;
      if (cx === null || points.length === 0) return;
      const bounds = readCachedPlotBounds(plotRef.current, rectCacheRef);
      if (!bounds) return;
      const ratio = Math.max(0, Math.min(1, (cx - bounds.left) / bounds.width));
      const idx = Math.round(ratio * Math.max(0, points.length - 1));
      applyHoverDom(idx);
    });
  };

  if (points.length === 0) {
    return (
      <div className="w-full h-full min-h-[236px] flex flex-col items-center justify-center rounded-xl bg-[#FAF6EE]/60 border border-dashed border-[#DFD3BD] text-xs text-[#786D61] font-serif-sc gap-1">
        <span className="text-[#B68B4C]">暂无吞吐预测序列</span>
        <span className="text-[11px] text-[#8E8173]">待门店产生今日实测单量后自动绘制</span>
      </div>
    );
  }

  return (
    <div className="w-full h-full min-h-[236px] flex flex-col select-none">
      <div className="flex-1 min-h-0 flex items-stretch pt-3 pr-4">
        {/* Y-Axis Ticks */}
        <div className="w-10 shrink-0 flex flex-col justify-between items-end pr-2.5 pb-6 text-[10.5px] font-mono-num font-medium text-[#786D61] tabular-nums">
          {yTicks.map((t) => (
            <span key={t} className="leading-none">
              {t}
            </span>
          ))}
        </div>

        {/* Plot & X-Axis Column */}
        <div className="flex-1 min-w-0 mx-2.5 flex flex-col">
          <div
            ref={plotRef}
            onPointerEnter={() => {
              rectCacheRef.current = null;
              readCachedPlotBounds(plotRef.current, rectCacheRef);
            }}
            onPointerMove={(e) => schedulePointerResolve(e.clientX)}
            onPointerLeave={() => {
              rectCacheRef.current = null;
              pendingClientXRef.current = null;
              if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = 0;
              }
              applyHoverDom(null);
            }}
            onClick={() => {
              const idx = hoveredIdxRef.current;
              const coord = idx !== null ? coords[idx] : null;
              if (coord && coord.pt.forecast !== null) {
                onSelectHour(coord.pt.hour);
              }
            }}
            className="relative flex-1 min-h-0 cursor-crosshair"
          >
            <svg
              viewBox={`0 0 ${SVG_W} ${SVG_H}`}
              preserveAspectRatio="none"
              className="w-full h-full overflow-visible block"
              aria-hidden="true"
            >
              <StaticForecastSvgLayer
                yMax={yMax}
                yTicks={yTicks}
                pointCount={points.length}
                anchorIdx={anchorIdx}
                selectedIdx={selectedIdx}
                bandPath={bandPath}
                upperPath={upperPath}
                lowerPath={lowerPath}
                histPath={histPath}
                longCycleCompareEnabled={longCycleCompareEnabled}
                longCycleMode={longCycleMode}
                longCyclePath={longCyclePath}
                actualPath={actualPath}
                actualAreaPath={actualAreaPath}
                forecastPath={forecastPath}
                forecastAreaPath={forecastAreaPath}
              />
            </svg>

            {/* Direct-DOM GPU Crosshair & Luminous Active Halo (0 React renders) */}
            <div
              ref={crosshairRef}
              style={{ opacity: 0 }}
              className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] -translate-x-1/2 bg-gradient-to-b from-[#B68B4C]/15 via-[#B53226]/70 to-[#B68B4C]/20 will-change-transform transition-opacity duration-100"
            />
            <span
              ref={activeDotRef}
              style={{ opacity: 0 }}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-[#B53226]/18 border-2 border-[#B53226] z-20 transition-opacity duration-100"
            />

            {/* Static Crisp Dots & Interactive AI Forecast Nodes (never re-rendered on hover) */}
            <div className="pointer-events-none absolute inset-0">
              {coords.map((c, idx) => {
                const isSelectedDot = selectedHour === c.pt.hour && c.pt.forecast !== null;
                return (
                  <React.Fragment key={c.pt.hour}>
                    {c.actualYPct !== null && (
                      <span
                        style={{ left: `${c.xPct}%`, top: `${c.actualYPct}%` }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#FCFBF8] border-[1.75px] border-[#1A1715] shadow-[0_0_0_2px_rgba(252,251,248,0.85)]"
                      />
                    )}
                    {longCycleCompareEnabled && (
                      <span
                        style={{ left: `${c.xPct}%`, top: `${c.longCycleYPct}%` }}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full border-[1.5px] ${
                          longCycleMode === 'lastWeek'
                            ? 'bg-[#EEF3FA] border-[#3B5B8C]'
                            : 'bg-[#EEF7F2] border-[#2E7D5B]'
                        }`}
                      />
                    )}
                    {c.forecastYPct !== null && (
                      <button
                        type="button"
                        data-testid={`forecast-ai-dot-${c.pt.hour}`}
                        aria-label={`选择 ${c.pt.time} AI 预测时段查看异常门店与调配优先级`}
                        style={{ left: `${c.xPct}%`, top: `${c.forecastYPct}%` }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectHour(c.pt.hour);
                        }}
                        onFocus={() => applyHoverDom(idx)}
                        onBlur={() => {
                          if (hoveredIdxRef.current === idx) applyHoverDom(null);
                        }}
                        className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-full cursor-pointer focus-visible:outline-2 focus-visible:outline-[#B53226] group"
                      >
                        {isSelectedDot && (
                          <span className="absolute w-5 h-5 rounded-full bg-[#B53226]/16 border-[1.5px] border-[#B53226]" />
                        )}
                        <span
                          className={`relative rounded-full transition-transform duration-150 group-hover:scale-125 ${
                            isSelectedDot
                              ? 'w-3 h-3 bg-[#B53226] border-2 border-[#FAF7F2] shadow-sm'
                              : 'w-2.5 h-2.5 bg-[#FDF1F0] border-[1.8px] border-[#B53226] shadow-[0_0_0_2px_rgba(252,251,248,0.8)]'
                          }`}
                        />
                      </button>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            {/* Isolated Leaf Tooltip */}
            <ForecastTooltipLeaf
              coords={coords}
              registerSetter={registerTooltipSetter}
              renderTooltip={renderTooltip}
            />
          </div>

          {/* X-Axis Labels */}
          <div className="relative h-6 shrink-0 mt-1.5">
            {coords.map((c, idx) => (
              <span
                key={c.pt.hour}
                style={{ left: `${c.xPct}%` }}
                className={`absolute -translate-x-1/2 text-[10.5px] font-mono-num tabular-nums whitespace-nowrap ${
                  c.pt.time === anchorTimeLabel
                    ? 'text-[#8C6429] font-bold'
                    : 'text-[#786D61]'
                } ${idx % 2 === 1 ? 'hidden sm:inline' : ''}`}
              >
                {c.pt.time}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Editorial Legend Pill Strip */}
      <div className="px-4 pt-1 pb-2.5 flex flex-wrap items-center justify-center gap-2 text-[11px] text-[#5C5145]">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F7F3EB]/90 border border-[#E5DCCB]">
          <span className="w-3 h-2.5 bg-gradient-to-b from-[#B53226]/28 to-[#C98A54]/10 border border-dashed border-[#B53226]/45 rounded-[2px]" />
          置信区间
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F7F3EB]/90 border border-[#E5DCCB]">
          <span className="w-3.5 h-0.5 bg-[#1A1715] rounded-full" />
          今日实测
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F7F3EB]/90 border border-[#E5DCCB]">
          <span className="w-3.5 h-0 border-t-2 border-dashed border-[#B53226]" />
          AI 预测 (未来4h)
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F7F3EB]/90 border border-[#E5DCCB]">
          <span className="w-3.5 h-0.5 bg-[#B68B4C]/70 rounded-full" />
          昨日同期参考
        </span>
        {longCycleCompareEnabled && (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F7F3EB]/90 border border-[#E5DCCB]">
            <span
              className={`w-3.5 h-0 border-t-2 border-dashed ${
                longCycleMode === 'lastWeek' ? 'border-[#3B5B8C]' : 'border-[#2E7D5B]'
              }`}
            />
            {longCycleMode === 'lastWeek' ? '上周同期实际' : '去年同期实际'}
          </span>
        )}
      </div>
    </div>
  );
});

/* -------------------------------------------------------------------------- */
/* 2. MultiStoreTrendChart (ZERO React renders on hover, 100% direct DOM)     */
/* -------------------------------------------------------------------------- */

interface StaticMultiStoreSvgLayerProps {
  yMax: number;
  yTicks: number[];
  seriesPaths: Array<{ meta: StoreThroughputSeriesMeta; d: string; areaD: string }>;
}

const StaticMultiStoreSvgLayer: React.FC<StaticMultiStoreSvgLayerProps> = React.memo(
  ({ yMax, yTicks, seriesPaths }) => {
    const isSingle = seriesPaths.length === 1;
    const topOpacity = isSingle ? 0.2 : 0.085;
    const midOpacity = isSingle ? 0.06 : 0.02;

    return (
      <>
        <defs>
          {seriesPaths.map((sp, idx) => (
            <linearGradient
              key={sp.meta.storeId}
              id={`multiStoreAreaGrad-${idx}`}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop offset="0%" stopColor={sp.meta.color} stopOpacity={topOpacity} />
              <stop offset="55%" stopColor={sp.meta.color} stopOpacity={midOpacity} />
              <stop offset="100%" stopColor="#FCFBF8" stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>

        {yTicks.map((tick) => {
          const y = SVG_H - (tick / yMax) * SVG_H;
          return (
            <line
              key={tick}
              x1={0}
              y1={y}
              x2={SVG_W}
              y2={y}
              stroke={tick === 0 ? '#D8CCB6' : '#E7DEC9'}
              strokeDasharray={tick === 0 ? undefined : '2 4'}
              strokeWidth={tick === 0 ? 1.15 : 1}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}

        {seriesPaths.map((sp, idx) =>
          sp.areaD ? (
            <path
              key={`${sp.meta.storeId}-area`}
              d={sp.areaD}
              fill={`url(#multiStoreAreaGrad-${idx})`}
              stroke="none"
            />
          ) : null,
        )}

        {seriesPaths.map((sp) => (
          <path
            key={sp.meta.storeId}
            d={sp.d}
            fill="none"
            stroke={sp.meta.color}
            strokeWidth={isSingle ? 2.6 : 2.25}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </>
    );
  },
);

interface MultiStoreTrendChartProps {
  points: Array<Record<string, string | number>>;
  series: StoreThroughputSeriesMeta[];
  unit: string;
}

export const MultiStoreTrendChart: React.FC<MultiStoreTrendChartProps> = React.memo(({
  points,
  series,
  unit,
}) => {
  const plotRef = useRef<HTMLDivElement>(null);
  const crosshairRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const tooltipTimeRef = useRef<HTMLDivElement>(null);
  const tooltipValRefs = useRef<Array<HTMLElement | null>>([]);
  const rectCacheRef = useRef<{ left: number; width: number } | null>(null);
  const hoveredIdxRef = useRef<number | null>(null);
  const rafRef = useRef<number>(0);
  const pendingClientXRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const { yMax, yTicks, seriesPaths, dotCoords } = useMemo(() => {
    let maxVal = 2;
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      for (let s = 0; s < series.length; s++) {
        const val = Number(pt[series[s].storeId] ?? 0);
        if (val > maxVal) maxVal = val;
      }
    }
    const nice = computeNiceAxisTicks(maxVal, 4);
    const n = points.length;
    const xOf = (i: number) => getXRatio(i, n) * SVG_W;
    const yOf = (v: number) => SVG_H - (Math.max(0, v) / nice.max) * SVG_H;

    const paths = series.map((s) => {
      const pts: ChartPoint2D[] = [];
      for (let i = 0; i < n; i++) {
        pts.push({ x: xOf(i), y: yOf(Number(points[i][s.storeId] ?? 0)) });
      }
      return {
        meta: s,
        d: buildMonotonePath(pts),
        areaD: buildMonotoneAreaPath(pts),
      };
    });

    const dots = points.map((pt, i) => ({
      time: String(pt.time ?? ''),
      xPct: getXRatio(i, n) * 100,
      values: series.map((s) => {
        const val = Number(pt[s.storeId] ?? 0);
        return {
          storeId: s.storeId,
          shortName: s.shortName,
          color: s.color,
          value: val,
          yPct: (yOf(val) / SVG_H) * 100,
        };
      }),
    }));

    return { yMax: nice.max, yTicks: nice.ticks, seriesPaths: paths, dotCoords: dots };
  }, [points, series]);

  const applyHoverDom = (idx: number | null) => {
    if (hoveredIdxRef.current === idx) return;
    hoveredIdxRef.current = idx;

    const crosshair = crosshairRef.current;
    const tooltip = tooltipRef.current;
    if (idx === null || !dotCoords[idx]) {
      if (crosshair) crosshair.style.opacity = '0';
      if (tooltip) tooltip.style.opacity = '0';
      return;
    }

    const col = dotCoords[idx];
    const tooltipOnLeft = idx > dotCoords.length * 0.55;

    if (crosshair) {
      crosshair.style.left = `${col.xPct}%`;
      crosshair.style.opacity = '1';
    }
    if (tooltip) {
      if (tooltipOnLeft) {
        tooltip.style.left = '';
        tooltip.style.right = `calc(${100 - col.xPct}% + 10px)`;
      } else {
        tooltip.style.right = '';
        tooltip.style.left = `calc(${col.xPct}% + 10px)`;
      }
      tooltip.style.opacity = '1';
    }
    if (tooltipTimeRef.current) {
      tooltipTimeRef.current.textContent = col.time;
    }
    for (let i = 0; i < col.values.length; i++) {
      const valNode = tooltipValRefs.current[i];
      if (valNode) {
        valNode.textContent = `${col.values[i].value} ${unit}`;
      }
    }
  };

  const scheduleResolve = (clientX: number) => {
    pendingClientXRef.current = clientX;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const cx = pendingClientXRef.current;
      if (cx === null || points.length === 0) return;
      const bounds = readCachedPlotBounds(plotRef.current, rectCacheRef);
      if (!bounds) return;
      const ratio = Math.max(0, Math.min(1, (cx - bounds.left) / bounds.width));
      const idx = Math.round(ratio * Math.max(0, points.length - 1));
      applyHoverDom(idx);
    });
  };

  if (points.length === 0 || series.length === 0) {
    return (
      <div className="w-full h-full min-h-[235px] flex flex-col items-center justify-center rounded-xl bg-[#FAF6EE]/60 border border-dashed border-[#DFD3BD] text-xs text-[#786D61] font-serif-sc gap-1">
        <span className="text-[#B68B4C]">暂无门店吞吐曲线</span>
        <span className="text-[11px] text-[#8E8173]">请选择门店或等待实时订单流更新</span>
      </div>
    );
  }

  return (
    <div className="w-full h-full min-h-[235px] flex items-stretch pt-3 pr-4 select-none">
      <div className="w-10 shrink-0 flex flex-col justify-between items-end pr-2.5 pb-6 text-[10.5px] font-mono-num font-medium text-[#786D61] tabular-nums">
        {yTicks.map((t) => (
          <span key={t} className="leading-none">
            {t}
          </span>
        ))}
      </div>

      <div className="flex-1 min-w-0 mx-2.5 flex flex-col">
        <div
          ref={plotRef}
          onPointerEnter={() => {
            rectCacheRef.current = null;
            readCachedPlotBounds(plotRef.current, rectCacheRef);
          }}
          onPointerMove={(e) => scheduleResolve(e.clientX)}
          onPointerLeave={() => {
            rectCacheRef.current = null;
            pendingClientXRef.current = null;
            if (rafRef.current) {
              cancelAnimationFrame(rafRef.current);
              rafRef.current = 0;
            }
            applyHoverDom(null);
          }}
          className="relative flex-1 min-h-0 cursor-crosshair"
        >
          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            preserveAspectRatio="none"
            className="w-full h-full overflow-visible block"
            aria-hidden="true"
          >
            <StaticMultiStoreSvgLayer
              yMax={yMax}
              yTicks={yTicks}
              seriesPaths={seriesPaths}
            />
          </svg>

          <div
            ref={crosshairRef}
            style={{ opacity: 0 }}
            className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] -translate-x-1/2 bg-gradient-to-b from-[#B68B4C]/15 via-[#B68B4C]/80 to-[#B68B4C]/15 transition-opacity duration-100"
          />

          <div className="pointer-events-none absolute inset-0">
            {dotCoords.map((col) =>
              col.values.map((v) => (
                <span
                  key={`${col.time}-${v.storeId}`}
                  style={{
                    left: `${col.xPct}%`,
                    top: `${v.yPct}%`,
                    borderColor: v.color,
                  }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#FCFBF8] border-[1.75px] shadow-[0_0_0_1.5px_rgba(252,251,248,0.85)]"
                />
              )),
            )}
          </div>

          {/* Pre-mounted Pure CSS Frosted-Glass Direct-DOM Tooltip (0 React renders on pointermove) */}
          <div
            ref={tooltipRef}
            style={{ opacity: 0, top: '6px' }}
            className="pointer-events-none absolute z-30 min-w-[162px] rounded-xl yb-frost-light p-3 text-xs text-[#1A1715] transition-opacity duration-100"
          >
            <div
              ref={tooltipTimeRef}
              className="font-bold font-mono-num tabular-nums text-[12px] text-[#1A1715] pb-1.5"
            />
            <div className="yb-gold-rule-left mb-2" />
            <div className="space-y-1.5">
              {series.map((s, idx) => (
                <div key={s.storeId} className="flex items-center justify-between gap-3 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 text-[#5C5145]">
                    <span
                      className="w-2 h-2 rounded-full shrink-0 ring-2 ring-[#FCFBF8]"
                      style={{ backgroundColor: s.color }}
                    />
                    <span className="font-serif-sc">{s.shortName}</span>
                  </span>
                  <strong
                    ref={(el) => {
                      tooltipValRefs.current[idx] = el;
                    }}
                    className="font-mono-num tabular-nums text-[#1A1715]"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="relative h-6 shrink-0 mt-1.5">
          {dotCoords.map((c) => (
            <span
              key={c.time}
              style={{ left: `${c.xPct}%` }}
              className="absolute -translate-x-1/2 text-[10.5px] font-mono-num tabular-nums text-[#786D61] whitespace-nowrap"
            >
              {c.time}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
});

/* -------------------------------------------------------------------------- */
/* 3. DualComparisonChart (ZERO React renders on hover, 100% direct DOM)      */
/* -------------------------------------------------------------------------- */

interface StaticDualComparisonSvgLayerProps {
  yMax: number;
  yTicks: number[];
  yesterdayPath: string;
  yesterdayAreaPath: string;
  todayPath: string;
  todayAreaPath: string;
}

const StaticDualComparisonSvgLayer: React.FC<StaticDualComparisonSvgLayerProps> = React.memo(
  ({ yMax, yTicks, yesterdayPath, yesterdayAreaPath, todayPath, todayAreaPath }) => (
    <>
      <defs>
        <linearGradient id="dualTodayAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#B53226" stopOpacity={0.2} />
          <stop offset="55%" stopColor="#C98A54" stopOpacity={0.07} />
          <stop offset="100%" stopColor="#FCFBF8" stopOpacity={0} />
        </linearGradient>
        <linearGradient id="dualYesterdayAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#B68B4C" stopOpacity={0.12} />
          <stop offset="100%" stopColor="#FCFBF8" stopOpacity={0} />
        </linearGradient>
      </defs>

      {yTicks.map((tick) => {
        const y = SVG_H - (tick / yMax) * SVG_H;
        return (
          <line
            key={tick}
            x1={0}
            y1={y}
            x2={SVG_W}
            y2={y}
            stroke={tick === 0 ? '#D8CCB6' : '#E7DEC9'}
            strokeDasharray={tick === 0 ? undefined : '2 4'}
            strokeWidth={tick === 0 ? 1.15 : 1}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
      {yesterdayAreaPath && (
        <path d={yesterdayAreaPath} fill="url(#dualYesterdayAreaGrad)" stroke="none" />
      )}
      {todayAreaPath && (
        <path d={todayAreaPath} fill="url(#dualTodayAreaGrad)" stroke="none" />
      )}
      {yesterdayPath && (
        <path
          d={yesterdayPath}
          fill="none"
          stroke="#9B8B77"
          strokeWidth={1.9}
          strokeDasharray="5 4"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {todayPath && (
        <path
          d={todayPath}
          fill="none"
          stroke="#B53226"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </>
  ),
);

interface DualComparisonChartProps {
  points: ThroughputComparisonPoint[];
  unit: string;
}

export const DualComparisonChart: React.FC<DualComparisonChartProps> = React.memo(({
  points,
  unit,
}) => {
  const plotRef = useRef<HTMLDivElement>(null);
  const crosshairRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLDivElement>(null);
  const todayRef = useRef<HTMLElement>(null);
  const yesterdayRef = useRef<HTMLElement>(null);
  const rectCacheRef = useRef<{ left: number; width: number } | null>(null);
  const hoveredIdxRef = useRef<number | null>(null);
  const rafRef = useRef<number>(0);
  const pendingClientXRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const { yMax, yTicks, todayPath, todayAreaPath, yesterdayPath, yesterdayAreaPath, coords } = useMemo(() => {
    let maxVal = 2;
    for (let i = 0; i < points.length; i++) {
      if (points[i].today > maxVal) maxVal = points[i].today;
      if (points[i].yesterday > maxVal) maxVal = points[i].yesterday;
    }
    const nice = computeNiceAxisTicks(maxVal, 4);
    const n = points.length;
    const xOf = (i: number) => getXRatio(i, n) * SVG_W;
    const yOf = (v: number) => SVG_H - (Math.max(0, v) / nice.max) * SVG_H;

    const tPts: ChartPoint2D[] = [];
    const yPts: ChartPoint2D[] = [];
    const mapped = points.map((p, i) => {
      const tx = xOf(i);
      const ty = yOf(p.today);
      const yy = yOf(p.yesterday);
      tPts.push({ x: tx, y: ty });
      yPts.push({ x: tx, y: yy });
      return {
        pt: p,
        xPct: getXRatio(i, n) * 100,
        todayYPct: (ty / SVG_H) * 100,
        yesterdayYPct: (yy / SVG_H) * 100,
      };
    });

    return {
      yMax: nice.max,
      yTicks: nice.ticks,
      todayPath: buildMonotonePath(tPts),
      todayAreaPath: buildMonotoneAreaPath(tPts),
      yesterdayPath: buildMonotonePath(yPts),
      yesterdayAreaPath: buildMonotoneAreaPath(yPts),
      coords: mapped,
    };
  }, [points]);

  const applyHoverDom = (idx: number | null) => {
    if (hoveredIdxRef.current === idx) return;
    hoveredIdxRef.current = idx;

    const crosshair = crosshairRef.current;
    const tooltip = tooltipRef.current;
    if (idx === null || !coords[idx]) {
      if (crosshair) crosshair.style.opacity = '0';
      if (tooltip) tooltip.style.opacity = '0';
      return;
    }

    const col = coords[idx];
    const tooltipOnLeft = idx > coords.length * 0.55;
    if (crosshair) {
      crosshair.style.left = `${col.xPct}%`;
      crosshair.style.opacity = '1';
    }
    if (tooltip) {
      if (tooltipOnLeft) {
        tooltip.style.left = '';
        tooltip.style.right = `calc(${100 - col.xPct}% + 10px)`;
      } else {
        tooltip.style.right = '';
        tooltip.style.left = `calc(${col.xPct}% + 10px)`;
      }
      tooltip.style.opacity = '1';
    }
    if (timeRef.current) timeRef.current.textContent = col.pt.time;
    if (todayRef.current) todayRef.current.textContent = `${col.pt.today} ${unit}`;
    if (yesterdayRef.current) yesterdayRef.current.textContent = `${col.pt.yesterday} ${unit}`;
  };

  const scheduleResolve = (clientX: number) => {
    pendingClientXRef.current = clientX;
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const cx = pendingClientXRef.current;
      if (cx === null || points.length === 0) return;
      const bounds = readCachedPlotBounds(plotRef.current, rectCacheRef);
      if (!bounds) return;
      const ratio = Math.max(0, Math.min(1, (cx - bounds.left) / bounds.width));
      const idx = Math.round(ratio * Math.max(0, points.length - 1));
      applyHoverDom(idx);
    });
  };

  if (points.length === 0) {
    return (
      <div className="w-full h-full min-h-[214px] flex flex-col items-center justify-center rounded-xl bg-[#FAF6EE]/60 border border-dashed border-[#DFD3BD] text-xs text-[#786D61] font-serif-sc gap-1">
        <span className="text-[#B68B4C]">暂无同期对比数据</span>
        <span className="text-[11px] text-[#8E8173]">今日与昨日同期数据就绪后自动呈现</span>
      </div>
    );
  }

  return (
    <div className="w-full h-full min-h-[214px] flex flex-col select-none">
      <div className="flex-1 min-h-0 flex items-stretch pt-2.5 pr-4">
        <div className="w-9 shrink-0 flex flex-col justify-between items-end pr-2 pb-6 text-[10.5px] font-mono-num font-medium text-[#786D61] tabular-nums">
          {yTicks.map((t) => (
            <span key={t} className="leading-none">
              {t}
            </span>
          ))}
        </div>

        <div className="flex-1 min-w-0 mx-2.5 flex flex-col">
          <div
            ref={plotRef}
            onPointerEnter={() => {
              rectCacheRef.current = null;
              readCachedPlotBounds(plotRef.current, rectCacheRef);
            }}
            onPointerMove={(e) => scheduleResolve(e.clientX)}
            onPointerLeave={() => {
              rectCacheRef.current = null;
              pendingClientXRef.current = null;
              if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = 0;
              }
              applyHoverDom(null);
            }}
            className="relative flex-1 min-h-0 cursor-crosshair"
          >
            <svg
              viewBox={`0 0 ${SVG_W} ${SVG_H}`}
              preserveAspectRatio="none"
              className="w-full h-full overflow-visible block"
              aria-hidden="true"
            >
              <StaticDualComparisonSvgLayer
                yMax={yMax}
                yTicks={yTicks}
                yesterdayPath={yesterdayPath}
                yesterdayAreaPath={yesterdayAreaPath}
                todayPath={todayPath}
                todayAreaPath={todayAreaPath}
              />
            </svg>

            <div
              ref={crosshairRef}
              style={{ opacity: 0 }}
              className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] -translate-x-1/2 bg-gradient-to-b from-[#B68B4C]/15 via-[#B53226]/70 to-[#B68B4C]/20 transition-opacity duration-100"
            />

            <div className="pointer-events-none absolute inset-0">
              {coords.map((c) => (
                <React.Fragment key={c.pt.time}>
                  <span
                    style={{ left: `${c.xPct}%`, top: `${c.yesterdayYPct}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-[#FAF6EE] border-[1.5px] border-[#9B8B77]"
                  />
                  <span
                    style={{ left: `${c.xPct}%`, top: `${c.todayYPct}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-[#FCFBF8] border-[1.8px] border-[#B53226] shadow-[0_0_0_1.5px_rgba(252,251,248,0.85)]"
                  />
                </React.Fragment>
              ))}
            </div>

            <div
              ref={tooltipRef}
              style={{ opacity: 0, top: '4px' }}
              className="pointer-events-none absolute z-30 min-w-[144px] rounded-xl yb-frost-light p-2.5 text-xs text-[#1A1715] space-y-1.5 transition-opacity duration-100"
            >
              <div ref={timeRef} className="font-mono-num tabular-nums font-bold text-[12px]" />
              <div className="yb-gold-rule-left" />
              <div className="flex justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-[#B53226] font-serif-sc font-bold">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#B53226]" />
                  今日
                </span>
                <strong ref={todayRef} className="font-mono-num tabular-nums" />
              </div>
              <div className="flex justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-[#786D61] font-serif-sc">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#9B8B77]" />
                  昨日同期
                </span>
                <strong ref={yesterdayRef} className="font-mono-num tabular-nums" />
              </div>
            </div>
          </div>

          <div className="relative h-6 shrink-0 mt-1.5">
            {coords.map((c) => (
              <span
                key={c.pt.time}
                style={{ left: `${c.xPct}%` }}
                className="absolute -translate-x-1/2 text-[10.5px] font-mono-num tabular-nums text-[#786D61] whitespace-nowrap"
              >
                {c.pt.time}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="px-3 pt-1 pb-2 flex items-center justify-center gap-2 text-[11px] text-[#5C5145]">
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F7F3EB]/90 border border-[#E5DCCB]">
          <span className="w-3.5 h-0.5 bg-[#B53226] rounded-full" />
          今日
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F7F3EB]/90 border border-[#E5DCCB]">
          <span className="w-3.5 h-0 border-t-2 border-dashed border-[#9B8B77]" />
          昨日同期
        </span>
      </div>
    </div>
  );
});
