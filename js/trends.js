(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  function monthNumber(date) { const m = /^(\d{4})-(\d{2})/.exec(String(date || '')); return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : NaN; }
  function historicalPace(snapshots) {
    const list = (snapshots || []).filter(function (item) { return item && Number.isFinite(Number(item.debt)) && Number.isFinite(monthNumber(item.date)); }).slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    if (list.length < 2) return null;
    const months = monthNumber(list[list.length - 1].date) - monthNumber(list[0].date);
    if (months <= 0) return null;
    const first = Number(list[0].debt), last = Number(list[list.length - 1].debt), perMonth = (first - last) / months;
    return { perMonth: perMonth, monthsLeft: perMonth > 0 ? Math.ceil(Math.max(0, last) / perMonth) : null, months: months };
  }
  function compute(state, extra) {
    state = state || {};
    const loans = state.loans || [], debtNow = (loans.concat(state.cards || [])).reduce(function (sum, item) { return sum + Math.max(0, Number(item.balance == null ? item.outstanding : item.balance) || 0); }, 0);
    let surplus = 0;
    try { surplus = Number(FT.Budget.summary(state).surplus) || 0; } catch (_) {}
    const defaultExtra = Math.max(0, Math.floor((surplus / 2) / 500) * 500), chosenExtra = extra == null ? defaultExtra : Math.max(0, Number(extra) || 0);
    const base = FT.Simulator.run(loans, { rollover: false, extra: 0, strategy: 'avalanche' });
    const planned = FT.Simulator.run(loans, { rollover: true, extra: chosenExtra, strategy: 'avalanche' });
    const pace = historicalPace(state.snapshots || []), first = (state.snapshots || []).slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); })[0];
    let netWorth = null;
    try { netWorth = FT.NetWorth.compute(state).netWorth; } catch (_) {}
    return {
      base: base, planned: planned, plan: planned, extra: chosenExtra, defaultExtra: defaultExtra,
      debtNow: debtNow, debtChange: first ? debtNow - Number(first.debt || 0) : null,
      netWorth: netWorth, netWorthChange: first && netWorth != null ? netWorth - Number(first.netWorth || 0) : null,
      historicalPace: pace, paceMonthsLeft: pace && pace.perMonth > 0 ? Math.ceil(debtNow / pace.perMonth) : null,
      debtFreeOnEmis: base.cleared ? FT.Loans.monthLabel(base.months) : null,
      debtFreeWithExtra: planned.cleared ? FT.Loans.monthLabel(planned.months) : null
    };
  }
  function projectedChart(base, planned, maxPoints) {
    const limit = Math.max(2, Math.floor(maxPoints || 60)), a = base.series || [0], b = planned.series || [0], length = Math.max(a.length, b.length), count = Math.min(limit, length), indices = [];
    for (let i = 0; i < count; i++) indices.push(count === 1 ? 0 : Math.round(i * (length - 1) / (count - 1)));
    return { labels: indices.map(function (index) { return index ? String(index) : 'Now'; }), base: indices.map(function (index) { return a[Math.min(index, a.length - 1)] || 0; }), planned: indices.map(function (index) { return b[Math.min(index, b.length - 1)] || 0; }) };
  }
  function monthAt(months) {
    if (months == null) return 'Not projected';
    const date = new Date(); date.setDate(1); date.setMonth(date.getMonth() + Math.max(0, months));
    return date.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  }
  function render(root) {
    const state = FT.Storage.state, initial = compute(state);
    root.innerHTML = '<section class="panel"><h1>Trends</h1><p>Compare your debt history with payoff projections based on current loan EMIs.</p>' +
      '<div class="card-grid"><article class="card">Debt now <strong id="trend-debt"></strong><small id="trend-debt-change"></small></article><article class="card">Net-worth change <strong id="trend-net-change"></strong></article><article class="card">Debt-free on EMIs only <strong id="trend-base-date"></strong></article><article class="card">Debt-free with extra <strong id="trend-plan-date"></strong></article><article class="card">At your past pace <strong id="trend-pace-date"></strong></article></div>' +
      '<label>Extra monthly payment <input id="trend-extra" type="number" min="0" step="500" value="' + initial.extra + '"></label>' +
      '<h2>History: assets, debt and net worth</h2><canvas id="trend-history-chart" data-height="280" aria-label="Historical assets, liabilities and net worth"></canvas>' +
      '<h2>Projected debt</h2><canvas id="trend-debt-chart" data-height="280" aria-label="Projected loan debt with EMIs and chosen extra payment"></canvas></section>';
    const history = (state.snapshots || []).slice().sort(function (a, b) { return a.date.localeCompare(b.date); });
    FT.Charts.multiLine(root.querySelector('#trend-history-chart'), history.map(function (item) { return FT.NetWorth.monthName(item.date); }), [
      { name: 'Assets', values: history.map(function (item) { return item.assets; }) },
      { name: 'Debt', values: history.map(function (item) { return item.debt; }) },
      { name: 'Net worth', values: history.map(function (item) { return item.netWorth; }) }
    ]);
    const extraInput = root.querySelector('#trend-extra');
    function draw() {
      const data = compute(state, extraInput.value);
      root.querySelector('#trend-debt').textContent = FT.ui.fmt(data.debtNow);
      root.querySelector('#trend-debt-change').textContent = data.debtChange == null ? 'No earlier snapshot' : 'Change since first snapshot: ' + FT.ui.fmt(data.debtChange);
      root.querySelector('#trend-net-change').textContent = data.netWorthChange == null ? 'No earlier snapshot' : FT.ui.fmt(data.netWorthChange);
      root.querySelector('#trend-base-date').textContent = data.debtFreeOnEmis || 'Not projected';
      root.querySelector('#trend-plan-date').textContent = data.debtFreeWithExtra || 'Not projected';
      root.querySelector('#trend-pace-date').textContent = data.paceMonthsLeft == null ? 'No falling debt pace yet' : monthAt(data.paceMonthsLeft);
      const chart = projectedChart(data.base, data.planned, 60);
      FT.Charts.multiLine(root.querySelector('#trend-debt-chart'), chart.labels, [
        { name: 'EMIs only', values: chart.base }, { name: 'With extra', values: chart.planned }
      ]);
    }
    extraInput.addEventListener('input', draw); draw();
  }
  FT.Trends = { historicalPace: historicalPace, compute: compute, projectedChart: projectedChart, render: render };
  FT.App.register({ id: 'trends', label: 'Trends', render: render });
}());
