/*
 * charts.js — dependency-free canvas charts (pie, grouped bar, bar, line,
 * Gantt timeline). Colours follow the active light/dark theme.
 * Charts are re-drawn whenever the view re-renders (also on window resize).
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const PALETTE = ['#4f7cff', '#22c55e', '#f59e0b', '#ef4444', '#a855f7', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#64748b'];
  const FONT = '12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  function themeColors() {
    const cs = getComputedStyle(document.documentElement);
    const g = (n) => cs.getPropertyValue(n).trim();
    return { text: g('--text'), muted: g('--muted'), grid: g('--border'), card: g('--card'), pos: g('--pos'), neg: g('--neg'), accent: g('--accent') };
  }

  /** Size canvas for the device pixel ratio and return a drawing context. */
  function setup(canvas, heightOverride) {
    if (!canvas) return null;
    const h = heightOverride || Number(canvas.dataset.height) || 280;
    const parent = canvas.parentElement;
    const w = Math.max(240, (parent && parent.clientWidth) || 600);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = FONT;
    return { ctx, w, h, t: themeColors() };
  }

  function emptyMessage(c, msg = 'No data to display') {
    c.ctx.fillStyle = c.t.muted;
    c.ctx.textAlign = 'center';
    c.ctx.textBaseline = 'middle';
    c.ctx.fillText(msg, c.w / 2, c.h / 2);
  }

  /** Compact Indian number format: 1.2L, 3.4Cr, 45K. */
  function short(n) {
    const a = Math.abs(n), s = n < 0 ? '-' : '';
    if (a >= 1e7) return s + (a / 1e7).toFixed(a >= 1e8 ? 0 : 1).replace(/\.0$/, '') + 'Cr';
    if (a >= 1e5) return s + (a / 1e5).toFixed(1).replace(/\.0$/, '') + 'L';
    if (a >= 1e3) return s + (a / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return s + Math.round(a);
  }
  const money = (n) => (FT.ui ? FT.ui.fmt(n) : String(Math.round(n)));

  /** Round axis range outward to "nice" tick values. */
  function niceScale(min, max, ticks = 5) {
    if (min === max) { max = max + 1; min = min > 0 ? 0 : min - 1; }
    const span = max - min;
    const raw = span / ticks;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / pow;
    const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
    return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step, step };
  }

  /** Draw y-axis grid + labels; returns y(value) mapper. */
  function yAxis(c, box, min, max, step) {
    const { ctx, t } = c;
    const y = (v) => box.y + box.h - ((v - min) / (max - min)) * box.h;
    ctx.strokeStyle = t.grid; ctx.fillStyle = t.muted; ctx.lineWidth = 1;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let v = min; v <= max + step / 2; v += step) {
      const yy = Math.round(y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(box.x, yy); ctx.lineTo(box.x + box.w, yy); ctx.stroke();
      ctx.fillText(short(v), box.x - 6, yy);
    }
    return y;
  }

  function legend(c, items, x, y) {
    const { ctx, t } = c;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    items.forEach((it) => {
      ctx.fillStyle = it.color; ctx.fillRect(x, y - 5, 10, 10);
      ctx.fillStyle = t.text; ctx.fillText(it.name, x + 15, y);
      x += ctx.measureText(it.name).width + 36;
    });
  }

  /* ------------------------------ Pie / donut ------------------------------ */

  function canvasPie(canvas, items, opts = {}) {
    items = (items || []).filter((i) => i.value > 0);
    const wide = canvas && canvas.parentElement && canvas.parentElement.clientWidth >= 480;
    const legendH = items.length * 20 + 10;
    const c = setup(canvas, wide ? undefined : (Number(canvas && canvas.dataset.height) || 280) + legendH);
    if (!c) return;
    if (!items.length) return emptyMessage(c);
    const { ctx, w, t } = c;
    const total = items.reduce((s, i) => s + i.value, 0);
    const size = wide ? c.h : Math.min(w, Number(canvas.dataset.height) || 280);
    const cx = wide ? w * 0.3 : w / 2;
    const cy = size / 2;
    const r = Math.min(size / 2 - 12, wide ? w * 0.27 : w / 2 - 12);
    let a = -Math.PI / 2;
    items.forEach((it, idx) => {
      const ang = (it.value / total) * Math.PI * 2;
      it.color = it.color || PALETTE[idx % PALETTE.length];
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, r, a, a + ang); ctx.closePath();
      ctx.fillStyle = it.color; ctx.fill();
      ctx.strokeStyle = t.card; ctx.lineWidth = 2; ctx.stroke();
      if (it.value / total > 0.06) {
        const mid = a + ang / 2;
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(((it.value / total) * 100).toFixed(0) + '%', cx + Math.cos(mid) * r * 0.68, cy + Math.sin(mid) * r * 0.68);
      }
      a += ang;
    });
    if (opts.donut !== false) {
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.45, 0, Math.PI * 2); ctx.fillStyle = t.card; ctx.fill();
      ctx.fillStyle = t.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('Total', cx, cy - 9);
      ctx.fillStyle = t.text; ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.fillText(short(total), cx, cy + 8);
      ctx.font = FONT;
    }
    // Legend
    const lx = wide ? w * 0.3 + r + 30 : 16;
    let ly = wide ? Math.max(16, cy - (items.length * 20) / 2 + 10) : size + 14;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    items.forEach((it) => {
      ctx.fillStyle = it.color; ctx.fillRect(lx, ly - 5, 10, 10);
      ctx.fillStyle = t.text; ctx.fillText(`${it.label}  ${money(it.value)}  (${((it.value / total) * 100).toFixed(1)}%)`, lx + 16, ly);
      ly += 20;
    });
  }

  /* ------------------------------ Bars ------------------------------ */

  /** Grouped bar chart: categories on x, one bar per series. */
  function canvasGroupedBar(canvas, labels, series) {
    const c = setup(canvas);
    if (!c) return;
    if (!labels.length) return emptyMessage(c);
    const { ctx, w, h, t } = c;
    series.forEach((s, i) => { s.color = s.color || PALETTE[i % PALETTE.length]; });
    const box = { x: 52, y: 34, w: w - 64, h: h - 64 };
    const max = Math.max(...series.flatMap((s) => s.values), 1);
    const sc = niceScale(0, max);
    const y = yAxis(c, box, sc.min, sc.max, sc.step);
    legend(c, series.map((s) => ({ name: s.name, color: s.color })), box.x, 14);
    const gw = box.w / labels.length;
    const bw = Math.min(36, (gw * 0.8) / series.length);
    const skip = Math.ceil(labels.length / Math.max(1, Math.floor(box.w / 46)));
    labels.forEach((lab, i) => {
      const x0 = box.x + gw * i + (gw - bw * series.length) / 2;
      series.forEach((s, j) => {
        const v = s.values[i] || 0;
        ctx.fillStyle = s.color;
        ctx.fillRect(x0 + bw * j, y(v), bw - 1, y(0) - y(v));
      });
      if (i % skip === 0) {
        ctx.fillStyle = t.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(String(lab), box.x + gw * i + gw / 2, box.y + box.h + 8);
      }
    });
  }

  /** Single-series bars with per-bar colours; handles negative values. */
  function canvasBars(canvas, items) {
    const c = setup(canvas);
    if (!c) return;
    if (!items.length) return emptyMessage(c);
    const { ctx, w, h, t } = c;
    const box = { x: 52, y: 20, w: w - 64, h: h - 56 };
    const sc = niceScale(Math.min(0, ...items.map((i) => i.value)), Math.max(0, ...items.map((i) => i.value)));
    const y = yAxis(c, box, sc.min, sc.max, sc.step);
    const gw = box.w / items.length, bw = Math.min(64, gw * 0.6);
    items.forEach((it, i) => {
      const x = box.x + gw * i + (gw - bw) / 2;
      ctx.fillStyle = it.color || PALETTE[i % PALETTE.length];
      ctx.fillRect(x, Math.min(y(it.value), y(0)), bw, Math.abs(y(0) - y(it.value)));
      ctx.fillStyle = t.text; ctx.textAlign = 'center'; ctx.textBaseline = it.value >= 0 ? 'bottom' : 'top';
      ctx.fillText(short(it.value), x + bw / 2, it.value >= 0 ? y(it.value) - 4 : y(it.value) + 4);
      ctx.fillStyle = t.muted; ctx.textBaseline = 'top';
      ctx.fillText(it.label, x + bw / 2, box.y + box.h + 8);
    });
  }

  /* ------------------------------ Line ------------------------------ */

  function canvasLine(canvas, labels, values, color) {
    const c = setup(canvas);
    if (!c) return;
    if (!values.length) return emptyMessage(c);
    const { ctx, w, h, t } = c;
    color = color || t.accent || PALETTE[0];
    const box = { x: 56, y: 20, w: w - 72, h: h - 56 };
    const sc = niceScale(Math.min(...values, 0), Math.max(...values, 0));
    const y = yAxis(c, box, sc.min, sc.max, sc.step);
    const x = (i) => box.x + (values.length === 1 ? box.w / 2 : (box.w * i) / (values.length - 1));
    // zero line emphasis
    if (sc.min < 0 && sc.max > 0) {
      ctx.strokeStyle = t.muted; ctx.beginPath(); ctx.moveTo(box.x, y(0)); ctx.lineTo(box.x + box.w, y(0)); ctx.stroke();
    }
    // area
    ctx.beginPath(); ctx.moveTo(x(0), y(0));
    values.forEach((v, i) => ctx.lineTo(x(i), y(v)));
    ctx.lineTo(x(values.length - 1), y(0)); ctx.closePath();
    ctx.globalAlpha = 0.15; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
    // line
    ctx.beginPath();
    values.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
    ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.stroke();
    values.forEach((v, i) => { ctx.beginPath(); ctx.arc(x(i), y(v), 3.5, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); });
    const skip = Math.ceil(labels.length / Math.max(1, Math.floor(box.w / 56)));
    ctx.fillStyle = t.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    labels.forEach((l, i) => { if (i % skip === 0 || i === labels.length - 1) ctx.fillText(l, x(i), box.y + box.h + 8); });
    // latest value label
    const last = values.length - 1;
    ctx.fillStyle = t.text; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText(short(values[last]), x(last), y(values[last]) - 8);
  }

  /* ------------------------------ Gantt timeline ------------------------------ */

  /** items: [{label, months (null = never), closeLabel}] */
  function canvasGantt(canvas, items) {
    const rows = items.length;
    const c = setup(canvas, Math.max(140, rows * 42 + 64));
    if (!c) return;
    if (!rows) return emptyMessage(c, 'No loans to display');
    const { ctx, w, h, t } = c;
    const labelW = w < 520 ? 96 : 150;
    const box = { x: labelW, y: 12, w: w - labelW - 20, h: h - 52 };
    const maxM = Math.max(12, ...items.map((i) => i.months || 0));
    const x = (m) => box.x + (m / maxM) * box.w;
    // vertical year grid
    const yearStep = maxM > 240 ? 60 : maxM > 96 ? 24 : 12;
    ctx.strokeStyle = t.grid; ctx.fillStyle = t.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let m = 0; m <= maxM; m += yearStep) {
      const xx = Math.round(x(m)) + 0.5;
      ctx.beginPath(); ctx.moveTo(xx, box.y); ctx.lineTo(xx, box.y + box.h); ctx.stroke();
      ctx.fillText(m === 0 ? 'Now' : FT.Loans.monthDate(m).getFullYear(), xx, box.y + box.h + 8);
    }
    const rh = box.h / rows;
    items.forEach((it, i) => {
      const yy = box.y + rh * i + rh * 0.2, bh = rh * 0.6;
      ctx.fillStyle = t.text; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      let label = it.label;
      while (ctx.measureText(label).width > labelW - 10 && label.length > 3) label = label.slice(0, -2);
      if (label !== it.label) label += '…';
      ctx.fillText(label, 6, yy + bh / 2);
      const color = PALETTE[i % PALETTE.length];
      if (it.months === null || it.months === undefined) {
        ctx.fillStyle = t.neg; ctx.fillText('Never repaid at current EMI', box.x + 6, yy + bh / 2);
        return;
      }
      const bw = Math.max(4, x(it.months) - x(0));
      ctx.fillStyle = color; ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x(0), yy, bw, bh, 6); else ctx.rect(x(0), yy, bw, bh);
      ctx.fill();
      const txt = it.closeLabel;
      const tw = ctx.measureText(txt).width;
      if (bw > tw + 16) { ctx.fillStyle = '#fff'; ctx.textAlign = 'right'; ctx.fillText(txt, x(it.months) - 8, yy + bh / 2); }
      else { ctx.fillStyle = t.text; ctx.textAlign = 'left'; ctx.fillText(txt, x(it.months) + 6, yy + bh / 2); }
    });
  }

  /* ------------------------------ Multi-series line (canvas) ------------------------------ */

  function canvasMultiLine(canvas, labels, series) {
    const c = setup(canvas);
    if (!c) return;
    if (!labels.length) return emptyMessage(c);
    const { ctx, w, h, t } = c;
    series.forEach((s, i) => { s.color = s.color || PALETTE[i % PALETTE.length]; });
    const all = series.flatMap((s) => s.values);
    const box = { x: 56, y: 34, w: w - 72, h: h - 70 };
    const sc = niceScale(Math.min(...all, 0), Math.max(...all, 1));
    const y = yAxis(c, box, sc.min, sc.max, sc.step);
    legend(c, series.map((s) => ({ name: s.name, color: s.color })), box.x, 14);
    const x = (i) => box.x + (labels.length === 1 ? box.w / 2 : (box.w * i) / (labels.length - 1));
    series.forEach((s) => {
      ctx.beginPath();
      s.values.forEach((v, i) => (i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v))));
      ctx.strokeStyle = s.color; ctx.lineWidth = 2.5; ctx.stroke();
    });
    const skip = Math.ceil(labels.length / Math.max(1, Math.floor(box.w / 64)));
    ctx.fillStyle = t.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    labels.forEach((l, i) => { if (i % skip === 0) ctx.fillText(l, x(i), box.y + box.h + 8); });
  }

  /* ------------------------------ Chart.js engine (optional) ------------------------------ */
  // Chart.js is loaded from js/vendor/ (no CDN). Select it on the Data tab.

  const ENGINE_KEY = 'financeTracker.chartEngine';
  let engine = 'canvas';
  try { engine = localStorage.getItem(ENGINE_KEY) === 'chartjs' ? 'chartjs' : 'canvas'; } catch (e) { /* ignore */ }
  const instances = [];
  const useCJS = () => engine === 'chartjs' && typeof window.Chart === 'function';

  function setEngine(e) {
    engine = e === 'chartjs' ? 'chartjs' : 'canvas';
    try { localStorage.setItem(ENGINE_KEY, engine); } catch (err) { /* ignore */ }
  }
  /** Destroy all Chart.js instances (call before the DOM they draw into is replaced). */
  function destroyAll() {
    while (instances.length) { try { instances.pop().destroy(); } catch (e) { /* ignore */ } }
  }

  /** Create a Chart.js chart inside the canvas' parent box with theme-aware defaults. */
  function mount(canvas, height, config) {
    const t = themeColors();
    const box = canvas.parentElement;
    box.style.position = 'relative';
    box.style.height = height + 'px';
    const C = window.Chart;
    C.defaults.color = t.text;
    C.defaults.borderColor = t.grid;
    C.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    config.options = Object.assign({ responsive: true, maintainAspectRatio: false, animation: { duration: 250 } }, config.options);
    const chart = new C(canvas.getContext('2d'), config);
    instances.push(chart);
    return chart;
  }

  const yTicks = { callback: (v) => short(v) };
  const moneyLabel = (ctx) => ` ${ctx.dataset.label ? ctx.dataset.label + ': ' : ''}${money(ctx.parsed.y !== undefined ? ctx.parsed.y : ctx.parsed)}`;

  function cjsPie(canvas, items) {
    items = (items || []).filter((i) => i.value > 0);
    if (!items.length) return canvasPie(canvas, items);
    const t = themeColors();
    const total = items.reduce((s, i) => s + i.value, 0);
    const wide = canvas.parentElement.clientWidth >= 480;
    const h = (Number(canvas.dataset.height) || 280) + (wide ? 0 : items.length * 14);
    mount(canvas, h, {
      type: 'doughnut',
      data: {
        labels: items.map((i) => i.label),
        datasets: [{ data: items.map((i) => i.value), backgroundColor: items.map((_, i) => PALETTE[i % PALETTE.length]), borderColor: t.card, borderWidth: 2 }]
      },
      options: {
        cutout: '55%',
        plugins: {
          legend: { position: wide ? 'right' : 'bottom', labels: { color: t.text, boxWidth: 12 } },
          tooltip: { callbacks: { label: (c) => ` ${c.label}: ${money(c.parsed)} (${((c.parsed / total) * 100).toFixed(1)}%)` } }
        }
      }
    });
  }

  function cjsGroupedBar(canvas, labels, series) {
    if (!labels.length) return canvasGroupedBar(canvas, labels, series);
    mount(canvas, Number(canvas.dataset.height) || 280, {
      type: 'bar',
      data: {
        labels,
        datasets: series.map((s, i) => ({ label: s.name, data: s.values, backgroundColor: s.color || PALETTE[i % PALETTE.length], borderRadius: 3 }))
      },
      options: {
        scales: { x: { grid: { display: false }, ticks: { autoSkip: true, maxRotation: 0 } }, y: { beginAtZero: true, ticks: yTicks } },
        plugins: { legend: { position: 'top' }, tooltip: { callbacks: { label: moneyLabel } } }
      }
    });
  }

  function cjsBars(canvas, items) {
    if (!items.length) return canvasBars(canvas, items);
    mount(canvas, Number(canvas.dataset.height) || 280, {
      type: 'bar',
      data: {
        labels: items.map((i) => i.label),
        datasets: [{ data: items.map((i) => i.value), backgroundColor: items.map((i, n) => i.color || PALETTE[n % PALETTE.length]), borderRadius: 4 }]
      },
      options: {
        scales: { x: { grid: { display: false } }, y: { ticks: yTicks } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: moneyLabel } } }
      }
    });
  }

  function cjsLine(canvas, labels, values, color) {
    if (!values.length) return canvasLine(canvas, labels, values, color);
    color = color || themeColors().accent || PALETTE[0];
    const fill = /^#[0-9a-f]{6}$/i.test(color) ? color + '26' : 'rgba(79,124,255,.15)';
    mount(canvas, Number(canvas.dataset.height) || 280, {
      type: 'line',
      data: { labels, datasets: [{ data: values, borderColor: color, backgroundColor: fill, fill: true, tension: 0.25, pointRadius: values.length > 40 ? 0 : 3 }] },
      options: {
        scales: { x: { grid: { display: false }, ticks: { autoSkip: true, maxRotation: 0 } }, y: { ticks: yTicks } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: moneyLabel } } }
      }
    });
  }

  function cjsMultiLine(canvas, labels, series) {
    if (!labels.length) return canvasMultiLine(canvas, labels, series);
    mount(canvas, Number(canvas.dataset.height) || 280, {
      type: 'line',
      data: {
        labels,
        datasets: series.map((s, i) => ({
          label: s.name, data: s.values, borderColor: s.color || PALETTE[i % PALETTE.length],
          backgroundColor: s.color || PALETTE[i % PALETTE.length], tension: 0.2, pointRadius: 0, pointHoverRadius: 4, borderWidth: 2.5
        }))
      },
      options: {
        interaction: { mode: 'index', intersect: false },
        scales: { x: { grid: { display: false }, ticks: { autoSkip: true, maxTicksLimit: 10, maxRotation: 0 } }, y: { beginAtZero: true, ticks: yTicks } },
        plugins: { legend: { position: 'top' }, tooltip: { callbacks: { label: moneyLabel } } }
      }
    });
  }

  function cjsGantt(canvas, items) {
    if (!items.length) return canvasGantt(canvas, items);
    mount(canvas, Math.max(140, items.length * 42 + 64), {
      type: 'bar',
      data: {
        labels: items.map((i) => `${i.label} — ${i.months === null || i.months === undefined ? 'Never' : i.closeLabel}`),
        datasets: [{ data: items.map((i) => i.months || 0), backgroundColor: items.map((_, n) => PALETTE[n % PALETTE.length]), borderRadius: 6 }]
      },
      options: {
        indexAxis: 'y',
        scales: {
          x: { beginAtZero: true, ticks: { maxTicksLimit: 8, callback: (v) => (v === 0 ? 'Now' : FT.Loans.monthLabel(v)) } },
          y: { grid: { display: false } }
        },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (c) => ` Closes: ${items[c.dataIndex].months == null ? 'Never' : items[c.dataIndex].closeLabel} (${c.parsed.x} months)` } }
        }
      }
    });
  }

  /* ------------------------------ Public dispatchers ------------------------------ */

  const pie = (c, i, o) => (useCJS() ? cjsPie(c, i, o) : canvasPie(c, i, o));
  const groupedBar = (c, l, s) => (useCJS() ? cjsGroupedBar(c, l, s) : canvasGroupedBar(c, l, s));
  const bars = (c, i) => (useCJS() ? cjsBars(c, i) : canvasBars(c, i));
  const line = (c, l, v, col) => (useCJS() ? cjsLine(c, l, v, col) : canvasLine(c, l, v, col));
  const multiLine = (c, l, s) => (useCJS() ? cjsMultiLine(c, l, s) : canvasMultiLine(c, l, s));
  const gantt = (c, i) => (useCJS() ? cjsGantt(c, i) : canvasGantt(c, i));

  /* ------------------------------ Named charts used by the app ------------------------------ */

  function debtBreakdown(canvas, loans) {
    pie(canvas, loans.map((l) => ({ label: l.name, value: l.balance })));
  }

  function assetAllocation(canvas, assets) {
    pie(canvas, assets.map((a) => ({ label: a.name, value: a.value })));
  }

  function netWorthGrowth(canvas, snapshots) {
    line(canvas, snapshots.map((s) => FT.NetWorth.monthName(s.date)), snapshots.map((s) => s.netWorth));
  }

  function cashFlow(canvas, b) {
    const t = themeColors();
    bars(canvas, [
      { label: 'Salary', value: b.salary, color: PALETTE[0] },
      { label: 'EMIs', value: b.emis, color: PALETTE[3] },
      { label: 'Expenses', value: b.manualExpenses, color: PALETTE[2] },
      { label: 'Savings', value: b.totalSavings, color: PALETTE[4] },
      { label: 'Surplus', value: b.surplus, color: b.surplus >= 0 ? t.pos || PALETTE[1] : t.neg || PALETTE[3] }
    ]);
  }

  function payoffTimeline(canvas, simLoans) {
    gantt(canvas, simLoans.map((l) => ({
      label: l.name, months: l.paidMonth === null ? null : l.paidMonth, closeLabel: l.label
    })).sort((a, b) => (a.months === null) - (b.months === null) || a.months - b.months));
  }

  FT.Charts = {
    PALETTE, short, pie, groupedBar, bars, line, multiLine, gantt,
    get engine() { return engine; }, setEngine, destroyAll,
    debtBreakdown, assetAllocation, netWorthGrowth, cashFlow, payoffTimeline
  };
})();
