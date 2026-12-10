(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const DEFAULTS = { age: 30, retireAge: 60, lifeExpectancy: 85, expenses: 0, inflation: 6, preReturn: 10, postReturn: 7, useInvestments: false, corpus: 0, sip: 0, step: 0 };

  function assumptions(state) { return Object.assign({}, DEFAULTS, state && state.retirement || {}); }
  function budgetExpenses(state) {
    try { return Math.max(0, Number(FT.Budget.summary(state).planned) || 0); }
    catch (_) { return Math.max(0, (state.budget || []).filter(function (item) { return item.type === 'expense'; }).reduce(function (sum, item) { return sum + (Number(item.amount) || 0); }, 0)); }
  }
  function currentValue(state, settings) {
    if (!settings.useInvestments) return Math.max(0, Number(settings.corpus) || 0);
    try { return Math.max(0, Number(FT.Investments.portfolio(state).current) || 0); }
    catch (_) { return (state.investments || []).reduce(function (sum, item) { return sum + (Number(item.value) || 0); }, 0); }
  }
  function currentSip(state, settings) {
    if (Number(settings.sip) > 0) return Number(settings.sip);
    try { return Math.max(0, Number(FT.Investments.monthlySip(state)) || 0); }
    catch (_) { return (state.investments || []).reduce(function (sum, item) { return sum + (Number(item.sip) || 0); }, 0); }
  }
  function corpusNeeded(monthlyAtRetirement, inflation, postReturn, years) {
    const annualExpense = Math.max(0, monthlyAtRetirement) * 12;
    const inf = Math.max(-.99, inflation / 100), rate = Math.max(-.99, postReturn / 100);
    let total = 0;
    for (let year = 1; year <= years; year++) total += annualExpense * Math.pow((1 + inf) / (1 + rate), year);
    return Number.isFinite(total) ? total : Number.MAX_VALUE;
  }
  function projectCorpus(existing, sip, annualReturn, stepUp, years) {
    const months = Math.max(0, Math.round(years * 12));
    if (!months) return Math.max(0, existing);
    const rate = Math.pow(1 + Math.max(-.99, annualReturn / 100), 1 / 12) - 1;
    let balance = Math.max(0, existing), contribution = Math.max(0, sip);
    for (let month = 1; month <= months; month++) {
      balance += contribution;
      balance *= 1 + rate;
      if (month % 12 === 0) contribution *= 1 + Math.max(0, stepUp / 100);
    }
    return Number.isFinite(balance) ? balance : Number.MAX_VALUE;
  }
  function calc(state, override) {
    state = state || {};
    const settings = Object.assign(assumptions(state), override || {});
    const age = Math.max(18, Number(settings.age) || 30), retire = Math.max(age, Number(settings.retireAge) || age);
    const life = Math.max(retire, Number(settings.lifeExpectancy) || retire), yearsToRetire = retire - age, yearsRetired = life - retire;
    const monthlyToday = Number(settings.expenses) > 0 ? Number(settings.expenses) : budgetExpenses(state);
    const inflation = Math.max(0, Number(settings.inflation) || 0), preReturn = Math.max(0, Number(settings.preReturn) || 0), postReturn = Math.max(0, Number(settings.postReturn) || 0);
    const expensesAtRetirement = monthlyToday * Math.pow(1 + inflation / 100, yearsToRetire);
    const needed = corpusNeeded(expensesAtRetirement, inflation, postReturn, yearsRetired);
    const existing = currentValue(state, settings), sip = currentSip(state, settings), step = Math.max(0, Number(settings.step) || 0);
    const projected = projectCorpus(existing, sip, preReturn, step, yearsToRetire), gap = Math.max(0, needed - projected);
    const coverage = needed > 0 ? projected / needed * 100 : 100;
    let requiredSip = null;
    if (gap <= 0) requiredSip = 0;
    else if (yearsToRetire > 0) {
      let low = 0, high = Math.max(1, gap);
      while (projectCorpus(existing, high, preReturn, step, yearsToRetire) < needed && high < Number.MAX_SAFE_INTEGER / 2) high *= 2;
      if (projectCorpus(existing, high, preReturn, step, yearsToRetire) >= needed) {
        for (let i = 0; i < 90; i++) { const mid = (low + high) / 2; if (projectCorpus(existing, mid, preReturn, step, yearsToRetire) >= needed) high = mid; else low = mid; }
        requiredSip = high;
      }
    }
    return { expensesAtRetirement: expensesAtRetirement, corpusNeeded: needed, projectedCorpus: projected, gap: gap, coverage: coverage, onTrack: projected >= needed, requiredSip: requiredSip, age: age, retire: retire, lifeExpectancy: life, yearsToRetire: yearsToRetire, yearsRetired: yearsRetired, monthlyExpenses: monthlyToday, existingCorpus: existing, monthlySip: sip, inflation: inflation, preReturn: preReturn, postReturn: postReturn, step: step };
  }
  function whatIfAges(result) {
    const ages = [50, 55, 58, 60, 62, 65, 70, result.retire];
    return Array.from(new Set(ages)).filter(function (age) { return age >= result.age && age <= result.lifeExpectancy; }).sort(function (a, b) { return a - b; });
  }
  function savingSeries(result) {
    const points = [{ year: 0, value: result.existingCorpus }];
    for (let year = 1; year <= result.yearsToRetire; year++) points.push({ year: year, value: projectCorpus(result.existingCorpus, result.monthlySip, result.preReturn, result.step, year) });
    return points;
  }
  function drawdownSeries(result) {
    let balance = result.projectedCorpus;
    const points = [{ age: result.retire, value: balance }];
    for (let year = 1; year <= result.yearsRetired; year++) {
      balance = Math.max(0, balance * (1 + result.postReturn / 100) - result.expensesAtRetirement * 12 * Math.pow(1 + result.inflation / 100, year - 1));
      points.push({ age: result.retire + year, value: balance });
    }
    return points;
  }
  function render(root) {
    const state = FT.Storage.state, r = calc(state), settings = assumptions(state);
    const scenarios = whatIfAges(r).map(function (age) {
      const result = calc(state, { retireAge: age });
      return '<tr><td>' + age + '</td><td>' + FT.ui.fmt(result.corpusNeeded) + '</td><td>' + FT.ui.fmt(result.projectedCorpus) + '</td><td>' + FT.ui.fmt(result.projectedCorpus - result.corpusNeeded) + '</td><td>' + (result.onTrack ? 'On track' : 'Shortfall') + '</td></tr>';
    }).join('');
    const saving = savingSeries(r), drawdown = drawdownSeries(r);
    root.innerHTML = '<section class="panel"><h1>Retirement Planner</h1><p>Estimate the corpus needed for retirement, compare it with projected savings, and explore other retirement ages.</p>' +
      '<button type="button" class="button secondary" id="retirement-edit">Edit assumptions</button>' +
      '<div class="card-grid"><article class="card">Monthly expenses at retirement <strong>' + FT.ui.fmt(r.expensesAtRetirement) + '</strong></article><article class="card">Corpus needed <strong>' + FT.ui.fmt(r.corpusNeeded) + '</strong></article><article class="card">Projected corpus <strong>' + FT.ui.fmt(r.projectedCorpus) + '</strong></article><article class="card">Gap <strong>' + FT.ui.fmt(r.gap) + '</strong></article><article class="card">Coverage <strong>' + FT.ui.pct(r.coverage, 1) + '</strong></article><article class="card">Required monthly SIP <strong>' + (r.requiredSip == null ? 'Not reachable with the current timeline' : FT.ui.fmt(r.requiredSip)) + '</strong></article></div>' +
      '<p class="notice" role="status">' + (r.onTrack ? 'On track for the selected assumptions.' : 'Projected savings fall short of the estimated retirement corpus.') + '</p>' +
      '<h2>Saving phase</h2><canvas id="retirement-saving-chart" data-height="280" aria-label="Projected corpus growth until retirement"></canvas>' +
      '<h2>Corpus during retirement</h2><canvas id="retirement-drawdown-chart" data-height="280" aria-label="Projected corpus drawdown through life expectancy"></canvas>' +
      '<h2>What if I retire at a different age?</h2><div class="table-scroll"><table><thead><tr><th>Option age</th><th>Needed</th><th>Projected</th><th>Difference</th><th>Result</th></tr></thead><tbody>' + scenarios + '</tbody></table></div></section>';
    FT.Charts.multiLine(root.querySelector('#retirement-saving-chart'), saving.map(function (point) { return String(r.age + point.year); }), [{ name: 'Projected corpus', values: saving.map(function (point) { return point.value; }) }, { name: 'Needed', values: saving.map(function () { return r.corpusNeeded; }) }]);
    FT.Charts.multiLine(root.querySelector('#retirement-drawdown-chart'), drawdown.map(function (point) { return String(point.age); }), [{ name: 'Corpus balance', values: drawdown.map(function (point) { return point.value; }) }]);
    root.querySelector('#retirement-edit').addEventListener('click', function () {
      FT.ui.openForm({ title: 'Retirement assumptions', fields: [
        { name: 'age', label: 'Current age', type: 'number', min: 18, max: 80, required: true, value: settings.age },
        { name: 'retireAge', label: 'Retirement age', type: 'number', min: 18, max: 80, required: true, value: settings.retireAge },
        { name: 'lifeExpectancy', label: 'Life expectancy', type: 'number', min: 50, max: 110, required: true, value: settings.lifeExpectancy },
        { name: 'expenses', label: 'Today monthly expenses (0 uses budget)', type: 'number', min: 0, value: settings.expenses },
        { name: 'inflation', label: 'Yearly inflation %', type: 'number', min: 0, max: 100, value: settings.inflation },
        { name: 'preReturn', label: 'Return before retirement %', type: 'number', min: 0, max: 100, value: settings.preReturn },
        { name: 'postReturn', label: 'Return during retirement %', type: 'number', min: 0, max: 100, value: settings.postReturn },
        { name: 'corpus', label: 'Existing corpus', type: 'number', min: 0, value: settings.corpus, hint: 'Used when current investments are not selected.' },
        { name: 'useInvestments', label: 'Use current investments as corpus', type: 'select', value: String(!!settings.useInvestments), options: [{ value: 'false', label: 'No' }, { value: 'true', label: 'Yes' }] },
        { name: 'sip', label: 'Monthly SIP (0 uses current SIPs)', type: 'number', min: 0, value: settings.sip },
        { name: 'step', label: 'Yearly SIP step-up %', type: 'number', min: 0, max: 100, value: settings.step }
      ], onSubmit: function (values) {
        FT.Storage.commit(function (draft) { draft.retirement = Object.assign({}, draft.retirement, values, { useInvestments: values.useInvestments === 'true' }); });
      } });
    });
  }

  FT.Retirement = { compute: calc, whatIfAges: whatIfAges, savingSeries: savingSeries, drawdownSeries: drawdownSeries, render: render };
  FT.App.register({ id: 'retirement', label: 'Retirement', render: render });
}());
