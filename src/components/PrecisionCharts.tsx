import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  StoreThroughputComparisonResult,
  StoreThroughputForecastResult,
  StoreThroughputTrendResult,
} from '../types/admin';

export interface ChartPoint2D {
  x: number;
  y: number;
}

export interface LayeredTelemetryChartProps {
  forecast: StoreThroughputForecastResult;
  comparison: StoreThroughputComparisonResult;
  trend: StoreThroughputTrendResult;
  metric: 'portions' | 'orders';
  onMetricChange: (metric: 'portions' | 'orders') => void;
  selectedHour?: number | null;
  onSelectHour?: (hour: number) => void;
}

const SVG_W = 760;
const SVG_H = 236;
const PAD = { top: 14, right: 16, bottom: 26, left: 38 };
const PLOT_W = SVG_W - PAD.left - PAD.right;
const PLOT_H = SVG_H - PAD.top - PAD.bottom;

function buildPath(pts: Array<{ x: number; y: number } | null>): string {
  let d = '';
  let penDown = false;
  for (const p of pts) {
    if (!p) {
      penDown = false;
      continue;
    }
    d += `${penDown ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    penDown = true;
  }
  return d;
}

export const LayeredTelemetryChart: React.FC<LayeredTelemetryChartProps> = React.memo(({
  forecast,
  comparison,
  trend,
  metric,
  onMetricChange,
  selectedHour,
  onSelectHour,
}) => {
  const [showActual, setShowActual] = useState(true);
  const [showForecast, setShowForecast] = useState(true);
  const [showYesterday, setShowYesterday] = useState(true);
  const [showStores, setShowStores] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const svgRectRef = useRef<{ left: number; width: number }>({ left: 0, width: SVG_W });

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0) svgRectRef.current = { left: r.left, width: r.width };
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('scroll', measure, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('scroll', measure);
    };
  }, []);

  const unit = metric === 'portions' ? '份' : '单';
  const points = forecast.points;
  const count = points.length;

  const comparisonByTime = useMemo(() => {
    const map = new Map<string, { today: number; yesterday: number }>();
    for (const p of comparison.points) {
      map.set(p.time, { today: p.today, yesterday: p.yesterday });
    }
    return map;
  }, [comparison.points]);

  const trendByTime = useMemo(() => {
    const map = new Map<string, Record<string, string | number>>();
    for (const p of trend.points) {
      map.set(String(p.time), p);
    }
    return map;
  }, [trend.points]);

  const maxVal = useMemo(() => {
    let m = 10;
    for (const p of points) {
      if (p.actual != null && p.actual > m) m = p.actual;
      if (p.forecast != null && p.forecast > m) m = p.forecast;
      if (p.confidenceUpper != null && p.confidenceUpper > m) m = p.confidenceUpper;
      const cmp = comparisonByTime.get(p.time);
      if (cmp && cmp.yesterday > m) m = cmp.yesterday;
    }
    if (showStores) {
      for (const tp of trend.points) {
        for (const s of trend.series) {
          const v = Number(tp[s.storeId] ?? 0);
          if (v > m) m = v;
        }
      }
    }
    return Math.ceil((m * 1.12) / 5) * 5;
  }, [points, comparisonByTime, showStores, trend.points, trend.series]);

  const xAt = useCallback(
    (idx: number) =>
      count <= 1 ? PAD.left : PAD.left + (idx / (count - 1)) * PLOT_W,
    [count],
  );
  const yAt = useCallback(
    (val: number) => PAD.top + PLOT_H - (Math.max(0, val) / maxVal) * PLOT_H,
    [maxVal],
  );

  const geometry = useMemo(() => {
    const actualPts = points.map((p, i) =>
      p.actual != null ? { x: xAt(i), y: yAt(p.actual) } : null,
    );
    const forecastPts = points.map((p, i) =>
      p.forecast != null ? { x: xAt(i), y: yAt(p.forecast) } : null,
    );
    const yesterdayPts = points.map((p, i) => {
      const cmp = comparisonByTime.get(p.time);
      const val = cmp ? cmp.yesterday : p.historical;
      return { x: xAt(i), y: yAt(val) };
    });

    // Confidence band polygon for forecast window
    const upper: Array<{ x: number; y: number }> = [];
    const lower: Array<{ x: number; y: number }> = [];
    points.forEach((p, i) => {
      if (p.confidenceUpper != null && p.confidenceLower != null) {
        upper.push({ x: xAt(i), y: yAt(p.confidenceUpper) });
        lower.push({ x: xAt(i), y: yAt(p.confidenceLower) });
      }
    });
    const bandPath =
      upper.length >= 2
        ? `${upper.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('')} ${lower
            .reverse()
            .map((p) => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`)
            .join('')} Z`
        : '';

    // Area under actual line
    const validActual = actualPts.filter((p): p is { x: number; y: number } => p !== null);
    const actualArea =
      validActual.length >= 2
        ? `${validActual
            .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
            .join('')} L${validActual[validActual.length - 1].x.toFixed(1)},${(PAD.top + PLOT_H).toFixed(1)} L${validActual[0].x.toFixed(1)},${(PAD.top + PLOT_H).toFixed(1)} Z`
        : '';

    const storePaths = showStores
      ? trend.series.map((s) => ({
          storeId: s.storeId,
          shortName: s.shortName,
          color: s.color,
          d: buildPath(
            points.map((p, i) => {
              const row = trendByTime.get(p.time);
              const val = row ? Number(row[s.storeId] ?? 0) : 0;
              return { x: xAt(i), y: yAt(val) };
            }),
          ),
        }))
      : [];

    return {
      actualPath: buildPath(actualPts),
      actualArea,
      forecastPath: buildPath(forecastPts),
      yesterdayPath: buildPath(yesterdayPts),
      bandPath,
      storePaths,
      actualPts,
      forecastPts,
    };
  }, [points, comparisonByTime, trendByTime, trend.series, showStores, xAt, yAt]);

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (count === 0) return;
      const { left, width } = svgRectRef.current;
      if (width <= 0) return;
      const relX = ((e.clientX - left) / width) * SVG_W;
      const t = Math.max(0, Math.min(1, (relX - PAD.left) / PLOT_W));
      const idx = Math.round(t * (count - 1));
      setHoveredIdx((prev) => (prev === idx ? prev : idx));
    },
    [count],
  );

  const handlePointerLeave = useCallback(() => {
    setHoveredIdx(null);
  }, []);

  const handleClick = useCallback(() => {
    if (hoveredIdx != null && points[hoveredIdx] && onSelectHour) {
      onSelectHour(points[hoveredIdx].hour);
    }
  }, [hoveredIdx, points, onSelectHour]);

  const hoveredPoint = hoveredIdx != null ? points[hoveredIdx] : null;
  const hoveredCmp = hoveredPoint ? comparisonByTime.get(hoveredPoint.time) : null;
  const tooltipX = hoveredIdx != null ? Math.min(540, Math.max(42, xAt(hoveredIdx) - 80)) : 0;
  const tooltipY = 12;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => Math.round(maxVal * r));

  return (
    <section
      aria-label="分时单量与AI预测分层图表"
      className="yb-card-elevated overflow-hidden flex flex-col"
    >
      {/* Compact Single-Row ~36px Header: Layer Toggles + Metric Toggle */}
      <div className="px-3.5 py-2 bg-xuan-warm border-b border-xuan-border flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-serif-sc text-xs font-bold text-ink mr-1">
            分时遥测
          </span>
          {(
            [
              { key: 'actual', label: '实测', active: showActual, toggle: () => setShowActual((v) => !v), dot: '#1A1715' },
              { key: 'forecast', label: 'AI未来4h', active: showForecast, toggle: () => setShowForecast((v) => !v), dot: '#B53226' },
              { key: 'yesterday', label: '昨日', active: showYesterday, toggle: () => setShowYesterday((v) => !v), dot: '#9A8E80' },
              { key: 'stores', label: '分店', active: showStores, toggle: () => setShowStores((v) => !v), dot: '#B68B4C' },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={item.active}
              onClick={item.toggle}
              className={`px-2 py-0.5 rounded-full text-[11px] font-serif-sc font-bold border transition-colors inline-flex items-center gap-1 ${
                item.active
                  ? 'bg-lacquer text-on-lacquer border-lacquer'
                  : 'bg-xuan-paper text-ink-muted border-xuan-hairline hover:text-ink'
              }`}
            >
              <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
                <circle cx="4" cy="4" r="3" fill={item.dot} />
              </svg>
              {item.label}
            </button>
          ))}
        </div>

        <div className="inline-flex items-center rounded-full bg-xuan-sand p-0.5 border border-xuan-hairline text-[11px]">
          <button
            type="button"
            onClick={() => onMetricChange('portions')}
            className={`px-2.5 py-0.5 rounded-full font-serif-sc font-bold transition-colors ${
              metric === 'portions' ? 'bg-lacquer text-gold-soft' : 'text-ink-variant hover:text-ink'
            }`}
          >
            按份数
          </button>
          <button
            type="button"
            onClick={() => onMetricChange('orders')}
            className={`px-2.5 py-0.5 rounded-full font-serif-sc font-bold transition-colors ${
              metric === 'orders' ? 'bg-lacquer text-gold-soft' : 'text-ink-variant hover:text-ink'
            }`}
          >
            按单数
          </button>
        </div>
      </div>

      {/* Single Lean SVG Plot Container (Plot Data-Ink > 55%) */}
      <div className="relative px-2 py-2 bg-xuan-paper select-none">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-auto block cursor-crosshair"
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onClick={handleClick}
        >
          <defs>
            <linearGradient id="hsl-actual-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#B68B4C" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#B68B4C" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal Gridlines & Y Axis */}
          {yTicks.map((tick) => {
            const y = yAt(tick);
            return (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={SVG_W - PAD.right}
                  y2={y}
                  stroke="#EAE0CE"
                  strokeWidth="1"
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                />
                <text
                  x={PAD.left - 6}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="10"
                  fill="#8E8173"
                  className="font-mono-num"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* X Axis Labels */}
          {points.map((p, i) => {
            if (i % 2 !== 0 && i !== count - 1) return null;
            return (
              <text
                key={p.time}
                x={xAt(i)}
                y={SVG_H - 6}
                textAnchor="middle"
                fontSize="10"
                fill={selectedHour === p.hour ? '#B53226' : '#786D61'}
                fontWeight={selectedHour === p.hour ? 700 : 400}
                className="font-mono-num"
              >
                {p.time}
              </text>
            );
          })}

          {/* Forecast Confidence Band */}
          {showForecast && geometry.bandPath && (
            <path d={geometry.bandPath} fill="#B53226" fillOpacity="0.1" />
          )}

          {/* Yesterday Baseline */}
          {showYesterday && geometry.yesterdayPath && (
            <path
              d={geometry.yesterdayPath}
              fill="none"
              stroke="#9A8E80"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
          )}

          {/* Per-Store Lines */}
          {showStores &&
            geometry.storePaths.map((sp) => (
              <path
                key={sp.storeId}
                d={sp.d}
                fill="none"
                stroke={sp.color}
                strokeWidth="1.4"
                strokeOpacity="0.82"
              />
            ))}

          {/* Actual Area & Line */}
          {showActual && geometry.actualArea && (
            <path d={geometry.actualArea} fill="url(#hsl-actual-fill)" />
          )}
          {showActual && geometry.actualPath && (
            <path
              d={geometry.actualPath}
              fill="none"
              stroke="#1A1715"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* AI Forecast Line */}
          {showForecast && geometry.forecastPath && (
            <path
              d={geometry.forecastPath}
              fill="none"
              stroke="#B53226"
              strokeWidth="2.2"
              strokeDasharray="5 3"
              strokeLinecap="round"
            />
          )}

          {/* Hover Crosshair & Active Dots (all inside SVG) */}
          {hoveredIdx != null && (
            <g pointerEvents="none">
              <line
                x1={xAt(hoveredIdx)}
                y1={PAD.top}
                x2={xAt(hoveredIdx)}
                y2={PAD.top + PLOT_H}
                stroke="#B68B4C"
                strokeWidth="1.2"
                strokeDasharray="3 2"
              />
              {showActual && geometry.actualPts[hoveredIdx] && (
                <circle
                  cx={geometry.actualPts[hoveredIdx]!.x}
                  cy={geometry.actualPts[hoveredIdx]!.y}
                  r="4"
                  fill="#1A1715"
                  stroke="#FCFBF8"
                  strokeWidth="1.5"
                />
              )}
              {showForecast && geometry.forecastPts[hoveredIdx] && (
                <circle
                  cx={geometry.forecastPts[hoveredIdx]!.x}
                  cy={geometry.forecastPts[hoveredIdx]!.y}
                  r="4"
                  fill="#B53226"
                  stroke="#FCFBF8"
                  strokeWidth="1.5"
                />
              )}
            </g>
          )}
        </svg>

        {/* Zero-Layout Transform-Only Tooltip (Unmounted when hoveredIdx === null, Zero backdrop-filter) */}
        {hoveredPoint && (
          <div
            role="tooltip"
            className="pointer-events-none absolute top-0 left-0 z-20 w-44 rounded-[10px] bg-lacquer text-on-lacquer border border-gold-soft/35 px-3 py-2 text-[11px] shadow-lg"
            style={{
              transform: `translate3d(${tooltipX}px, ${tooltipY}px, 0)`,
              willChange: 'transform',
            }}
          >
            <div className="flex items-center justify-between border-b border-gold-soft/20 pb-1 mb-1">
              <span className="font-mono-num font-bold text-gold-soft">{hoveredPoint.time}</span>
              <span className="text-[10px] text-on-lacquer-faint">
                {hoveredPoint.isForecastWindow ? 'AI预测窗' : '实测时段'}
              </span>
            </div>
            <div className="space-y-0.5 font-mono-num tabular-nums">
              {hoveredPoint.actual != null && (
                <div className="flex justify-between">
                  <span className="text-on-lacquer-muted">今日实测</span>
                  <span className="font-bold">{hoveredPoint.actual} {unit}</span>
                </div>
              )}
              {hoveredPoint.forecast != null && (
                <div className="flex justify-between">
                  <span className="text-on-lacquer-muted">AI预测</span>
                  <span className="font-bold text-vermilion-blush">{hoveredPoint.forecast} {unit}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-on-lacquer-muted">昨日同刻</span>
                <span>{hoveredCmp ? hoveredCmp.yesterday : hoveredPoint.historical} {unit}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
});
