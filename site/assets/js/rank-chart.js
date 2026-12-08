/* =============================================================================
   AI Pulse — leaderboard distribution chart.
   A single geometry builder feeds both the inline SVG and the exported PNG so
   the two renderings never drift apart. Colors come from the active theme via
   CSS custom properties; no chart library and no external assets.
   ============================================================================= */

import { escapeHtml as esc } from './data.js';
import { t, getLang } from './i18n.js';

export const RANK_CHART_COUNTS = [20, 40, 60];

const locale = () => (getLang() === 'en' ? 'en-US' : 'zh-CN');
const fmtInt = (value) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }).format(value);
const trimNumber = (value, digits) => String(Number(Number(value).toFixed(digits)));

/** Drop the trailing release-date suffix and the noisy fallback suffix so the
 *  rotated axis label keeps the part that distinguishes sibling variants. */
function displayName(entry) {
  const raw = String((entry && entry.model) || '—');
  const cleaned = raw
    .replace(/[.\-_]?\d{6,8}$/, '')
    .replace(/,\s*Default Fallback\s*\)/i, ')')
    .replace(/\s*,?\s*Default Fallback\s*/i, ' ')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || raw;
}

/** Keep rotated x-axis labels short enough to stay inside the viewBox. */
function shortLabel(name, max) {
  const value = String(name || '').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

const isTokenUnit = (unit) => unit === 'tokens';
const isPriceUnit = (unit) => /usd/i.test(String(unit || ''));

/**
 * Bar height must share the unit of the printed value: some boards publish a
 * 0–1 score but display it as 0–100, so read the displayed number when it is a
 * plain value and keep the raw score only for token / price axes.
 */
function barValue(entry, metric) {
  const raw = Number(entry && entry.score);
  const unit = metric && metric.unit;
  if (!isTokenUnit(unit) && !isPriceUnit(unit)) {
    const shown = parseFloat(String(entry && entry.scoreDisplay != null ? entry.scoreDisplay : ''));
    if (Number.isFinite(shown)) return shown;
  }
  return Number.isFinite(raw) ? raw : 0;
}

/** Compact value printed above each bar ("2M tokens" → "2M", "$0.03 / 1M" → "$0.03"). */
function valueLabel(entry) {
  const shown = String(entry && entry.scoreDisplay != null ? entry.scoreDisplay : '')
    .replace(/\s*tokens$/i, '')
    .replace(/\s*\/\s*1M.*$/i, '')
    .trim();
  if (shown) return shown;
  const value = Number(entry && entry.score);
  return Number.isFinite(value) ? trimNumber(value, 1) : '—';
}

function compactTokens(value) {
  if (value >= 1e6) return `${Number((value / 1e6).toFixed(1))}M`;
  if (value >= 1e3) return `${Number((value / 1e3).toFixed(0))}K`;
  return String(Math.round(value));
}

function tickLabel(value, unit) {
  if (isTokenUnit(unit)) return compactTokens(value);
  if (isPriceUnit(unit)) return `$${trimNumber(value, 3)}`;
  if (Math.abs(value) >= 1000) return fmtInt(Math.round(value));
  if (Math.abs(value) >= 100) return String(Math.round(value));
  if (Math.abs(value) >= 10) return trimNumber(value, 1);
  return trimNumber(value, 2);
}

/** 1 / 2 / 2.5 / 5 / 10 × 10^k — the usual axis-friendly steps. */
function niceStep(raw) {
  if (!(raw > 0)) return 1;
  const exp = Math.floor(Math.log10(raw));
  const base = Math.pow(10, exp);
  const n = raw / base;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * base;
}

/**
 * Zero-based axes keep the bars honest; when the top of the board barely moves
 * (Elo, ECI, accuracy), a zero baseline would flatten every bar, so the axis
 * starts at the nearest round value below the minimum and the caller prints an
 * explicit “axis starts at …” note.
 */
function buildAxis(values) {
  const finite = values.filter((value) => Number.isFinite(value));
  if (!finite.length) return { min: 0, max: 1, step: 0.25, truncated: false };
  const max = Math.max(...finite);
  const min = Math.min(...finite);
  if (!(max > 0)) return { min: 0, max: 1, step: 0.25, truncated: false };
  /* A flat board (every model on the same score) would collapse to a zero-height
     axis; keep a normal zero-based scale instead of an empty-looking chart. */
  if (max === min) {
    const flatStep = niceStep(max / 4 || 1);
    return { min: 0, max: Math.ceil(max / flatStep) * flatStep || flatStep, step: flatStep, truncated: false };
  }
  /* Only compress the axis when even the last bar sits near the top (Elo, ECI,
     accuracy); AA-style scores keep the zero baseline from the reference chart. */
  const truncated = min > 0 && min / max >= 0.85;
  let step = niceStep((truncated ? max - min : max) / 4 || max / 4 || 1);
  let axisMin = truncated ? Math.max(0, Math.floor(min / step) * step) : 0;
  let axisMax = Math.ceil(max / step) * step;
  if (!(axisMax > axisMin)) axisMax = axisMin + step;
  let guard = 0;
  while ((axisMax - axisMin) / step > 6 && guard < 8) {
    step = niceStep(step * 2);
    axisMax = Math.ceil(max / step) * step;
    if (truncated) axisMin = Math.max(0, Math.floor(min / step) * step);
    guard += 1;
  }
  return { min: axisMin, max: axisMax, step, truncated: axisMin > 0 };
}

/**
 * @param {Array} entries board entries (already sorted by rank)
 * @param {number|'all'} count how many to draw
 * @param {object} options layout knobs (screen and export use different sets)
 */
export function buildRankChartGeometry(entries, count, options = {}) {
  const list = (Array.isArray(entries) ? entries : []).filter((entry) => entry && Number.isFinite(Number(entry.score)));
  const limit = count === 'all' ? list.length : Math.max(1, Number(count) || 60);
  const visible = list.slice(0, limit);
  const metric = options.metric || {};
  const width = options.width || 1064;
  const padL = options.padL || 92;
  const padR = options.padR || 26;
  const padT = options.padT || 30;
  const plotH = options.plotH || 272;
  const bottomPad = options.bottomPad || 132;
  const labelMax = options.labelMax || 22;
  const n = visible.length;
  const slot = n ? Math.max(options.slotMin || 30, (width - padL - padR) / n) : 0;
  const values = visible.map((entry) => barValue(entry, metric));
  const axis = buildAxis(values);
  const baseline = padT + plotH;
  const bars = visible.map((entry, index) => {
    const value = values[index];
    const barW = Math.min(options.barMax || 46, slot * (options.barRatio || 0.58));
    const h = Math.max(2, ((value - axis.min) / (axis.max - axis.min)) * plotH);
    const cx = padL + slot * (index + 0.5);
    return {
      index,
      rank: Number(entry.rank) || index + 1,
      model: displayName(entry),
      org: String(entry.org || ''),
      value,
      valueText: valueLabel(entry),
      x: cx - barW / 2,
      y: baseline - h,
      w: barW,
      h,
      cx,
      label: shortLabel(displayName(entry), labelMax),
      top: (Number(entry.rank) || index + 1) <= 3,
    };
  });
  const ticks = [];
  const tickCount = Math.max(1, Math.round((axis.max - axis.min) / axis.step));
  for (let index = 0; index <= tickCount; index += 1) ticks.push(axis.min + axis.step * index);
  return {
    visible,
    bars,
    ticks,
    axis,
    metric,
    width: padL + n * slot + padR,
    height: padT + plotH + bottomPad,
    padL,
    padR,
    padT,
    plotH,
    baseline,
    slot,
  };
}

/** Formatted lower bound of a truncated axis (used by the inline note). */
export function rankChartAxisMin(geo) {
  return tickLabel(geo.axis.min, geo.metric && geo.metric.unit);
}

/** Inline SVG for the rankings page. */
export function rankChartSvg(geo, options = {}) {
  const metricName = options.metricName || '';
  const sourceName = options.sourceName || '';
  const aria = t('rankings.chart.aria', {
    n: fmtInt(geo.bars.length),
    metric: metricName || t('ui.metricFallback'),
    source: sourceName || t('ui.publicSource'),
  });
  const grid = geo.ticks
    .map((tick) => {
      const y = geo.baseline - ((tick - geo.axis.min) / (geo.axis.max - geo.axis.min)) * geo.plotH;
      return `<line class="rank-chart-grid" x1="${geo.padL}" y1="${y.toFixed(1)}" x2="${(geo.width - geo.padR).toFixed(1)}" y2="${y.toFixed(1)}" />`;
    })
    .join('');
  const yLabels = geo.ticks
    .map((tick) => {
      const y = geo.baseline - ((tick - geo.axis.min) / (geo.axis.max - geo.axis.min)) * geo.plotH;
      return `<text class="rank-chart-axis-label rank-chart-axis-label--y" x="${geo.padL - 10}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${esc(
        tickLabel(tick, geo.metric && geo.metric.unit)
      )}</text>`;
    })
    .join('');
  const bars = geo.bars
    .map(
      (bar) => `<g class="rank-chart-col">
      <rect class="rank-chart-bar${bar.top ? ' is-top' : ''}" x="${bar.x.toFixed(1)}" y="${bar.y.toFixed(1)}" width="${bar.w.toFixed(
        1
      )}" height="${bar.h.toFixed(1)}" data-rank-chart-bar>
        <title>${esc(t('rankings.chart.barAria', { rank: fmtInt(bar.rank), model: bar.model, score: bar.valueText }))}</title>
      </rect>
      <text class="rank-chart-bar-value" x="${bar.cx.toFixed(1)}" y="${(bar.y - 7).toFixed(1)}" text-anchor="middle">${esc(bar.valueText)}</text>
      <text class="rank-chart-model-label" transform="translate(${bar.cx.toFixed(1)} ${(geo.baseline + 15).toFixed(1)}) rotate(-50)" text-anchor="end">${esc(
        bar.label
      )}</text>
    </g>`
    )
    .join('');
  return `<svg class="rank-chart-svg" viewBox="0 0 ${geo.width} ${geo.height.toFixed(0)}" width="${geo.width.toFixed(
    0
  )}" height="${geo.height.toFixed(0)}" role="img" aria-label="${esc(aria)}">
    <g class="rank-chart-grid-lines">${grid}</g>
    <g class="rank-chart-axis-y">${yLabels}</g>
    <line class="rank-chart-baseline" x1="${geo.padL}" y1="${geo.baseline}" x2="${(geo.width - geo.padR).toFixed(
      1
    )}" y2="${geo.baseline}" />
    <g class="rank-chart-bars">${bars}</g>
  </svg>`;
}

/* ---------- PNG export ---------- */

const EXPORT_FONT_SANS = '"Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif';
const EXPORT_FONT_SERIF = '"Cormorant Garamond","Noto Serif SC","Songti SC","SimSun",Georgia,serif';

function themePalette() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  return {
    bg: read('--bg', '#f6f1e9'),
    surface: read('--surface', '#fffdf9'),
    ink: read('--ink', '#14100c'),
    muted: read('--muted', '#6b6257'),
    line: read('--line', '#e4d9c6'),
    gold: read('--gold', '#b08a4f'),
    goldSoft: read('--gold-soft', '#d9c39a'),
    goldDeep: read('--gold-deep', '#87652f'),
    highlight: read('--highlight', '#b08a4f'),
    highlightRgb: read('--rgb-highlight', '176 138 79'),
  };
}

function polygon(ctx, cx, cy, radius, points, ratio, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let index = 0; index < points; index += 1) {
    const angle = (index * 2 * Math.PI) / points - Math.PI / 2;
    const r = index % 2 === 0 ? radius : radius * ratio;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function fitOneLine(ctx, text, maxWidth) {
  let value = String(text || '').trim();
  if (ctx.measureText(value).width <= maxWidth) return value;
  while (value && ctx.measureText(`${value}…`).width > maxWidth) value = value.slice(0, -1);
  return `${value}…`;
}

function exportDate(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  if (getLang() === 'en') {
    try {
      return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
    } catch (error) {
      /* fall through */
    }
  }
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

function exportFilename(boardId, shown) {
  const date = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const slug = String(boardId || 'rankings').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-+|-+$/g, '');
  return `ai-pulse-rankings-${slug || 'chart'}-top${shown}-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}.png`;
}

/**
 * Draw a branded chart card and download it as PNG. The geometry is rebuilt at
 * export dimensions instead of rasterising the on-page SVG, so a 60-model chart
 * stays readable and every theme resolves to real hex colors.
 */
export async function exportRankChartPng(payload = {}) {
  const entries = Array.isArray(payload.entries) ? payload.entries : [];
  const count = payload.count === 'all' ? 'all' : Number(payload.count) || 60;
  const baseWidth = count !== 'all' && Number(count) <= 20 ? 1600 : count !== 'all' && Number(count) <= 40 ? 1800 : 2000;
  const marginX = 88;
  const probe = buildRankChartGeometry(entries, count, {
    metric: payload.metric,
    width: baseWidth - marginX * 2,
    padL: 120,
    padR: 40,
    padT: 46,
    plotH: 520,
    bottomPad: 196,
    labelMax: 24,
    slotMin: 27,
    barMax: 54,
  });
  const chartW = Math.max(baseWidth - marginX * 2, probe.width);
  const geo = buildRankChartGeometry(entries, count, {
    metric: payload.metric,
    width: chartW,
    padL: 120,
    padR: 40,
    padT: 46,
    plotH: 520,
    bottomPad: 196,
    labelMax: 24,
    slotMin: 27,
    barMax: 54,
  });
  const width = Math.ceil(chartW + marginX * 2);
  const headerH = 214;
  const footerH = 104;
  const height = Math.ceil(headerH + geo.height + footerH);
  const P = themePalette();
  const tint = P.highlightRgb.split(/[\s,]+/).filter(Boolean).join(',');

  const canvas = document.createElement('canvas');
  const scale = 2;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(t('rankings.chart.exportFailed'));
  ctx.scale(scale, scale);

  ctx.fillStyle = P.bg;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(width - 220, 70, 20, width - 220, 70, Math.max(width, height) * 0.75);
  glow.addColorStop(0, `rgba(${tint}, 0.16)`);
  glow.addColorStop(1, `rgba(${tint}, 0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = P.goldSoft;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(26, 26, width - 52, height - 52);

  ctx.textBaseline = 'alphabetic';
  polygon(ctx, marginX + 8, 72, 7, 8, 0.36, P.gold);
  ctx.fillStyle = P.gold;
  ctx.font = `600 20px ${EXPORT_FONT_SANS}`;
  ctx.letterSpacing = '3px';
  ctx.fillText('AI PULSE', marginX + 26, 78);
  const brandWidth = ctx.measureText('AI PULSE').width;
  ctx.letterSpacing = '0px';
  ctx.fillStyle = P.muted;
  ctx.font = `400 14px ${EXPORT_FONT_SANS}`;
  ctx.fillText(getLang() === 'en' ? '· Z Cloud' : '· 照胆云', marginX + 32 + brandWidth, 78);
  ctx.textAlign = 'right';
  ctx.fillStyle = P.muted;
  ctx.font = `400 15px ${EXPORT_FONT_SANS}`;
  const dateText = exportDate(payload.updatedAt);
  ctx.fillText(dateText, width - marginX, 78);
  const dateWidth = ctx.measureText(dateText).width;
  ctx.fillStyle = P.gold;
  ctx.font = `600 13px ${EXPORT_FONT_SANS}`;
  ctx.letterSpacing = '1.4px';
  ctx.fillText('#RANKINGS', width - marginX - dateWidth - 18, 78);
  ctx.letterSpacing = '0px';
  ctx.textAlign = 'left';
  ctx.strokeStyle = P.goldSoft;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(marginX, 104);
  ctx.lineTo(width - marginX, 104);
  ctx.stroke();

  ctx.fillStyle = P.ink;
  ctx.font = `600 44px ${EXPORT_FONT_SERIF}`;
  const title = fitOneLine(ctx, payload.boardTitle || t('nav.rankings'), width - marginX * 2);
  ctx.fillText(title, marginX, 162);
  ctx.fillStyle = P.goldDeep;
  ctx.font = `600 17px ${EXPORT_FONT_SANS}`;
  const subtitle = [
    payload.metricName || '',
    t('rankings.chart.topLabel', { n: fmtInt(geo.bars.length) }),
    payload.sourceName || '',
  ]
    .filter(Boolean)
    .join('   ·   ');
  ctx.fillText(fitOneLine(ctx, subtitle, width - marginX * 2), marginX, 194);

  const originX = marginX;
  const originY = headerH;
  ctx.save();
  ctx.translate(originX, originY);

  geo.ticks.forEach((tick) => {
    const y = geo.baseline - ((tick - geo.axis.min) / (geo.axis.max - geo.axis.min)) * geo.plotH;
    ctx.strokeStyle = P.line;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.moveTo(geo.padL, y);
    ctx.lineTo(geo.width - geo.padR, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = P.muted;
    ctx.font = `400 12px ${EXPORT_FONT_SANS}`;
    ctx.textAlign = 'right';
    ctx.fillText(tickLabel(tick, geo.metric && geo.metric.unit), geo.padL - 12, y + 4);
  });
  ctx.strokeStyle = P.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(geo.padL, geo.baseline);
  ctx.lineTo(geo.width - geo.padR, geo.baseline);
  ctx.stroke();

  geo.bars.forEach((bar) => {
    ctx.fillStyle = bar.top ? P.highlight : `rgba(${tint}, 0.62)`;
    ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
    ctx.fillStyle = P.goldDeep;
    ctx.font = `600 11px ${EXPORT_FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText(bar.valueText, bar.cx, bar.y - 8);
    ctx.save();
    ctx.translate(bar.cx, geo.baseline + 18);
    ctx.rotate((-50 * Math.PI) / 180);
    ctx.fillStyle = P.muted;
    ctx.font = `400 12px ${EXPORT_FONT_SANS}`;
    ctx.textAlign = 'right';
    ctx.fillText(bar.label, 0, 0);
    ctx.restore();
  });
  ctx.restore();

  const footerY = height - footerH;
  ctx.strokeStyle = P.goldSoft;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(marginX, footerY + 10);
  ctx.lineTo(width - marginX, footerY + 10);
  ctx.stroke();
  ctx.fillStyle = P.gold;
  ctx.font = `600 9px ${EXPORT_FONT_SANS}`;
  ctx.letterSpacing = '1.4px';
  ctx.fillText(t('rankings.chart.exportSiteLabel'), marginX, footerY + 34);
  ctx.fillText(t('rankings.chart.exportRepoLabel'), marginX, footerY + 58);
  const siteW = ctx.measureText(t('rankings.chart.exportSiteLabel')).width;
  const repoW = ctx.measureText(t('rankings.chart.exportRepoLabel')).width;
  ctx.letterSpacing = '0px';
  ctx.fillStyle = P.ink;
  ctx.font = `500 14px ${EXPORT_FONT_SANS}`;
  ctx.fillText('chengxi-z.github.io/llm-pulse', marginX + 16 + siteW, footerY + 36);
  ctx.fillStyle = P.muted;
  ctx.font = `400 12px ${EXPORT_FONT_SANS}`;
  ctx.fillText('github.com/chengxi-Z/llm-pulse', marginX + 14 + repoW, footerY + 60);
  ctx.textAlign = 'right';
  ctx.fillStyle = P.muted;
  ctx.font = `400 11px ${EXPORT_FONT_SANS}`;
  const footNote = [
    payload.updatedAt ? t('ui.updatedOn', { date: exportDate(payload.updatedAt) }) : '',
    geo.axis.truncated ? t('rankings.chart.axisShort', { min: tickLabel(geo.axis.min, geo.metric && geo.metric.unit) }) : '',
  ]
    .filter(Boolean)
    .join('   ·   ');
  ctx.fillText(footNote, width - marginX, footerY + 36);
  ctx.textAlign = 'left';

  const blob = await new Promise((resolve) => canvas.toBlob((result) => resolve(result), 'image/png'));
  if (!blob) throw new Error(t('rankings.chart.exportFailed'));
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = exportFilename(payload.boardId, geo.bars.length);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return blob;
}
