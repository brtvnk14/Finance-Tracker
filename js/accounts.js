/*
 * accounts.js — multiple bank accounts: balances, deposits/withdrawals and
 * transfers between accounts. The total feeds Net Worth ("Bank Accounts").
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const TYPES = [
    { value: 'savings', label: 'Savings' }, { value: 'salary', label: 'Salary' },
    { value: 'current', label: 'Current' }, { value: 'other', label: 'Other' }
  ];
  const typeLabel = (t) => (TYPES.find((x) => x.value === t) || TYPES[0]).label;
  const total = (state) => state.accounts.reduce((s, a) => s + a.balance, 0);

  function fields(a = {}) {
    return [
      {
        name: 'name',
        label: 'Account Nickname',
        type: 'text',
        required: true,
        value: a.name || ''
      },
      { name: 'bank', label: 'Bank', type: 'text', value: a.bank || '' }, {
        name: 'type',
        label: 'Account Type',
        type: 'select',
        options: TYPES,
        value: a.type || 'savings'
      },
      {
        name: 'last4',
        label: 'Last 4 digits (optional)',
        type: 'text',
        value: a.last4 || '',
        hint: 'Never enter the full account number.'
      },
      {
        name: 'balance',
        label: 'Current Balance (₹)',
        type: 'number',
        required: true,
        step: 'any',
        value: a.balance
      }
    ];
  }

  function checkAccount(v) {
    if (!v.name.trim()) throw new Error('Account name is required.');
    if (v.last4 && !/^\d{1,4}$/.test(v.last4))
      throw new Error('Last 4 digits must be numbers only.');
    return Object.assign(v, { name: v.name.trim() });
  }

  function render(root) {
    const { fmt, pct, esc } = FT.ui;
    const S = FT.Storage;
    const st = S.state;
    const sum = total(st);
    const biggest = st.accounts.reduce(
      (m, a) => (a.balance > (m ? m.balance : -Infinity) ? a : m), null);

    const rows =
      st.accounts
        .map(
          (a) => `<tr>
      <td><strong>${esc(a.name)}</strong><div class="muted small">${
        esc(a.bank)}${a.last4 ? ' · ••••' + esc(a.last4) : ''}${
          a.reconciledOn ? ' · ✓ reconciled ' + esc(a.reconciledOn) :
              ''}</div></td>
      <td>${esc(typeLabel(a.type))}</td>
      <td class="num ${a.balance < 0 ? 'neg' : ''}">${fmt(a.balance)}</td>
      <td class="num">${sum > 0 ? pct((a.balance / sum) * 100) : '—'}</td>
      <td class="actions"><div class="actions-stack">
        <button class="btn sm" data-action="reconcile" data-id="${
          a.id}" title="Match the tracked balance to what your bank shows">Reconcile</button>
        <button class="btn sm" data-action="adjust" data-id="${
          a.id}">Deposit / Withdraw</button>
        <button class="btn sm" data-action="edit" data-id="${
          a.id}">Edit</button>
        <button class="btn sm danger" data-action="delete" data-id="${
          a.id}">Delete</button></div></td></tr>`)
        .join('');

    root.innerHTML = `
      <div class="view-head"><h2>Bank Accounts</h2>
        <div class="btn-row">
          <button class="btn" data-action="transfer" ${
            st.accounts.length < 2 ? 'disabled' : ''}>⇄ Transfer</button>
          <button class="btn primary" data-action="add">+ Add Account</button></div></div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Total Balance</div><div class="value">${
          fmt(sum)}</div></div>
        <div class="card"><div class="label">Accounts</div><div class="value">${
          st.accounts.length}</div></div>
        <div class="card"><div class="label">Largest Account</div><div class="value">${
          biggest ? fmt(biggest.balance) : '—'}</div>
          <div class="muted small">${biggest ? esc(biggest.name) : ''}</div></div>
        <div class="card"><div class="label">Monthly Surplus</div><div class="value">${
          fmt(FT.Budget.summary(st).surplus)}</div></div>
      </div>
      <div class="grid-2">
        <div class="panel"><h3>Accounts</h3><div class="table-wrap"><table>
          <thead><tr><th>Account</th><th>Type</th><th class="num">Balance</th><th class="num">Share</th><th></th></tr></thead>
          <tbody>${
            rows ||
      '<tr><td colspan="5" class="empty">No accounts yet — add your first one.</td></tr>'}
          ${
            st.accounts.length ?
        `<tr class="row-total"><td colspan="2">Total</td><td class="num">${
          fmt(sum)}</td><td class="num">100%</td><td></td></tr>` :
        ''}</tbody></table></div></div>
        <div class="panel"><h3>Balance by Account</h3><div class="chart-box"><canvas id="c-accounts" data-height="260"></canvas></div></div>
      </div>
      <p class="muted small">Balances are entered manually (nothing is connected to your bank). The total counts as "Bank Accounts" in your net worth.</p>`;

    FT.Charts.pie(
      root.querySelector('#c-accounts'),
      st.accounts.filter((a) => a.balance > 0)
        .map((a) => ({ label: a.name, value: a.balance })));

    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || b.disabled) return;
      const acc = st.accounts.find((a) => a.id === b.dataset.id);
      switch (b.dataset.action) {
        case 'add':
          return FT.ui.openForm({
            title: 'Add Bank Account',
            fields: fields({ balance: 0 }),
            onSubmit(v) {
              checkAccount(v);
              S.commit((s) => {
                s.accounts.push(Object.assign({ id: S.uid('acc') }, v));
              });
              FT.ui.toast('Account added');
            }
          });
        case 'edit':
          return FT.ui.openForm({
            title: 'Edit Account',
            fields: fields(acc),
            onSubmit(v) {
              checkAccount(v);
              S.commit(() => {
                Object.assign(acc, v);
              });
            }
          });
        case 'reconcile':
          return FT.Statements.openReconcile(acc.id);
        case 'adjust':
          return FT.ui.openForm({
            title: `Deposit / Withdraw — ${acc.name}`,
            fields: [{
              name: 'amt',
              label: 'Amount (₹) — positive = deposit, negative = withdrawal',
              type: 'number',
              required: true,
              step: 'any'
            }],
            onSubmit(v) {
              if (v.amt === 0) throw new Error('Enter a non-zero amount.');
              if (acc.balance + v.amt < 0)
                throw new Error(
                  `Insufficient balance (${fmt(acc.balance)} available).`);
              S.commit(() => {
                acc.balance += v.amt;
              });
            }
          });
        case 'transfer': {
          const opts = st.accounts.map(
            (a) => ({ value: a.id, label: `${a.name} (${fmt(a.balance)})` }));
          return FT.ui.openForm({
            title: 'Transfer Between Accounts',
            fields: [
              {
                name: 'from',
                label: 'From',
                type: 'select',
                options: opts,
                value: opts[0].value
              },
              {
                name: 'to',
                label: 'To',
                type: 'select',
                options: opts,
                value: opts[1].value
              },
              {
                name: 'amount',
                label: 'Amount (₹)',
                type: 'number',
                required: true,
                min: 0.01,
                step: 'any'
              }
            ],
            onSubmit(v) {
              if (v.from === v.to)
                throw new Error('Choose two different accounts.');
              if (v.amount <= 0)
                throw new Error('Amount must be greater than zero.');
              const from = st.accounts.find((a) => a.id === v.from),
                to = st.accounts.find((a) => a.id === v.to);
              if (from.balance < v.amount)
                throw new Error(`Insufficient balance in ${from.name}.`);
              S.commit((s) => {
                from.balance -= v.amount;
                to.balance += v.amount;
                // Logged in Income & Expenses as a transfer (not counted as
                // income or spending)
                s.expenses.push({
                  id: S.uid('x'),
                  type: 'transfer',
                  date: new Date().toLocaleDateString('en-CA'),
                  category: 'Transfer',
                  amount: v.amount,
                  accountId: from.id,
                  toId: to.id,
                  note: `${from.name} → ${to.name}`,
                  source: '',
                  refId: '',
                  paymentId: '',
                  recurId: ''
                });
              });
              FT.ui.toast('Transfer complete');
            }
          });
        }
        case 'delete':
          if (confirm(`Delete "${acc.name}" (${fmt(acc.balance)})? Net worth will drop by its balance.`))
            S.commit((s) => {
              s.accounts = s.accounts.filter((a) => a.id !== acc.id);
            });
      }
    };
    root.onchange = null;
  }

  /* ------------------------------ Shared helpers (accounts + credit cards)
   * ------------------------------ */

  /** Find a bank account or credit card by id → { kind, obj, name } or null. */
  function findTarget(state, id) {
    if (!id) return null;
    const a = state.accounts.find((x) => x.id === id);
    if (a) return { kind: 'account', obj: a, name: a.name };
    const c = (state.cards || []).find((x) => x.id === id);
    if (c) return { kind: 'card', obj: c, name: '💳 ' + c.name };
    return null;
  }

  /**
   * Apply a money movement to an account or card. delta > 0 adds money to a
   * bank account (or pays a card down); delta < 0 spends from it (or charges the
   * card).
   */
  function adjust(state, id, delta) {
    const t = findTarget(state, id);
    if (!t) return;
    if (t.kind === 'account')
      t.obj.balance += delta;
    else
      t.obj.outstanding -= delta;
  }

  function targetName(state, id, fallback = '—') {
    const t = findTarget(state, id);
    return t ? t.name : (id ? '(deleted)' : fallback);
  }

  /**
   * <select> options: optional "not tracked", bank accounts, and (optionally)
   * credit cards.
   */
  function options(state, { none = true, cards = true } = {}) {
    const fmt = FT.ui.fmt;
    const out =
      none ? [{ value: '', label: '— Not tracked (cash / other) —' }] : [];
    state.accounts.forEach(
      (a) => out.push({ value: a.id, label: `${a.name} (${fmt(a.balance)})` }));
    if (cards)
      (state.cards || []).forEach((c) => out.push({
        value: c.id,
        label: `💳 ${c.name} (owed ${fmt(c.outstanding)})`
      }));
    return out;
  }

  FT.Accounts = {
    TYPES,
    total,
    findTarget,
    adjust,
    targetName,
    options,
    render
  };
})();
