/*
 * cards.js — credit card tracking: limit, amount owed, bill date, due date,
 * minimum due and a "paid this month" flag.
 *
 * A card can be chosen as the account on any expense (it raises the amount
 * owed). "Pay bill" moves money from a bank account to the card and is logged
 * in Income & Expenses as a transfer.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const pad = (n) => String(n).padStart(2, '0');
  const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dayWord = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

  /** Next payment due date for a card → { date, days } (days from today). */
  function nextDue(card, today = new Date()) {
    const y = today.getFullYear(), m = today.getMonth();
    const clamp = (yy, mm) => Math.min(card.dueDay, new Date(yy, mm + 1, 0).getDate());
    let d = new Date(y, m, clamp(y, m));
    const t0 = new Date(y, m, today.getDate());
    if (d < t0) { const ny = m === 11 ? y + 1 : y, nm = (m + 1) % 12; d = new Date(ny, nm, clamp(ny, nm)); }
    return { date: localDate(d), days: Math.round((d - t0) / 86400000) };
  }

  const paidThisMonth = (card) => card.payments.some((p) => p.date.slice(0, 7) === localDate().slice(0, 7));
  const minDue = (card) => (card.minDue > 0 ? Math.min(card.minDue, Math.max(0, card.outstanding)) : Math.max(0, card.outstanding) * 0.05);
  const utilization = (card) => (card.limit > 0 ? Math.max(0, (card.outstanding / card.limit) * 100) : 0);

  function cardFields(c = {}) {
    return [
      { name: 'name', label: 'Card Name', type: 'text', required: true, value: c.name || '' },
      { name: 'bank', label: 'Bank / Issuer', type: 'text', value: c.bank || '' },
      { name: 'last4', label: 'Last 4 digits (optional)', type: 'text', value: c.last4 || '', hint: 'Never enter the full card number.' },
      { name: 'limit', label: 'Credit Limit (₹)', type: 'number', required: true, min: 0, step: 'any', value: c.limit },
      { name: 'outstanding', label: 'Amount currently owed (₹)', type: 'number', required: true, step: 'any', value: c.outstanding },
      { name: 'billDay', label: 'Statement (bill) day of month', type: 'number', required: true, min: 1, max: 31, step: 1, value: c.billDay || 1 },
      { name: 'dueDay', label: 'Payment due day of month', type: 'number', required: true, min: 1, max: 31, step: 1, value: c.dueDay || 1 },
      { name: 'minDue', label: 'Minimum due (₹) — leave 0 to use 5% of owed', type: 'number', min: 0, step: 'any', value: c.minDue || 0 }
    ];
  }

  function checkCard(v) {
    if (!v.name.trim()) throw new Error('Card name is required.');
    if (v.last4 && !/^\d{1,4}$/.test(v.last4)) throw new Error('Last 4 digits must be numbers only.');
    v.name = v.name.trim(); v.billDay = Math.round(v.billDay); v.dueDay = Math.round(v.dueDay);
    return v;
  }

  function render(root) {
    const { fmt, pct, esc } = FT.ui;
    const S = FT.Storage, st = S.state;
    const cards = st.cards;
    const owed = cards.reduce((s, c) => s + Math.max(0, c.outstanding), 0);
    const limit = cards.reduce((s, c) => s + c.limit, 0);

    const rows = cards.map((c) => {
      const due = nextDue(c);
      const u = utilization(c);
      const paid = paidThisMonth(c);
      const soon = c.outstanding > 0 && !paid && due.days <= 5;
      return `<tr>
        <td><strong>💳 ${esc(c.name)}</strong><div class="muted small">${esc(c.bank)}${c.last4 ? ' · ••••' + esc(c.last4) : ''}</div></td>
        <td class="num">${fmt(c.limit)}</td>
        <td class="num ${c.outstanding > 0 ? 'neg' : ''}">${fmt(c.outstanding)}
          <div class="bar mini"><span style="width:${Math.min(100, u).toFixed(1)}%;${u >= 80 ? 'background:var(--neg)' : ''}"></span></div>
          <div class="muted small">${pct(u, 0)} used · ${fmt(c.limit - c.outstanding)} free</div></td>
        <td>Bill: day ${c.billDay}</td>
        <td>${esc(dayWord(due.date))}<div class="muted small ${soon ? 'neg' : ''}">${due.days === 0 ? 'due today' : `in ${due.days} day${due.days === 1 ? '' : 's'}`}</div></td>
        <td class="num">${fmt(minDue(c))}</td>
        <td>${c.outstanding <= 0 ? '<span class="pos">✔ Nothing owed</span>' : paid ? '<span class="pos">✔ Paid this month</span>' : `<span class="${soon ? 'neg' : 'muted'}">Not paid yet</span>`}</td>
        <td class="actions"><button class="btn sm primary" data-action="pay" data-id="${c.id}" ${c.outstanding > 0 ? '' : 'disabled'}>Pay bill</button>
          <button class="btn sm" data-action="edit" data-id="${c.id}">Edit</button>
          <button class="btn sm danger" data-action="delete" data-id="${c.id}">Delete</button></td></tr>`;
    }).join('');

    root.innerHTML = `
      <div class="view-head"><h2>Credit Cards</h2><button class="btn primary" data-action="add">+ Add Card</button></div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Total Owed</div><div class="value neg">${fmt(owed)}</div></div>
        <div class="card"><div class="label">Total Limit</div><div class="value">${fmt(limit)}</div></div>
        <div class="card"><div class="label">Utilization</div><div class="value ${limit > 0 && owed / limit >= 0.8 ? 'neg' : ''}">${limit > 0 ? pct((owed / limit) * 100, 0) : '—'}</div></div>
        <div class="card"><div class="label">Cards</div><div class="value">${cards.length}</div></div>
      </div>
      <div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Card</th><th class="num">Limit</th><th class="num">Owed</th><th>Statement</th><th>Next due</th><th class="num">Min due</th><th>Status</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="8" class="empty">No credit cards yet — add one to track bills and due dates.</td></tr>'}</tbody></table></div>
        <p class="muted small">Pick a card as the "Paid from" account when you add an expense and the amount owed goes up automatically. "Pay bill" moves money from a bank
        account to the card (shown as a transfer in Income & Expenses). Card balances count as liabilities in your net worth. Aim to keep utilization under 30%.</p></div>`;

    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || b.disabled) return;
      const card = cards.find((c) => c.id === b.dataset.id);
      switch (b.dataset.action) {
        case 'add':
          return FT.ui.openForm({
            title: 'Add Credit Card', fields: cardFields({ limit: '', outstanding: 0 }),
            onSubmit(v) { checkCard(v); S.commit((s) => { s.cards.push(Object.assign({ id: S.uid('card'), payments: [] }, v)); }); }
          });
        case 'edit':
          return FT.ui.openForm({
            title: 'Edit Credit Card', fields: cardFields(card),
            onSubmit(v) { checkCard(v); S.commit(() => { Object.assign(card, v); }); }
          });
        case 'delete':
          if (confirm(`Delete "${card.name}"? Past transactions stay in your history.`)) S.commit((s) => { s.cards = s.cards.filter((c) => c.id !== card.id); });
          return;
        case 'pay': {
          const banks = st.accounts.map((a) => ({ value: a.id, label: `${a.name} (${fmt(a.balance)})` }));
          if (!banks.length) return FT.ui.toast('Add a bank account first — the bill is paid from it.', 'error');
          return FT.ui.openForm({
            title: `Pay bill — ${card.name}`,
            fields: [
              { name: 'date', label: 'Payment date', type: 'date', required: true, value: localDate() },
              { name: 'amount', label: 'Amount (₹)', type: 'number', required: true, min: 0.01, step: 'any', value: Math.round(card.outstanding * 100) / 100,
                hint: `Owed ${fmt(card.outstanding)} · minimum due ${fmt(minDue(card))}` },
              { name: 'from', label: 'Pay from account', type: 'select', options: banks, value: banks[0].value }
            ],
            submitLabel: 'Record payment',
            onSubmit(v) {
              if (!(v.amount > 0)) throw new Error('Amount must be greater than zero.');
              S.commit((s) => {
                const c = s.cards.find((x) => x.id === card.id);
                FT.Accounts.adjust(s, v.from, -v.amount);
                FT.Accounts.adjust(s, c.id, v.amount); // pays the card down
                c.payments.push({ date: v.date, amount: v.amount });
                s.expenses.push({
                  id: S.uid('x'), type: 'transfer', date: v.date, category: 'Card Payment', amount: v.amount, accountId: v.from, toId: c.id,
                  note: `${c.name} bill`, source: '', refId: '', paymentId: '', recurId: ''
                });
              });
              FT.ui.toast('Bill payment recorded');
            }
          });
        }
      }
    };
    root.onchange = null;
  }

  FT.Cards = { nextDue, paidThisMonth, minDue, utilization, render };
})();
