export interface ChartPoint2D {
  x: number;
  y: number;
}

export function computeNiceAxisTicks(rawMax: number, tickCount = 4): { max: number; ticks: number[] } {
  const safeMax = Math.max(1, rawMax);
  const rawStep = safeMax / tickCount;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  let niceNorm = 1;
  if (norm > 5) niceNorm = 10;
  else if (norm > 2.5) niceNorm = 5;
  else if (norm > 1.5) niceNorm = 2.5;
  else if (norm > 1) niceNorm = 2;

  let step = Math.max(1, Math.ceil(niceNorm * mag));
  if (step * tickCount < safeMax) {
    step += Math.max(1, Math.ceil(mag * 0.5));
  }
  const max = step * tickCount;
  const ticks: number[] = [];
  for (let i = tickCount; i >= 0; i--) {
    ticks.push(Math.round(i * step));
  }
  return { max, ticks };
}

/**
 * Fritsch-Carlson monotone cubic spline path builder (matches Recharts/D3 curveMonotoneX
 * without overshooting peaks or dipping below 0).
 */
export function buildMonotonePath(pts: ChartPoint2D[]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  if (pts.length === 2) {
    return `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)},${pts[1].y.toFixed(1)}`;
  }

  const n = pts.length;
  const slopes = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x;
    slopes[i] = dx === 0 ? 0 : (pts[i + 1].y - pts[i].y) / dx;
  }

  const tangents = new Array<number>(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      const dxPrev = pts[i].x - pts[i - 1].x;
      const dxNext = pts[i + 1].x - pts[i].x;
      const w1 = 2 * dxNext + dxPrev;
      const w2 = dxNext + 2 * dxPrev;
      tangents[i] = (w1 + w2) / (w1 / slopes[i - 1] + w2 / slopes[i]);
    }
  }

  let d = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const dx = (pts[i + 1].x - pts[i].x) / 3;
    const c1x = pts[i].x + dx;
    const c1y = pts[i].y + tangents[i] * dx;
    const c2x = pts[i + 1].x - dx;
    const c2y = pts[i + 1].y - tangents[i + 1] * dx;
    d += ` C ${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${pts[i + 1].x.toFixed(1)},${pts[i + 1].y.toFixed(1)}`;
  }
  return d;
}

export function buildLinearBandPath(upper: ChartPoint2D[], lower: ChartPoint2D[]): string {
  if (upper.length === 0 || upper.length !== lower.length) return '';
  if (upper.length === 1) {
    return `M ${upper[0].x.toFixed(1)},${upper[0].y.toFixed(1)} L ${lower[0].x.toFixed(1)},${lower[0].y.toFixed(1)} Z`;
  }
  const topD = buildMonotonePath(upper);
  const revLower = [...lower].reverse();
  const bottomD = buildMonotonePath(revLower).replace(
    /^M\s+[^ ]+\s*/,
    `L ${revLower[0].x.toFixed(1)},${revLower[0].y.toFixed(1)} `,
  );
  return `${topD} ${bottomD} Z`;
}
