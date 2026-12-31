/*
 * expenses.js — income & expense tracker.
 *  - Daily / Monthly / Yearly views with income, expense and balance totals
 *  - date-wise grouped transactions, "paid from / credited to" bank account
 *  - categories with icons; budgets editable here (shared with Budget tab)
 *  - pie chart by category, CSV export, print / save as PDF
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const OTHER = 'Other';
  const INCOME_CATS = ['Salary', 'Interest', 'Bonus', 'Refund', 'Other Income'];
  const ICON_OPTIONS = ['🏷️', '🛒', '🏠', '💡', '🛡️', '🎬', '✈️', '🍽️', '🚗', '⛽', '💊', '📚', '👕', '📱', '🎁', '🏘️', '💼', '🐶', '🧾', '💳']
    .map((i) => ({ value: i, label: i }));
  const DEFAULT_ICONS = [
    [/groc/i, '🛒'], [/house|home/i, '🏠'], [/util|electric|water|bill/i, '💡'], [/insur|lic/i, '🛡️'],
    [/entertain|movie/i, '🎬'], [/travel|trip/i, '✈️'], [/rent/i, '🏘️'], [/food|dining|restaurant/i, '🍽️'],
    [/health|medic/i, '💊'], [/fuel|petrol/i, '⛽'], [/salary/i, '💰'], [/interest/i, '🏦'],
    [/refund|return/i, '↩️'], [/bonus/i, '🎁']
  ];

  const localDate = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // View state
  let period = 'month';                       // 'day' | 'month' | 'year'
  let day = localDate();
  let month = day.slice(0, 7);
  let year = day.slice(0, 4);
  let accountFilter = 'all';                  // 'all' | account id | 'none'
  let lastAccount = null;                     // remembered for the add form
  let page = 0, lastPageKey = '';             // transaction list pagination
  const PAGE_SIZE = 50;
  const parseTags = (t) => String(t || '').split(',').map((x) => x.trim().replace(/^#/, '')).filter(Boolean);

  const monthName = (m) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const dayName = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  const daysIn = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo, 0).getDate(); };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const isIncome = (x) => x.type === 'income';
  const isTransfer = (x) => x.type === 'transfer';
  const isExpense = (x) => !isIncome(x) && !isTransfer(x);
  // Effect on the *income - expense* balance (transfers move money but are neither)
  const signed = (x) => (isIncome(x) ? x.amount : isTransfer(x) ? 0 : -x.amount);
  const matchesAcc = (x, acc) => acc === 'all'
    || (acc === 'none' ? !x.accountId && !x.toId : x.accountId === acc || x.toId === acc);

  // Rows ticked for bulk delete (ids); pruned on every render
  const selected = new Set();

  /**
   * Remove one transaction (call inside Storage.commit).
   * reverse=true  → undo its effect: account balance, loan balance (EMI), holding (SIP), card payment record.
   * reverse=false → delete only the record and leave every balance as it is (use for old history that was never applied).
   */
  function removeTx(s, x, reverse) {
    if (x.source === 'emi') {
      if (reverse) FT.Loans.undoPayment(s, x.refId, x.paymentId);
      else {
        const loan = s.loans.find((l) => l.id === x.refId);
        if (loan && loan.payments) loan.payments = loan.payments.filter((p) => p.id !== x.paymentId);
        s.expenses = s.expenses.filter((i) => i.id !== x.id);
      }
    } else if (x.source === 'sip') {
      if (reverse) FT.Recurring.undoSip(s, x); else s.expenses = s.expenses.filter((i) => i.id !== x.id);
    } else if (isTransfer(x)) {
      if (reverse) { adjustAccount(s, x.accountId, x.amount); adjustAccount(s, x.toId, -x.amount); }
      const card = (s.cards || []).find((c) => c.id === x.toId);   // a card bill payment: also clear its "paid" record
      if (card) { const i = card.payments.findIndex((p) => p.date === x.date && p.amount === x.amount); if (i >= 0) card.payments.splice(i, 1); }
      s.expenses = s.expenses.filter((i) => i.id !== x.id);
    } else {
      if (reverse) adjustAccount(s, x.accountId, -signed(x));
      s.expenses = s.expenses.filter((i) => i.id !== x.id);
    }
  }

  // Search / filter state (applies to the list, totals and charts)
  let q = '', catFilter = 'all', typeFilter = 'all', minAmt = '', maxAmt = '';
  const filtersActive = () => q.trim() !== '' || catFilter !== 'all' || typeFilter !== 'all' || minAmt !== '' || maxAmt !== '';
  function matchFilters(x) {
    if (typeFilter !== 'all' && x.type !== typeFilter) return false;
    if (catFilter !== 'all' && x.category !== catFilter) return false;
    if (minAmt !== '' && x.amount < Number(minAmt)) return false;
    if (maxAmt !== '' && x.amount > Number(maxAmt)) return false;
    const needle = q.trim().toLowerCase();
    return !needle || `${x.note} ${x.category} ${x.date} ${(x.tags || []).join(' ')} ${x.receipt || ''}`.toLowerCase().includes(needle.replace(/^#/, ''));
  }

  /** Icon for a category: user-chosen icon, else a guess from the name. */
  function iconFor(state, name) {
    const c = state.budget.find((b) => b.name === name);
    if (c && c.icon) return c.icon;
    const hit = DEFAULT_ICONS.find(([re]) => re.test(name));
    return hit ? hit[1] : '🏷️';
  }

  /** Budgeted expense category names. */
  const categories = (state) => state.budget.filter((b) => b.type === 'expense').map((b) => b.name);

  const prevMonth = (m) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 2, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

  /** Spent per "month|category" (expenses only, excluding EMI/SIP entries) plus the first month that has any expense. */
  function spentMap(state) {
    const map = {};
    let first = null;
    state.expenses.forEach((x) => {
      if (!isExpense(x)) return;
      const m = x.date.slice(0, 7);
      if (first === null || m < first) first = m;
      if (x.source || /^(emi|sip)$/i.test(x.category)) return;   // loan payments and SIPs are tracked separately
      const k = m + '|' + x.category;
      map[k] = (map[k] || 0) + x.amount;
    });
    map.__first = first;
    return map;
  }

  /**
   * A category's budget for one month: the default (or a one-month override) plus, when the category
   * has "carry over" switched on, last month's unspent amount. Carry-over only starts once you have logged expenses.
   */
  function effectiveBudget(state, cat, m, smap = spentMap(state), depth = 0) {
    const ov = state.monthBudgets && state.monthBudgets[m] ? state.monthBudgets[m][cat.name] : undefined;
    const base = ov !== undefined ? ov : cat.amount;
    let carry = 0;
    if (cat.rollover && depth < 12 && smap.__first && prevMonth(m) >= smap.__first) {
      const pm = prevMonth(m);
      const prev = effectiveBudget(state, cat, pm, smap, depth + 1);
      carry = Math.max(0, prev.total - (smap[pm + '|' + cat.name] || 0));
    }
    return { base, carry, total: base + carry, override: ov !== undefined };
  }

  /** Month summary of EXPENSES: per-category budget vs actual, totals, per-day spend. */
  function summary(state, m, acc = 'all') {
    const items = state.expenses.filter((x) => isExpense(x) && x.date.slice(0, 7) === m && matchesAcc(x, acc));
    const smap = spentMap(state);
    const rows = state.budget.filter((b) => b.type === 'expense').map((b) => {
      const e = effectiveBudget(state, b, m, smap);
      return { name: b.name, budget: e.total, base: e.base, carry: e.carry, override: e.override, rollover: !!b.rollover, spent: 0 };
    });
    const daily = new Array(daysIn(m)).fill(0);
    items.forEach((x) => {
      daily[Number(x.date.slice(8, 10)) - 1] += x.amount;
      if (x.source || /^(emi|sip)$/i.test(x.category)) return; // EMI / SIP entries are tracked separately, not against category budgets
      let r = rows.find((c) => c.name === x.category);
      if (!r) { r = { name: x.category, budget: 0, base: 0, carry: 0, override: false, rollover: false, spent: 0 }; rows.push(r); } // Other / deleted category
      r.spent += x.amount;
    });
    const budget = rows.reduce((s, r) => s + r.budget, 0);
    const spent = rows.reduce((s, r) => s + r.spent, 0);
    return { items, rows, daily, budget, spent, remaining: budget - spent, usedPct: budget > 0 ? (spent / budget) * 100 : (spent > 0 ? 100 : 0) };
  }

  /** Total spent in each of the last n months ending at m. */
  function trend(state, m, acc = 'all', n = 6) {
    const [y, mo] = m.split('-').map(Number);
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(y, mo - 1 - i, 1);
      const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      out.push({ key, label: d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }), total: summary(state, key, acc).spent });
    }
    return out;
  }

  /** Add `delta` to an account balance (no-op when the account is gone / not chosen). */
  function adjustAccount(state, accountId, delta) {
    FT.Accounts.adjust(state, accountId, delta); // bank account or credit card
  }

  /** Transactions in the selected period (any type), after the account filter. */
  function periodItems(state) {
    const inPeriod = (x) => (period === 'all' ? true : period === 'day' ? x.date === day : period === 'month' ? x.date.slice(0, 7) === month : x.date.slice(0, 4) === year);
    return state.expenses.filter((x) => inPeriod(x) && matchesAcc(x, accountFilter) && matchFilters(x));
  }

  function periodLabel() {
    return period === 'all' ? 'All time' : period === 'day' ? dayName(day) : period === 'month' ? monthName(month) : year;
  }

  function fields(state, type, x) {
    const edit = !!x;
    x = x || {};
    const names = type === 'income' ? INCOME_CATS.slice() : categories(state);
    if (x.category && !names.includes(x.category)) names.push(x.category);
    if (type !== 'income' && !names.includes(OTHER)) names.push(OTHER);
    const defDate = period === 'day' ? day : (localDate().slice(0, 7) === (period === 'month' ? month : localDate().slice(0, 7)) && period === 'month' ? localDate() : (period === 'month' ? month + '-01' : localDate()));
    const accOpts = FT.Accounts.options(state);
    const defAcc = edit ? (x.accountId || '') : (lastAccount !== null ? lastAccount : (state.accounts[0] ? state.accounts[0].id : ''));
    return [
      { name: 'date', label: 'Date', type: 'date', required: true, value: x.date || defDate },
      { name: 'category', label: 'Category', type: 'select', options: names.map((n) => ({ value: n, label: `${iconFor(state, n)}  ${n}` })), value: x.category || names[0] },
      { name: 'amount', label: 'Amount (₹)', type: 'number', required: true, min: 0.01, step: 'any', value: x.amount },
      {
        name: 'accountId', label: type === 'income' ? 'Credited to account' : 'Paid from account', type: 'select', options: accOpts, value: defAcc,
        hint: `The account balance is ${type === 'income' ? 'increased' : 'reduced'} by this amount.`
      },
      { name: 'note', label: 'Note', type: 'text', value: x.note || '' },
      { name: 'tags', label: 'Tags (comma separated, optional)', type: 'text', value: (x.tags || []).join(', ') },
      { name: 'receipt', label: 'Receipt / bill number (optional)', type: 'text', value: x.receipt || '' }
    ];
  }

  /** Download the period's transactions as CSV (opens in Excel). */
  function exportCSV(state, items) {
    const cell = (v) => { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const acc = (id) => FT.Accounts.targetName(state, id, '');
    const lines = ['Date,Type,Category,Note,Account,Amount,Tags,Receipt'].concat(
      items.slice().sort((a, b) => a.date.localeCompare(b.date))
        .map((x) => [x.date, isIncome(x) ? 'Income' : isTransfer(x) ? 'Transfer' : 'Expense', x.category, x.note, acc(x.accountId) + (isTransfer(x) ? ' -> ' + acc(x.toId) : ''), x.amount, (x.tags || []).join(' '), x.receipt || ''].map(cell).join(','))
    );
    FT.Storage.download(`transactions-${period}-${(period === 'all' ? 'all' : period === 'day' ? day : period === 'month' ? month : year)}.csv`, '﻿' + lines.join('\r\n'), 'text/csv');
  }

  /* ------------------------------ View ------------------------------ */

  function render(root) {
    const { fmt, pct, esc } = FT.ui;
    const S = FT.Storage;
    const st = S.state;
    if (accountFilter !== 'all' && accountFilter !== 'none' && !FT.Accounts.findTarget(st, accountFilter)) accountFilter = 'all';

    const items = periodItems(st);
    const income = items.filter(isIncome).reduce((s, x) => s + x.amount, 0);
    const expense = items.filter(isExpense).reduce((s, x) => s + x.amount, 0);
    const balance = income - expense;
    const accName = (id) => FT.Accounts.targetName(st, id);

    // Month-only data (budget comparison)
    const sum = period === 'month' ? summary(st, month, accountFilter) : null;

    const today = localDate();
    let dailyAvgHtml = '';
    if (period === 'month') {
      const elapsed = month === today.slice(0, 7) ? Number(today.slice(8, 10)) : (month < today.slice(0, 7) ? daysIn(month) : 1);
      const peak = sum.daily.reduce((m, v, i) => (v > m.v ? { v, i } : m), { v: 0, i: -1 });
      dailyAvgHtml = `<div class="card"><div class="label">Daily Average</div><div class="value">${fmt(expense / Math.max(1, elapsed))}</div>
        <div class="muted small">${peak.i >= 0 ? `Peak: ${fmt(peak.v)} on day ${peak.i + 1}` : 'No spending yet'}</div></div>`;
    }

    const budgetCards = sum ? `
      <div class="card"><div class="label">Budget</div><div class="value">${fmt(sum.budget)}</div><div class="muted small">excl. EMIs & savings</div></div>
      <div class="card"><div class="label">Budget Left</div><div class="value ${sum.remaining >= 0 ? 'pos' : 'neg'}">${fmt(sum.remaining)}</div></div>
      <div class="card"><div class="label">Budget Used</div><div class="value">${pct(sum.usedPct, 0)}</div>
        <div class="bar mini"><span style="width:${Math.min(100, sum.usedPct).toFixed(1)}%;${sum.usedPct > 100 ? 'background:var(--neg)' : ''}"></span></div></div>` : '';

    // Category budgets table (monthly view)
    const catRows = sum ? sum.rows.map((r) => {
      const p = r.budget > 0 ? (r.spent / r.budget) * 100 : (r.spent > 0 ? 100 : 0);
      const over = r.spent > r.budget;
      return `<tr><td>${esc(iconFor(st, r.name))} ${esc(r.name)}</td>
        <td class="num">${fmt(r.budget)} <button class="btn sm" data-action="budget" data-name="${esc(r.name)}" title="Edit budget, rollover & icon" aria-label="Edit budget for ${esc(r.name)}">✎</button>
          ${r.carry > 0 ? `<div class="muted small">incl. ${fmt(r.carry)} carried over</div>` : ''}${r.override ? '<div class="muted small">this month only</div>' : ''}${r.rollover && !r.carry ? '<div class="muted small">↻ carries over</div>' : ''}</td>
        <td class="num">${fmt(r.spent)}</td><td class="num ${over ? 'neg' : 'pos'}">${fmt(r.budget - r.spent)}</td>
        <td style="min-width:110px"><div class="bar mini"><span style="width:${Math.min(100, p).toFixed(1)}%;${over ? 'background:var(--neg)' : ''}"></span></div>
        <div class="muted small">${pct(p, 0)}</div></td></tr>`;
    }).join('') : '';

    // Yearly month-by-month table
    let yearRows = '';
    const yearly = [];
    if (period === 'year') {
      for (let i = 0; i < 12; i++) {
        const key = `${year}-${String(i + 1).padStart(2, '0')}`;
        const mi = items.filter((x) => x.date.slice(0, 7) === key);
        const inc = mi.filter(isIncome).reduce((s, x) => s + x.amount, 0);
        const exp = mi.filter(isExpense).reduce((s, x) => s + x.amount, 0);
        yearly.push({ key, inc, exp });
        yearRows += `<tr><td><button class="btn sm" data-action="goto-month" data-month="${key}">${MONTHS[i]}</button></td>
          <td class="num pos">${fmt(inc)}</td><td class="num neg">${fmt(exp)}</td>
          <td class="num ${inc - exp >= 0 ? 'pos' : 'neg'}">${fmt(inc - exp)}</td></tr>`;
      }
      yearRows += `<tr class="row-total"><td>Total</td><td class="num">${fmt(income)}</td><td class="num">${fmt(expense)}</td><td class="num">${fmt(balance)}</td></tr>`;
    }

    // Transactions grouped by date (newest first) with a net subtotal per day
    const sorted = items.slice().sort((a, b) => b.date.localeCompare(a.date));
    const pageKey = [period, day, month, year, accountFilter, q, catFilter, typeFilter, minAmt, maxAmt].join('|');
    if (pageKey !== lastPageKey) { page = 0; lastPageKey = pageKey; }
    const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
    page = Math.min(page, pages - 1);
    const pageItems = sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    const live = new Set(st.expenses.map((i) => i.id));
    [...selected].forEach((id) => { if (!live.has(id)) selected.delete(id); });   // drop ids that no longer exist
    let listRows = '', curDay = null;
    pageItems.forEach((x) => {
      if (x.date !== curDay) {
        curDay = x.date;
        const dayItems = sorted.filter((i) => i.date === curDay);
        const net = dayItems.reduce((s, i) => s + signed(i), 0);
        listRows += `<tr class="row-day"><td><input type="checkbox" data-sel-day="${esc(curDay)}" ${dayItems.every((i) => selected.has(i.id)) ? 'checked' : ''} aria-label="Select every transaction on ${esc(dayName(curDay))}"></td><td colspan="3">${esc(dayName(curDay))}</td><td class="num ${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '+' : '−'}${fmt(Math.abs(net))}</td><td></td></tr>`;
      }
      const tr = isTransfer(x);
      listRows += `<tr class="${selected.has(x.id) ? 'row-selected' : ''}"><td><input type="checkbox" data-sel="${x.id}" ${selected.has(x.id) ? 'checked' : ''} aria-label="Select this transaction"></td><td>${tr ? '⇄ Transfer' : `${esc(iconFor(st, x.category))} ${esc(x.category)}`}</td><td>${esc(x.note)}${x.recurId ? ' <span class="tag" title="Posted automatically by a recurring rule">🔁 auto</span>' : ''}${x.splitId ? ' <span class="tag" title="Part of a split payment">✂ split</span>' : ''}${(x.tags || []).map((t) => ` <span class="tag">#${esc(t)}</span>`).join('')}${x.receipt ? `<div class="muted small">🧾 ${esc(x.receipt)}</div>` : ''}</td><td>${esc(accName(x.accountId))}${tr ? ' → ' + esc(accName(x.toId)) : ''}</td>
        <td class="num ${tr ? 'muted' : isIncome(x) ? 'pos' : 'neg'}">${tr ? '' : isIncome(x) ? '+' : '−'}${fmt(x.amount)}</td>
        <td class="actions">${x.source ? '<span class="muted small" title="Linked to a loan/SIP — delete to undo">🔗 linked</span>' : `<button class="btn sm" data-action="edit" data-id="${x.id}">Edit</button>`}
        <button class="btn sm danger" data-action="delete" data-id="${x.id}">Delete</button></td></tr>`;
    });

    const accountOptions = [{ value: 'all', label: 'All accounts' }]
      .concat(st.accounts.concat(st.cards || []).map((a) => ({ value: a.id, label: a.name })), [{ value: 'none', label: 'Not tracked' }]);
    const catOptions = ['all'].concat([...new Set(categories(st).concat(INCOME_CATS, [OTHER, 'Transfer', 'EMI', 'SIP', 'Balance Adjustment'], st.expenses.map((x) => x.category)))].sort());
    const picker = period === 'all' ? '' : period === 'day' ? `<input type="date" id="exp-date" value="${day}" style="width:auto" aria-label="Date">`
      : period === 'month' ? `<input type="month" id="exp-month" value="${month}" style="width:auto" aria-label="Month">`
        : `<input type="number" id="exp-year" value="${year}" min="2000" max="2100" style="width:6rem" aria-label="Year">`;

    root.innerHTML = `
      <div class="view-head"><h2>Income & Expense Tracker</h2>
        <div class="btn-row">
          <button class="btn" data-action="import">⬆ Import statement (CSV / Excel)</button>
          <button class="btn" data-action="paste-sms">💬 Paste SMS</button>
          <button class="btn" data-action="csv">⬇ CSV</button>
          <button class="btn" data-action="print">🖨 PDF / Print</button>
          <button class="btn primary" data-action="add-income">+ Income</button>
          <button class="btn primary" data-action="add">+ Expense</button>
          <button class="btn primary" data-action="add-split" title="One payment split across several categories">✂ Split</button>
        </div></div>
      <!-- Row 1: period tabs and date picker -->
      <div class="btn-row period-row" style="margin-bottom:.8rem;align-items:center">
        <div class="tabs sub" style="padding:0">
          ${['day', 'month', 'year', 'all'].map((p) => `<button class="${p === period ? 'active' : ''}" data-action="period" data-period="${p}">${{ day: 'Daily', month: 'Monthly', year: 'Yearly', all: 'All time' }[p]}</button>`).join('')}
        </div>
        ${period === 'all' ? '' : `<span class="btn-row" style="align-items:center;flex-wrap:nowrap"><button class="btn sm" data-action="prev" aria-label="Previous">◀</button>${picker}<button class="btn sm" data-action="next" aria-label="Next">▶</button></span>`}
      </div>
      <!-- Row 2: account and the other filters -->
      <div class="btn-row filter-bar" style="margin-bottom:1rem;align-items:center">
        <select id="exp-account" style="width:auto" aria-label="Filter by account">
          ${accountOptions.map((o) => `<option value="${esc(o.value)}" ${o.value === accountFilter ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
        </select>
        <input type="search" id="exp-q" placeholder="🔍 Search notes, categories…" value="${esc(q)}" style="width:14rem" aria-label="Search transactions">
        <select id="exp-cat" style="width:auto" aria-label="Category filter">${catOptions.map((c) => `<option value="${esc(c)}" ${c === catFilter ? 'selected' : ''}>${c === 'all' ? 'All categories' : esc(c)}</option>`).join('')}</select>
        <select id="exp-type" style="width:auto" aria-label="Type filter">${[['all', 'All types'], ['expense', 'Expenses'], ['income', 'Income'], ['transfer', 'Transfers']].map(([v, l]) => `<option value="${v}" ${v === typeFilter ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <input type="number" id="exp-min" placeholder="Min ₹" value="${esc(minAmt)}" min="0" style="width:6.5rem" aria-label="Minimum amount">
        <input type="number" id="exp-max" placeholder="Max ₹" value="${esc(maxAmt)}" min="0" style="width:6.5rem" aria-label="Maximum amount">
        ${filtersActive() ? '<button class="btn sm" data-action="clear-filters">✕ Clear filters</button>' : ''}
      </div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Income — ${esc(periodLabel())}</div><div class="value pos">${fmt(income)}</div></div>
        <div class="card"><div class="label">Expenses</div><div class="value neg">${fmt(expense)}</div></div>
        <div class="card"><div class="label">Balance</div><div class="value ${balance >= 0 ? 'pos' : 'neg'}">${fmt(balance)}</div><div class="muted small">income − expenses</div></div>
        ${budgetCards}${dailyAvgHtml}
      </div>
      <div class="grid-2">
        <div class="panel"><h3>Spending by Category</h3><div class="chart-box"><canvas id="c-exp-pie" data-height="260"></canvas></div></div>
        ${period === 'month' ? `<div class="panel"><h3>Spending by Day</h3><div class="chart-box"><canvas id="c-exp-day" data-height="260"></canvas></div></div>
          <div class="panel"><h3>Budget vs Actual</h3><div class="chart-box"><canvas id="c-exp-cat" data-height="280"></canvas></div></div>
          <div class="panel"><h3>Spending — last 6 months</h3><div class="chart-box"><canvas id="c-exp-trend" data-height="280"></canvas></div></div>` : ''}
        ${period === 'year' ? `<div class="panel"><h3>Income vs Expenses by Month</h3><div class="chart-box"><canvas id="c-exp-year" data-height="260"></canvas></div></div>` : ''}
      </div>
      ${period === 'year' ? `<div class="panel" style="margin-top:1.2rem"><h3>Month by Month</h3><div class="table-wrap"><table>
        <thead><tr><th>Month</th><th class="num">Income</th><th class="num">Expenses</th><th class="num">Balance</th></tr></thead><tbody>${yearRows}</tbody></table></div></div>` : ''}
      ${period === 'month' ? `<div class="panel" style="margin-top:1.2rem">
        <div class="view-head"><h3>Category Budgets</h3><button class="btn sm" data-action="add-cat">+ Add Category</button></div>
        <div class="table-wrap"><table>
        <thead><tr><th>Category</th><th class="num">Budget (✎ to edit)</th><th class="num">Spent</th><th class="num">Left</th><th>Used</th></tr></thead>
        <tbody>${catRows || '<tr><td colspan="5" class="empty">No categories yet — add one.</td></tr>'}</tbody></table></div>
        <p class="muted small">Budgets apply to every month and are shared with the Budget tab. Use ✎ to set a different amount for just this month, or to carry unspent money forward.</p></div>` : ''}
      <div class="panel"><div class="view-head"><h3>Transactions by Date</h3>
        <div class="btn-row">
          ${selected.size ? `<span class="muted small" style="align-self:center">${selected.size} selected</span>
            <button class="btn sm danger" data-action="bulk-delete">🗑 Delete selected</button>
            <button class="btn sm" data-action="sel-none">Clear selection</button>` : ''}
          ${sorted.length > pageItems.length && selected.size < sorted.length ? `<button class="btn sm" data-action="sel-all" title="Every transaction that matches the period and filters, on all pages">Select all ${sorted.length} matching</button>` : ''}
          ${sorted.length && sorted.length === pageItems.length && selected.size < sorted.length ? '<button class="btn sm" data-action="sel-all">Select all</button>' : ''}
          ${sorted.length > pageItems.length ? '<button class="btn sm" data-action="sel-page">Select this page</button>' : ''}
        </div></div>
        <div class="table-wrap"><table>
        <thead><tr><th><input type="checkbox" data-sel-page="1" ${pageItems.length && pageItems.every((i) => selected.has(i.id)) ? 'checked' : ''} aria-label="Select every transaction on this page" title="Select this page"></th><th>Category</th><th>Note</th><th>Account</th><th class="num">Amount</th><th></th></tr></thead>
        <tbody>${listRows || '<tr><td colspan="6" class="empty">No transactions for this period.</td></tr>'}</tbody></table></div>
        ${sorted.length > PAGE_SIZE ? `<div class="btn-row" style="justify-content:space-between;align-items:center;margin-top:.6rem">
          <span class="muted small">Showing ${page * PAGE_SIZE + 1}–${Math.min(sorted.length, (page + 1) * PAGE_SIZE)} of ${sorted.length}</span>
          <span class="btn-row"><button class="btn sm" data-action="page-prev" ${page === 0 ? 'disabled' : ''}>◀ Newer</button>
          <span class="muted small" style="align-self:center">Page ${page + 1} of ${pages}</span>
          <button class="btn sm" data-action="page-next" ${page >= pages - 1 ? 'disabled' : ''}>Older ▶</button></span></div>` : ''}</div>`;

    // Charts
    const byCat = {};
    items.filter(isExpense).forEach((x) => { byCat[x.category] = (byCat[x.category] || 0) + x.amount; });
    FT.Charts.pie(root.querySelector('#c-exp-pie'), Object.keys(byCat).map((k) => ({ label: `${iconFor(st, k)} ${k}`, value: byCat[k] })));
    if (period === 'month') {
      FT.Charts.groupedBar(root.querySelector('#c-exp-day'), sum.daily.map((_, i) => String(i + 1)), [{ name: 'Spent per day', values: sum.daily }]);
      FT.Charts.groupedBar(root.querySelector('#c-exp-cat'), sum.rows.map((r) => r.name), [
        { name: 'Budget', values: sum.rows.map((r) => r.budget) }, { name: 'Spent', values: sum.rows.map((r) => r.spent) }]);
      const tr = trend(st, month, accountFilter);
      FT.Charts.line(root.querySelector('#c-exp-trend'), tr.map((t) => t.label), tr.map((t) => t.total));
    } else if (period === 'year') {
      FT.Charts.groupedBar(root.querySelector('#c-exp-year'), MONTHS, [
        { name: 'Income', values: yearly.map((y) => y.inc), color: '#22c55e' },
        { name: 'Expenses', values: yearly.map((y) => y.exp), color: '#ef4444' }]);
    }

    const shift = (n) => {
      if (period === 'day') { const d = new Date(day + 'T00:00:00'); d.setDate(d.getDate() + n); day = localDate(d); }
      else if (period === 'month') { const [y, m] = month.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); month = localDate(d).slice(0, 7); }
      else if (period === 'year') year = String(Number(year) + n);
      FT.App.render();
    };
    const checkAmount = (v) => { if (!(v.amount > 0)) throw new Error('Amount must be greater than zero.'); };
    const openTxn = (type, x) => FT.ui.openForm({
      title: `${x ? 'Edit' : 'Add'} ${type === 'income' ? 'Income' : 'Expense'}`, fields: fields(st, type, x),
      onSubmit(v) {
        checkAmount(v);
        v.tags = parseTags(v.tags);
        S.commit((s) => {
          if (x) {
            adjustAccount(s, x.accountId, -signed(x));        // undo the old entry
            Object.assign(x, v);
            adjustAccount(s, x.accountId, signed(x));
          } else {
            const e = { id: S.uid('x'), type, date: v.date, category: v.category, amount: v.amount, accountId: v.accountId, toId: '', note: v.note, source: '', refId: '', paymentId: '', recurId: '', tags: v.tags, receipt: v.receipt, splitId: '' };
            s.expenses.push(e);
            adjustAccount(s, e.accountId, signed(e));
          }
        });
        lastAccount = v.accountId;
        // Jump to the period containing the saved entry
        day = v.date; month = v.date.slice(0, 7); year = v.date.slice(0, 4);
      }
    });

    const jumpTo = (d) => { day = d; month = d.slice(0, 7); year = d.slice(0, 4); };

    // One payment split across several categories (e.g. a supermarket bill: groceries + household)
    const openSplit = () => {
      const base = fields(st, 'expense');
      const pick = (n) => base.find((f) => f.name === n);
      const cats = categories(st);
      if (!cats.includes(OTHER)) cats.push(OTHER);
      const opts = cats.map((n) => ({ value: n, label: `${iconFor(st, n)}  ${n}` }));
      const f = [pick('date'), pick('accountId'), pick('note')];
      for (let i = 1; i <= 4; i++) {
        f.push({ name: 'cat' + i, label: `Category ${i}`, type: 'select', options: opts, value: cats[i - 1] || cats[0] },
          { name: 'amt' + i, label: `Amount ${i} (₹)`, type: 'number', min: 0, step: 'any', value: '' });
      }
      FT.ui.openForm({
        title: 'Split an expense', fields: f, submitLabel: 'Add split',
        onSubmit(v) {
          const lines = [1, 2, 3, 4].map((i) => ({ category: v['cat' + i], amount: v['amt' + i] })).filter((l) => l.amount > 0);
          if (lines.length < 2) throw new Error('Enter at least two amounts to split between.');
          const splitId = S.uid('split');
          S.commit((s) => {
            lines.forEach((l) => {
              const e = { id: S.uid('x'), type: 'expense', date: v.date, category: l.category, amount: l.amount, accountId: v.accountId, toId: '', note: v.note, source: '', refId: '', paymentId: '', recurId: '', tags: [], receipt: '', splitId };
              s.expenses.push(e);
              adjustAccount(s, e.accountId, -e.amount);
            });
          });
          lastAccount = v.accountId; jumpTo(v.date);
        }
      });
    };

    // Edit a transfer (reverses the old movement, applies the new one)
    const openTransferEdit = (t) => {
      const opts = FT.Accounts.options(st, { none: false });
      FT.ui.openForm({
        title: 'Edit transfer',
        fields: [
          { name: 'date', label: 'Date', type: 'date', required: true, value: t.date },
          { name: 'from', label: 'From', type: 'select', options: opts, value: t.accountId },
          { name: 'to', label: 'To', type: 'select', options: opts, value: t.toId },
          { name: 'amount', label: 'Amount (₹)', type: 'number', required: true, min: 0.01, step: 'any', value: t.amount },
          { name: 'note', label: 'Note', type: 'text', value: t.note || '' }
        ],
        onSubmit(v) {
          if (v.from === v.to) throw new Error('Choose two different accounts.');
          if (!(v.amount > 0)) throw new Error('Amount must be greater than zero.');
          S.commit((s) => {
            adjustAccount(s, t.accountId, t.amount); adjustAccount(s, t.toId, -t.amount);   // undo the old movement
            const oc = (s.cards || []).find((c) => c.id === t.toId);
            if (oc) { const i = oc.payments.findIndex((p) => p.date === t.date && p.amount === t.amount); if (i >= 0) oc.payments.splice(i, 1); }
            adjustAccount(s, v.from, -v.amount); adjustAccount(s, v.to, v.amount);          // apply the new one
            const nc = (s.cards || []).find((c) => c.id === v.to);
            if (nc) nc.payments.push({ date: v.date, amount: v.amount });
            Object.assign(t, { date: v.date, accountId: v.from, toId: v.to, amount: v.amount, note: v.note, category: nc ? 'Card Payment' : 'Transfer' });
          });
          jumpTo(v.date);
        }
      });
    };

    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || b.disabled) return;
      const x = st.expenses.find((i) => i.id === b.dataset.id);
      switch (b.dataset.action) {
        case 'period': period = b.dataset.period; return FT.App.render();
        case 'clear-filters': q = ''; catFilter = 'all'; typeFilter = 'all'; minAmt = ''; maxAmt = ''; return FT.App.render();
        case 'prev': return shift(-1);
        case 'next': return shift(1);
        case 'goto-month': month = b.dataset.month; period = 'month'; return FT.App.render();
        case 'import': return FT.Importer.start();
        case 'paste-sms': return FT.Statements.openSms();
        case 'csv': return exportCSV(st, items);
        case 'print': return window.print();
        case 'add': return openTxn('expense');
        case 'add-income': return openTxn('income');
        case 'add-split': return openSplit();
        case 'page-prev': page = Math.max(0, page - 1); return FT.App.render();
        case 'page-next': page += 1; return FT.App.render();
        case 'edit': return isTransfer(x) ? openTransferEdit(x) : openTxn(isIncome(x) ? 'income' : 'expense', x);
        case 'delete': {
          const msg = x.source === 'emi' ? 'This is an EMI payment. Deleting it also undoes it: the loan balance goes back up and the money returns to the account. Continue?'
            : x.source === 'sip' ? 'This is a SIP investment. Deleting it also removes the amount from the fund and returns the money to the account. Continue?'
              : isTransfer(x) ? 'Delete this transfer? Both balances are put back.' : 'Delete this transaction? The account balance is reversed.';
          if (confirm(msg)) S.commit((s) => { const t = s.expenses.find((i) => i.id === x.id); if (t) removeTx(s, t, true); });
          return;
        }
        case 'sel-page': pageItems.forEach((i) => selected.add(i.id)); return FT.App.render();
        case 'sel-all': sorted.forEach((i) => selected.add(i.id)); return FT.App.render();
        case 'sel-none': selected.clear(); return FT.App.render();
        case 'bulk-delete': {
          const chosen = st.expenses.filter((i) => selected.has(i.id));
          if (!chosen.length) return;
          const n = (f) => chosen.filter(f).length, linked = n((i) => i.source);
          const money = chosen.reduce((m, i) => { if (isIncome(i)) m.inc += i.amount; else if (isExpense(i)) m.exp += i.amount; return m; }, { inc: 0, exp: 0 });
          return FT.ui.openForm({
            title: `Delete ${chosen.length} transaction${chosen.length === 1 ? '' : 's'}`, submitLabel: `Delete ${chosen.length}`,
            fields: [{
              name: 'mode', label: 'What should happen to balances?', type: 'select', value: 'reverse',
              options: [
                { value: 'reverse', label: 'Reverse them — account, loan, card and fund balances go back as if these never happened' },
                { value: 'keep', label: 'Keep balances as they are — only remove the records (for old history that was never applied to balances)' }],
              hint: `${n(isExpense)} expense${n(isExpense) === 1 ? '' : 's'} (${fmt(money.exp)}), ${n(isIncome)} income (${fmt(money.inc)}), ${n(isTransfer)} transfer${n(isTransfer) === 1 ? '' : 's'}${linked ? `; ${linked} linked to a loan or SIP` : ''}. You can undo this with ↶ Undo.`
            }],
            onSubmit(v) {
              S.commit((s) => { chosen.forEach((c) => { const t = s.expenses.find((i) => i.id === c.id); if (t) removeTx(s, t, v.mode === 'reverse'); }); });
              selected.clear();
              FT.ui.toast(`Deleted ${chosen.length} transaction${chosen.length === 1 ? '' : 's'}`);
            }
          });
        }
        case 'budget': {
          const name = b.dataset.name;
          const cat = st.budget.find((c) => c.type === 'expense' && c.name === name);
          const eff = cat ? effectiveBudget(st, cat, month) : { base: 0, override: false };
          return FT.ui.openForm({
            title: `Budget — ${name}`,
            fields: [
              { name: 'amount', label: 'Budget (₹)', type: 'number', required: true, min: 0, step: 'any', value: eff.base },
              {
                name: 'scope', label: 'Apply to', type: 'select', value: eff.override ? 'month' : 'all',
                options: [{ value: 'all', label: 'Every month (default budget)' }, { value: 'month', label: `Only ${monthName(month)} (festival, travel…)` }]
              },
              {
                name: 'rollover', label: 'Carry unspent money to next month?', type: 'select', value: cat && cat.rollover ? 'yes' : 'no',
                options: [{ value: 'no', label: 'No — each month starts fresh' }, { value: 'yes', label: 'Yes — add last month\'s unspent amount' }]
              },
              { name: 'icon', label: 'Icon', type: 'select', options: ICON_OPTIONS, value: iconFor(st, name) }
            ],
            onSubmit(v) {
              S.commit((s) => {
                let c = s.budget.find((i) => i.type === 'expense' && i.name === name);
                if (!c) { c = { id: S.uid('b'), name, amount: 0, type: 'expense', icon: v.icon, rollover: false }; s.budget.push(c); } // e.g. "Other"
                if (v.scope === 'month') {
                  s.monthBudgets[month] = Object.assign({}, s.monthBudgets[month], { [name]: v.amount });
                } else {
                  c.amount = v.amount;
                  if (s.monthBudgets[month]) { delete s.monthBudgets[month][name]; if (!Object.keys(s.monthBudgets[month]).length) delete s.monthBudgets[month]; }
                }
                c.icon = v.icon; c.rollover = v.rollover === 'yes';
              });
            }
          });
        }
        case 'add-cat':
          return FT.ui.openForm({
            title: 'Add Expense Category',
            fields: [
              { name: 'name', label: 'Category Name', type: 'text', required: true },
              { name: 'icon', label: 'Icon', type: 'select', options: ICON_OPTIONS, value: '🏷️' },
              { name: 'amount', label: 'Budget per month (₹)', type: 'number', required: true, min: 0, step: 'any' }
            ],
            onSubmit(v) {
              const name = v.name.trim();
              if (!name) throw new Error('Name is required.');
              if (st.budget.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new Error('A category with this name already exists.');
              S.commit((s) => { s.budget.push({ id: S.uid('b'), name, amount: v.amount, type: 'expense', icon: v.icon }); });
            }
          });
      }
    };
    root.onchange = (e) => {
      const v = e.target.value, t = e.target;
      if (t.dataset && (t.dataset.sel !== undefined || t.dataset.selDay !== undefined || t.dataset.selPage !== undefined)) {
        const ids = t.dataset.sel !== undefined ? [t.dataset.sel]
          : t.dataset.selDay !== undefined ? sorted.filter((i) => i.date === t.dataset.selDay).map((i) => i.id) : pageItems.map((i) => i.id);
        ids.forEach((id) => (t.checked ? selected.add(id) : selected.delete(id)));
        return FT.App.render();
      }
      if (e.target.id === 'exp-date' && v) day = v;
      else if (e.target.id === 'exp-month' && /^\d{4}-\d{2}$/.test(v)) month = v;
      else if (e.target.id === 'exp-year' && /^\d{4}$/.test(v)) year = v;
      else if (e.target.id === 'exp-q') q = v;
      else if (e.target.id === 'exp-cat') catFilter = v;
      else if (e.target.id === 'exp-type') typeFilter = v;
      else if (e.target.id === 'exp-min') minAmt = v;
      else if (e.target.id === 'exp-max') maxAmt = v;
      else if (e.target.id === 'exp-account') accountFilter = v;
      else return;
      FT.App.render();
    };
  }

  FT.Expenses = { summary, trend, iconFor, categories, effectiveBudget, spentMap, ICON_OPTIONS, INCOME_CATS, OTHER, isExpense, removeTx, render };
})();
