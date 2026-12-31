/*
 * advisor.js — built-in financial advisor.
 *
 * Rule-based analysis of YOUR numbers, entirely on this device (no AI service,
 * no internet). It produces a 0–100 health score, prioritised insights, and
 * answers to common money questions. It is guidance, not licensed advice.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const clamp = (v, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, v));
  const monthKey = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const EQUITY = ['stock', 'mutual-fund'];

  /**
   * Gather the numbers the advisor reasons about.
   * deep=true also runs the (slower) debt-payoff comparison.
   */
  function metrics(state, deep) {
    const { fmt } = FT.ui;
    const b = FT.Budget.summary(state);
    const salary = state.salary;
    const loans = state.loans.filter((l) => l.balance > 0.5);
    const outgo = b.manualExpenses + b.emis;
    const liquid = FT.Accounts.total(state);
    const owed =
      (state.cards || []).reduce((s, c) => s + Math.max(0, c.outstanding), 0);
    const limit = (state.cards || []).reduce((s, c) => s + c.limit, 0);
    const mk = monthKey();
    const ms = FT.Expenses.summary(state, mk);
    const trend = FT.Expenses.trend(state, mk, 'all', 6).map((t) => t.total);
    const prior = trend.slice(2, 5).filter((v) => v > 0);
    const priorAvg =
      prior.length ? prior.reduce((s, v) => s + v, 0) / prior.length : 0;
    const budgeted = ms.rows.filter((r) => r.budget > 0);
    const portfolio = FT.Investments.portfolio(state);
    const byType = {};
    state.investments.forEach((i) => {
      byType[i.type] = (byType[i.type] || 0) + FT.Investments.value(i);
    });
    const stocks =
      state.investments.filter((i) => i.type === 'stock')
        .map((i) => ({ symbol: i.symbol, v: FT.Investments.value(i) }));
    const stockTotal = stocks.reduce((s, x) => s + x.v, 0);
    const topStock = stocks.slice().sort((a, c) => c.v - a.v)[0];
    const topLoan = loans.slice().sort((a, c) => c.rate - a.rate)[0];
    const retire = FT.Retirement.compute(state);

    let payoff = null;
    if (deep && loans.length && b.surplus >= 500) {
      const extra = Math.max(500, Math.floor((b.surplus * 0.5) / 500) * 500);
      const c = FT.Simulator.compare(state.loans, extra, 0);
      payoff = {
        extra,
        interestSaved: c.interestSaved,
        monthsSaved: c.monthsSaved,
        months: c.plan.months,
        cleared: c.plan.cleared
      };
    }
    const snaps = state.snapshots;
    const nwNow = snaps.length ? snaps[snaps.length - 1].netWorth : 0;
    const nwThen = snaps.length > 3 ? snaps[snaps.length - 4].netWorth :
      snaps.length > 1 ? snaps[0].netWorth :
        null;

    return {
      fmt,
      b,
      salary,
      loans,
      outgo,
      liquid,
      owed,
      limit,
      ms,
      trend,
      priorAvg,
      budgeted,
      portfolio,
      byType,
      stockTotal,
      topStock,
      topLoan,
      retire,
      payoff,
      dti: salary > 0 ? (b.emis / salary) * 100 : 0,
      savingsRate: salary > 0 ?
        ((b.totalSavings + Math.max(0, b.surplus)) / salary) * 100 :
        0,
      // Emergency-fund target (months) is set on the Goals tab; FDs count only if
      // the user opted in.
      bufferTarget: (state.emergency && state.emergency.months) || 6,
      bufferMonths: outgo > 0 ? (liquid +
        (state.emergency && state.emergency.includeFd ?
          FT.Investments.totalByType(state, 'fd') :
          0)) /
        outgo :
        0,
      util: limit > 0 ? (owed / limit) * 100 : null,
      nwChange: nwThen === null ? null : nwNow - nwThen
    };
  }

  /** Score components (each 0–100) and the overall score. */
  function score(state, m = metrics(state, false)) {
    const parts = [];
    if (m.salary > 0) {
      parts.push({
        key: 'debt',
        label: 'Debt load (EMIs vs salary)',
        value: clamp(100 - (m.dti - 20) * (100 / 30)),
        detail: `${m.dti.toFixed(0)}% of salary`\
      });
      parts.push({
        key: 'save',
        label: 'Savings rate',
        value: clamp((m.savingsRate / 25) * 100),
        detail: `${m.savingsRate.toFixed(0)}% of salary`
      });
    }
    if (m.outgo > 0)
      parts.push({
        key: 'cash',
        label: 'Cash buffer',
        value: clamp((m.bufferMonths / m.bufferTarget) * 100),
        detail: `${m.bufferMonths.toFixed(1)} of ${m.bufferTarget} target months`
      });
    if (m.util !== null)
      parts.push({
        key: 'card',
        label: 'Credit card use',
        value: clamp(100 - (m.util - 30) * (100 / 60)),
        detail: `${m.util.toFixed(0)}% of limit`
      });
    if (m.budgeted.length && m.ms.spent > 0) {
      const within = m.budgeted.filter((r) => r.spent <= r.budget).length;
      parts.push({
        key: 'budget',
        label: 'Budget discipline (this month)',
        value: (within / m.budgeted.length) * 100,
        detail: `${within} of ${m.budgeted.length} categories within budget`
      });
    }
    if (m.retire.needed > 0)
      parts.push({
        key: 'retire',
        label: 'Retirement readiness',
        value: clamp(m.retire.coverage),
        detail: `${Math.min(150, m.retire.coverage).toFixed(0)}% of target`
      });
    const overall = parts.length ?
      Math.round(parts.reduce((s, p) => s + p.value, 0) / parts.length) :
      null;
    const label = overall === null ? 'Not enough data' :
      overall >= 80 ? 'Excellent' :
        overall >= 60 ? 'Good' :
          overall >= 40 ? 'Fair' :
            'Needs attention';
    return { parts, overall, label };
  }

  /** 
   * Prioritised insights: [{ level: 'danger'|'warn'|'info'|'good', title, text, 
   * view }]
   */
  function insights(state, m = metrics(state, true)) {
    const { fmt, esc: e } = FT.ui;
    const out = [];
    const add = (level, title, text, view) =>
      out.push({ level, title, text, view });

    if (!(m.salary > 0))
      add('info', 'Add your salary',
        'Most checks compare your spending and debt with your income. Set it on the Budget tab.',
        'budget');

    if (m.salary > 0) {
      if (m.dti >= 40)
        add('danger', 'EMIs are too heavy',
          `Your EMIs take ${m.dti.toFixed(
            0)}% of your salary. Lenders and planners prefer under 30–35%. Avoid new loans and put every spare rupee toward the highest-rate loan.`,
          'loans');
      else if (m.dti >= 30)
        add('warn', 'EMIs are on the high side',
          `EMIs use ${m.dti.toFixed(
            0)}% of your salary — okay, but little room for shocks. Aim to bring this under 30%.`,
          'loans');
      else if (m.b.emis > 0)
        add('good', 'Debt load is healthy',
          `EMIs are ${m.dti.toFixed(
            0)}% of your salary, comfortably under the 30–35% guideline.`,
          'loans');

      if (m.savingsRate < 10)
        add('warn', 'Savings rate is low',
          `You are setting aside about ${m.savingsRate.toFixed(0)
          }% of your salary. Try to reach 20% — start by automating a SIP on salary day.`,
          'recurring');
      else if (m.savingsRate < 20)
        add('info', 'Savings rate can improve',
          `You save about ${m.savingsRate.toFixed(0)
          }% of your salary. Every 1% more compounds into a large retirement difference.`,
          'budget');
      else
        add('good', 'Strong savings rate',
          `You save about ${m.savingsRate.toFixed(0)
          }% of your salary — above the 20% benchmark.`,
          'budget');

      if (m.b.surplus < 0)
        add('danger', 'Budget is over your salary',
          `Planned spending, EMIs and savings exceed your salary by ${fmt(-m.b.surplus)} a month. Trim categories on the Budget tab.`,
          'budget');
    }

    if (m.outgo > 0) {
      const tgt = m.bufferTarget;
      if (m.bufferMonths < Math.min(3, tgt)) add('danger', 'Thin emergency fund', `Your emergency money covers only ${m.bufferMonths.toFixed(1)} months of expenses and EMIs (target ${tgt}). Build up to ${Math.min(3, tgt)} months first, then the full target — it protects you from job loss or a medical bill.`, 'goals');
      else if (m.bufferMonths < tgt) add('warn', `Emergency fund below ${tgt} months`, `You hold ${m.bufferMonths.toFixed(1)} months of outgo. Your target is ${tgt} months (change it on the Goals tab).`, 'goals');
      else add('good', 'Emergency fund is covered', `Your emergency money covers ${m.bufferMonths.toFixed(1)} months of expenses and EMIs (target ${tgt}).`, 'goals');
    }

    if (m.topLoan) {
      if (m.payoff) {
        add('info', `Attack ${m.topLoan.name} first (${m.topLoan.rate}%)`,
          `It is your costliest loan. Adding ${fmt(m.payoff.extra)} a month (about half your surplus) and rolling freed-up EMIs forward clears all debt ${m.payoff.monthsSaved === null ? 'much' : m.payoff.monthsSaved + ' months'} sooner and saves about ${fmt(m.payoff.interestSaved)} in interest.`, 'simulator');
      } else if (m.b.surplus < 500) {
        add('warn', 'No spare money for debt', `With a surplus of ${fmt(m.b.surplus)} there is nothing to prepay ${e(m.topLoan.name)} with. Look for a category to trim or a way to raise income.`, 'budget');
      }
      const r = m.topLoan.rate;
      add('info', r >= 10 ? 'Prepaying beats investing here' : r <= 8 ? 'Your loan rate is low' : 'Prepay vs invest: close call',
        r >= 10 ? `${e(m.topLoan.name)} costs ${r}% — a guaranteed, risk-free "return" from prepaying that is hard to beat after tax and risk. Clear it before adding to equity beyond your core SIP.`
          : r <= 8 ? `At ${r}%, investing surplus in diversified funds can plausibly earn more than prepaying saves — though prepaying is the safer choice. A split of the two is reasonable.`
            : `At ${r}% the gap to likely investment returns is small. Splitting spare money between prepayment and SIPs balances safety and growth.`, 'optimizer');
    }

    if (m.util !== null && m.util > 30) {
      add(m.util > 60 ? 'danger' : 'warn', 'High credit card utilisation', `You use ${m.util.toFixed(0)}% of your card limits. Keep it under 30% — it affects your credit score — and pay the full bill every month to avoid ~36–42% interest.`, 'cards');
    }

    const over = m.budgeted.filter((r) => r.spent > r.budget);
    if (over.length) add('warn', `${over.length} categor${over.length === 1 ? 'y' : 'ies'} over budget this month`, over.slice(0, 3).map((r) => `${e(r.name)} (${fmt(r.spent - r.budget)} over)`).join(', ') + '.', 'expenses');
    if (m.priorAvg > 0 && m.ms.spent > m.priorAvg * 1.2) {
      add('warn', 'Spending is up', `This month's tracked spending (${fmt(m.ms.spent)}) is ${(((m.ms.spent / m.priorAvg) - 1) * 100).toFixed(0)}% above your recent average (${fmt(m.priorAvg)}).`, 'expenses');
    }
    if (m.ms.spent > 0) {
      const top = m.ms.rows.slice().sort((a, c) => c.spent - a.spent)[0];
      if (top && top.spent / m.ms.spent > 0.4 && m.ms.rows.filter((r) => r.spent > 0).length > 2) {
        add('info', `${top.name} is your biggest expense`, `${((top.spent / m.ms.spent) * 100).toFixed(0)}% of this month's tracked spending (${fmt(top.spent)}). Small cuts here move the needle most.`, 'expenses');
      }
    }

    if (!m.portfolio.current && m.b.surplus > 0) add('info', 'Start investing', `You have no investments recorded and a surplus of ${fmt(m.b.surplus)}. A small monthly SIP in a diversified index fund is a simple start.`, 'investments');
    if (m.portfolio.current > 0) {
      const equity = EQUITY.reduce((s, t) => s + (m.byType[t] || 0), 0);
      const eqPct = (equity / m.portfolio.current) * 100;
      if (m.retire.age < 40 && eqPct < 20) add('info', 'Little growth exposure', `Only ${eqPct.toFixed(0)}% of your investments are in stocks or equity funds. At your age a higher equity share usually builds wealth faster (match it to your risk comfort).`, 'investments');
      const biggest = Object.entries(m.byType).sort((a, c) => c[1] - a[1])[0];
      if (biggest && biggest[1] / m.portfolio.current > 0.6 && !['epf', 'ppf', 'nps'].includes(biggest[0])) {
        add('info', 'Concentrated portfolio', `${((biggest[1] / m.portfolio.current) * 100).toFixed(0)}% of your investments sit in ${FT.Investments.typeLabel(biggest[0])}. Spreading across asset types reduces risk.`, 'investments');
      }
      if (m.topStock && m.stockTotal > 0 && m.topStock.v / m.stockTotal > 0.35 && m.stockTotal > 0 && Object.keys(m.byType).length) {
        add('info', 'One stock dominates', `${e(m.topStock.symbol)} is ${((m.topStock.v / m.stockTotal) * 100).toFixed(0)}% of your stock holdings. Consider an index fund for diversification.`, 'investments');
      }
    }

    state.goals.forEach((g) => {
      const p = FT.Goals.progress(g);
      if (p.done) return;
      if (p.overdue) add('warn', `Goal "${g.name}" is past its date`, `${fmt(p.remaining)} still to go. Move the date or save more each month.`, 'goals');
      else if (p.perMonth && p.perMonth > Math.max(0, m.b.surplus)) add('warn', `Goal "${g.name}" is out of reach on time`, `It needs ${fmt(p.perMonth)}/month but your surplus is ${fmt(m.b.surplus)}. Extend the deadline or trim spending.`, 'goals');
    });

    if (m.retire.needed > 0) {
      if (m.retire.onTrack) add('good', 'Retirement is on track', `Your projected corpus of ${fmt(m.retire.projected)} meets the ${fmt(m.retire.needed)} you need at ${m.retire.retire}.`, 'retirement');
      else add('warn', 'Retirement shortfall', `You are about ${fmt(m.retire.gap)} short at age ${m.retire.retire}. ${m.retire.requiredSip === null ? 'Consider a later retirement age.' : `A SIP of about ${fmt(m.retire.requiredSip)}/month would close it.`}`, 'retirement');
    }

    // Insurance gaps (only when the user tracks policies, or has dependants' worth of debt)
    if (FT.Insurance) {
      const ins = FT.Insurance.summary(state);
      if (m.loans.length && !ins.hasTerm && ins.count > 0) add('info', 'No term cover recorded', 'You have loans but no term life policy recorded. Term cover roughly 10–15 times your annual income keeps your family from inheriting the debt.', 'insurance');
      if (!ins.hasHealth && ins.count > 0) add('warn', 'No health insurance recorded', 'A medical emergency is the fastest way to drain savings and take on debt. Add your health policy, or consider one.', 'insurance');
      if (ins.noNominee.length) add('warn', 'Policies without a nominee', `${ins.noNominee.length} life polic${ins.noNominee.length === 1 ? 'y has' : 'ies have'} no nominee recorded, which can delay claims.`, 'insurance');
    }

    if (m.nwChange !== null) {
      add(m.nwChange >= 0 ? 'good' : 'warn', m.nwChange >= 0 ? 'Net worth is rising' : 'Net worth is falling',
        `It has ${m.nwChange >= 0 ? 'grown' : 'dropped'} by ${fmt(Math.abs(m.nwChange))} over your recent history.`, 'networth');
    }

    const order = { danger: 0, warn: 1, info: 2, good: 3 };
    return out.sort((a, c) => order[a.level] - order[c.level]);
  }

  /* ------------------------------ Q&A ------------------------------ */

  const QUESTIONS = [
    { id: 'first', q: 'What should I do first with my money?' },
    { id: 'debt', q: 'How can I become debt-free faster?' },
    { id: 'saving', q: 'Am I saving enough?' },
    { id: 'where', q: 'Where is my money going?' },
    { id: 'prepay', q: 'Prepay my loan or invest?' },
    { id: 'retire', q: 'Can I retire on time?' }
  ];

  function answer(state, id) {
    const m = metrics(state, true);
    const { fmt, esc } = FT.ui;
    const ul = (items) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;

    switch (id) {
      case 'first': {
        const steps = [];
        const tick = (ok) => (ok ? '✅' : '⬜');
        steps.push(`${tick(m.bufferMonths >= Math.min(3, m.bufferTarget))} <strong>Build a ${Math.min(3, m.bufferTarget)}-month cash buffer</strong> — you have ${m.bufferMonths.toFixed(1)} months.`);
        steps.push(`${tick(!m.topLoan || m.topLoan.rate < 12)} <strong>Clear any debt above ~12%</strong> (credit cards, personal loans)${m.topLoan && m.topLoan.rate >= 12 ? ` — start with ${esc(m.topLoan.name)} at ${m.topLoan.rate}%` : ''}.`);
        steps.push(`${tick(m.savingsRate >= 15)} <strong>Automate saving</strong> of at least 15–20% of salary — you are at ${m.savingsRate.toFixed(0)}%.`);
        steps.push(`${tick(m.bufferMonths >= m.bufferTarget)} <strong>Grow the emergency fund to ${m.bufferTarget} months.</strong>`);
        steps.push(`${tick(m.retire.onTrack)} <strong>Fund retirement</strong> — ${m.retire.onTrack ? 'you are on track' : `about ${m.retire.requiredSip === null ? 'more than possible' : fmt(m.retire.requiredSip) + '/month'} needed`}.`);
        steps.push(`${tick(false)} <strong>Prepay lower-rate loans and invest the rest</strong> for goals.`);
        return `<p>A sensible order for most people, with where you stand:</p><ol>${steps.map((s) => `<li>${s}</li>`).join('')}</ol>`;
      }
      case 'debt': {
        if (!m.loans.length) return '<p>You have no outstanding loans — nothing to pay off. 🎉</p>';
        const lines = [`Pay the <strong>minimum EMI on every loan</strong>, then send every spare rupee to the <strong>highest-rate loan</strong> (${esc(m.topLoan.name)}, ${m.topLoan.rate}%). When a loan closes, add its EMI to the next one (the "avalanche" method).`];
        if (m.payoff) lines.push(`With ${fmt(m.payoff.extra)} extra a month (about half your surplus) you would be debt-free ${m.payoff.cleared ? `in ${m.payoff.months} months` : 'much sooner'} — ${m.payoff.monthsSaved === null ? '' : m.payoff.monthsSaved + ' months earlier and '}saving ${fmt(m.payoff.interestSaved)} in interest.`);
        else lines.push(`Your surplus is ${fmt(m.b.surplus)} — free up money first: trim a category, or sell something you don't use.`);
        lines.push('Send windfalls (bonus, tax refund) as lump sums — the Loan Optimizer shows the effect of a yearly bonus prepayment.');
        lines.push('Ask lenders for a lower rate or compare a balance transfer — the Optimizer has a break-even check.');
        return ul(lines);
      }
      case 'saving': {
        if (!(m.salary > 0)) return '<p>Add your salary on the Budget tab so I can compare.</p>';
        const needs = m.b.manualExpenses + m.b.emis, wants = 0, sav = m.b.totalSavings + Math.max(0, m.b.surplus);
        const p = (v) => ((v / m.salary) * 100).toFixed(0);
        return `<p>The 50/30/20 rule: about 50% of income on needs, 30% on wants, 20% on savings. Your plan:</p>${ul([
          `Spending + EMIs: <strong>${p(needs)}%</strong> (${fmt(needs)})`,
          `Saved or invested (SIP, savings, unallocated surplus): <strong>${p(sav)}%</strong> (${fmt(sav)})`])}
          <p>${m.savingsRate >= 20 ? 'You meet the 20% savings benchmark. 👏' : `You are ${(20 - m.savingsRate).toFixed(0)} percentage points short of 20% — about ${fmt(((20 - m.savingsRate) / 100) * m.salary)} more a month.`}</p>
          <p class="muted small">Your budget does not separate needs from wants, so spending and EMIs are shown together.</p>`;
      }
      case 'where': {
        const rows = m.ms.rows.filter((r) => r.spent > 0).sort((a, c) => c.spent - a.spent).slice(0, 5);
        if (!rows.length) return '<p>No spending is logged for this month yet. Add expenses in Income & Expenses and ask again.</p>';
        return `<p>Your top categories this month (tracked spending ${fmt(m.ms.spent)}):</p>${ul(rows.map((r) =>
          `${esc(FT.Expenses.iconFor(state, r.name))} <strong>${esc(r.name)}</strong> — ${fmt(r.spent)} (${((r.spent / m.ms.spent) * 100).toFixed(0)}%)${r.budget > 0 ? `, ${r.spent > r.budget ? `<span class="neg">${fmt(r.spent - r.budget)} over budget</span>` : `${fmt(r.budget - r.spent)} left`}` : ''}`))}
          ${m.b.emis > 0 ? `<p>On top of that, EMIs take ${fmt(m.b.emis)} (${m.dti.toFixed(0)}% of salary).</p>` : ''}`;
      }
      case 'prepay': {
        if (!m.topLoan) return '<p>You have no loans, so every spare rupee can go to investing or goals.</p>';
        const r = m.topLoan.rate;
        return `<p>Your costliest loan is <strong>${esc(m.topLoan.name)} at ${r}%</strong>.</p>${ul([
          `Prepaying earns you a <strong>guaranteed ${r}%</strong> (the interest you stop paying).`,
          'Equity funds have historically returned about 10–13% a year over long periods, but with no guarantee and with ups and downs.',
          r >= 10 ? 'Verdict: <strong>prepay first</strong>, keeping your normal SIP going for long-term goals.'
            : r <= 8 ? 'Verdict: <strong>invest more</strong> is reasonable if you can handle volatility; prepaying is the safe choice.'
              : 'Verdict: <strong>split it</strong> — roughly half to prepayment, half to SIPs.',
          'Always keep a cash buffer first, and check for prepayment charges.'])}
          <p class="muted small">Use the Loan Optimizer to see exactly what a prepayment saves.</p>`;
      }
      case 'retire': {
        const r = m.retire;
        return `<p>Retiring at <strong>${r.retire}</strong> (in ${r.years} years) and planning to age ${r.life}:</p>${ul([
          `You will need about <strong>${fmt(r.needed)}</strong> then (spending ${fmt(r.annualAtRetire / 12)}/month in future rupees).`,
          `On your current path you will have about <strong>${fmt(r.projected)}</strong>.`,
          r.onTrack ? '✅ <strong>You are on track.</strong>' : `⚠ A gap of <strong>${fmt(r.gap)}</strong>${r.requiredSip === null ? '' : ` — raise your SIP to about <strong>${fmt(r.requiredSip)}/month</strong>`}.`])}
          <p class="muted small">Adjust age, inflation and returns on the Retirement tab.</p>`;
      }
    }
    return '';
  }

  /* ------------------------------ View ------------------------------ */

  let asked = null;

  function render(root) {
    const { esc } = FT.ui;
    const st = FT.Storage.state;
    const m = metrics(st, true);
    const sc = score(st, m);
    const list = insights(st, m);
    const icon = { danger: '🚨', warn: '⚠️', info: '💡', good: '✅' };
    const color = sc.overall === null ? '' : sc.overall >= 80 ? 'pos' : sc.overall >= 60 ? '' : 'neg';

    root.innerHTML = `
      <div class="view-head"><h2>Financial Advisor</h2></div>
      <p class="muted small" style="margin-top:-.5rem">Built-in and private: it analyses your numbers on this device — nothing is sent anywhere. It is guidance, not licensed financial advice.</p>
      <div class="grid-2">
        <div class="panel"><h3>Financial Health Score</h3>
          <div style="display:flex;align-items:baseline;gap:.8rem"><span class="value ${color}" style="font-size:3rem;font-weight:800">${sc.overall === null ? '—' : sc.overall}</span><span class="muted">/ 100 · <strong>${esc(sc.label)}</strong></span></div>
          ${sc.parts.map((p) => `<div style="margin-top:.6rem"><div class="between small"><span>${esc(p.label)}</span><span class="muted">${esc(p.detail)}</span></div>
            <div class="bar mini"><span style="width:${p.value.toFixed(0)}%;${p.value < 40 ? 'background:var(--neg)' : p.value >= 75 ? 'background:var(--pos)' : ''}"></span></div></div>`).join('') || '<p class="muted">Add your salary, spending and accounts to get a score.</p>'}
        </div>
        <div class="panel"><h3>Ask the advisor</h3>
          <div class="btn-row" style="flex-direction:column;align-items:stretch">${QUESTIONS.map((q) =>
      `<button class="btn ${asked === q.id ? 'primary' : ''}" data-action="ask" data-q="${q.id}" style="text-align:left">${esc(q.q)}</button>`).join('')}</div>
          ${asked ? `<div class="panel" style="margin:1rem 0 0;background:var(--bg)">${answer(st, asked)}</div>` : '<p class="muted small" style="margin-top:.8rem">Pick a question to get an answer based on your own numbers.</p>'}
        </div>
      </div>
      <div class="panel" style="margin-top:1.2rem"><h3>What I noticed (${list.length})</h3>
        ${list.map((i) => `<div class="alert-row ${i.level === 'danger' ? 'danger' : i.level === 'warn' ? 'warn' : ''}" style="${i.level === 'good' || i.level === 'info' ? 'background:var(--bg);border-left:4px solid ' + (i.level === 'good' ? 'var(--pos)' : 'var(--accent)') : ''}">
          <span>${icon[i.level]} <strong>${esc(i.title)}.</strong> ${i.text}</span>${i.view ? `<button class="btn sm" data-view-link="${i.view}">Open</button>` : ''}</div>`).join('') || '<p class="muted">Nothing to report yet.</p>'}
      </div>`;

    root.onclick = (e) => {
      const q = e.target.closest('[data-q]');
      if (q) { asked = asked === q.dataset.q ? null : q.dataset.q; return FT.App.render(); }
      const l = e.target.closest('[data-view-link]');
      if (l) FT.App.navigate(l.dataset.viewLink);
    };
    root.onchange = null;
  }

  FT.Advisor = { metrics, score, insights, answer, QUESTIONS, render };
})();
