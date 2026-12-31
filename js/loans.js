/*
 * loans.js — reducing-balance amortization engine, payoff strategies
 * and the Loans view.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});
  const MAX_MONTHS = 1200; // 100-year safety cap for the simulators

  const LOAN_TYPES = [
    { value: 'home', label: 'Home Loan' },
    { value: 'personal', label: 'Personal Loan' },
    { value: 'credit-card', label: 'Credit Card Loan' },
    { value: 'vehicle', label: 'Vehicle Loan' },
    { value: 'custom', label: 'Custom Loan' }
  ];

  /* ------------------------------------------------------------------ */
  /* Date helpers                                                        */
  /* ------------------------------------------------------------------ */

  /** First day of the month `n` months after today. n=1 → next month. */
  function monthDate(n) {
    const t = new Date();
    return new Date(t.getFullYear(), t.getMonth() + n, 1);
  }
  function monthLabel(n) {
    return monthDate(n).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  }
  /** Months from the current month to the month of `dateStr` (min 1). */
  function monthIndexOf(dateStr) {
    const d = new Date(dateStr);
    if (isNaN(d)) return 1;
    const t = new Date();
    const diff = (d.getFullYear() - t.getFullYear()) * 12 + (d.getMonth() - t.getMonth());
    return Math.max(1, diff);
  }

  /* ------------------------------------------------------------------ */
  /* Single-loan amortization                                            */
  /* ------------------------------------------------------------------ */

  /** Map of monthIndex → total one-time prepayment amount for a loan. */
  function prepayMap(loan) {
    const map = {};
    (loan.prepayments || []).forEach((p) => {
      const idx = monthIndexOf(p.date);
      map[idx] = (map[idx] || 0) + Number(p.amount || 0);
    });
    return map;
  }

  /**
   * Full amortization schedule using true reducing-balance interest.
   * opts.ignoreExtras → ignore extra monthly payment + prepayments
   * (gives the contractual schedule for comparisons).
   */
  function schedule(loan, opts = {}) {
    const rows = [];
    const extraMonthly = opts.ignoreExtras ? 0 : Number(loan.extraMonthly || 0);
    const pre = opts.ignoreExtras ? {} : prepayMap(loan);
    const lastPre = Math.max(0, ...Object.keys(pre).map(Number));
    // Scheduled (future) floating-rate changes switch the rate — and optionally recalculate the EMI — from their month on.
    const changes = opts.ignoreChanges ? [] : pendingChanges(loan);
    const baseMonths = changes.some((c) => c.mode === 'tenure') ? schedule(loan, { ignoreExtras: opts.ignoreExtras, ignoreChanges: true }).months : null;
    let rate = loan.rate, emi = loan.emi, ci = 0;
    let bal = Number(loan.balance);
    let totalInterest = 0, totalPrincipal = 0, totalPaid = 0;
    let neverClears = false;

    for (let m = 1; bal > 0.5 && m <= MAX_MONTHS; m++) {
      const ym = monthKey(monthDate(m));
      while (ci < changes.length && changes[ci].from.slice(0, 7) <= ym) {
        const c = changes[ci++];
        rate = c.rate;
        if (c.mode === 'tenure' && baseMonths) emi = emiFor(bal, c.rate, Math.max(1, baseMonths - (m - 1)));
      }
      const interest = (bal * rate) / 1200;
      const due = bal + interest;
      const emiPay = Math.min(emi, due);
      let principal = emiPay - interest;
      // EMI doesn't even cover interest and no help is coming → never ends.
      if (principal <= 0 && extraMonthly <= 0 && m > lastPre && ci >= changes.length) { neverClears = true; break; }
      let after = bal - principal;
      const extra = Math.min(after, extraMonthly + (pre[m] || 0));
      after -= extra;
      if (after < 0.5) after = 0;
      rows.push({
        month: m, date: monthDate(m), opening: bal, interest, rate,
        principal, extra, payment: emiPay + extra, closing: after
      });
      totalInterest += interest;
      totalPrincipal += principal + extra;
      totalPaid += emiPay + extra;
      bal = after;
    }
    if (bal > 0.5 && !neverClears) neverClears = true;
    return {
      loanName: loan.name, rows, months: rows.length, neverClears,
      totalInterest, totalPrincipal, totalPaid
    };
  }

  /** EMI that repays `balance` over `months` at `annualPct` (reducing balance). */
  function emiFor(balance, annualPct, months) {
    const r = annualPct / 1200;
    if (months <= 0) return balance;
    return r === 0 ? balance / months : (balance * r) / (1 - Math.pow(1 + r, -months));
  }

  /** Not-yet-applied floating-rate changes, soonest first. */
  function pendingChanges(loan) {
    return (loan.rateChanges || []).filter((c) => !c.applied).slice().sort((a, b) => a.from.localeCompare(b.from));
  }

  /**
   * Apply floating-rate changes whose date has arrived (call inside Storage.commit).
   * mode 'emi'    → keep the EMI, so the loan ends sooner/later;
   * mode 'tenure' → recalculate the EMI so the loan still ends on the same date.
   */
  function applyRateChanges(state, now = new Date()) {
    const today = localDate(now);
    let n = 0;
    state.loans.forEach((loan) => {
      pendingChanges(loan).filter((c) => c.from <= today).forEach((c) => {
        if (c.mode === 'tenure') {
          const left = schedule(loan, { ignoreExtras: true, ignoreChanges: true });
          if (!left.neverClears && left.months > 0) loan.emi = Math.round(emiFor(loan.balance, c.rate, left.months) * 100) / 100;
        }
        loan.rate = c.rate;
        c.applied = true;
        loan.rateHistory = loan.rateHistory || [];
        loan.rateHistory.push({ date: c.from, rate: c.rate, emi: loan.emi });
        n++;
      });
    });
    return n;
  }

  /** Apply due rate changes now (commits only when something changed). */
  function runRateChanges() {
    const S = FT.Storage;
    const today = localDate();
    if (!S.state.loans.some((l) => pendingChanges(l).some((c) => c.from <= today))) return 0;
    let n = 0;
    S.commit((st) => { n = applyRateChanges(st); }, { noUndo: true });
    if (n && FT.ui) FT.ui.toast(`Interest rate updated on ${n} loan${n > 1 ? 's' : ''}`);
    return n;
  }

  /** Months remaining on the contractual schedule (null if never). */
  function remainingMonths(loan) {
    const s = schedule(loan, { ignoreExtras: true });
    return s.neverClears ? null : s.months;
  }

  /** Interest saved / months saved by the loan's extra payments. */
  function prepaymentImpact(loan) {
    const base = schedule(loan, { ignoreExtras: true });
    const fast = schedule(loan);
    return {
      interestSaved: base.totalInterest - fast.totalInterest,
      monthsSaved: base.months - fast.months,
      base, fast
    };
  }

  /** Interest vs principal aggregated by calendar year for many loans. */
  function yearlyBreakdown(loans) {
    const byYear = {};
    loans.forEach((l) => {
      schedule(l).rows.forEach((row) => {
        const y = row.date.getFullYear();
        byYear[y] = byYear[y] || { interest: 0, principal: 0 };
        byYear[y].interest += row.interest;
        byYear[y].principal += row.principal + row.extra;
      });
    });
    const years = Object.keys(byYear).sort();
    return {
      labels: years,
      interest: years.map((y) => byYear[y].interest),
      principal: years.map((y) => byYear[y].principal)
    };
  }

  /* ------------------------------------------------------------------ */
  /* Payoff dates for all loans                                          */
  /* ------------------------------------------------------------------ */

  /**
   * Closing month of every loan, each paid on its own EMI (plus any
   * extra monthly payment / one-time prepayments set on that loan).
   * paidMonth: months from now (0 = already closed, null = never repaid).
   */
  function simulate(loans) {
    const out = loans.map((l) => {
      const s = l.balance > 0.5 ? schedule(l) : null;
      const paidMonth = !s ? 0 : s.neverClears ? null : s.months;
      return {
        id: l.id, name: l.name, rate: l.rate, paidMonth, interest: s ? s.totalInterest : 0,
        label: paidMonth === null ? 'Never' : paidMonth === 0 ? 'Closed' : monthLabel(paidMonth)
      };
    });
    const cleared = out.every((l) => l.paidMonth !== null);
    return {
      cleared, loans: out,
      months: Math.max(0, ...out.map((l) => l.paidMonth || 0)),
      totalInterest: out.reduce((s, l) => s + l.interest, 0)
    };
  }

  /* ------------------------------------------------------------------ */
  /* Aggregates                                                          */
  /* ------------------------------------------------------------------ */

  function totals(loans) {
    const debt = loans.reduce((s, l) => s + l.balance, 0);
    const original = loans.reduce((s, l) => s + (l.original || l.balance), 0);
    const emi = loans.reduce((s, l) => s + l.emi, 0);
    const paid = Math.max(0, original - debt);
    return { debt, original, emi, paid, debtFreePct: original > 0 ? Math.min(100, (paid / original) * 100) : (debt === 0 ? 100 : 0) };
  }

  function typeLabel(t) {
    const f = LOAN_TYPES.find((x) => x.value === t);
    return f ? f.label : 'Loan';
  }

  /** Validate raw form values; returns normalized loan or throws Error. */
  function validateLoan(v) {
    if (!v.name || !String(v.name).trim()) throw new Error('Loan name is required.');
    if (v.balance < 0) throw new Error('Outstanding balance cannot be negative.');
    if (v.original < v.balance) throw new Error('Original amount cannot be less than the current balance.');
    if (v.rate < 0 || v.rate > 100) throw new Error('Interest rate must be between 0 and 100.');
    if (v.emi <= 0 && v.balance > 0) throw new Error('EMI must be greater than zero.');
    if (v.tenure < 0) throw new Error('Tenure cannot be negative.');
    return v;
  }

  /* ------------------------------------------------------------------ */
  /* View                                                                */
  /* ------------------------------------------------------------------ */

  let selectedId = null;
  let showAllRows = false;

  function loanFields(l = {}) {
    return [
      { name: 'type', label: 'Loan Type', type: 'select', options: LOAN_TYPES, value: l.type || 'personal' },
      { name: 'name', label: 'Loan Name', type: 'text', required: true, value: l.name || '' },
      { name: 'lender', label: 'Lender Name', type: 'text', value: l.lender || '' },
      { name: 'original', label: 'Original Amount (₹)', type: 'number', required: true, min: 0, step: 'any', value: l.original },
      { name: 'balance', label: 'Current Outstanding Balance (₹)', type: 'number', required: true, min: 0, step: 'any', value: l.balance },
      { name: 'rate', label: 'Interest Rate (% p.a.)', type: 'number', required: true, min: 0, max: 100, step: 'any', value: l.rate },
      { name: 'emi', label: 'EMI (₹)', type: 'number', required: true, min: 0, step: 'any', value: l.emi },
      { name: 'tenure', label: 'Remaining Tenure (months)', type: 'number', min: 0, step: 1, value: l.tenure, hint: 'Leave 0 to use the calculated tenure.' },
      { name: 'startDate', label: 'Start Date', type: 'date', value: l.startDate || '' },
      { name: 'dueDay', label: 'EMI due day of month (optional, for reminders)', type: 'number', min: 0, max: 31, step: 1, value: l.dueDay || 0 }
    ];
  }

  function render(root) {
    const { fmt, pct, esc } = FT.ui;
    const S = FT.Storage;
    const loans = S.state.loans;
    const t = totals(loans);
    if (!loans.find((l) => l.id === selectedId)) selectedId = loans[0] ? loans[0].id : null;
    const sim = simulate(loans);

    const rows = loans.map((l) => {
      const paidPct = l.original > 0 ? Math.min(100, ((l.original - l.balance) / l.original) * 100) : 0;
      const calc = remainingMonths(l);
      const closed = sim.loans.find((x) => x.id === l.id);
      return `<tr class="${l.id === selectedId ? 'row-selected' : ''}">
        <td><strong>${esc(l.name)}</strong><div class="muted small">${esc(typeLabel(l.type))}${l.lender ? ' · ' + esc(l.lender) : ''}</div></td>
        <td class="num">${fmt(l.original)}</td>
        <td class="num">${fmt(l.balance)}
          <div class="bar mini"><span style="width:${paidPct.toFixed(1)}%"></span></div>
          <div class="muted small">${pct(paidPct)} paid</div></td>
        <td class="num">${l.rate}%${pendingChanges(l).length ? `<div class="muted small">→ ${pendingChanges(l)[0].rate}% from ${esc(pendingChanges(l)[0].from.slice(0, 7))}</div>` : ''}</td>
        <td class="num">${fmt(l.emi)}${l.extraMonthly ? `<div class="muted small">+${fmt(l.extraMonthly)} extra</div>` : ''}</td>
        <td class="num">${calc === null ? '<span class="neg">Never</span>' : calc + ' mo'}${l.tenure ? `<div class="muted small">entered: ${l.tenure}</div>` : ''}</td>
        <td>${esc(closed ? closed.label : '—')}</td>
        <td class="actions">
          ${l.balance > 0.5 ? `<button class="btn sm primary" data-action="pay" data-id="${l.id}">${paidThisMonth(l) ? '✔ Paid · Pay again' : 'Pay EMI'}</button>` : '<span class="pos small">✔ Cleared</span>'}
          <button class="btn sm" data-action="schedule" data-id="${l.id}">Schedule</button>
          <button class="btn sm" data-action="edit" data-id="${l.id}">Edit</button>
          <button class="btn sm danger" data-action="delete" data-id="${l.id}">Delete</button>
        </td></tr>`;
    }).join('');

    root.innerHTML = `
      <div class="view-head"><h2>Loan Management</h2>
        <button class="btn primary" data-action="add">+ Add Loan</button></div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Total Outstanding</div><div class="value neg">${fmt(t.debt)}</div></div>
        <div class="card"><div class="label">Total Monthly EMI</div><div class="value">${fmt(t.emi)}</div></div>
        <div class="card"><div class="label">Repaid So Far</div><div class="value pos">${fmt(t.paid)}</div></div>
        <div class="card"><div class="label">Debt Free</div><div class="value">${pct(t.debtFreePct)}</div></div>
      </div>
      <div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Loan</th><th class="num">Original</th><th class="num">Outstanding</th><th class="num">Rate</th><th class="num">EMI</th><th class="num">Tenure left</th><th>Closes</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="8" class="empty">No loans yet — add one to get started.</td></tr>'}</tbody></table></div></div>
      <div id="schedule-panel"></div>`;

    renderSchedulePanel(root.querySelector('#schedule-panel'));

    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      const id = b.dataset.id;
      const loan = loans.find((l) => l.id === id);
      switch (b.dataset.action) {
        case 'add': return openLoanForm();
        case 'edit': return openLoanForm(loan);
        case 'delete':
          if (confirm(`Delete "${loan.name}"? Its recurring EMI rules are removed too. Past EMI expense entries stay in your history as ordinary expenses. This cannot be undone.`)) {
            S.commit((s) => {
              s.loans = s.loans.filter((l) => l.id !== id);
              s.recurring = s.recurring.filter((r) => !(r.type === 'emi' && r.refId === id));
              s.expenses.forEach((x) => { if (x.source === 'emi' && x.refId === id) { x.source = ''; x.refId = ''; x.paymentId = ''; } });
            });
          }
          return;
        case 'schedule': selectedId = id; showAllRows = false; return FT.App.render();
        case 'toggle-rows': showAllRows = !showAllRows; return FT.App.render();
        case 'extra': return openExtraForm(loan);
        case 'rate': return openRateForm(loan);
        case 'del-rate':
          return S.commit(() => { loan.rateChanges = loan.rateChanges.filter((c) => c.id !== b.dataset.rid); });
        case 'prepay': return openPrepayForm(loan);
        case 'pay':
          if (paidThisMonth(loan) && !confirm(`An EMI payment for ${monthKey()} is already recorded for "${loan.name}". Record another payment?`)) return;
          return openPayForm(loan);
        case 'undo-pay':
          if (confirm('Undo this EMI payment? The loan balance, bank account and expense entry are all restored.')) {
            S.commit((s) => { undoPayment(s, id, b.dataset.pid); });
            FT.ui.toast('EMI payment undone');
          }
          return;
        case 'del-prepay':
          return S.commit(() => { loan.prepayments.splice(Number(b.dataset.idx), 1); });
      }
    };
    root.onchange = null;
  }

  /* ------------------------------ EMI payments ------------------------------ */

  const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const localDate = (d = new Date()) => `${monthKey(d)}-${String(d.getDate()).padStart(2, '0')}`;
  const paidThisMonth = (loan) => (loan.payments || []).some((p) => p.date.slice(0, 7) === monthKey());

  /**
   * Record an EMI payment (call inside Storage.commit).
   * Splits the payment into interest + principal, lowers the loan balance by the
   * principal, deducts the payment from the account, and logs an "EMI" expense.
   */
  function payEmi(state, loan, { date, amount, accountId = '', recurId = '' }) {
    const interest = (loan.balance * loan.rate) / 1200;
    const pay = Math.min(Number(amount), loan.balance + interest);
    if (!(pay > 0)) throw new Error('Nothing to pay — this loan is already cleared.');
    const principal = pay - interest; // negative if the EMI doesn't cover the interest
    const id = FT.Storage.uid('pay'), txId = FT.Storage.uid('x');
    loan.balance = Math.max(0, loan.balance - principal);
    if (loan.balance < 0.5) loan.balance = 0;
    loan.payments = loan.payments || [];
    loan.payments.push({ id, date, amount: pay, interest, principal, accountId, txId });
    state.expenses.push({
      id: txId, type: 'expense', date, category: 'EMI', amount: pay, accountId, note: `${loan.name} EMI`,
      source: 'emi', refId: loan.id, paymentId: id, recurId
    });
    FT.Accounts.adjust(state, accountId, -pay);
    return pay;
  }

  /** Reverse a payment made with payEmi (call inside Storage.commit). */
  function undoPayment(state, loanId, paymentId) {
    const loan = state.loans.find((l) => l.id === loanId);
    const idx = loan ? loan.payments.findIndex((p) => p.id === paymentId) : -1;
    if (idx < 0) { // loan gone: just drop the orphaned expense entry
      state.expenses = state.expenses.filter((x) => x.paymentId !== paymentId);
      return;
    }
    const p = loan.payments[idx];
    loan.balance += p.principal;
    FT.Accounts.adjust(state, p.accountId, p.amount);
    state.expenses = state.expenses.filter((x) => x.paymentId !== paymentId);
    loan.payments.splice(idx, 1);
  }

  let lastPayAccount = null;

  function openPayForm(loan) {
    const st = FT.Storage.state;
    const accOpts = FT.Accounts.options(st);
    const interest = (loan.balance * loan.rate) / 1200;
    FT.ui.openForm({
      title: `Pay EMI — ${loan.name}`,
      fields: [
        { name: 'date', label: 'Payment date', type: 'date', required: true, value: localDate() },
        { name: 'amount', label: 'Amount paid (₹)', type: 'number', required: true, min: 0.01, step: 'any', value: loan.emi,
          hint: `Roughly ${FT.ui.fmt(interest)} interest + ${FT.ui.fmt(Math.max(0, loan.emi - interest))} principal this month.` },
        { name: 'accountId', label: 'Paid from account', type: 'select', options: accOpts,
          value: lastPayAccount !== null ? lastPayAccount : (st.accounts[0] ? st.accounts[0].id : '') }
      ],
      submitLabel: 'Mark paid',
      onSubmit(v) {
        if (!(v.amount > 0)) throw new Error('Amount must be greater than zero.');
        FT.Storage.commit((s) => {
          payEmi(s, s.loans.find((l) => l.id === loan.id), { date: v.date, amount: v.amount, accountId: v.accountId });
        });
        lastPayAccount = v.accountId;
        FT.ui.toast('EMI recorded — balance, account and expenses updated');
      }
    });
  }

  function openLoanForm(loan) {
    const S = FT.Storage;
    FT.ui.openForm({
      title: loan ? 'Edit Loan' : 'Add Loan',
      fields: loanFields(loan || { rate: '', tenure: 0 }),
      onSubmit(v) {
        validateLoan(v);
        S.commit((s) => {
          if (loan) {
            const target = s.loans.find((l) => l.id === loan.id);
            Object.assign(target, v);
          } else {
            s.loans.push(Object.assign({ id: S.uid('loan'), extraMonthly: 0, prepayments: [], payments: [] }, v));
            selectedId = s.loans[s.loans.length - 1].id;
          }
        });
        FT.ui.toast('Loan saved');
      }
    });
  }

  function openRateForm(loan) {
    FT.ui.openForm({
      title: `Interest rate change — ${loan.name}`,
      fields: [
        { name: 'rate', label: 'New interest rate (% p.a.)', type: 'number', required: true, min: 0, max: 100, step: 'any', value: loan.rate,
          hint: `Current rate: ${loan.rate}%. Floating-rate loans change when the lender's benchmark moves.` },
        { name: 'from', label: 'Effective from', type: 'date', required: true, value: localDate(),
          hint: 'A future date is applied automatically when it arrives, and already shows in the schedule.' },
        { name: 'mode', label: 'After the change', type: 'select', value: 'emi', options: [
          { value: 'emi', label: 'Keep my EMI (loan ends sooner or later)' },
          { value: 'tenure', label: 'Adjust my EMI (loan ends on the same date)' }] }
      ],
      onSubmit(v) {
        if (!(v.rate >= 0)) throw new Error('Enter a valid rate.');
        FT.Storage.commit((s) => {
          const l = s.loans.find((x) => x.id === loan.id);
          l.rateChanges.push({ id: FT.Storage.uid('rc'), from: v.from, rate: v.rate, mode: v.mode, applied: false });
          applyRateChanges(s);
        });
        FT.ui.toast('Rate change saved');
      }
    });
  }

  function openExtraForm(loan) {
    FT.ui.openForm({
      title: `Extra monthly payment — ${loan.name}`,
      fields: [{ name: 'extra', label: 'Extra payment every month (₹)', type: 'number', min: 0, step: 'any', value: loan.extraMonthly || 0 }],
      onSubmit(v) { FT.Storage.commit(() => { loan.extraMonthly = Math.max(0, v.extra); }); }
    });
  }

  function openPrepayForm(loan) {
    const next = monthDate(1).toISOString().slice(0, 10);
    FT.ui.openForm({
      title: `One-time prepayment — ${loan.name}`,
      fields: [
        { name: 'date', label: 'Month of prepayment', type: 'date', required: true, value: next },
        { name: 'amount', label: 'Amount (₹)', type: 'number', required: true, min: 1, step: 'any' }
      ],
      onSubmit(v) {
        if (v.amount <= 0) throw new Error('Amount must be positive.');
        FT.Storage.commit(() => { loan.prepayments.push({ date: v.date, amount: v.amount }); });
      }
    });
  }

  function renderSchedulePanel(el) {
    const { fmt, esc } = FT.ui;
    const loan = FT.Storage.state.loans.find((l) => l.id === selectedId);
    if (!loan) { el.innerHTML = ''; return; }
    const imp = prepaymentImpact(loan);
    const s = imp.fast;
    const shown = showAllRows ? s.rows : s.rows.slice(0, 12);
    const prepays = (loan.prepayments || []).map((p, i) =>
      `<li>${esc(new Date(p.date).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }))} — ${fmt(p.amount)}
        <button class="btn sm danger" data-action="del-prepay" data-id="${loan.id}" data-idx="${i}">✕</button></li>`).join('');

    el.innerHTML = `
      <div class="panel">
        <div class="view-head"><h3>Amortization — ${esc(loan.name)}</h3>
          <div>
            <button class="btn sm" data-action="rate" data-id="${loan.id}">Rate change</button>
            <button class="btn sm" data-action="extra" data-id="${loan.id}">Extra monthly</button>
            <button class="btn sm" data-action="prepay" data-id="${loan.id}">+ Prepayment</button>
          </div></div>
        <div class="cards small-cards">
          <div class="card"><div class="label">Months to payoff</div><div class="value">${s.neverClears ? 'Never' : s.months}</div></div>
          <div class="card"><div class="label">Payoff date</div><div class="value">${s.neverClears ? '—' : monthLabel(s.months)}</div></div>
          <div class="card"><div class="label">Total interest</div><div class="value">${fmt(s.totalInterest)}</div></div>
          <div class="card"><div class="label">Total paid</div><div class="value">${fmt(s.totalPaid)}</div></div>
          <div class="card"><div class="label">Interest saved</div><div class="value pos">${fmt(imp.interestSaved)}</div></div>
          <div class="card"><div class="label">Months saved</div><div class="value pos">${imp.monthsSaved}</div></div>
        </div>
        ${s.neverClears ? '<p class="alert">⚠ The EMI does not cover the monthly interest — this loan will never be repaid at the current payment.</p>' : ''}
        ${prepays ? `<h4>Scheduled prepayments</h4><ul class="plain">${prepays}</ul>` : ''}
        ${pendingChanges(loan).length ? `<h4>Scheduled rate changes</h4><ul class="plain">${pendingChanges(loan).map((c) =>
          `<li>${esc(c.from)} — ${c.rate}% (${c.mode === 'tenure' ? 'EMI adjusts' : 'EMI unchanged'}) <button class="btn sm danger" data-action="del-rate" data-id="${loan.id}" data-rid="${c.id}">Cancel</button></li>`).join('')}</ul>` : ''}
        ${(loan.rateHistory || []).length ? `<h4>Rate history</h4><ul class="plain">${loan.rateHistory.slice().reverse().slice(0, 6).map((h) =>
          `<li>${esc(h.date)} — ${h.rate}%, EMI ${fmt(h.emi)}</li>`).join('')}</ul>` : ''}
        ${(loan.payments || []).length ? `<h4>EMI payments made</h4><div class="table-wrap"><table>
          <thead><tr><th>Date</th><th class="num">Paid</th><th class="num">Interest</th><th class="num">Principal</th><th></th></tr></thead>
          <tbody>${loan.payments.slice().reverse().slice(0, 12).map((p) => `<tr><td>${esc(p.date)}</td><td class="num">${fmt(p.amount)}</td>
            <td class="num">${fmt(p.interest)}</td><td class="num">${fmt(p.principal)}</td>
            <td class="actions"><button class="btn sm danger" data-action="undo-pay" data-id="${loan.id}" data-pid="${p.id}">Undo</button></td></tr>`).join('')}</tbody></table></div>` : ''}
        <h4>Interest vs principal by year</h4>
        <div class="chart-box"><canvas id="chart-loan-bar" data-height="260"></canvas></div>
        <div class="table-wrap"><table>
          <thead><tr><th>#</th><th>Month</th><th class="num">Opening</th><th class="num">Interest</th><th class="num">Principal</th><th class="num">Extra</th><th class="num">Closing</th></tr></thead>
          <tbody>${shown.map((r) => `<tr><td>${r.month}</td><td>${r.date.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}</td>
            <td class="num">${fmt(r.opening)}</td><td class="num">${fmt(r.interest)}</td><td class="num">${fmt(r.principal)}</td>
            <td class="num">${r.extra ? fmt(r.extra) : '—'}</td><td class="num">${fmt(r.closing)}</td></tr>`).join('')}</tbody></table></div>
        ${s.rows.length > 12 ? `<button class="btn sm" data-action="toggle-rows">${showAllRows ? 'Show first 12 months' : `Show all ${s.rows.length} months`}</button>` : ''}
      </div>`;
    const yb = yearlyBreakdown([loan]);
    FT.Charts.groupedBar(el.querySelector('#chart-loan-bar'), yb.labels, [
      { name: 'Interest', values: yb.interest }, { name: 'Principal', values: yb.principal }
    ]);
  }

  FT.Loans = {
    payEmi, undoPayment, emiFor, applyRateChanges, runRateChanges, pendingChanges,
    LOAN_TYPES, MAX_MONTHS,
    monthDate, monthLabel, monthIndexOf,
    schedule, remainingMonths, prepaymentImpact, yearlyBreakdown,
    simulate, totals, typeLabel, validateLoan, render
  };
})();
