// Draws one grading system's transcript group as an SVG line chart: term GPA dots and the running CGPA line
(function (root) {
  const Scales = typeof module !== 'undefined' && module.exports ? require('./grading-scales') : root.GradingScales;
  const HEIGHT = 180;
  const PAD = { top: 12, right: 16, bottom: 28, left: 44 };

  const escape = value =>
    String(value).replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]
    );
  const shorten = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
  const STEPS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25];

  // Better is always up, so a lower-is-better scale draws its axis upside down. Ticks land on round steps.
  function yScale(scale, values) {
    const points = scale.grades.filter(g => g.points !== null).map(g => g.points);
    const [min, max] =
      scale.input === 'number' ? [scale.range.min, scale.range.max] : [Math.min(...points), Math.max(...points)];
    const low = Math.min(...values);
    const high = Math.max(...values);
    const step = STEPS.find(s => (high - low) / s <= 3) || STEPS[STEPS.length - 1];
    // One step of room past a value sitting exactly on a tick, so dots don't touch the edge
    let lo = Math.floor(low / step + 1e-9) * step;
    let hi = Math.ceil(high / step - 1e-9) * step;
    if (Math.abs(lo - low) < 1e-9) lo -= step;
    if (Math.abs(hi - high) < 1e-9) hi += step;
    lo = Math.max(lo, min);
    hi = Math.min(hi, max);
    const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step);
    const plot = HEIGHT - PAD.top - PAD.bottom;
    const lower = scale.better === 'lower';
    return {
      ticks,
      decimals: step < 1 ? 2 : 0,
      y: v => PAD.top + ((lower ? v - lo : hi - v) / (hi - lo || 1)) * plot,
    };
  }

  // group: one entry of Transcript.buildTranscript(); terms with no graded units are left out
  function trendChartSvg(group, width) {
    const { scale } = group;
    const terms = group.terms.filter(t => t.gpa !== null);
    const { ticks, decimals, y } = yScale(
      scale,
      terms.flatMap(t => [t.gpa, t.cgpa])
    );
    const plotWidth = width - PAD.left - PAD.right;
    const gap = terms.length > 1 ? plotWidth / (terms.length - 1) : 0;
    const x = i => (terms.length > 1 ? PAD.left + i * gap : PAD.left + plotWidth / 2);

    const grid = ticks
      .map(v => {
        const at = y(v).toFixed(1);
        return `<line x1="${PAD.left}" x2="${width - PAD.right}" y1="${at}" y2="${at}"/><text x="${PAD.left - 8}" y="${at}" dy="0.35em" text-anchor="end">${v.toFixed(decimals)}</text>`;
      })
      .join('');

    // Every label when there's room, otherwise the first and last; the end labels align to the plot's edges
    const roomy = gap >= 120 || terms.length === 1;
    const maxChars = Math.max(6, Math.floor((roomy && terms.length > 2 ? gap * 0.66 : plotWidth * 0.42) / 6.5));
    const anchor = i => (terms.length === 1 ? 'middle' : i === 0 ? 'start' : i === terms.length - 1 ? 'end' : 'middle');
    const labels = terms
      .map((t, i) =>
        roomy || i === 0 || i === terms.length - 1
          ? `<text x="${x(i).toFixed(1)}" y="${HEIGHT - 8}" text-anchor="${anchor(i)}">${escape(shorten(t.termName, maxChars))}</text>`
          : ''
      )
      .join('');

    const line = key => terms.map((t, i) => `${x(i).toFixed(1)},${y(t[key]).toFixed(1)}`).join(' ');
    const format = v => Scales.formatGpa(scale, v);
    const dots = terms
      .map((t, i) => {
        const tone = Scales.tone(scale, t.gpa);
        return `<circle class="trend-dot${tone ? ` tone-${tone}` : ''}" cx="${x(i).toFixed(1)}" cy="${y(t.gpa).toFixed(1)}" r="5"><title>${escape(t.termName)}: GPA ${format(t.gpa)}, CGPA ${format(t.cgpa)}</title></circle>`;
      })
      .join('');

    return `<svg width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}" aria-hidden="true">
      <g class="trend-grid">${grid}</g>
      <g class="trend-labels">${labels}</g>
      <polyline class="trend-term" points="${line('gpa')}"/>
      <polyline class="trend-cgpa" points="${line('cgpa')}"/>
      ${dots}
    </svg>`;
  }

  const api = { trendChartSvg, HEIGHT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TrendChart = api;
})(typeof window !== 'undefined' ? window : globalThis);
