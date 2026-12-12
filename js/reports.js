(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const C = function (h, t) { return { h: h, t: t || 'text' }; };
  function money(n) { return Number(n) || 0; }
  function fmtMonth(y, m) { return new Date(y, m, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }); }
  function fyBounds(year) { return { start: year + '-04-01', end: (year + 1) + '-03-31' }; }
  function inRange(date, start, end) { return typeof date === 'string' && date >= start && date <= end; }
  function fyOf(date) { const d = new Date((date || '') + 'T00:00:00'); return Number.isFinite(d.getTime()) ? d.getFullYear() - (d.getMonth() < 3 ? 1 : 0) : null; }
  function ordinaryExpenses(state, start, end) {
    return (state.expenses || []).filter(function (t) { return t && t.type === 'expense' && inRange(t.date, start, end) && t.source !== 'emi' && t.source !== 'sip' && t.category !== 'Card Payment' && t.category !== 'Credit card payment' && t.category !== 'Transfer'; });
  }
  function incomeItems(state, start, end) { return (state.expenses || []).filter(function (t) { return t && t.type === 'income' && inRange(t.date, start, end); }); }
  function sumsBy(items, key) { const map = {}; items.forEach(function (item) { const k = String(item[key] || 'Uncategorised'); map[k] = (map[k] || 0) + money(item.amount); }); return map; }
  function loanRows(state, start, end) {
    const rows = [];
    (state.loans || []).forEach(function (loan) {
      const payments = (loan.payments || []).filter(function (p) { return !start && !end || inRange(p.date, start, end); });
      const prepayments = (loan.prepayments || []).filter(function (p) { return !start && !end || inRange(p.date, start, end); });
      const amount = payments.reduce(function (s, p) { return s + money(p.amount); }, 0);
      const interest = payments.reduce(function (s, p) { return s + money(p.interest); }, 0);
      const principal = payments.reduce(function (s, p) { return s + money(p.principal); }, 0);
      const prepay = prepayments.reduce(function (s, p) { return s + money(p.amount); }, 0);
      if (!start || payments.length || prepayments.length || !end) rows.push({ name: loan.name || 'Loan', lender: loan.lender || '', type: loan.type || '', balance: money(loan.balance), original: money(loan.original), rate: money(loan.rate), emi: money(loan.emi), months: loan.tenure || '', paid: amount, interest: interest, principal: principal, prepayments: prepay });
    }); return rows;
  }
  function debtSummary(state) {
    const loans = loanRows(state, null, null), cards = (state.cards || []).map(function (x) { return { name: x.name || 'Card', type: 'Credit card', original: money(x.limit), balance: money(x.outstanding), rate: '', emi: money(x.minDue), lender: x.bank || '' }; });
    const debt = loans.reduce(function (s, x) { return s + x.balance; }, 0) + cards.reduce(function (s, x) { return s + x.balance; }, 0);
    const emis = loans.reduce(function (s, x) { return s + x.emi; }, 0) + cards.reduce(function (s, x) { return s + x.emi; }, 0);
    return { id: 'debt-summary', title: 'Debt Summary', sections: [{ title: 'Debt by account', cols: [C('Name'), C('Type'), C('Lender'), C('Original / limit', 'money'), C('Balance', 'money'), C('Rate', 'pct'), C('Monthly EMI / minimum', 'money')], rows: loans.concat(cards).map(function (x) { return [x.name, x.type, x.lender, x.original, x.balance, x.rate, x.emi]; }) }, { title: 'Totals', cols: [C('Measure'), C('Amount', 'money')], rows: [['Total debt', debt], ['Monthly payments', emis]] }] };
  }
  function loanReport(state) {
    const loans = loanRows(state, null, null);
    return { id: 'loan-report', title: 'Loan Report', sections: [{ title: 'Loans', cols: [C('Loan'), C('Lender'), C('Type'), C('Original', 'money'), C('Current balance', 'money'), C('Rate', 'pct'), C('EMI', 'money'), C('Tenure (months)', 'int'), C('Payments recorded', 'money'), C('Interest recorded', 'money'), C('Principal recorded', 'money'), C('Prepayments recorded', 'money')], rows: loans.map(function (x) { return [x.name, x.lender, x.type, x.original, x.balance, x.rate, x.emi, x.months, x.paid, x.interest, x.principal, x.prepayments]; }) }] };
  }
  function assetReport(state) {
    const rows = (state.accounts || []).map(function (x) { return [x.name || 'Account', 'Bank account', x.bank || '', money(x.balance)]; });
    (state.investments || []).forEach(function (x) { rows.push([x.name || 'Investment', x.type || 'Other', '', money(x.type === 'stock' ? money(x.quantity) * money(x.currentPrice) : x.value)]); });
    return { id: 'asset-report', title: 'Asset Report', sections: [{ title: 'Assets', cols: [C('Asset'), C('Type'), C('Institution'), C('Current value', 'money')], rows: rows }] };
  }
  function netWorthReport(state) {
    const nw = FT.NetWorth && FT.NetWorth.compute ? FT.NetWorth.compute(state) : { assets: 0, liabilities: 0, netWorth: 0 };
    const snapshots = (state.snapshots || []).slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    return { id: 'net-worth-report', title: 'Net Worth Report', sections: [{ title: 'Current position', cols: [C('Measure'), C('Amount', 'money')], rows: [['Assets', nw.assets], ['Liabilities', nw.liabilities], ['Net worth', nw.netWorth]] }, { title: 'Monthly snapshots', cols: [C('Date'), C('Assets', 'money'), C('Debt', 'money'), C('Net worth', 'money')], rows: snapshots.map(function (x) { return [x.date, money(x.assets), money(x.debt), money(x.netWorth)]; }) }] };
  }
  function annualReport(state, year) {
    const b = fyBounds(year), expenses = ordinaryExpenses(state, b.start, b.end), incomes = incomeItems(state, b.start, b.end), recordedIncome = incomes.reduce(function (s, x) { return s + money(x.amount); }, 0), incomeTotal = incomes.length ? recordedIncome : Math.max(0, money(state.salary)) * 12;
    const byCategory = sumsBy(expenses, 'category'), incomeByCategory = sumsBy(incomes, 'category'), months = [], monthLabels = [];
    for (let i = 0; i < 12; i++) { const d = new Date(year, 3 + i, 1), key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); monthLabels.push(fmtMonth(d.getFullYear(), d.getMonth())); const monthlyIncome = incomes.length ? incomes.filter(function (x) { return (x.date || '').slice(0, 7) === key; }).reduce(function (s, x) { return s + money(x.amount); }, 0) : Math.max(0, money(state.salary)); months.push([monthLabels[i], monthlyIncome, expenses.filter(function (x) { return (x.date || '').slice(0, 7) === key; }).reduce(function (s, x) { return s + money(x.amount); }, 0)]); }
    const loans = loanRows(state, b.start, b.end), repayments = loans.reduce(function (s, x) { s.paid += x.paid; s.interest += x.interest; s.principal += x.principal; s.prepayments += x.prepayments; return s; }, { paid: 0, interest: 0, principal: 0, prepayments: 0 });
    const sipMap = {}; (state.expenses || []).filter(function (x) { return x.source === 'sip' && inRange(x.date, b.start, b.end); }).forEach(function (x) { const name = x.note || x.category || 'SIP'; sipMap[name] = (sipMap[name] || 0) + money(x.amount); });
    const tax = FT.Tax && FT.Tax.compute ? FT.Tax.compute(state, year) : null;
    return { id: 'annual-tax', title: 'Annual & Tax Report', notes: 'Financial year ' + (FT.Tax && FT.Tax.fyLabel ? FT.Tax.fyLabel(year) : year + '-' + String((year + 1) % 100).padStart(2, '0')) + '. Income uses recorded income transactions; when none are recorded, monthly salary is shown as an estimate.', sections: [
      { title: 'Year at a glance', cols: [C('Measure'), C('Amount', 'money')], rows: [['Income', incomeTotal], ['Spending', expenses.reduce(function (s, x) { return s + money(x.amount); }, 0)], ['Left after spending', incomeTotal - expenses.reduce(function (s, x) { return s + money(x.amount); }, 0)]] },
      { title: 'Income by category', cols: [C('Category'), C('Income', 'money')], rows: incomes.length ? Object.keys(incomeByCategory).sort().map(function (k) { return [k, incomeByCategory[k]]; }) : [['Estimated monthly salary', Math.max(0, money(state.salary)) * 12]] },
      { title: 'Income and spending by category', cols: [C('Category'), C('Spending', 'money')], rows: Object.keys(byCategory).sort().map(function (k) { return [k, byCategory[k]]; }) },
      { title: 'Month by month', cols: [C('Month'), C('Income', 'money'), C('Spending', 'money')], rows: months },
      { title: 'SIP contributions', cols: [C('Investment / note'), C('Amount', 'money')], rows: Object.keys(sipMap).sort().map(function (k) { return [k, sipMap[k]]; }) },
      { title: 'Loan repayments', cols: [C('Loan'), C('Paid', 'money'), C('Interest', 'money'), C('Principal', 'money'), C('Prepayments', 'money')], rows: loans.map(function (x) { return [x.name, x.paid, x.interest, x.principal, x.prepayments]; }) },
      { title: 'Illustrative tax-saving summary', cols: [C('Deduction'), C('Used', 'money'), C('Limit', 'money'), C('Counted', 'money'), C('Notes')], rows: tax ? tax.rows.filter(function (r) { return r.item === 'Section 80C' || r.item === 'Section 80CCD(1B)' || String(r.item).indexOf('24(b)') >= 0; }).map(function (r) { return [r.item, r.used, r.limit, r.counted, r.notes]; }) : [['Tax module unavailable', '', '', '', 'Illustrative estimate unavailable.']] }
    ] };
  }
  function yearReview(state, year) {
    const b = fyBounds(year), prior = fyBounds(year - 1), expenses = ordinaryExpenses(state, b.start, b.end), prevExpenses = ordinaryExpenses(state, prior.start, prior.end), incomeItemsThis = incomeItems(state, b.start, b.end), income = incomeItemsThis.length ? incomeItemsThis.reduce(function (s, x) { return s + money(x.amount); }, 0) : Math.max(0, money(state.salary)) * 12;
    const spent = expenses.reduce(function (s, x) { return s + money(x.amount); }, 0), byCat = sumsBy(expenses, 'category'), prevCat = sumsBy(prevExpenses, 'category'), cats = Object.keys(byCat).sort(function (a, z) { return byCat[z] - byCat[a]; });
    const byMonth = []; for (let i = 0; i < 12; i++) { const d = new Date(year, 3 + i, 1), key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); byMonth.push({ label: fmtMonth(d.getFullYear(), d.getMonth()), amount: expenses.filter(function (x) { return (x.date || '').slice(0, 7) === key; }).reduce(function (s, x) { return s + money(x.amount); }, 0) }); }
    const sortedMonths = byMonth.slice().sort(function (a, z) { return a.amount - z.amount; }), snapshots = (state.snapshots || []).filter(function (x) { return x && x.date; }).slice().sort(function (a, z) { return String(a.date).localeCompare(String(z.date)); });
    const within = snapshots.filter(function (x) { return inRange(x.date, b.start, b.end); }), startSnap = snapshots.filter(function (x) { return x.date <= b.start; }).slice(-1)[0] || within[0], endSnap = snapshots.filter(function (x) { return x.date <= b.end; }).slice(-1)[0] || within[within.length - 1];
    const assetsStart = startSnap ? money(startSnap.assets) : null, assetsEnd = endSnap ? money(endSnap.assets) : null, debtStart = startSnap ? money(startSnap.debt) : null, debtEnd = endSnap ? money(endSnap.debt) : null, netStart = startSnap ? money(startSnap.netWorth) : null, netEnd = endSnap ? money(endSnap.netWorth) : null;
    const loan = loanRows(state, b.start, b.end).reduce(function (s, x) { s.paid += x.paid; s.interest += x.interest; s.principal += x.principal; s.prepayments += x.prepayments; return s; }, { paid: 0, interest: 0, principal: 0, prepayments: 0 });
    const top = expenses.slice().sort(function (a, z) { return money(z.amount) - money(a.amount); }).slice(0, 5);
    const review = { income: income, spending: spent, leftOver: income - spent, savingsRate: income ? (income - spent) / income * 100 : null, biggestCategory: cats[0] || '', highestMonth: sortedMonths[11] || null, lowestMonth: sortedMonths[0] || null, averageMonth: spent / 12, categoryChange: byCat, previousCategory: prevCat, netWorthChange: netStart == null || netEnd == null ? null : netEnd - netStart };
    return { id: 'year-review', title: 'Year in Review', notes: 'Loan interest saved is not estimated. Figures use recorded transactions and snapshots; missing historical snapshots may limit start/end comparisons.', review: review, sections: [
      { title: 'Highlights', cols: [C('Measure'), C('Value'), C('Amount / rate', 'money')], rows: [['Income', '', income], ['Spending', '', spent], ['Left over', '', income - spent], ['Savings rate', '', income ? (income - spent) / income * 100 : null], ['Biggest category', cats[0] || '—', cats.length ? byCat[cats[0]] : 0], ['Highest-spending month', sortedMonths[11] ? sortedMonths[11].label : '—', sortedMonths[11] ? sortedMonths[11].amount : 0], ['Lowest-spending month', sortedMonths[0] ? sortedMonths[0].label : '—', sortedMonths[0] ? sortedMonths[0].amount : 0], ['Average month', '', spent / 12]] },
      { title: 'Assets, debt and net worth', cols: [C('Measure'), C('Start', 'money'), C('End', 'money'), C('Change', 'money')], rows: [['Assets', assetsStart, assetsEnd, assetsStart == null || assetsEnd == null ? null : assetsEnd - assetsStart], ['Debt', debtStart, debtEnd, debtStart == null || debtEnd == null ? null : debtEnd - debtStart], ['Net worth', netStart, netEnd, review.netWorthChange]] },
      { title: 'Loan repayments', cols: [C('Measure'), C('Amount', 'money')], rows: [['Payments', loan.paid], ['Interest', loan.interest], ['Principal', loan.principal], ['Prepayments', loan.prepayments]] },
      { title: 'Spending by category vs previous year', cols: [C('Category'), C('This FY', 'money'), C('Previous FY', 'money'), C('Change', 'pct')], rows: Array.from(new Set(Object.keys(byCat).concat(Object.keys(prevCat)))).sort().map(function (k) { const p = prevCat[k] || 0, n = byCat[k] || 0; return [k, n, p, p ? (n - p) / p * 100 : (n ? null : 0)]; }) },
      { title: 'Five largest single expenses (EMIs and SIPs excluded)', cols: [C('Date'), C('Category'), C('Note'), C('Amount', 'money')], rows: top.map(function (x) { return [x.date || '', x.category || '', x.note || '', money(x.amount)]; }) },
      { title: 'Spending by month', cols: [C('Month'), C('Spending', 'money')], rows: byMonth.map(function (x) { return [x.label, x.amount]; }) }
    ] };
  }
  function build(state, year) { const reports = [debtSummary(state), loanReport(state), assetReport(state), netWorthReport(state), annualReport(state, year), yearReview(state, year)]; return reports; }
  function csv(report) {
    const lines = [];
    function row(values) { lines.push(values.map(function (v) { let s = v == null ? '' : String(v); if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"'; return s; }).join(',')); }
    row([report.title]); (report.sections || []).forEach(function (section) { row([]); row([section.title]); row((section.cols || []).map(function (c) { return c.h; })); (section.rows || []).forEach(row); });
    if (report.notes) { row([]); row(['Notes', report.notes]); }
    return '\ufeff' + lines.join('\r\n');
  }
  function json(report) { return JSON.stringify(report, null, 2); }
  function download(name, body, type) {
    const blob = new Blob([body], { type: type }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; a.hidden = true; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function render(root) {
    const year = new Date().getFullYear() - (new Date().getMonth() < 3 ? 1 : 0), state = FT.Storage.state;
    root.innerHTML = '<section class="panel reports-view"><h1>Reports</h1><p>Review your debt, assets, net worth and financial year. Annual reports use the Indian financial year (April–March).</p><div class="report-controls"><label for="reports-year">Financial year starting</label><select id="reports-year"></select><button type="button" class="button secondary" id="reports-print">Print / Save as PDF</button></div><div id="reports-list"></div></section>';
    const select = root.querySelector('#reports-year'), host = root.querySelector('#reports-list');
    const years = new Set(); for (let offset = 0; offset < 6; offset++) years.add(year - offset); (state.expenses || []).forEach(function (x) { const y = fyOf(x.date); if (y != null) years.add(y); }); (state.snapshots || []).forEach(function (x) { const y = fyOf(x.date); if (y != null) years.add(y); });
    Array.from(years).sort(function (a, b) { return b - a; }).forEach(function (y) { const o = document.createElement('option'); o.value = String(y); o.textContent = FT.Tax && FT.Tax.fyLabel ? FT.Tax.fyLabel(y) : y + '-' + String((y + 1) % 100).padStart(2, '0'); select.appendChild(o); }); select.value = String(year);
    function draw() {
      const reports = build(FT.Storage.state, Number(select.value));
      host.innerHTML = reports.map(function (r) { return '<section class="report-card" data-report="' + FT.ui.esc(r.id) + '"><header><h2>' + FT.ui.esc(r.title) + '</h2><div class="button-row"><button type="button" class="button secondary" data-csv="' + FT.ui.esc(r.id) + '">Export CSV</button><button type="button" class="button secondary" data-json="' + FT.ui.esc(r.id) + '">Export JSON</button></div></header>' + (r.notes ? '<p class="notice">' + FT.ui.esc(r.notes) + '</p>' : '') + r.sections.map(function (s, si) { return '<h3>' + FT.ui.esc(s.title) + '</h3><div class="table-wrap"><table><thead><tr>' + s.cols.map(function (c) { return '<th scope="col">' + FT.ui.esc(c.h) + '</th>'; }).join('') + '</tr></thead><tbody>' + (s.rows.length ? s.rows.map(function (row) { return '<tr>' + row.map(function (v, i) { const type = s.cols[i] && s.cols[i].t; let text = v; if (v == null) text = '—'; else if (type === 'money') text = FT.ui.fmt(v); else if (type === 'pct') text = FT.ui.pct(v, 1); return '<td>' + FT.ui.esc(text) + '</td>'; }).join('') + '</tr>'; }).join('') : '<tr><td colspan="' + s.cols.length + '">No data recorded.</td></tr>') + '</tbody></table></div>'; }).join('') + '</section>'; }).join('');
      host.querySelectorAll('[data-csv],[data-json]').forEach(function (button) { button.onclick = function () { const report = reports.find(function (r) { return r.id === button.dataset.csv || r.id === button.dataset.json; }); const isCsv = button.hasAttribute('data-csv'); download(report.id + (select.value ? '-' + select.value : '') + (isCsv ? '.csv' : '.json'), isCsv ? csv(report) : json(report), isCsv ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8'); }; });
    }
    select.addEventListener('change', draw); root.querySelector('#reports-print').addEventListener('click', function () { window.print(); }); draw();
  }
  FT.Reports = { build: build, debtSummary: debtSummary, loanReport: loanReport, assetReport: assetReport, netWorthReport: netWorthReport, annualReport: annualReport, yearReview: yearReview, csv: csv, json: json, fyBounds: fyBounds, render: render };
  if (FT.App && FT.App.register) FT.App.register({ id: 'reports', label: 'Reports', render: render });
}());
