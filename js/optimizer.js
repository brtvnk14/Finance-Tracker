/*
 * optimizer.js — Home (any) loan optimizer.
 *
 * Compares ways of paying a loan off faster — extra monthly payment, yearly EMI
 * step-up, a lump-sum now, an annual lump-sum (bonus) — and checks whether
 * refinancing at a lower rate is worth the fee.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});
  const MAX_MONTHS = 1200;

  // UI state (kept while the page is open)
  const ui = { loanId: null, extra: 5000, step: 5, lump: 0, annual: 0, newRate: '', feePct: 0.5 };

  /**
   * Month-by-month payoff of one loan.
   *  extra       — extra paid every month
   *  stepUpPct   — EMI grows by this % every 12 months
   *  lump        — one-time prepayment now
   *  annualLump  — prepayment at the end of every 12th month (e.g. a bonus)
   *  rate        — annual rate % to use (defaults to the loan's own)
   */
  function simulate(loan, { extra = 0, stepUpPct = 0, lump = 0, annualLump = 0, rate = loan.rate } = {}) {
    const r = rate / 1200;
    let bal = Math.max(0, loan.balance - lump);
    let totalInterest = 0, months = 0;
    const series = [loan.balance];
    if (lump > 0) series.push(bal);

    for (let m = 1; m <= MAX_MONTHS && bal > 0.5; m++) {
      const interest = bal * r;
      const emiNow = loan.emi * Math.pow(1 + stepUpPct / 100, Math.floor((m - 1) / 12));
      const pay = Math.min(bal + interest, emiNow + extra);
      bal = bal + interest - pay;
      totalInterest += interest;
      if (annualLump > 0 && m % 12 === 0) bal = Math.max(0, bal - annualLump);
      if (bal < 0.5) bal = 0;
      months = m;
      series.push(bal);
      if (m >= 600 && bal > loan.balance * 2) break; // balance is growing: the EMI can't cover the interest
    }
    return { months, totalInterest, series, cleared: bal <= 0.5 };
  }

  /** EMI that repays `balance` in `months` at `annualPct`. */
  function emiFor(balance, annualPct, months) {
    const r = annualPct / 1200;
    if (months <= 0) return balance;
    return r === 0 ? balance / months : (balance * r) / (1 - Math.pow(1 + r, -months));
  }

  /** All scenarios for a loan with the given inputs (only those the user filled in). */
  function scenarios(loan, o) {
    const base = simulate(loan);
    const list = [{ key: 'base', name: 'Current plan (EMI only)', res: base }];
    const add = (key, name, opts) => list.push({ key, name, res: simulate(loan, opts), opts });
    const active = [];
    if (o.extra > 0) { add('extra', `Extra ₹${Math.round(o.extra).toLocaleString('en-IN')} every month`, { extra: o.extra }); active.push('extra'); }
    if (o.step > 0) { add('step', `Increase EMI ${o.step}% every year`, { stepUpPct: o.step }); active.push('step'); }
    if (o.lump > 0) { add('lump', `One-time lump sum ₹${Math.round(o.lump).toLocaleString('en-IN')} now`, { lump: o.lump }); active.push('lump'); }
    if (o.annual > 0) { add('annual', `Yearly bonus prepayment ₹${Math.round(o.annual).toLocaleString('en-IN')}`, { annualLump: o.annual }); active.push('annual'); }
    if (active.length >= 2) {
      add('all', 'All of the above together', { extra: o.extra, stepUpPct: o.step, lump: o.lump, annualLump: o.annual });
    }
    list.forEach((s) => {
      s.interestSaved = base.totalInterest - s.res.totalInterest;
      s.monthsSaved = base.cleared && s.res.cleared ? base.months - s.res.months : null;
    });
    return list;
  }

  /** Refinance check: new rate, one-time fee as % of balance. */
  function refinance(loan, newRate, feePct) {
    const base = simulate(loan);
    const fee = (loan.balance * feePct) / 100;
    const same = simulate(loan, { rate: newRate });                    // same EMI, lower rate → finish sooner
    const emiSameTenure = base.cleared ? emiFor(loan.balance, newRate, base.months) : null;
    const monthlyNow = (loan.balance * loan.rate) / 1200, monthlyNew = (loan.balance * newRate) / 1200;
    const monthlySaving = monthlyNow - monthlyNew;
    return {
      fee, same, emiSameTenure, monthlySaving,
      interestSaved: base.totalInterest - same.totalInterest,
      netSaving: base.totalInterest - same.totalInterest - fee,
      breakEven: monthlySaving > 0 ? Math.ceil(fee / monthlySaving) : null
    };
  }

  function render(root) {
    const { fmt, esc } = FT.ui;
    const L = FT.Loans;
    const st = FT.Storage.state;
    const loans = st.loans.filter((l) => l.balance > 0.5);

    if (!loans.length) {
      root.innerHTML = `<div class="view-head"><h2>Loan Optimizer</h2></div><div class="panel"><p class="empty">Add a loan with an outstanding balance on the Loans tab to optimize it.</p></div>`;
      root.onclick = null; root.onchange = null;
      return;
    }
    if (!loans.some((l) => l.id === ui.loanId)) ui.loanId = (loans.find((l) => l.type === 'home') || loans[0]).id;
    const loan = loans.find((l) => l.id === ui.loanId);
    const surplus = FT.Budget.summary(st).surplus;

    const list = scenarios(loan, ui);
    const base = list[0];
    const best = list.slice(1).reduce((b, s) => (!b || s.interestSaved > b.interestSaved ? s : b), null);
    const label = (s) => (s.res.cleared ? L.monthLabel(s.res.months) : 'Never');

    const rows = list.map((s) => `<tr class="${best && s.key === best.key ? 'row-selected' : ''}">
      <td><strong>${esc(s.name)}</strong>${best && s.key === best.key ? '<div class="muted small">⭐ biggest saving</div>' : ''}</td>
      <td class="num">${s.res.cleared ? s.res.months : 'Never'}</td><td>${esc(label(s))}</td>
      <td class="num">${fmt(s.res.totalInterest)}</td>
      <td class="num pos">${s.key === 'base' ? '—' : fmt(s.interestSaved)}</td>
      <td class="num pos">${s.key === 'base' ? '—' : s.monthsSaved === null ? '—' : s.monthsSaved}</td></tr>`).join('');

    // Refinance
    const nr = ui.newRate === '' ? null : Number(ui.newRate);
    const rf = nr !== null && nr >= 0 && nr < loan.rate ? refinance(loan, nr, ui.feePct) : null;

    // Chart: balance over time, current vs best
    const compare = best || base;
    const horizon = Math.min(600, Math.max(base.res.cleared ? base.res.months : 0, 12) + 1);
    const pad = (arr) => { const out = arr.slice(0, horizon + 1); while (out.length < horizon + 1) out.push(arr[arr.length - 1] || 0); return out; };

    const loanOpts = loans.map((l) => `<option value="${esc(l.id)}" ${l.id === loan.id ? 'selected' : ''}>${esc(l.name)} — ${fmt(l.balance)} @ ${l.rate}%</option>`).join('');
    root.innerHTML = `
      <div class="view-head"><h2>Loan Optimizer</h2></div>
      <div class="panel">
        <label class="field" style="max-width:480px"><span>Loan to optimize</span><select id="opt-loan">${loanOpts}</select></label>
        <div class="form-inline">
          <label class="field"><span>Extra every month (₹)</span><input type="number" id="opt-extra" min="0" step="500" value="${ui.extra}"></label>
          <label class="field"><span>Raise EMI every year by (%)</span><input type="number" id="opt-step" min="0" max="30" step="1" value="${ui.step}"></label>
          <label class="field"><span>Lump sum now (₹)</span><input type="number" id="opt-lump" min="0" step="10000" value="${ui.lump}"></label>
          <label class="field"><span>Yearly bonus prepayment (₹)</span><input type="number" id="opt-annual" min="0" step="10000" value="${ui.annual}"></label>
        </div>
        <p class="muted small">Your monthly surplus is <strong>${fmt(surplus)}</strong>. Interest is cut most by paying principal early — every ₹ prepaid at ${loan.rate}% saves about ${(loan.rate / 100).toFixed(3)} a year, compounding.
        Check your loan agreement for prepayment charges (usually none on floating-rate home loans).</p>
        ${extraWarn(ui.extra, surplus, fmt)}
      </div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Debt-free (current)</div><div class="value">${esc(label(base))}</div><div class="muted small">${base.res.cleared ? base.res.months + ' months' : ''}</div></div>
        <div class="card"><div class="label">Debt-free (best option)</div><div class="value pos">${best ? esc(label(best)) : '—'}</div><div class="muted small">${best && best.monthsSaved !== null ? best.monthsSaved + ' months sooner' : ''}</div></div>
        <div class="card"><div class="label">Interest you'd save</div><div class="value pos">${best ? fmt(best.interestSaved) : '—'}</div></div>
        <div class="card"><div class="label">Interest on current plan</div><div class="value neg">${fmt(base.res.totalInterest)}</div></div>
      </div>
      <div class="panel"><h3>Scenario Comparison — ${esc(loan.name)}</h3><div class="table-wrap"><table>
        <thead><tr><th>Option</th><th class="num">Months</th><th>Debt-free by</th><th class="num">Total interest</th><th class="num">Interest saved</th><th class="num">Months saved</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
        ${list.length === 1 ? '<p class="muted">Fill in at least one option above (extra monthly, yearly raise, lump sum or bonus) to compare.</p>' : ''}</div>
      <div class="panel"><h3>Loan Balance Over Time</h3><div class="chart-box"><canvas id="c-opt" data-height="280"></canvas></div></div>
      <div class="panel"><h3>Refinance / Balance-Transfer Check</h3>
        <div class="form-inline">
          <label class="field"><span>New interest rate (% p.a.)</span><input type="number" id="opt-newrate" min="0" max="${loan.rate}" step="0.05" placeholder="below ${loan.rate}" value="${esc(ui.newRate)}"></label>
          <label class="field"><span>Processing fee (% of balance)</span><input type="number" id="opt-fee" min="0" max="5" step="0.1" value="${ui.feePct}"></label>
        </div>
        ${rf ? `<div class="cards small-cards" style="margin-top:.8rem">
          <div class="card"><div class="label">Monthly interest saved</div><div class="value pos">${fmt(rf.monthlySaving)}</div></div>
          <div class="card"><div class="label">One-time fee</div><div class="value neg">${fmt(rf.fee)}</div></div>
          <div class="card"><div class="label">Break-even</div><div class="value">${rf.breakEven === null ? '—' : rf.breakEven + ' months'}</div></div>
          <div class="card"><div class="label">Net saving over the loan</div><div class="value ${rf.netSaving >= 0 ? 'pos' : 'neg'}">${fmt(rf.netSaving)}</div></div></div>
          <p>${rf.netSaving > 0
            ? `✅ Refinancing at <strong>${nr}%</strong> keeps your EMI of ${fmt(loan.emi)} and clears the loan <strong>${rf.same.cleared && base.res.cleared ? base.res.months - rf.same.months : '—'} months sooner</strong>, saving ${fmt(rf.interestSaved)} in interest (${fmt(rf.netSaving)} after the fee).
               ${rf.emiSameTenure ? `Or keep the same end date and lower your EMI to about <strong>${fmt(rf.emiSameTenure)}</strong>.` : ''}`
            : `❌ After the fee, refinancing at ${nr}% would not save money.`}</p>`
          : '<p class="muted">Enter a lower rate than your current ' + loan.rate + '% to see whether switching lenders pays off. Also ask your current lender for a rate reduction — it is free.</p>'}
      </div>`;

    FT.Charts.multiLine(root.querySelector('#c-opt'),
      Array.from({ length: horizon + 1 }, (_, i) => (i === 0 ? 'Now' : L.monthLabel(i))),
      [{ name: 'Current plan', values: pad(base.res.series), color: '#64748b' },
        ...(best ? [{ name: best.name.length > 34 ? best.name.slice(0, 33) + '…' : best.name, values: pad(compare.res.series), color: '#22c55e' }] : [])]);

    const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; };
    root.onclick = null;
    root.onchange = (e) => {
      const id = e.target.id;
      if (id === 'opt-loan') ui.loanId = e.target.value;
      else if (id === 'opt-extra') ui.extra = num(e.target.value, 0, 1e8);
      else if (id === 'opt-step') ui.step = num(e.target.value, 0, 30);
      else if (id === 'opt-lump') ui.lump = num(e.target.value, 0, 1e9);
      else if (id === 'opt-annual') ui.annual = num(e.target.value, 0, 1e9);
      else if (id === 'opt-newrate') ui.newRate = e.target.value === '' ? '' : String(num(e.target.value, 0, 100));
      else if (id === 'opt-fee') ui.feePct = num(e.target.value, 0, 5);
      else return;
      FT.App.render();
    };
  }

  function extraWarn(extra, surplus, fmt) {
    return extra > Math.max(0, surplus) ? `<p class="alert">⚠ An extra ${fmt(extra)}/month is more than your current surplus (${fmt(surplus)}).</p>` : '';
  }

  FT.Optimizer = { simulate, scenarios, refinance, emiFor, render };
})();
