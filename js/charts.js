(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const records = new Set();
  const byCanvas = new WeakMap();
  let engine = 'canvas';

  function themeColors() {
    const style = window.getComputedStyle ? window.getComputedStyle(document.documentElement) : null;
    const read = function (name, fallback) { return style && style.getPropertyValue(name).trim() || fallback; };
    const dark = document.documentElement.dataset.theme === 'dark';
    return {
      text: read('--text', '#1c2638'), muted: read('--muted', '#637089'), border: read('--border', '#dce3ed'),
      surface: read('--surface', '#ffffff'), accent: read('--accent', '#2859c5'),
      series: dark ? ['#8ab0ff','#ffac7d','#68d5a0','#dc9ee2','#f0d36b','#70dce7','#ff9292','#c0cada'] : ['#2859c5','#df713b','#26936a','#a144a8','#ccad25','#159baa','#d1485f','#727b8e']
    };
  }
  function niceScale(min, max, count) {
    count = count || 5;
    if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1; }
    if (min === max) { if (min === 0) max = 1; else { const delta = Math.abs(min) * .1 || 1; min -= delta; max += delta; } }
    const range = max - min, rough = range / Math.max(1, count), power = Math.pow(10, Math.floor(Math.log10(rough)));
    const fraction = rough / power, niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
    const step = niceFraction * power, niceMin = Math.floor(min / step) * step, niceMax = Math.ceil(max / step) * step;
    const ticks = [];
    for (let value = niceMin, i = 0; value <= niceMax + step * 1e-8 && i < 100; value += step, i++) ticks.push(Number(value.toPrecision(12)));
    return { min: niceMin, max: niceMax, step: step, ticks: ticks };
  }
  function shortNumber(value) {
    const n = Number(value) || 0, abs = Math.abs(n);
    if (abs >= 1e7) return (n / 1e7).toFixed(abs >= 1e8 ? 0 : 1).replace(/\.0$/, '') + 'Cr';
    if (abs >= 1e5) return (n / 1e5).toFixed(abs >= 1e6 ? 0 : 1).replace(/\.0$/, '') + 'L';
    if (abs >= 1e3) return (n / 1e3).toFixed(abs >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K';
    return String(Math.round(n * 100) / 100);
  }
  function valuesFrom(value) {
    if (Array.isArray(value)) return value.map(Number);
    if (value && Array.isArray(value.values)) return value.values.map(Number);
    return [];
  }
  function labelsFrom(labels, length) {
    if (Array.isArray(labels)) return labels.map(function (label) { return String(label); });
    return Array.from({ length: length }, function (_, index) { return String(index + 1); });
  }
  function normalizeSeries(series, labels, colors) {
    if (!Array.isArray(series)) return [];
    return series.map(function (item, index) {
      item = item || {};
      if (Array.isArray(item)) return { name: 'Series ' + (index + 1), values: item.map(Number), color: colors[index % colors.length] };
      return { name: String(item.name || 'Series ' + (index + 1)), values: valuesFrom(item), color: item.color || colors[index % colors.length] };
    });
  }
  function dispose(record) {
    if (record && record.cleanup) { try { record.cleanup(); } catch (_) {} record.cleanup = null; }
  }
  function makeCanvas(record) {
    const canvas = record.canvas;
    if (!canvas || typeof canvas.getContext !== 'function') return null;
    const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
    const width = Math.max(280, Math.round((rect && rect.width) || canvas.clientWidth || canvas.width || 640));
    const height = Math.max(140, Number(canvas.dataset.height) || Math.round((rect && rect.height) || 260));
    const ratio = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.style.width = '100%'; canvas.style.height = height + 'px';
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    if (!canvas.hasAttribute('role')) canvas.setAttribute('role', 'img');
    if (!canvas.hasAttribute('aria-label') || canvas.getAttribute('aria-label') === 'Chart. No data available.') canvas.setAttribute('aria-label', record.kind + ' chart');
    canvas.dataset.chartEmpty = 'false';
    delete canvas.dataset.chartMessage;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (ctx.setTransform) ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const colors = themeColors();
    ctx.font = '12px system-ui, sans-serif'; ctx.textBaseline = 'middle';
    return { ctx: ctx, width: width, height: height, colors: colors };
  }
  function emptyState(canvas, ctx, width, height) {
    canvas.dataset.chartEmpty = 'true';
    canvas.dataset.chartMessage = 'No data available';
    canvas.setAttribute('aria-label', 'Chart. No data available.');
    ctx.fillStyle = themeColors().muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('No data available', width / 2, height / 2);
  }
  function plotBounds(width, height, legendHeight) {
    return { left: 54, right: width - 16, top: 18, bottom: height - 32 - (legendHeight || 0) };
  }
  function grid(ctx, bounds, scale, colors) {
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.font = '11px system-ui, sans-serif';
    scale.ticks.forEach(function (tick) {
      const y = bounds.bottom - (tick - scale.min) / (scale.max - scale.min) * (bounds.bottom - bounds.top);
      ctx.strokeStyle = colors.border; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(bounds.left, y); ctx.lineTo(bounds.right, y); ctx.stroke();
      ctx.fillStyle = colors.muted; ctx.fillText(shortNumber(tick), bounds.left - 7, y);
    });
  }
  function xLabels(ctx, labels, bounds, colors) {
    const step = Math.max(1, Math.ceil(labels.length / 8)); ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = colors.muted; ctx.font = '11px system-ui, sans-serif';
    labels.forEach(function (label, index) { if (index % step === 0 || index === labels.length - 1) ctx.fillText(label, bounds.left + (index + .5) * (bounds.right - bounds.left) / labels.length, bounds.bottom + 8, Math.max(30, (bounds.right - bounds.left) / Math.max(1, labels.length))); });
  }
  function drawLegend(ctx, items, width, y, colors) {
    const gap = 18, rows = Math.ceil(items.length / Math.max(1, Math.floor(width / 125)));
    items.forEach(function (item, index) {
      const columns = Math.max(1, Math.floor(width / 125)), col = index % columns, row = Math.floor(index / columns), x = 14 + col * (width - 28) / columns;
      const yy = y + row * gap; ctx.fillStyle = item.color; ctx.fillRect(x, yy - 5, 9, 9); ctx.fillStyle = colors.text; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '11px system-ui, sans-serif'; ctx.fillText(item.name, x + 14, yy, Math.max(30, (width - 28) / columns - 18));
    });
    return rows * gap;
  }
  function drawPie(record) {
    const setup = makeCanvas(record); if (!setup) return;
    const values = valuesFrom(record.args[1]), labels = labelsFrom(record.args[0], values.length), options = record.args[2] || {}, ctx = setup.ctx;
    const positive = values.map(function (v) { return Number.isFinite(v) && v > 0 ? v : 0; }), total = positive.reduce(function (sum, value) { return sum + value; }, 0);
    if (!positive.length || !total) { emptyState(record.canvas, ctx, setup.width, setup.height); return; }
    const palette = setup.colors.series, colors = positive.map(function (_, i) { return options.colors && options.colors[i] || palette[i % palette.length]; });
    const legendRows = Math.ceil(labels.length / Math.max(1, Math.floor(setup.width / 125))), legendY = setup.height - legendRows * 18 - 7;
    const radius = Math.max(30, Math.min((setup.width - 30) / 2, (legendY - 24) / 2)), cx = setup.width / 2, cy = Math.max(radius + 10, (legendY - radius) / 2 + 4);
    let angle = -Math.PI / 2;
    positive.forEach(function (value, i) { const end = angle + value / total * Math.PI * 2; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, radius, angle, end); ctx.closePath(); ctx.fillStyle = colors[i]; ctx.fill(); angle = end; });
    drawLegend(ctx, labels.map(function (name, i) { return { name: name, color: colors[i] }; }), setup.width, legendY, setup.colors);
  }
  function drawCartesian(record) {
    const setup = makeCanvas(record); if (!setup) return;
    const ctx = setup.ctx, args = record.args, labels = labelsFrom(args[0], valuesFrom(args[1]).length), options = args[3] || {};
    let series;
    if (record.kind === 'groupedBar') series = normalizeSeries(args[1], labels, setup.colors.series);
    else if (record.kind === 'multiLine') series = normalizeSeries(args[1], labels, setup.colors.series);
    else series = [{ name: options.name || '', values: valuesFrom(args[1]), color: options.color || setup.colors.accent }];
    series = series.filter(function (item) { return item.values.some(Number.isFinite); });
    if (!labels.length || !series.length || !series.some(function (item) { return item.values.some(Number.isFinite); })) { emptyState(record.canvas, ctx, setup.width, setup.height); return; }
    const all = series.reduce(function (out, item) { return out.concat(item.values.filter(Number.isFinite)); }, []), min = Math.min(0, Math.min.apply(Math, all)), max = Math.max(0, Math.max.apply(Math, all));
    const scale = niceScale(options.min == null ? min : options.min, options.max == null ? max : options.max, 5), bounds = plotBounds(setup.width, setup.height, series.length > 1 ? 22 : 0);
    grid(ctx, bounds, scale, setup.colors); xLabels(ctx, labels, bounds, setup.colors);
    const y = function (value) { return bounds.bottom - (value - scale.min) / (scale.max - scale.min) * (bounds.bottom - bounds.top); };
    if (record.kind === 'bars' || record.kind === 'groupedBar') {
      const slots = labels.length, groupWidth = (bounds.right - bounds.left) / slots, groupCount = record.kind === 'groupedBar' ? series.length : 1;
      series.forEach(function (item, seriesIndex) { item.values.forEach(function (value, index) {
        if (!Number.isFinite(value)) return;
        const barWidth = Math.max(1, groupWidth * .68 / groupCount), x = bounds.left + index * groupWidth + (groupWidth - barWidth * groupCount) / 2 + seriesIndex * barWidth, zero = y(0), top = y(value);
        ctx.fillStyle = item.color; ctx.fillRect(x, Math.min(top, zero), barWidth * .88, Math.max(1, Math.abs(zero - top)));
      }); });
    } else {
      series.forEach(function (item) { ctx.strokeStyle = item.color; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.beginPath(); let started = false;
        item.values.forEach(function (value, index) { if (!Number.isFinite(value)) { started = false; return; } const x = bounds.left + (index + .5) * (bounds.right - bounds.left) / labels.length, yy = y(value); if (!started) { ctx.moveTo(x, yy); started = true; } else ctx.lineTo(x, yy); }); ctx.stroke();
        item.values.forEach(function (value, index) { if (!Number.isFinite(value)) return; const x = bounds.left + (index + .5) * (bounds.right - bounds.left) / labels.length; ctx.beginPath(); ctx.arc(x, y(value), 3, 0, Math.PI * 2); ctx.fillStyle = item.color; ctx.fill(); });
      });
    }
    if (series.length > 1) drawLegend(ctx, series, setup.width, setup.height - 10, setup.colors);
  }
  function drawGantt(record) {
    const setup = makeCanvas(record); if (!setup) return;
    const tasks = Array.isArray(record.args[0]) ? record.args[0] : [], options = record.args[1] || {}, ctx = setup.ctx;
    const values = tasks.map(function (task) { const start = Number(task.start) || 0, end = Number(task.end != null ? task.end : task.duration) || 0; return { name: String(task.name || task.label || 'Task'), start: start, end: Math.max(start, end), color: task.color || setup.colors.series[0] }; });
    if (!values.length || !values.some(function (task) { return task.end > task.start; })) { emptyState(record.canvas, ctx, setup.width, setup.height); return; }
    const min = options.min == null ? Math.min.apply(Math, values.map(function (t) { return t.start; })) : options.min, max = options.max == null ? Math.max.apply(Math, values.map(function (t) { return t.end; })) : options.max;
    const scale = niceScale(min, max, 5), left = Math.min(100, Math.max(58, setup.width * .25)), right = setup.width - 18, top = 18, rowHeight = Math.max(24, (setup.height - 42) / values.length), width = right - left;
    scale.ticks.forEach(function (tick) { const x = left + (tick - scale.min) / (scale.max - scale.min) * width; ctx.strokeStyle = setup.colors.border; ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + rowHeight * values.length); ctx.stroke(); ctx.fillStyle = setup.colors.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(shortNumber(tick), x, top + rowHeight * values.length + 5); });
    values.forEach(function (task, index) { const y = top + index * rowHeight + rowHeight * .22, barHeight = rowHeight * .55, x = left + (task.start - scale.min) / (scale.max - scale.min) * width, w = Math.max(2, (task.end - task.start) / (scale.max - scale.min) * width); ctx.fillStyle = setup.colors.text; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(task.name, left - 8, y + barHeight / 2, left - 14); ctx.fillStyle = task.color; ctx.fillRect(x, y, w, barHeight); });
  }
  function chartJsConfig(record) {
    const args = record.args, labels = record.kind === 'gantt' ? args[0].map(function (task) { return task.name || task.label || 'Task'; }) : labelsFrom(args[0], 0), colors = themeColors();
    let type = 'bar', datasets = [], chartLabels = labels, indexAxis;
    if (record.kind === 'pie') { type = 'pie'; datasets = [{ data: valuesFrom(args[1]), backgroundColor: (args[2] && args[2].colors) || colors.series }]; chartLabels = labelsFrom(args[0], datasets[0].data.length); }
    else if (record.kind === 'gantt') { indexAxis = 'y'; datasets = [{ label: 'Payoff timeline', data: args[0].map(function (task) { return [Number(task.start) || 0, Number(task.end != null ? task.end : task.duration) || 0]; }), backgroundColor: args[0].map(function (task) { return task.color || colors.accent; }) }]; }
    else if (record.kind === 'groupedBar' || record.kind === 'multiLine') { type = record.kind === 'multiLine' ? 'line' : 'bar'; datasets = normalizeSeries(args[1], chartLabels, colors.series).map(function (item) { return { label: item.name, data: item.values, backgroundColor: item.color, borderColor: item.color, tension: .25 }; }); }
    else { type = record.kind === 'line' ? 'line' : 'bar'; datasets = [{ label: args[3] && args[3].name || 'Series 1', data: valuesFrom(args[1]), backgroundColor: args[3] && args[3].color || colors.accent, borderColor: args[3] && args[3].color || colors.accent, tension: .25 }]; }
    return { type: type, data: { labels: chartLabels, datasets: datasets }, options: { responsive: true, maintainAspectRatio: false, indexAxis: indexAxis, plugins: { legend: { display: record.kind === 'pie' || datasets.length > 1 }, tooltip: { enabled: true } }, scales: type === 'pie' ? {} : { x: { ticks: { color: colors.muted }, grid: { color: colors.border } }, y: { ticks: { color: colors.muted, callback: shortNumber }, grid: { color: colors.border } } } } };
  }
  function hasData(record) {
    if (record.kind === 'pie') return valuesFrom(record.args[1]).some(function (value) { return Number.isFinite(value) && value > 0; });
    if (record.kind === 'gantt') return Array.isArray(record.args[0]) && record.args[0].some(function (task) { const start = Number(task.start) || 0, end = Number(task.end != null ? task.end : task.duration) || 0; return end > start; });
    const series = record.kind === 'groupedBar' || record.kind === 'multiLine' ? normalizeSeries(record.args[1], record.args[0], themeColors().series) : [{ values: valuesFrom(record.args[1]) }];
    return Array.isArray(record.args[0]) && record.args[0].length > 0 && series.some(function (item) { return item.values.some(Number.isFinite); });
  }
  function drawEmptyRecord(record) {
    const setup = makeCanvas(record); if (setup) emptyState(record.canvas, setup.ctx, setup.width, setup.height);
  }
  function renderRecord(record) {
    dispose(record);
    const canvas = record.canvas;
    if (!canvas) return;
    byCanvas.set(canvas, record);
    if (engine === 'chartjs' && window.Chart) {
      if (!hasData(record)) { drawEmptyRecord(record); return; }
      if (!canvas.hasAttribute('role')) canvas.setAttribute('role', 'img');
      canvas.style.width = '100%'; canvas.style.height = (Number(canvas.dataset.height) || 260) + 'px';
      const chart = new window.Chart(canvas.getContext('2d'), chartJsConfig(record)); record.cleanup = function () { chart.destroy(); };
      canvas.dataset.chartEmpty = record.kind === 'pie' ? String(!valuesFrom(record.args[1]).some(function (v) { return v > 0; })) : 'false';
      if (canvas.dataset.chartEmpty === 'true') canvas.setAttribute('aria-label', 'Chart. No data available.');
      return;
    }
    if (record.kind === 'pie') drawPie(record);
    else if (record.kind === 'gantt') drawGantt(record);
    else drawCartesian(record);
  }
  function draw(kind, canvas, args) {
    if (!canvas) return null;
    const old = byCanvas.get(canvas); if (old) { dispose(old); records.delete(old); }
    const record = { kind: kind, canvas: canvas, args: args, cleanup: null };
    record.redraw = function () { if (records.has(record)) renderRecord(record); };
    records.add(record); renderRecord(record); return record;
  }
  function seriesFrom(data) { return data && Array.isArray(data.datasets) ? data.datasets : data; }
  function chartInput(labels, values) {
    if (values != null) return { labels: labels, values: values };
    if (Array.isArray(labels) && labels.length && typeof labels[0] === 'object') return {
      labels: labels.map(function (item) { return item.label || item.name || ''; }),
      values: labels.map(function (item) { return Number(item.value != null ? item.value : item.amount); })
    };
    if (labels && typeof labels === 'object') return { labels: labels.labels || labels.categories || [], values: labels.values || labels.data || [] };
    return { labels: labels || [], values: [] };
  }
  function wrappedChart(canvas, labels, values, options, type) {
    if (values && !Array.isArray(values) && typeof values === 'object' && options === undefined) { options = values; values = null; }
    const input = chartInput(labels, values);
    return type === 'pie' ? api.pie(canvas, input.labels, input.values, options) : api.line(canvas, input.labels, input.values, options);
  }
  const api = {
    niceScale: niceScale,
    shortNumber: shortNumber,
    pie: function (canvas, labels, values, options) { return draw('pie', canvas, [labels, values, options || {}]); },
    groupedBar: function (canvas, labels, series, options) { return draw('groupedBar', canvas, [labels, seriesFrom(series), null, options || {}]); },
    bars: function (canvas, labels, values, options) { return draw('bars', canvas, [labels, values, null, options || {}]); },
    line: function (canvas, labels, values, options) { return draw('line', canvas, [labels, values, null, options || {}]); },
    multiLine: function (canvas, labels, series, options) { return draw('multiLine', canvas, [labels, seriesFrom(series), null, options || {}]); },
    gantt: function (canvas, tasks, options) { return draw('gantt', canvas, [tasks, options || {}]); },
    debtBreakdown: function (canvas, labels, values, options) { return wrappedChart(canvas, labels, values, options, 'pie'); },
    assetAllocation: function (canvas, labels, values, options) { return wrappedChart(canvas, labels, values, options, 'pie'); },
    netWorthGrowth: function (canvas, labels, values, options) { return wrappedChart(canvas, labels, values, options, 'line'); },
    cashFlow: function (canvas, labels, series, options) { return Array.isArray(series) && series.length && typeof series[0] === 'object' ? api.groupedBar(canvas, labels, series, options) : api.bars(canvas, labels, series, options); },
    payoffTimeline: function (canvas, tasks, options) { return api.gantt(canvas, tasks, options); },
    setEngine: function (value) {
      if (value !== 'canvas' && value !== 'chartjs') throw new Error('Chart engine must be canvas or chartjs');
      if (value === 'chartjs' && !window.Chart) throw new Error('Chart.js is not loaded');
      engine = value; records.forEach(function (record) { renderRecord(record); }); return engine;
    },
    getEngine: function () { return engine; },
    destroyAll: function () { Array.from(records).forEach(function (record) { dispose(record); byCanvas.delete(record.canvas); }); records.clear(); }
  };
  FT.Charts = api;
  window.addEventListener('resize', function () { records.forEach(function (record) { record.redraw(); }); });
}());
