/*
 * reports.js — Debt, Loan, Asset and Net Worth reports
 * with CSV / JSON export.
 *
 * A report = { id, title, sections: [{ title, cols: [{h, t}], rows: [[...]] }] }
 * where column type t is 'text' | 'money' | 'pct' | 'int'.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const M = (h) => ({ h, t: 'money' });
  const P = (h) => ({ h, t: 'pct' });
  const I = (h) => ({ h, t: 'int' });
  const T = (h) => ({ h, t: 'text' });
  const r2 = (n) => Math.round(n * 100) / 100;

  function build(id, state, opts = {}) {
    const L = FT.Loans, nw = FT.NetWorth.compute(state), inv = FT.Investments;
    switch (id) {
      case 'debt': {
        const tot = L.totals(state.loans);
        const base = L.simulate(state.loans);
        return {
          id, title: 'Debt Summary', sections: [
            {
              title: 'Overview', cols: [T('Metric'), M('Value')],
              rows: [['Total debt', tot.debt], ['Total monthly EMI', tot.emi], ['Original borrowed', tot.original], ['Repaid so far', tot.paid]]
            },
            {
              title: 'Debt-free progress', cols: [T('Metric'), P('Value')], rows: [['Debt free %', tot.debtFreePct]]
            },
            {
              title: 'Loans', cols: [T('Loan'), M('Balance'), P('Rate %'), M('EMI'), T('Closes (current plan)')],
              rows: state.loans.map((l) => [l.name, l.balance, l.rate, l.emi, base.loans.find((x) => x.id === l.id).label])
            },
            {
              title: 'Debt-free date', cols: [T('Metric'), T('Value')],
              rows: [['Debt-free by', base.cleared ? L.monthLabel(base.months) : 'Never'], ['Months to debt-free', base.cleared ? base.months : 'n/a'], ['Total interest remaining', Math.round(base.totalInterest)]]
            }
          ]
        };
      }
      case 'loans':
        return {
          id, title: 'Loan Report', sections: [{
            title: 'Loan details',
            cols: [T('Loan'), T('Type'), T('Lender'), M('Original'), M('Outstanding'), P('Paid %'), P('Rate %'), M('EMI'), T('Start date'), I('Months left'), M('Interest remaining'), M('Total remaining payments')],
            rows: state.loans.map((l) => {
              const s = L.schedule(l);
              return [l.name, L.typeLabel(l.type), l.lender, l.original, l.balance,
                l.original > 0 ? ((l.original - l.balance) / l.original) * 100 : 0, l.rate, l.emi, l.startDate || '—',
                s.neverClears ? 0 : s.months, s.totalInterest, s.totalPaid];
            })
          }]
        };
      case 'assets': {
        const p = inv.portfolio(state);
        return {
          id, title: 'Asset Report', sections: [
            { title: 'Asset allocation', cols: [T('Asset'), M('Value'), P('Share %')], rows: nw.assets.map((a) => [a.name, a.value, nw.totalAssets > 0 ? (a.value / nw.totalAssets) * 100 : 0]).concat([['Total', nw.totalAssets, 100]]) },
            { title: 'Bank accounts', cols: [T('Account'), T('Bank'), T('Type'), M('Balance')],
              rows: state.accounts.map((a) => [a.name, a.bank, FT.Accounts.TYPES.find((x) => x.value === a.type).label, a.balance]) },
            { title: 'Holdings', cols: [T('Name'), T('Type'), M('Invested'), M('Current'), M('Gain / Loss'), P('Gain %')],
              rows: state.investments.map((i) => { const iv = inv.invested(i), v = inv.value(i); return [i.type === 'stock' ? (i.symbol || i.name) : i.name, inv.typeLabel(i.type), iv, v, v - iv, iv > 0 ? ((v - iv) / iv) * 100 : 0]; }) },
            { title: 'Portfolio summary', cols: [M('Invested'), M('Current'), M('Gain / Loss'), P('Gain %')], rows: [[p.invested, p.current, p.gain, p.gainPct]] }
          ]
        };
      }
      case 'annual': {
        const y = String(opts.year || new Date().getFullYear());
        const E = FT.Expenses;
        const tx = state.expenses.filter((x) => x.date.slice(0, 4) === y);
        const inc = tx.filter((x) => x.type === 'income'), exp = tx.filter(E.isExpense);
        const total = (a) => a.reduce((sum, x) => sum + x.amount, 0);
        const group = (a, key) => { const m = {}; a.forEach((x) => { const k = key(x); m[k] = (m[k] || 0) + x.amount; }); return Object.entries(m).sort((p, q) => q[1] - p[1]); };
        const income = total(inc), spent = total(exp);
        const typeOf = (id2) => (state.investments.find((i) => i.id === id2) || {}).type;
        const sips = exp.filter((x) => x.source === 'sip');
        const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

        const monthly = MN.map((name, i) => {
          const key = `${y}-${String(i + 1).padStart(2, '0')}`;
          const mi = inc.filter((x) => x.date.slice(0, 7) === key), me = exp.filter((x) => x.date.slice(0, 7) === key);
          return [name, total(mi), total(me), total(me.filter((x) => x.source === 'sip')), total(mi) - total(me)];
        });

        // Loan repayments in the year (from recorded EMI payments)
        const loanRows = state.loans.map((l) => {
          const ps = (l.payments || []).filter((p) => p.date.slice(0, 4) === y);
          return [l.name, ps.reduce((sum, p) => sum + p.amount, 0), ps.reduce((sum, p) => sum + p.interest, 0), ps.reduce((sum, p) => sum + p.principal, 0)];
        }).filter((r) => r[1] > 0);

        // Tax-saving summary (illustrative, 80C-style)
        const lic = total(exp.filter((x) => /^(lic|life insurance)$/i.test(x.category)));
        const ppfEpf = total(sips.filter((x) => ['ppf', 'epf'].includes(typeOf(x.refId))));
        const nps = total(sips.filter((x) => typeOf(x.refId) === 'nps'));
        const homeLoans = state.loans.filter((l) => l.type === 'home');
        const hp = homeLoans.flatMap((l) => (l.payments || []).filter((p) => p.date.slice(0, 4) === y));
        const homePrincipal = hp.reduce((sum, p) => sum + Math.max(0, p.principal), 0), homeInterest = hp.reduce((sum, p) => sum + p.interest, 0);
        const c80 = lic + ppfEpf + homePrincipal;
        const L80 = 150000, LNPS = 50000, LHOME = 200000;

        return {
          id, title: `Annual Report ${y}`, notes: [
            'Tax figures are illustrative: they use only what you have recorded in this app, with common Indian limits (80C ₹1.5L, NPS 80CCD(1B) ₹50K, home-loan interest 24(b) ₹2L). Rules change and depend on your regime — confirm with a tax professional.',
            'PPF/EPF/NPS contributions count only if recorded as SIPs or recurring SIP rules into those holdings. Employer EPF and payroll deductions are not tracked.'],
          sections: [
            { title: 'Year at a glance', cols: [T('Metric'), M('Amount')], rows: [
              ['Total income', income], ['Total spending (incl. EMIs & SIPs)', spent], ['Net (income − spending)', income - spent],
              ['Invested through SIPs', total(sips)], ['Savings rate (SIPs + net) % of income', income > 0 ? ((total(sips) + Math.max(0, income - spent)) / income) * 100 : 0]] },
            { title: 'Income by category', cols: [T('Category'), M('Amount'), P('Share %')], rows: group(inc, (x) => x.category).map(([k, v]) => [k, v, income > 0 ? (v / income) * 100 : 0]) },
            { title: 'Spending by category', cols: [T('Category'), M('Amount'), P('Share %')], rows: group(exp, (x) => x.category).map(([k, v]) => [k, v, spent > 0 ? (v / spent) * 100 : 0]) },
            { title: 'Month by month', cols: [T('Month'), M('Income'), M('Spending'), M('SIPs'), M('Net')], rows: monthly.concat([['Total', income, spent, total(sips), income - spent]]) },
            { title: 'Investments made (SIPs)', cols: [T('Holding'), T('Type'), M('Amount')],
              rows: group(sips, (x) => x.refId).map(([k, v]) => { const i = state.investments.find((z) => z.id === k); return [i ? i.name : '(removed)', i ? inv.typeLabel(i.type) : '', v]; }) },
            { title: 'Loan repayments recorded', cols: [T('Loan'), M('Total paid'), M('Interest'), M('Principal')], rows: loanRows },
            { title: 'Tax-saving summary (illustrative)', cols: [T('Item'), M('Amount'), M('Limit'), M('Counted'), M('Room left')], rows: [
              ['LIC / life insurance premiums', lic, '', '', ''],
              ['PPF / EPF contributions (recorded)', ppfEpf, '', '', ''],
              ['Home loan principal repaid', homePrincipal, '', '', ''],
              ['Section 80C total', c80, L80, Math.min(c80, L80), Math.max(0, L80 - c80)],
              ['NPS — extra 80CCD(1B)', nps, LNPS, Math.min(nps, LNPS), Math.max(0, LNPS - nps)],
              ['Home loan interest — 24(b)', homeInterest, LHOME, Math.min(homeInterest, LHOME), Math.max(0, LHOME - homeInterest)]] }
          ]
        };
      }
      case 'review': {
        const y = String(opts.year || new Date().getFullYear()), py = String(Number(y) - 1);
        const E = FT.Expenses;
        const yearTx = (yr) => state.expenses.filter((x) => x.date.slice(0, 4) === yr);
        const total = (a) => a.reduce((sum, x) => sum + x.amount, 0);
        const byCat = (a) => { const m = {}; a.forEach((x) => { m[x.category] = (m[x.category] || 0) + x.amount; }); return m; };
        const tx = yearTx(y), ptx = yearTx(py);
        const inc = tx.filter((x) => x.type === 'income'), exp = tx.filter(E.isExpense), pexp = ptx.filter(E.isExpense);
        const income = total(inc), spent = total(exp), sips = total(exp.filter((x) => x.source === 'sip'));
        const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const perMonth = MN.map((name, i) => { const k = `${y}-${String(i + 1).padStart(2, '0')}`; return [name, total(exp.filter((x) => x.date.slice(0, 7) === k))]; });
        const active = perMonth.filter((m) => m[1] > 0);
        const high = active.slice().sort((a, b) => b[1] - a[1])[0], low = active.slice().sort((a, b) => a[1] - b[1])[0];
        const cats = Object.entries(byCat(exp)).sort((a, b) => b[1] - a[1]);
        const prevCats = byCat(pexp);
        const big = exp.filter((x) => x.source !== 'sip' && x.source !== 'emi').sort((a, b) => b.amount - a.amount).slice(0, 5);
        // Net worth: from the last snapshot before the year (or the first in it) to the last one in the year
        const snaps = state.snapshots;
        const before = snaps.filter((s) => s.date.slice(0, 4) < y).pop() || snaps.find((s) => s.date.slice(0, 4) === y);
        const after = snaps.filter((s) => s.date.slice(0, 4) <= y).pop();
        const have = before && after && after.date > before.date;
        const pays = state.loans.flatMap((l) => (l.payments || []).filter((p) => p.date.slice(0, 4) === y));
        const prepaid = state.loans.reduce((sum, l) => sum + (l.prepayments || []).filter((p) => p.date.slice(0, 4) === y).reduce((s2, p) => s2 + p.amount, 0), 0);
        const sumP = (k) => pays.reduce((sum, p) => sum + p[k], 0);
        return {
          id, title: `Year in Review ${y}`, notes: [
            'Built from the transactions, EMI payments and monthly net-worth snapshots recorded in this app; anything not recorded is not counted. Savings rate = (SIPs + money left over) as a share of income.',
            'Interest "saved" is not estimated here — see the Loan Optimizer and Payoff Simulator for what extra payments save.'],
          sections: [
            { title: 'Highlights', cols: [T('Metric'), T('Value')], rows: [
              ['Total income', FT.ui.fmt(income)], ['Total spending (incl. EMIs & SIPs)', FT.ui.fmt(spent)], ['Left over', FT.ui.fmt(income - spent)],
              ['Savings rate', income > 0 ? FT.ui.pct(((sips + Math.max(0, income - spent)) / income) * 100, 1) : 'n/a'],
              ['Biggest spending category', cats[0] ? `${cats[0][0]} (${FT.ui.fmt(cats[0][1])})` : 'n/a'],
              ['Highest-spending month', high ? `${high[0]} (${FT.ui.fmt(high[1])})` : 'n/a'], ['Lowest-spending month', low ? `${low[0]} (${FT.ui.fmt(low[1])})` : 'n/a'],
              ['Average monthly spending', active.length ? FT.ui.fmt(spent / active.length) : 'n/a']] },
            { title: 'Net worth and debt over the year', cols: [T('Metric'), M('Start'), M('End'), M('Change')], rows: have ? [
              ['Assets', before.assets, after.assets, after.assets - before.assets], ['Debt', before.debt, after.debt, after.debt - before.debt],
              ['Net worth', before.netWorth, after.netWorth, after.netWorth - before.netWorth]] : [] },
            { title: 'Loan repayments', cols: [T('Metric'), M('Amount')], rows: pays.length || prepaid ? [
              ['Total EMIs recorded', sumP('amount')], ['Interest paid', sumP('interest')], ['Principal repaid', sumP('principal')], ['Extra prepayments', prepaid]] : [] },
            { title: `Spending by category (vs ${py})`, cols: [T('Category'), M(y), M(py), P('Change %')],
              rows: cats.map(([k, v]) => [k, v, prevCats[k] || 0, prevCats[k] > 0 ? ((v - prevCats[k]) / prevCats[k]) * 100 : 0]) },
            { title: 'Largest single expenses', cols: [T('Date'), T('Category'), T('Note'), M('Amount')], rows: big.map((x) => [x.date, x.category, x.note || '', x.amount]) },
            { title: 'Spending by month', cols: [T('Month'), M('Spending')], rows: perMonth }
          ]
        };
      }
      case 'networth':
        return {
          id, title: 'Net Worth Report', sections: [
            { title: 'Assets', cols: [T('Asset'), M('Value')], rows: nw.assets.map((a) => [a.name, a.value]).concat([['Total assets', nw.totalAssets]]) },
            { title: 'Liabilities', cols: [T('Liability'), M('Balance')], rows: nw.liabilities.map((a) => [a.name, a.value]).concat([['Total liabilities', nw.totalLiabilities]]) },
            { title: 'Net worth', cols: [T('Metric'), M('Value')], rows: [['Net worth', nw.netWorth]] },
            { title: 'Monthly history', cols: [T('Date'), M('Assets'), M('Debt'), M('Net worth')],
              rows: state.snapshots.map((s) => [s.date, s.assets, s.debt, s.netWorth]) }
          ]
        };
    }
    throw new Error('Unknown report: ' + id);
  }

  const REPORTS = [
    { id: 'debt', label: 'Debt Summary' }, { id: 'loans', label: 'Loan Report' }, { id: 'assets', label: 'Asset Report' },
    { id: 'networth', label: 'Net Worth Report' }, { id: 'annual', label: 'Annual & Tax Report' }, { id: 'review', label: 'Year in Review' }
  ];

  /* ------------------------------ Export ------------------------------ */

  function csvCell(v) {
    const s = typeof v === 'number' ? String(r2(v)) : String(v == null ? '' : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(report) {
    const lines = [csvCell(report.title)];
    report.sections.forEach((sec) => {
      lines.push('', csvCell(sec.title), sec.cols.map((c) => csvCell(c.h)).join(','));
      sec.rows.forEach((r) => lines.push(r.map(csvCell).join(',')));
    });
    (report.notes || []).forEach((n) => lines.push('', csvCell('Note: ' + n)));
    return lines.join('\r\n');
  }

  function toJSON(report) {
    const out = { report: report.title, generated: new Date().toISOString() };
    if (report.notes) out.notes = report.notes;
    report.sections.forEach((sec) => {
      out[sec.title] = sec.rows.map((r) => {
        const o = {};
        sec.cols.forEach((c, i) => { o[c.h] = typeof r[i] === 'number' ? r2(r[i]) : r[i]; });
        return o;
      });
    });
    return JSON.stringify(out, null, 2);
  }

  function exportReport(id, kind) {
    const rep = build(id, FT.Storage.state, { year: reportYear });
    const stamp = new Date().toISOString().slice(0, 10);
    if (kind === 'csv') FT.Storage.download(`${id}-report-${stamp}.csv`, '﻿' + toCSV(rep), 'text/csv');
    else FT.Storage.download(`${id}-report-${stamp}.json`, toJSON(rep));
  }

  /* ------------------------------ View ------------------------------ */

  let current = 'debt';
  let reportYear = String(new Date().getFullYear());

  function cell(v, t) {
    const { fmt, pct } = FT.ui;
    if (typeof v !== 'number') return FT.ui.esc(v);
    return t === 'money' ? fmt(v) : t === 'pct' ? pct(v, 2) : t === 'int' ? String(Math.round(v)) : String(r2(v));
  }

  function render(root) {
    const rep = build(current, FT.Storage.state, { year: reportYear });
    const esc = FT.ui.esc;
    root.innerHTML = `
      <div class="view-head"><h2>Reports</h2>
        <div><button class="btn" data-action="csv">⬇ CSV</button> <button class="btn" data-action="json">⬇ JSON</button>
        <button class="btn" data-action="print">🖨 Print / Save as PDF</button></div></div>
      <div class="tabs sub">${REPORTS.map((r) => `<button class="${r.id === current ? 'active' : ''}" data-action="pick" data-id="${r.id}">${r.label}</button>`).join('')}</div>
      ${current === 'annual' || current === 'review' ? `<div class="btn-row" style="margin-bottom:1rem"><button class="btn sm" data-action="year-prev">◀</button>
        <input type="number" id="rep-year" value="${esc(reportYear)}" min="2000" max="2100" style="width:6rem" aria-label="Year"><button class="btn sm" data-action="year-next">▶</button></div>` : ''}
      <div class="panel"><h3>${esc(rep.title)}</h3>
      ${rep.sections.map((sec) => `<h4>${esc(sec.title)}</h4><div class="table-wrap"><table>
        <thead><tr>${sec.cols.map((c) => `<th class="${c.t === 'text' ? '' : 'num'}">${esc(c.h)}</th>`).join('')}</tr></thead>
        <tbody>${sec.rows.map((r) => `<tr>${r.map((v, i) => `<td class="${sec.cols[i].t === 'text' ? '' : 'num'}">${cell(v, sec.cols[i].t)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${sec.cols.length}" class="empty">No data</td></tr>`}</tbody>
        </table></div>`).join('')}
      ${(rep.notes || []).map((n) => `<p class="muted small">${esc(n)}</p>`).join('')}</div>`;
    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      if (b.dataset.action === 'pick') { current = b.dataset.id; FT.App.render(); }
      else if (b.dataset.action === 'year-prev') { reportYear = String(Number(reportYear) - 1); FT.App.render(); }
      else if (b.dataset.action === 'year-next') { reportYear = String(Number(reportYear) + 1); FT.App.render(); }
      else if (b.dataset.action === 'print') window.print();
      else exportReport(current, b.dataset.action);
    };
    root.onchange = (e) => { if (e.target.id === 'rep-year' && /^\d{4}$/.test(e.target.value)) { reportYear = e.target.value; FT.App.render(); } };
  }

  FT.Reports = { REPORTS, build, toCSV, toJSON, exportReport, render };
})();
