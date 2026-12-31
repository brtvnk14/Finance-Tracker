/*
 * budget.js — monthly budget with editable categories.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  /** Compute the monthly budget summary from state. */
  function summary(state) {
    const manualExpenses = state.budget.filter((b) => b.type === 'expense').reduce((s, b) => s + b.amount, 0);
    const manualSavings = state.budget.filter((b) => b.type === 'saving').reduce((s, b) => s + b.amount, 0);
    const emis = state.loans.reduce((s, l) => s + l.emi + (l.extraMonthly || 0), 0);
    const sip = FT.Investments ? FT.Investments.monthlySip(state) : 0;
    const totalExpenses = manualExpenses + emis;
    const totalSavings = manualSavings + sip;
    return {
      salary: state.salary, manualExpenses, manualSavings, emis, sip,
      totalExpenses, totalSavings,
      surplus: state.salary - totalExpenses - totalSavings
    };
  }

  /**
   * Warnings to show on the dashboard: categories at 80% / 100% of budget this
   * month, EMIs that don't cover their interest, overdrawn accounts, negative surplus.
   * Returns [{ level: 'danger' | 'warn', text, view }] with the most serious first.
   */
  function alerts(state) {
    const { fmt } = FT.ui;
    const out = [];
    const now = new Date();
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    FT.Expenses.summary(state, key).rows.forEach((r) => {
      if (!(r.budget > 0)) return;
      const p = (r.spent / r.budget) * 100;
      const icon = FT.Expenses.iconFor(state, r.name);
      if (p >= 100) out.push({ level: 'danger', view: 'expenses', text: `${icon} ${r.name} is over budget: ${fmt(r.spent)} spent of ${fmt(r.budget)} (${p.toFixed(0)}%).` });
      else if (p >= 80) out.push({ level: 'warn', view: 'expenses', text: `${icon} ${r.name} has used ${p.toFixed(0)}% of its budget (${fmt(r.spent)} of ${fmt(r.budget)}).` });
    });

    state.loans.forEach((l) => {
      if (l.balance <= 0.5 || !(l.rate > 0)) return;
      const interest = (l.balance * l.rate) / 1200;
      if (l.emi < interest) out.push({ level: 'danger', view: 'loans', text: `🏦 ${l.name}: the EMI (${fmt(l.emi)}) is less than the monthly interest (${fmt(interest)}) — the balance is growing.` });
      else if (l.emi < interest * 1.05) out.push({ level: 'warn', view: 'loans', text: `🏦 ${l.name}: the EMI (${fmt(l.emi)}) barely covers the monthly interest (${fmt(interest)}), so the balance hardly falls.` });
    });

    (state.cards || []).forEach((c) => {
      if (c.outstanding <= 0) return;
      const due = FT.Cards.nextDue(c);
      if (!FT.Cards.paidThisMonth(c) && due.days <= 5) {
        out.push({ level: due.days <= 1 ? 'danger' : 'warn', view: 'cards', text: `💳 ${c.name}: payment due ${due.days === 0 ? 'today' : `in ${due.days} day${due.days === 1 ? '' : 's'}`} — ${fmt(c.outstanding)} owed (minimum ${fmt(FT.Cards.minDue(c))}).` });
      }
      if (FT.Cards.utilization(c) >= 80) out.push({ level: 'warn', view: 'cards', text: `💳 ${c.name} is ${FT.Cards.utilization(c).toFixed(0)}% utilised — high utilisation can hurt your credit score.` });
    });

    if (FT.Bills) {
      FT.Bills.dueSoon(state, 3).forEach((i) => {
        const when = i.days < 0 ? `overdue by ${-i.days} day${-i.days === 1 ? '' : 's'}` : i.days === 0 ? 'due today' : `due in ${i.days} day${i.days === 1 ? '' : 's'}`;
        out.push({ level: i.days <= 0 ? 'danger' : 'warn', view: i.kind === 'bill' ? 'bills' : i.view, text: `${i.icon} ${i.title} is ${when}${i.amount ? ' — ' + fmt(i.amount) : ''}.` });
      });
    }

    state.accounts.forEach((a) => {
      if (a.balance < 0) out.push({ level: 'warn', view: 'accounts', text: `💳 ${a.name} is overdrawn (${fmt(a.balance)}).` });
    });
    const s = summary(state);
    if (s.surplus < 0) out.push({ level: 'warn', view: 'budget', text: `📉 Your planned monthly budget exceeds your salary by ${fmt(-s.surplus)}.` });

    return out.sort((a, b) => (a.level === 'danger' ? 0 : 1) - (b.level === 'danger' ? 0 : 1));
  }

  /**
   * Apply salary changes whose month has arrived (call inside Storage.commit).
   * Sets the salary and scales active recurring "Salary" income rules by the same ratio.
   * Returns how many changes were applied.
   */
  function applyHikes(state, now = new Date()) {
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    let n = 0;
    state.salaryPlan.filter((h) => !h.applied && h.from <= key).sort((a, b) => a.from.localeCompare(b.from)).forEach((h) => {
      const old = state.salary;
      state.salary = h.salary;
      if (old > 0) {
        state.recurring.forEach((r) => {
          if (r.type === 'income' && r.category === 'Salary' && r.active) r.amount = Math.round((r.amount * h.salary) / old * 100) / 100;
        });
      }
      h.applied = true; n++;
    });
    return n;
  }

  /** Apply any due salary change now (commits only when something changed). */
  function runHikes() {
    const S = FT.Storage;
    const key = new Date().toLocaleDateString('en-CA').slice(0, 7);
    if (!S.state.salaryPlan.some((h) => !h.applied && h.from <= key)) return 0;
    let n = 0;
    S.commit((s) => { n = applyHikes(s); }, { noUndo: true });
    if (n && FT.ui) FT.ui.toast('Salary updated to your planned amount');
    return n;
  }

  /* ------------------------------ Views ------------------------------ */

  function categoryFields(c = {}) {
    return [
      { name: 'name', label: 'Category Name', type: 'text', required: true, value: c.name || '' },
      { name: 'icon', label: 'Icon', type: 'select', options: FT.Expenses.ICON_OPTIONS, value: c.icon || FT.Expenses.iconFor(FT.Storage.state, c.name || '') },
      { name: 'amount', label: 'Monthly Amount (₹)', type: 'number', required: true, min: 0, step: 'any', value: c.amount },
      {
        name: 'type', label: 'Kind', type: 'select', value: c.type || 'expense',
        options: [{ value: 'expense', label: 'Expense' }, { value: 'saving', label: 'Saving' }]
      }
    ];
  }

  function renderBudget(root) {
    const { fmt, pct, esc } = FT.ui;
    const S = FT.Storage;
    const st = S.state;
    const b = summary(st);
    const pctOf = (v) => (st.salary > 0 ? pct((v / st.salary) * 100) : '—');

    const catRows = st.budget.map((c) => `<tr>
      <td>${esc(FT.Expenses.iconFor(st, c.name))} ${esc(c.name)}</td><td><span class="tag ${c.type}">${c.type}</span></td>
      <td class="num">${fmt(c.amount)}</td><td class="num">${pctOf(c.amount)}</td>
      <td class="actions"><button class="btn sm" data-action="edit" data-id="${c.id}">Edit</button>
        <button class="btn sm danger" data-action="delete" data-id="${c.id}">Delete</button></td></tr>`).join('');

    root.innerHTML = `
      <div class="view-head"><h2>Monthly Budget</h2>
        <div><button class="btn" data-action="hike">📈 Salary Hike</button>
        <button class="btn" data-action="salary">Edit Salary</button>
        <button class="btn primary" data-action="add">+ Add Category</button></div></div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Salary</div><div class="value">${fmt(b.salary)}</div></div>
        <div class="card"><div class="label">Total Expenses</div><div class="value neg">${fmt(b.totalExpenses)}</div><div class="muted small">incl. EMIs ${fmt(b.emis)}</div></div>
        <div class="card"><div class="label">Total Savings</div><div class="value">${fmt(b.totalSavings)}</div><div class="muted small">incl. SIP ${fmt(b.sip)}</div></div>
        <div class="card"><div class="label">Monthly Surplus</div><div class="value ${b.surplus >= 0 ? 'pos' : 'neg'}">${fmt(b.surplus)}</div></div>
      </div>
      <div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Category</th><th>Kind</th><th class="num">Amount</th><th class="num">% of salary</th><th></th></tr></thead>
        <tbody>
          <tr class="row-auto"><td>EMIs <span class="muted small">(auto from Loans)</span></td><td><span class="tag expense">expense</span></td><td class="num">${fmt(b.emis)}</td><td class="num">${pctOf(b.emis)}</td><td></td></tr>
          <tr class="row-auto"><td>SIP <span class="muted small">(auto from Investments)</span></td><td><span class="tag saving">saving</span></td><td class="num">${fmt(b.sip)}</td><td class="num">${pctOf(b.sip)}</td><td></td></tr>
          ${catRows}
        </tbody></table></div></div>
      ${st.salaryPlan.length ? `<div class="panel"><h3>Salary Changes</h3><div class="table-wrap"><table>
        <thead><tr><th>Effective</th><th class="num">New salary</th><th>Status</th><th></th></tr></thead><tbody>
        ${st.salaryPlan.slice().sort((a, c) => c.from.localeCompare(a.from)).map((h) => `<tr><td>${esc(h.from)}</td><td class="num">${fmt(h.salary)}</td>
          <td>${h.applied ? '<span class="pos">✔ Applied</span>' : '<span class="muted">Scheduled</span>'}</td>
          <td class="actions">${h.applied ? '' : `<button class="btn sm danger" data-action="del-hike" data-id="${h.id}">Cancel</button>`}</td></tr>`).join('')}
        </tbody></table></div></div>` : ''}
      <div class="panel"><h3>Monthly Cash Flow</h3>
        <div class="chart-box"><canvas id="chart-cashflow" data-height="280"></canvas></div></div>`;

    FT.Charts.cashFlow(root.querySelector('#chart-cashflow'), b);

    root.onclick = (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const id = btn.dataset.id;
      const cat = st.budget.find((c) => c.id === id);
      switch (btn.dataset.action) {
        case 'salary':
          return FT.ui.openForm({
            title: 'Monthly Salary',
            fields: [{ name: 'salary', label: 'Monthly take-home salary (₹)', type: 'number', required: true, min: 0, step: 'any', value: st.salary }],
            onSubmit(v) { S.commit((s) => { s.salary = v.salary; }); }
          });
        case 'hike':
          return FT.ui.openForm({
            title: 'Salary Hike',
            fields: [
              { name: 'salary', label: 'New monthly salary (₹)', type: 'number', required: true, min: 0, step: 'any', value: st.salary },
              {
                name: 'from', label: 'Effective from (month)', type: 'month', required: true, value: new Date().toLocaleDateString('en-CA').slice(0, 7),
                hint: 'A future month is applied automatically when it arrives. Recurring "Salary" income rules are scaled by the same ratio.'
              }
            ],
            onSubmit(v) {
              if (!/^\d{4}-\d{2}$/.test(v.from)) throw new Error('Choose a valid month.');
              S.commit((s) => { s.salaryPlan.push({ id: S.uid('hike'), from: v.from, salary: v.salary, applied: false }); applyHikes(s); });
              FT.ui.toast('Salary change saved');
            }
          });
        case 'del-hike':
          return S.commit((s) => { s.salaryPlan = s.salaryPlan.filter((h) => h.id !== btn.dataset.id); });
        case 'add':
          return FT.ui.openForm({
            title: 'Add Budget Category', fields: categoryFields({ amount: '' }),
            onSubmit(v) {
              if (!v.name.trim()) throw new Error('Name is required.');
              S.commit((s) => { s.budget.push({ id: S.uid('b'), name: v.name.trim(), amount: v.amount, type: v.type, icon: v.icon }); });
            }
          });
        case 'edit':
          return FT.ui.openForm({
            title: 'Edit Category', fields: categoryFields(cat),
            onSubmit(v) {
              if (!v.name.trim()) throw new Error('Name is required.');
              const oldName = cat.name, newName = v.name.trim();
              if (newName.toLowerCase() !== oldName.toLowerCase() && st.budget.some((c) => c.id !== cat.id && c.name.toLowerCase() === newName.toLowerCase())) {
                throw new Error('Another category already has this name.');
              }
              S.commit((s) => {
                Object.assign(cat, { name: newName, amount: v.amount, type: v.type, icon: v.icon });
                if (newName !== oldName) { // keep history and recurring rules attached to the renamed category
                  s.expenses.forEach((x) => { if (x.category === oldName) x.category = newName; });
                  s.recurring.forEach((r) => { if (r.category === oldName) r.category = newName; });
                }
              });
            }
          });
        case 'delete':
          if (confirm(`Delete category "${cat.name}"?`)) S.commit((s) => { s.budget = s.budget.filter((c) => c.id !== id); });
      }
    };
    root.onchange = null;
  }

  FT.Budget = { summary, alerts, applyHikes, runHikes, render: renderBudget };
})();
