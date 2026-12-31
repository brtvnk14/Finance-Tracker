/*
 * simulator.js — Debt Avalanche simulator.
 *
 * Avalanche = pay the minimum EMI on every loan, then throw all spare cash
 * (your extra monthly amount + EMIs freed up by loans that have closed) at
 * the loan with the HIGHEST interest rate. Results are compared with simply
 * paying each loan's own EMI until it ends.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});
  const MAX_MONTHS = 1200;

  // UI state (kept while the page is open)
  let extra = 10000;   // extra cash per month
  let lump = 0;        // one-time prepayment in month 1
  let strategy = 'avalanche'; // 'avalanche' (highest rate first) | 'snowball' (smallest balance first)

  /**
   * Month-by-month simulation.
   * rollover=false → baseline: each loan on its own EMI.
   * rollover=true  → avalanche: spare cash always goes to the highest-rate open loan.
   */
  function run(loans, { rollover, extra: extraCash = 0, lump: lumpSum = 0, strategy = 'avalanche' }) {
    const st = loans.map((l) => ({
      id: l.id, name: l.name, rate: l.rate, emi: l.emi, balance: l.balance,
      bal: l.balance, interest: 0, paidMonth: l.balance > 0.5 ? null : 0
    }));
    const pool = st.reduce((s, l) => s + l.emi, 0) + (rollover ? extraCash : 0);
    const series = [st.reduce((s, l) => s + l.bal, 0)];
    let totalInterest = 0, months = 0;

    for (let m = 1; m <= MAX_MONTHS; m++) {
      const active = st.filter((l) => l.bal > 0.5);
      if (!active.length) break;
      months = m;
      active.forEach((l) => { const i = (l.bal * l.rate) / 1200; l.bal += i; l.interest += i; totalInterest += i; });
      let spent = 0;
      active.forEach((l) => { const pay = Math.min(l.emi, l.bal); l.bal -= pay; spent += pay; });
      if (rollover) {
        let left = pool - spent + (m === 1 ? lumpSum : 0);
        // avalanche: highest rate first; snowball: smallest balance first
        const order = active.filter((l) => l.bal > 0.5).sort(strategy === 'snowball'
          ? (a, b) => a.bal - b.bal || b.rate - a.rate
          : (a, b) => b.rate - a.rate || a.bal - b.bal);
        for (const l of order) {
          if (left <= 0) break;
          const pay = Math.min(left, l.bal);
          l.bal -= pay; left -= pay;
        }
      }
      active.forEach((l) => { if (l.bal < 0.5) { l.bal = 0; l.paidMonth = m; } });
      series.push(st.reduce((s, l) => s + l.bal, 0));
      // Loans whose EMI can't cover interest never end without extra cash — stop early.
      if (!rollover && m === 60 && active.every((l) => l.bal > 0.5 && l.emi <= (l.bal * l.rate) / 1200)) break;
    }
    return {
      months, totalInterest, series, cleared: st.every((l) => l.paidMonth !== null),
      loans: st.map((l) => ({
        id: l.id, name: l.name, rate: l.rate, balance: l.balance, emi: l.emi, paidMonth: l.paidMonth, interest: l.interest,
        label: l.paidMonth === null ? 'Never' : l.paidMonth === 0 ? 'Closed' : FT.Loans.monthLabel(l.paidMonth)
      }))
    };
  }

  /** Compare the avalanche plan with paying minimum EMIs only. */
  function compare(loans, extraCash, lumpSum, strategy = 'avalanche') {
    const base = run(loans, { rollover: false });
    const plan = run(loans, { rollover: true, extra: extraCash, lump: lumpSum, strategy });
    const other = strategy === 'snowball' ? 'avalanche' : 'snowball';
    const alt = run(loans, { rollover: true, extra: extraCash, lump: lumpSum, strategy: other });
    return {
      base, plan, alt, altStrategy: other,
      interestSaved: base.totalInterest - plan.totalInterest,
      monthsSaved: base.cleared && plan.cleared ? base.months - plan.months : null
    };
  }

  /* ------------------------------ View ------------------------------ */

  function render(root) {
    const { fmt, esc } = FT.ui;
    const L = FT.Loans;
    const st = FT.Storage.state;
    const loans = st.loans;

    if (!loans.length) {
      root.innerHTML = `<div class="view-head"><h2>Debt Avalanche Simulator</h2></div>
        <div class="panel"><p class="empty">Add at least one loan on the Loans tab to run the simulator.</p></div>`;
      root.onclick = null; root.onchange = null;
      return;
    }

    const surplus = FT.Budget.summary(st).surplus;
    const { base, plan, alt, altStrategy, interestSaved, monthsSaved } = compare(loans, extra, lump, strategy);
    const snow = strategy === 'snowball';
    const sName = snow ? 'Snowball' : 'Avalanche';
    const aName = snow ? 'Avalanche' : 'Snowball';
    const totalEmi = loans.reduce((s, l) => s + l.emi, 0);
    const sliderMax = Math.max(100000, Math.ceil((Math.max(surplus, 0) * 2) / 5000) * 5000);

    // Priority order = highest rate first (avalanche) or smallest balance first (snowball)
    const prio = plan.loans.slice().sort(snow ? (a, b) => a.balance - b.balance : (a, b) => b.rate - a.rate);
    const baseBy = (id) => base.loans.find((x) => x.id === id);
    const closeOrder = plan.loans.filter((l) => l.paidMonth !== null && l.paidMonth > 0).sort((a, b) => a.paidMonth - b.paidMonth);
    const firstOpen = prio.find((l) => l.paidMonth !== 0);

    const rows = prio.map((l, i) => {
      const b = baseBy(l.id);
      const saved = b.interest - l.interest;
      const rank = closeOrder.findIndex((x) => x.id === l.id);
      return `<tr class="${firstOpen && l.id === firstOpen.id ? 'row-selected' : ''}">
        <td>${i + 1}</td><td><strong>${esc(l.name)}</strong>${firstOpen && l.id === firstOpen.id ? '<div class="muted small">⚡ gets the extra cash first</div>' : ''}</td>
        <td class="num">${l.rate}%</td><td class="num">${fmt(l.balance)}</td><td class="num">${fmt(l.emi)}</td>
        <td>${esc(b.label)}</td><td><strong>${esc(l.label)}</strong></td>
        <td class="num ${saved >= 0 ? 'pos' : 'neg'}">${fmt(saved)}</td><td class="num">${rank >= 0 ? rank + 1 : '—'}</td></tr>`;
    }).join('');

    const steps = closeOrder.map((l) => `<li><strong>${esc(l.label)}</strong> — ${esc(l.name)} is paid off; its ${fmt(l.emi)} EMI now rolls into the next loan in the ${snow ? 'smallest-balance' : 'highest-rate'} order.</li>`).join('');

    root.innerHTML = `
      <div class="view-head"><h2>Debt Payoff Simulator</h2></div>
      <div class="panel">
        <div class="form-inline">
          <label class="field"><span>Strategy</span>
            <select id="sim-strategy">
              <option value="avalanche" ${snow ? '' : 'selected'}>Avalanche — highest interest rate first (saves most interest)</option>
              <option value="snowball" ${snow ? 'selected' : ''}>Snowball — smallest balance first (quicker wins)</option>
            </select></label>
          <label class="field"><span>Extra payment every month (₹)</span>
            <input type="number" id="sim-extra" min="0" step="500" value="${extra}"></label>
          <label class="field"><span>One-time lump sum now (₹, optional)</span>
            <input type="number" id="sim-lump" min="0" step="1000" value="${lump}"></label>
        </div>
        <input type="range" id="sim-extra-range" min="0" max="${sliderMax}" step="500" value="${Math.min(extra, sliderMax)}" aria-label="Extra monthly payment" style="padding:0">
        <div class="btn-row" style="margin-top:.6rem"><button class="btn sm" data-action="surplus">Use my monthly surplus (${fmt(Math.max(0, Math.floor(surplus / 500) * 500))})</button>
          <button class="btn sm" data-action="zero">Reset</button></div>
        <p class="muted small">Total paid toward debt each month: <strong>${fmt(totalEmi + extra)}</strong> (EMIs ${fmt(totalEmi)} + extra ${fmt(extra)}).
          Compared with paying each loan on its own EMI. Loan-level prepayment settings on the Loans tab are not used here.</p>
        ${extra > Math.max(0, surplus) ? `<p class="alert">⚠ This extra amount is more than your current monthly surplus (${fmt(surplus)}).</p>` : ''}
        ${!base.cleared ? '<p class="alert">⚠ At least one loan\'s EMI does not cover its interest, so it never ends on EMIs alone.</p>' : ''}
      </div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Debt-free (${sName})</div><div class="value pos">${plan.cleared ? esc(L.monthLabel(plan.months)) : 'Never'}</div><div class="muted small">${plan.cleared ? plan.months + ' months' : ''}</div></div>
        <div class="card"><div class="label">Debt-free (EMIs only)</div><div class="value">${base.cleared ? esc(L.monthLabel(base.months)) : 'Never'}</div><div class="muted small">${base.cleared ? base.months + ' months' : ''}</div></div>
        <div class="card"><div class="label">Months Saved</div><div class="value pos">${monthsSaved === null ? (plan.cleared ? 'All' : '—') : monthsSaved}</div></div>
        <div class="card"><div class="label">Interest Saved</div><div class="value pos">${fmt(interestSaved)}</div>
          <div class="muted small">${fmt(plan.totalInterest)} vs ${fmt(base.totalInterest)}</div></div>
      </div>
      <div class="panel"><h3>${sName} vs ${aName}</h3>
        <p class="muted small">Same extra cash and lump sum, different order.
          ${sName}: <strong>${plan.cleared ? plan.months + ' months' : 'never'}</strong>, interest ${fmt(plan.totalInterest)} ·
          ${aName}: <strong>${alt.cleared ? alt.months + ' months' : 'never'}</strong>, interest ${fmt(alt.totalInterest)}.
          ${plan.totalInterest > alt.totalInterest + 1 ? `${aName} would save ${fmt(plan.totalInterest - alt.totalInterest)} of interest.`
            : alt.totalInterest > plan.totalInterest + 1 ? `${sName} saves ${fmt(alt.totalInterest - plan.totalInterest)} more interest than ${aName}.` : 'Both cost about the same.'}</p></div>
      <div class="panel"><h3>Payoff Priority (${snow ? 'smallest balance' : 'highest rate'} first)</h3><div class="table-wrap"><table>
        <thead><tr><th>#</th><th>Loan</th><th class="num">Rate</th><th class="num">Balance</th><th class="num">EMI</th><th>Closes (EMIs only)</th><th>Closes (${sName})</th><th class="num">Interest saved</th><th class="num">Payoff order</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
        ${steps ? `<h4>Snowballing EMIs</h4><ol>${steps}</ol>` : ''}</div>
      <div class="grid-2">
        <div class="panel"><h3>Total Debt Over Time</h3><div class="chart-box"><canvas id="c-sim-bal" data-height="280"></canvas></div></div>
        <div class="panel"><h3>Payoff Timeline (${sName})</h3><div class="chart-box"><canvas id="c-sim-gantt" data-height="200"></canvas></div></div>
      </div>`;

    // Debt balance projection (pad the shorter series so both span the same horizon)
    const horizon = Math.min(600, Math.max(plan.cleared ? plan.months : 0, base.cleared ? base.months : 0, 12));
    const pad = (arr) => { const out = arr.slice(0, horizon + 1); while (out.length < horizon + 1) out.push(arr[arr.length - 1] || 0); return out; };
    FT.Charts.multiLine(root.querySelector('#c-sim-bal'),
      Array.from({ length: horizon + 1 }, (_, i) => (i === 0 ? 'Now' : L.monthLabel(i))),
      [{ name: 'EMIs only', values: pad(base.series), color: '#64748b' }, { name: sName, values: pad(plan.series), color: '#22c55e' }]);
    FT.Charts.payoffTimeline(root.querySelector('#c-sim-gantt'), plan.loans);

    const setExtra = (v) => { extra = Number.isFinite(v) && v >= 0 ? v : 0; FT.App.render(); };
    root.oninput = (e) => { if (e.target.id === 'sim-extra-range') root.querySelector('#sim-extra').value = e.target.value; };
    root.onchange = (e) => {
      if (e.target.id === 'sim-strategy') { strategy = e.target.value === 'snowball' ? 'snowball' : 'avalanche'; FT.App.render(); }
      else if (e.target.id === 'sim-extra' || e.target.id === 'sim-extra-range') setExtra(Number(e.target.value));
      else if (e.target.id === 'sim-lump') { const v = Number(e.target.value); lump = Number.isFinite(v) && v >= 0 ? v : 0; FT.App.render(); }
    };
    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      if (b.dataset.action === 'surplus') setExtra(Math.max(0, Math.floor(surplus / 500) * 500));
      else if (b.dataset.action === 'zero') { lump = 0; setExtra(0); }
    };
  }

  FT.Simulator = { run, compare, render };
})();
