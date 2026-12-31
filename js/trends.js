/*
 * trends.js — net worth and debt trends from the monthly snapshots, plus
 * projected debt-free dates (on current EMIs, with extra payments, and at your
 * historical pace).
 */
(function() {
'use strict';
const FT = (window.FT = window.FT || {});

let extra = null;  // extra monthly payment for the projection; null = half the
                   // monthly surplus

const monthsBetween = (a, b) =>
    (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 +
    (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));

/**
 * Pace of debt reduction from the snapshots: { perMonth, monthsLeft } (null
 * when there is no downward trend).
 */
function historicalPace(snaps) {
  if (snaps.length < 2) return null;
  const first = snaps[0], last = snaps[snaps.length - 1];
  const months = monthsBetween(first.date, last.date);
  if (months <= 0) return null;
  const perMonth = (first.debt - last.debt) / months;
  if (!(perMonth > 0) || !(last.debt > 0))
    return {perMonth, monthsLeft: last.debt > 0 ? null : 0, months};
  return {perMonth, monthsLeft: Math.ceil(last.debt / perMonth), months};
}

/** Everything the view needs. */
function compute(state, extraCash) {
  const snaps = state.snapshots;
  const surplus = FT.Budget.summary(state).surplus;
  const extraUsed = extraCash === null ?
      Math.max(0, Math.floor((Math.max(0, surplus) * 0.5) / 500) * 500) :
      extraCash;
  const loans = state.loans;
  const base = FT.Simulator.run(loans, {rollover: false});
  const plan = FT.Simulator.run(loans, {rollover: true, extra: extraUsed});
  const pace = historicalPace(snaps);
  const first = snaps[0], last = snaps[snaps.length - 1];
  return {
    snaps,
    surplus,
    extraUsed,
    base,
    plan,
    pace,
    debtChange: first && last ? last.debt - first.debt : null,
    netWorthChange: first && last ? last.netWorth - first.netWorth : null,
    spanMonths: first && last ? monthsBetween(first.date, last.date) : 0
  };
}

const label = (months, cleared) =>
    (cleared ? FT.Loans.monthLabel(months) : 'Never');

function render(root) {
  const {fmt, esc} = FT.ui;
  const st = FT.Storage.state;
  const c = compute(st, extra);
  const L = FT.Loans;
  const hasHist = c.snaps.length >= 2;
  const hasDebt = st.loans.some((l) => l.balance > 0.5);

  // Projection series, thinned so long horizons stay readable
  const horizon = Math.min(
      600,
      Math.max(
          c.plan.cleared ? c.plan.months : 0,
          c.base.cleared ? c.base.months : 0, 12));
  const stride = Math.max(1, Math.ceil(horizon / 60));
  const idx = [];
  for (let i = 0; i <= horizon; i += stride) idx.push(i);
  if (idx[idx.length - 1] !== horizon) idx.push(horizon);
  const at = (arr, i) => (i < arr.length ? arr[i] : arr[arr.length - 1] || 0);

  root.innerHTML = `
      <div class="view-head"><h2>Trends</h2></div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Debt now</div><div class="value neg">${
      fmt(c.snaps.length ? c.snaps[c.snaps.length - 1].debt : 0)}</div>
          <div class="muted small">${
      c.debtChange === null || !hasHist ?
          'needs two monthly snapshots' :
          `${
              c.debtChange <= 0 ? '▼ ' + fmt(-c.debtChange) + ' lower' :
                                  '▲ ' + fmt(c.debtChange) + ' higher'} than ${
              esc(FT.NetWorth.monthName(c.snaps[0].date))}`}</div></div>
        <div class="card"><div class="label">Net worth change</div><div class="value ${
      c.netWorthChange >= 0 ? 'pos' : 'neg'}">${
      c.netWorthChange === null || !hasHist ?
          '—' :
          (c.netWorthChange >= 0 ? '+' : '') + fmt(c.netWorthChange)}</div>
          <div class="muted small">${
      hasHist ? `over ${c.spanMonths} month${c.spanMonths === 1 ? '' : 's'}` :
                ''}</div></div>
        <div class="card"><div class="label">Debt-free · EMIs only</div><div class="value">${
      hasDebt ? esc(label(c.base.months, c.base.cleared)) :
                '🎉 Done'}</div><div class="muted small">${
      hasDebt && c.base.cleared ? c.base.months + ' months' : ''}</div></div>
        <div class="card"><div class="label">Debt-free · with ${
      fmt(c.extraUsed)}/mo extra</div><div class="value pos">${
      hasDebt ? esc(label(c.plan.months, c.plan.cleared)) : '🎉 Done'}</div>
          <div class="muted small">${
      hasDebt && c.plan.cleared && c.base.cleared ?
          c.base.months - c.plan.months + ' months sooner' :
          ''}</div></div>
        <div class="card"><div class="label">Debt-free · at your past pace</div><div class="value">${
  !c.pace                        ? '—' :
      c.pace.monthsLeft === null ? 'Not falling' :
      c.pace.monthsLeft === 0    ? '🎉 Done' :
                                   esc(L.monthLabel(c.pace.monthsLeft))}</div>
          <div class="muted small">${
      c.pace &&
      c.pace.perMonth >
      0 ? `debt fell ${fmt(c.pace.perMonth)}/month on average` :
          c.pace ? 'debt has not been falling' : ''}</div></div>
      </div>
      <div class="panel"><h3>History — assets, debt and net worth</h3>
        ${
      hasHist ?
      '<div class="chart-box"><canvas id="c-tr-hist" data-height="280"></canvas></div>' :
      '<p class="empty">History builds up automatically, one point per month. Add past months on the Net Worth tab to see a trend sooner.</p>'}</div>
      ${
      hasDebt ?
      `<div class="panel"><h3>Projected debt</h3>
        <div class="form-inline"><label class="field"><span>Extra payment every month (₹)</span>
          <input type="number" id="tr-extra" min="0" step="500" value="${
          c.extraUsed}"></label></div>
        <p class="muted small">Default is half your monthly surplus (${
          fmt(Math.max(
              0,
              c.surplus))}). The extra cash goes to the highest-rate loan first; freed-up EMIs roll forward.
          Open the Payoff Simulator for a one-time lump sum or the snowball method.</p>
        <div class="chart-box"><canvas id="c-tr-proj" data-height="280"></canvas></div></div>` :
      ''}`;

  if (hasHist) {
    FT.Charts.multiLine(
        root.querySelector('#c-tr-hist'),
        c.snaps.map((s) => FT.NetWorth.monthName(s.date)), [
          {
            name: 'Assets',
            values: c.snaps.map((s) => s.assets),
            color: '#22c55e'
          },
          {name: 'Debt', values: c.snaps.map((s) => s.debt), color: '#ef4444'},
          {
            name: 'Net worth',
            values: c.snaps.map((s) => s.netWorth),
            color: '#4f7cff'
          }
        ]);
  }
  if (hasDebt) {
    FT.Charts.multiLine(
        root.querySelector('#c-tr-proj'),
        idx.map((i) => (i === 0 ? 'Now' : L.monthLabel(i))), [
          {
            name: 'EMIs only',
            values: idx.map((i) => at(c.base.series, i)),
            color: '#64748b'
          },
          {
            name: 'With extra',
            values: idx.map((i) => at(c.plan.series, i)),
            color: '#22c55e'
          }
        ]);
  }
  root.onclick = null;
  root.onchange = (e) => {
    if (e.target.id !== 'tr-extra') return;
    const v = Number(e.target.value);
    extra = Number.isFinite(v) && v >= 0 ? v : 0;
    FT.App.render();
  };
}

FT.Trends = {
  historicalPace,
  compute,
  render
};
})();
