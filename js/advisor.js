(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const LEVEL_ORDER = { danger: 0, warn: 1, info: 2, good: 3 };
  const QUESTIONS = [
    { id: 'first', label: 'What should I do first with my money?' },
    { id: 'debt-free', label: 'How can I become debt-free faster?' },
    { id: 'saving-enough', label: 'Am I saving enough?' },
    { id: 'spending', label: 'Where is my money going?' },
    { id: 'prepay-invest', label: 'Prepay my loan or invest?' },
    { id: 'retire', label: 'Can I retire on time?' }
  ];
  function monthKey(date) { return String(date || '').slice(0, 7); }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function monthlyExtra(surplus) { return Math.max(0, Math.floor((Math.max(0, surplus) / 2) / 500) * 500); }
  function safeBudget(state) {
    try { return FT.Budget.summary(state); }
    catch (_) { return { salary: Number(state.salary) || 0, planned: 0, manualExpenses: 0, emis: 0, sip: 0, totalSavings: 0, surplus: Number(state.salary) || 0, categories: [] }; }
  }
  function metrics(state, deep) {
    state = state || {};
    const now = new Date().toISOString().slice(0, 10), month = monthKey(now), budget = safeBudget(state), expenses = state.expenses || [];
    const outgo = Math.max(0, Number(budget.planned) || 0) + Math.max(0, Number(budget.emis) || 0);
    const includeFd = !!(state.emergency && state.emergency.includeFd);
    const bankMoney = (state.accounts || []).reduce(function (sum, item) { return sum + Math.max(0, Number(item.balance) || 0); }, 0);
    const fdMoney = includeFd ? (state.investments || []).filter(function (item) { return item.type === 'fd'; }).reduce(function (sum, item) { return sum + Math.max(0, Number(item.value) || 0); }, 0) : 0;
    const bufferTarget = Math.max(1, Math.min(36, Math.round(Number(state.emergency && state.emergency.months) || 6)));
    const bufferMonths = outgo > 0 ? (bankMoney + fdMoney) / outgo : null;
    const cards = state.cards || [], cardLimit = cards.reduce(function (sum, item) { return sum + Math.max(0, Number(item.limit) || 0); }, 0);
    const cardOutstanding = cards.reduce(function (sum, item) { return sum + Math.max(0, Number(item.outstanding) || 0); }, 0);
    const cardUtilisation = cardLimit > 0 ? cardOutstanding / cardLimit * 100 : null;
    const categorySpend = {};
    expenses.filter(function (item) { return item.type === 'expense' && item.source !== 'emi' && item.source !== 'sip' && item.category !== 'Credit card payment' && monthKey(item.date) === month; }).forEach(function (item) { categorySpend[item.category || 'Uncategorised'] = (categorySpend[item.category || 'Uncategorised'] || 0) + (Number(item.amount) || 0); });
    const categories = (budget.categories || []).filter(function (item) { return item.type === 'expense'; }).map(function (item) { return { name: item.name, planned: Number(item.amount) || 0, spent: categorySpend[item.name] || 0 }; });
    const spent = Number(budget.manualExpenses) || 0, planned = Number(budget.planned) || 0;
    const monthDate = new Date(now + 'T12:00:00'); let recentTotal = 0;
    for (let i = 1; i <= 3; i++) {
      const date = new Date(monthDate.getFullYear(), monthDate.getMonth() - i, 1), key = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
      recentTotal += expenses.filter(function (item) { return item.type === 'expense' && item.source !== 'emi' && item.source !== 'sip' && item.category !== 'Credit card payment' && monthKey(item.date) === key; }).reduce(function (sum, item) { return sum + (Number(item.amount) || 0); }, 0);
    }
    const spendingAverage = recentTotal / 3, spendingTrendPct = spendingAverage > 0 ? (spent - spendingAverage) / spendingAverage * 100 : null;
    let portfolio = null, allocation = {}, investments = state.investments || [];
    if (FT.Investments) {
      try { portfolio = FT.Investments.portfolio(state); allocation = FT.Investments.totalByType(state); } catch (_) {}
    }
    const stockRows = investments.filter(function (item) { return item.type === 'stock'; }).map(function (item) {
      const amount = FT.Investments && FT.Investments.value ? FT.Investments.value(item) : (Number(item.quantity) || 0) * (Number(item.currentPrice) || 0);
      return { name: item.name || item.symbol || 'Stock', amount: amount, item: item };
    }).sort(function (a, b) { return b.amount - a.amount; });
    const loans = state.loans || [];
    const costliestLoan = loans.slice().sort(function (a, b) { return (Number(b.rate) || 0) - (Number(a.rate) || 0) || (Number(b.balance) || 0) - (Number(a.balance) || 0); })[0] || null;
    const debt = loans.reduce(function (sum, item) { return sum + Math.max(0, Number(item.balance) || 0); }, 0) + cardOutstanding;
    const salary = Number(budget.salary) || Number(state.salary) || 0;
    const debtToIncome = salary > 0 ? (Number(budget.emis) || 0) / salary * 100 : null;
    const savingsRate = salary > 0 ? (salary - spent - (Number(budget.emis) || 0) - (Number(budget.sip) || 0)) / salary * 100 : null;
    let retirement = null;
    if (FT.Retirement && (salary > 0 || investments.length || Number(state.retirement && state.retirement.corpus) > 0)) {
      try { retirement = FT.Retirement.compute(state); } catch (_) {}
    }
    let payoff = null;
    if (deep && FT.Simulator && loans.length) {
      try { payoff = FT.Simulator.compare(loans, monthlyExtra(Number(budget.surplus) || 0), 0, 'avalanche'); } catch (_) {}
    }
    let netWorthChange = null;
    try {
      const history = (state.snapshots || []).slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
      if (history.length >= 2) netWorthChange = Number(history[history.length - 1].netWorth) - Number(history[history.length - 2].netWorth);
      else if (history.length === 1 && FT.NetWorth) netWorthChange = FT.NetWorth.compute(state).netWorth - Number(history[0].netWorth);
    } catch (_) {}
    const goalStats = (state.goals || []).map(function (goal) {
      try { return { goal: goal, progress: FT.Goals ? FT.Goals.progress(goal, now) : null }; } catch (_) { return { goal: goal, progress: null }; }
    });
    return {
      month: month, budget: budget, outgo: outgo, liquidMoney: bankMoney + fdMoney, bankMoney: bankMoney, fdMoney: fdMoney,
      cardUtilisation: cardUtilisation, cardLimit: cardLimit, cardOutstanding: cardOutstanding,
      spent: spent, planned: planned, spendingVsBudget: { spent: spent, planned: planned, ratio: planned > 0 ? spent / planned * 100 : null },
      categories: categories, categorySpend: categorySpend, spendingAverage: spendingAverage, spendingTrendPct: spendingTrendPct,
      portfolio: portfolio, allocation: allocation, investments: investments, topStock: stockRows[0] || null,
      stockRows: stockRows, costliestLoan: costliestLoan, loans: loans, debt: debt, debtToIncome: debtToIncome,
      savingsRate: savingsRate, bufferMonths: bufferMonths, bufferTarget: bufferTarget, emergencyIncludesFd: includeFd,
      retirement: retirement, payoff: payoff, netWorthChange: netWorthChange, goals: goalStats,
      biggestCategory: Object.keys(categorySpend).map(function (name) { return { name: name, amount: categorySpend[name] }; }).sort(function (a, b) { return b.amount - a.amount; })[0] || null,
      equityPct: portfolio && portfolio.current > 0 ? investments.filter(function (item) { return item.type === 'stock' || item.type === 'mutual-fund'; }).reduce(function (sum, item) { return sum + (FT.Investments && FT.Investments.value ? FT.Investments.value(item) : item.type === 'stock' ? (Number(item.quantity) || 0) * (Number(item.currentPrice) || 0) : Number(item.value) || 0); }, 0) / portfolio.current * 100 : null
    };
  }
  function scoreFor(m) {
    const parts = {};
    if (m.debtToIncome != null) parts.debtLoad = clamp(Math.round((50 - m.debtToIncome) / 30 * 100), 0, 100);
    if (m.savingsRate != null) parts.savingsRate = clamp(Math.round(m.savingsRate / 25 * 100), 0, 100);
    if (m.bufferMonths != null) parts.emergencyFund = clamp(Math.round(m.bufferMonths / m.bufferTarget * 100), 0, 100);
    if (m.cardUtilisation != null) parts.creditCardUse = clamp(Math.round((90 - m.cardUtilisation) / 60 * 100), 0, 100);
    if (m.categories.length) parts.budgetDiscipline = Math.round(m.categories.filter(function (item) { return item.spent <= item.planned; }).length / m.categories.length * 100);
    if (m.retirement && Number.isFinite(m.retirement.coverage)) parts.retirementReadiness = clamp(Math.round(m.retirement.coverage), 0, 100);
    const values = Object.keys(parts).map(function (key) { return parts[key]; });
    if (!values.length) return { parts: parts, overall: null, label: 'Not enough data' };
    const overall = Math.round(values.reduce(function (sum, value) { return sum + value; }, 0) / values.length);
    return { parts: parts, overall: overall, label: overall >= 80 ? 'Excellent' : overall >= 60 ? 'Good' : overall >= 40 ? 'Fair' : 'Needs attention' };
  }
  function score(state) { return scoreFor(metrics(state, false)); }
  function buildInsights(state, m) {
    const list = [], add = function (level, title, text, view) { list.push({ level: level, title: title, text: text, view: view || 'dashboard' }); };
    if (!(m.budget.salary > 0)) add('danger', 'Add your monthly income', 'Enter your salary in Budget so debt, savings and affordability guidance can be measured.', 'budget');
    if (m.debtToIncome != null) {
      if (m.debtToIncome >= 40) add('danger', 'EMIs are heavy', 'Loan EMIs use ' + FT.ui.pct(m.debtToIncome, 1) + ' of income. Avoid taking on new fixed payments and review the highest-rate loan.', 'loans');
      else if (m.debtToIncome >= 30) add('warn', 'EMIs take a large share', 'Loan EMIs use ' + FT.ui.pct(m.debtToIncome, 1) + ' of income. Keep new borrowing within a lower monthly commitment.', 'loans');
      else if (m.budget.emis > 0) add('good', 'EMI load is manageable', 'Loan EMIs use ' + FT.ui.pct(m.debtToIncome, 1) + ' of income.', 'loans');
    }
    if (m.savingsRate != null) {
      if (m.savingsRate < 10) add('warn', 'Savings rate is low', 'Your estimated savings rate is ' + FT.ui.pct(m.savingsRate, 1) + '. Start with an amount you can automate consistently.', 'budget');
      else if (m.savingsRate < 20) add('info', 'Room to improve savings', 'Your estimated savings rate is ' + FT.ui.pct(m.savingsRate, 1) + '. A gradual move toward 20% can strengthen your plan.', 'budget');
      else add('good', 'Strong savings rate', 'Your estimated savings rate is ' + FT.ui.pct(m.savingsRate, 1) + '.', 'budget');
    }
    if (m.budget.salary > 0 && m.outgo > m.budget.salary) add('danger', 'Planned expenses exceed income', 'Planned monthly expenses plus EMIs are higher than your monthly salary.', 'budget');
    if (m.bufferMonths != null) {
      const minimum = Math.min(3, m.bufferTarget);
      if (m.bufferMonths < minimum) add('warn', 'Emergency buffer is thin', 'Liquid money covers ' + m.bufferMonths.toFixed(1) + ' months of planned expenses and EMIs; aim first for ' + minimum + ' months.', 'savings-goals');
      else if (m.bufferMonths < m.bufferTarget) add('info', 'Build toward your full buffer', 'Your emergency fund covers ' + m.bufferMonths.toFixed(1) + ' of ' + m.bufferTarget + ' target months.', 'savings-goals');
      else add('good', 'Emergency fund target covered', 'Your liquid money covers the selected emergency-fund target.', 'savings-goals');
    }
    if (m.costliestLoan) {
      const loan = m.costliestLoan, schedule = FT.Loans && FT.Loans.schedule ? FT.Loans.schedule(loan) : null;
      add('info', 'Highest-rate loan: ' + (loan.name || 'Loan'), 'Rate ' + FT.ui.pct(loan.rate, 2) + (schedule ? '; estimated remaining interest ' + FT.ui.fmt(schedule.totalInterest) : '') + '.', 'loans');
      if (loan.rate >= 10) add('warn', 'Consider prioritising this loan', 'A ' + FT.ui.pct(loan.rate, 2) + ' borrowing rate is high; after keeping a cash buffer, compare prepayment with expected investment returns.', 'loan-optimizer');
      else if (loan.rate <= 8) add('info', 'Compare prepayment with investing', 'At ' + FT.ui.pct(loan.rate, 2) + ', compare guaranteed interest saved with your risk-adjusted investment plan.', 'loan-optimizer');
      else add('info', 'Balance prepayment and investing', 'The loan rate is between 8% and 10%; compare the loan’s effective cost, taxes and investment risk.', 'loan-optimizer');
      if (m.payoff && m.payoff.interestSaved > 0) add('good', 'Extra payments can save interest', 'An extra ' + FT.ui.fmt(monthlyExtra(m.budget.surplus)) + ' per month could save about ' + FT.ui.fmt(m.payoff.interestSaved) + ' in simulated interest.', 'payoff-simulator');
    }
    if (m.cardUtilisation != null && m.cardUtilisation >= 80) add('warn', 'Credit-card utilisation is high', 'Cards use ' + FT.ui.pct(m.cardUtilisation, 1) + ' of their combined limits. Lower balances where practical.', 'credit-cards');
    const overspent = m.categories.filter(function (item) { return item.spent > item.planned; });
    overspent.forEach(function (item) { add('warn', item.name + ' is over budget', 'Spending is ' + FT.ui.fmt(item.spent - item.planned) + ' above this month’s plan.', 'budget'); });
    if (m.spendingTrendPct != null && m.spendingTrendPct > 15) add('warn', 'Spending is above its recent average', 'This month’s spending is ' + FT.ui.pct(m.spendingTrendPct, 0) + ' above the average of the previous three months.', 'income-expenses');
    if (m.biggestCategory) add('info', 'Largest expense category: ' + m.biggestCategory.name, 'This month, ' + FT.ui.fmt(m.biggestCategory.amount) + ' went to this category.', 'income-expenses');
    if (!m.investments.length) add('info', 'No investments are tracked', 'Add your holdings to include them in portfolio and retirement estimates.', 'investments');
    if (m.portfolio && m.portfolio.current > 0 && Number((state.retirement || {}).age || 30) < 40 && m.equityPct != null && m.equityPct < 20) add('info', 'Review your asset mix', 'Tracked equity holdings are ' + FT.ui.pct(m.equityPct, 1) + ' of the portfolio. Consider your goals and risk tolerance before changing allocation.', 'investments');
    const classes = Object.keys(m.allocation || {}).map(function (key) { return { name: key, value: Number(m.allocation[key].value) || 0 }; }).sort(function (a, b) { return b.value - a.value; });
    if (m.portfolio && m.portfolio.current > 0 && classes[0] && classes[0].value / m.portfolio.current >= .7) add('warn', 'Portfolio is concentrated', classes[0].name + ' represents ' + FT.ui.pct(classes[0].value / m.portfolio.current * 100, 1) + ' of tracked investments.', 'investments');
    const stockTotal = m.stockRows.reduce(function (sum, item) { return sum + item.amount; }, 0);
    if (stockTotal > 0 && m.topStock && m.topStock.amount / stockTotal >= .5) add('warn', 'One stock dominates tracked shares', m.topStock.name + ' is at least half of the tracked stock value.', 'investments');
    m.goals.forEach(function (entry) {
      const p = entry.progress;
      if (!p) return;
      if (p.overdue) add('warn', 'A savings goal is past its deadline', (entry.goal.name || 'A goal') + ' still has ' + FT.ui.fmt(p.remaining) + ' left.', 'savings-goals');
      else if (!p.done && p.monthlyAmountNeeded > Math.max(0, m.budget.surplus)) add('info', 'Review a goal deadline', (entry.goal.name || 'A goal') + ' needs about ' + FT.ui.fmt(p.monthlyAmountNeeded) + ' per month, above the current surplus.', 'savings-goals');
    });
    if (m.retirement) add(m.retirement.onTrack ? 'good' : 'warn', m.retirement.onTrack ? 'Retirement estimate is on track' : 'Retirement estimate has a shortfall', m.retirement.onTrack ? 'The projected corpus currently meets the estimated need.' : 'Review your timeline, expected expenses and regular contributions.', 'retirement');
    if (FT.Insurance && (state.insurance || []).length) {
      const insurance = FT.Insurance.summary(state), inDebt = m.debt > 0;
      if (inDebt && !insurance.hasTerm) add('warn', 'Review term-life protection', 'No active term-life policy is tracked while debt remains.', 'insurance');
      if (!insurance.hasHealth) add('warn', 'Review health cover', 'No active health policy is tracked.', 'insurance');
      if (insurance.noNominee && insurance.noNominee.length) add('info', 'Add nominees to life policies', insurance.noNominee.length + ' life or term policy/policies have no nominee recorded.', 'insurance');
    }
    if (m.netWorthChange != null) add(m.netWorthChange >= 0 ? 'good' : 'warn', m.netWorthChange >= 0 ? 'Net worth increased' : 'Net worth decreased', 'Change since the previous snapshot: ' + FT.ui.fmt(m.netWorthChange) + '.', 'net-worth');
    return list.map(function (item, index) { return Object.assign({ _order: index }, item); }).sort(function (a, b) { return LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a._order - b._order; }).map(function (item) { delete item._order; return item; });
  }
  function insights(state) { return buildInsights(state || {}, metrics(state || {}, true)); }
  function scoreLabel(value) { return value >= 80 ? 'Excellent' : value >= 60 ? 'Good' : value >= 40 ? 'Fair' : 'Needs attention'; }
  function answer(state, id) {
    state = state || {};
    const m = metrics(state, false), checklist = function (rows) { return rows.map(function (row) { return { done: !!row[1], text: row[0] }; }); };
    if (id === 'first') return { title: QUESTIONS[0].label, text: 'Use this order as a practical starting point:', checklist: checklist([
      ['Build an initial emergency buffer.', m.bufferMonths != null && m.bufferMonths >= Math.min(1, m.bufferTarget)],
      ['Prioritise high-rate debt.', !m.costliestLoan || m.costliestLoan.rate < 10],
      ['Automate a regular saving or investment amount.', m.portfolio && m.portfolio.monthlySip > 0],
      ['Build the full emergency-fund target.', m.bufferMonths != null && m.bufferMonths >= m.bufferTarget],
      ['Review the retirement projection.', !!(m.retirement && m.retirement.onTrack)],
      ['Compare loan prepayment with investing after the cash buffer.', !m.costliestLoan || m.costliestLoan.rate <= 8]
    ]) };
    if (id === 'debt-free') return { title: QUESTIONS[1].label, text: 'Pay every minimum EMI on time, direct extra money to the highest-rate loan (avalanche), then roll each freed EMI into the next loan. Use windfalls only after protecting your emergency buffer. Compare refinance fees and the new total interest before transferring a balance.' };
    if (id === 'saving-enough') {
      const needPct = m.budget.salary > 0 ? m.outgo / m.budget.salary * 100 : null;
      const wantPct = needPct == null || m.savingsRate == null ? null : Math.max(0, 100 - needPct - m.savingsRate);
      return { title: QUESTIONS[2].label, text: 'A common budgeting reference is 50/30/20: around 50% of take-home pay for needs, 30% for wants and at least 20% for savings and debt goals. Your tracked needs (planned expenses plus EMIs) are ' + (needPct == null ? 'unavailable until salary is entered' : FT.ui.pct(needPct, 1)) + ', estimated savings are ' + (m.savingsRate == null ? 'unavailable' : FT.ui.pct(m.savingsRate, 1)) + ', and the unclassified remainder is ' + (wantPct == null ? 'unavailable' : FT.ui.pct(wantPct, 1)) + '. The remainder is approximate because categories are not classified as needs or wants. Treat the split as a guide and adjust for your obligations and goals.' };
    }
    if (id === 'spending') return { title: QUESTIONS[3].label, text: m.biggestCategory ? 'Your largest recorded category this month is ' + m.biggestCategory.name + ' at ' + FT.ui.fmt(m.biggestCategory.amount) + '. Total tracked spending is ' + FT.ui.fmt(m.spent) + ' against a planned expense budget of ' + FT.ui.fmt(m.planned) + '.' : 'No expense transactions are recorded for this month yet. Add transactions to see your spending breakdown.' };
    if (id === 'prepay-invest') return { title: QUESTIONS[4].label, text: !m.costliestLoan ? 'No loan is currently tracked. Keep an emergency buffer and compare investment options against your goals and risk tolerance.' : m.costliestLoan.rate >= 10 ? 'Your highest loan rate is ' + FT.ui.pct(m.costliestLoan.rate, 2) + '. After keeping a suitable cash buffer, prepayment can provide a predictable interest saving; compare it with investment risk and any fees.' : m.costliestLoan.rate <= 8 ? 'Your highest loan rate is ' + FT.ui.pct(m.costliestLoan.rate, 2) + '. You could compare investing with prepayment, while accounting for taxes, risk, liquidity and loan terms.' : 'Your highest loan rate is ' + FT.ui.pct(m.costliestLoan.rate, 2) + '. This is a close comparison; weigh guaranteed interest savings against uncertain returns, liquidity and fees.' };
    if (id === 'retire') return { title: QUESTIONS[5].label, text: !m.retirement ? 'Enter retirement assumptions and tracked investments to estimate the corpus gap and required monthly SIP.' : (m.retirement.onTrack ? 'Your current assumptions project ' + FT.ui.fmt(m.retirement.projectedCorpus) + ' against an estimated need of ' + FT.ui.fmt(m.retirement.corpusNeeded) + '.' : 'Your projection is short by ' + FT.ui.fmt(m.retirement.gap) + '. Try changing the timeline, contributions or expense assumptions in Retirement.') };
    return { title: 'Question not found', text: 'Choose one of the listed questions.' };
  }
  function render(root) {
    const state = FT.Storage.state, m = metrics(state, true), result = scoreFor(m), notes = buildInsights(state, m);
    const parts = Object.keys(result.parts).map(function (key) { const label = ({ debtLoad: 'Debt load', savingsRate: 'Savings rate', emergencyFund: 'Emergency fund', creditCardUse: 'Credit-card use', budgetDiscipline: 'Budget discipline', retirementReadiness: 'Retirement readiness' })[key] || key; return '<article class="card"><span>' + FT.ui.esc(label) + '</span><strong>' + result.parts[key] + '/100</strong></article>'; }).join('');
    root.innerHTML = '<section class="panel"><h1>Advisor</h1><p>This on-device guidance is educational and is not licensed financial advice.</p><section class="card advisor-score"><h2>Financial health score</h2><div class="progress" role="progressbar" aria-label="Financial health score" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + (result.overall == null ? 0 : result.overall) + '"><span style="width:' + (result.overall == null ? 0 : result.overall) + '%"></span></div><p><strong>' + (result.overall == null ? 'Not enough data' : result.overall + ' / 100 · ' + FT.ui.esc(result.label)) + '</strong></p><div class="card-grid">' + (parts || '<p>Add income, expenses, accounts or goals to build your score.</p>') + '</div></section>' +
      '<h2>Insights</h2><div class="insight-list">' + (notes.length ? notes.map(function (item) { return '<article class="panel alert-row ' + FT.ui.esc(item.level) + '"><h3>' + FT.ui.esc(item.title) + '</h3><p>' + FT.ui.esc(item.text) + '</p><a class="button secondary" href="#' + FT.ui.esc(item.view) + '">Go</a></article>'; }).join('') : '<p>Add some financial details to receive tailored guidance.</p>') + '</div>' +
      '<h2>Questions</h2><div class="button-row">' + QUESTIONS.map(function (item) { return '<button type="button" class="button secondary" data-question="' + FT.ui.esc(item.id) + '">' + FT.ui.esc(item.label) + '</button>'; }).join('') + '</div><section id="advisor-answer" class="panel" aria-live="polite" hidden></section></section>';
    root.querySelectorAll('[data-question]').forEach(function (button) { button.addEventListener('click', function () {
      const response = answer(FT.Storage.state, button.dataset.question), host = root.querySelector('#advisor-answer');
      host.innerHTML = '<h3>' + FT.ui.esc(response.title) + '</h3><p>' + FT.ui.esc(response.text) + '</p>';
      if (response.checklist) {
        const list = document.createElement('ul'); response.checklist.forEach(function (item) { const row = document.createElement('li'); row.textContent = (item.done ? '✅ ' : '⬜ ') + item.text; list.appendChild(row); }); host.appendChild(list);
      }
      host.hidden = false;
    }); });
  }
  FT.Advisor = { QUESTIONS: QUESTIONS, metrics: metrics, score: score, insights: insights, answer: answer, render: render };
  FT.App.register({ id: 'advisor', label: 'Advisor', render: render });
}());
