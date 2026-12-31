/*
 * goals.js — savings goals (vacation, car down payment…): target, deadline,
 * progress and the monthly amount needed to get there on time.
 *
 * Goal money is "earmarked" from your savings — it is NOT added to net worth
 * a second time (the cash is already in your accounts).
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const GOAL_ICONS = ['🎯', '✈️', '🚗', '🏠', '💍', '🎓', '📱', '🏖️', '🛡️', '🎁', '💻', '🏥'].map((i) => ({ value: i, label: i }));

  /** Progress numbers for one goal. */
  function progress(g, now = new Date()) {
    const remaining = Math.max(0, g.target - g.saved);
    const pct = g.target > 0 ? Math.min(100, (g.saved / g.target) * 100) : 0;
    let monthsLeft = null, perMonth = null, overdue = false;
    if (g.deadline) {
      const d = new Date(g.deadline + 'T00:00:00');
      monthsLeft = Math.max(0, Math.ceil((d - now) / (30.44 * 86400000)));
      overdue = d < now && remaining > 0;
      perMonth = remaining > 0 && monthsLeft > 0 ? remaining / monthsLeft : null;
    }
    return { remaining, pct, monthsLeft, perMonth, overdue, done: g.target > 0 && g.saved >= g.target };
  }

  /**
   * Emergency fund: months of essential outgo (planned expenses + EMIs) covered by liquid money
   * (bank balances, plus FDs when the user opts in). The target is state.emergency.months.
   */
  function emergency(state) {
    const b = FT.Budget.summary(state);
    const e = state.emergency || { months: 6, includeFd: false };
    const monthly = b.manualExpenses + b.emis;
    const fd = e.includeFd ? FT.Investments.totalByType(state, 'fd') : 0;
    const liquid = FT.Accounts.total(state) + fd;
    const target = monthly * e.months;
    return {
      monthly, liquid, fd, targetMonths: e.months, includeFd: e.includeFd, target,
      months: monthly > 0 ? liquid / monthly : 0,
      pct: target > 0 ? Math.min(100, (liquid / target) * 100) : 0,
      shortfall: Math.max(0, target - liquid), done: target > 0 && liquid >= target
    };
  }

  function goalFields(g = {}) {
    return [
      { name: 'name', label: 'Goal Name', type: 'text', required: true, value: g.name || '' },
      { name: 'icon', label: 'Icon', type: 'select', options: GOAL_ICONS, value: g.icon || '🎯' },
      { name: 'target', label: 'Target Amount (₹)', type: 'number', required: true, min: 1, step: 'any', value: g.target },
      { name: 'saved', label: 'Saved So Far (₹)', type: 'number', min: 0, step: 'any', value: g.saved || 0 },
      { name: 'deadline', label: 'Target Date (optional)', type: 'date', value: g.deadline || '' },
      { name: 'note', label: 'Note', type: 'text', value: g.note || '' }
    ];
  }

  function render(root) {
    const { fmt, pct, esc } = FT.ui;
    const S = FT.Storage, goals = S.state.goals;
    const tTarget = goals.reduce((s, g) => s + g.target, 0);
    const tSaved = goals.reduce((s, g) => s + Math.min(g.saved, g.target), 0);
    const monthly = goals.reduce((s, g) => s + (progress(g).perMonth || 0), 0);

    const cardsHtml = goals.map((g) => {
      const p = progress(g);
      return `<div class="panel goal">
        <div class="between"><h3>${esc(g.icon)} ${esc(g.name)}</h3><strong>${pct(p.pct, 0)}</strong></div>
        <div class="bar big"><span style="width:${p.pct.toFixed(1)}%;${p.done ? 'background:var(--pos)' : ''}"></span></div>
        <div class="between"><span>${fmt(g.saved)} <span class="muted">of ${fmt(g.target)}</span></span><span class="muted">${p.done ? '🎉 Reached!' : fmt(p.remaining) + ' to go'}</span></div>
        <p class="muted small" style="margin:.5rem 0">${g.deadline
          ? `Target date ${esc(new Date(g.deadline + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }))}`
            + (p.overdue ? ' — <span class="neg">deadline passed</span>' : p.monthsLeft !== null && !p.done ? ` · ${p.monthsLeft} month${p.monthsLeft === 1 ? '' : 's'} left` : '')
            + (p.perMonth ? ` · <strong>save ${fmt(p.perMonth)}/month</strong>` : '')
          : 'No target date set'}${g.note ? ' · ' + esc(g.note) : ''}</p>
        <div class="btn-row"><button class="btn sm primary" data-action="add-money" data-id="${g.id}">+ Add / withdraw</button>
          <button class="btn sm" data-action="edit" data-id="${g.id}">Edit</button>
          <button class="btn sm danger" data-action="delete" data-id="${g.id}">Delete</button></div></div>`;
    }).join('');

    const ef = emergency(S.state);
    const efHtml = `<div class="panel goal" style="margin-bottom:1rem">
        <div class="between"><h3>🛡️ Emergency Fund</h3><strong>${ef.monthly > 0 ? pct(ef.pct, 0) : '—'}</strong></div>
        ${ef.monthly > 0 ? `<div class="bar big"><span style="width:${ef.pct.toFixed(1)}%;${ef.done ? 'background:var(--pos)' : ''}"></span></div>
        <div class="between"><span>${fmt(ef.liquid)} <span class="muted">of ${fmt(ef.target)} (${ef.targetMonths} months)</span></span>
          <span class="muted">${ef.done ? '🎉 Fully covered' : fmt(ef.shortfall) + ' to go'}</span></div>
        <p class="muted small" style="margin:.5rem 0">You can cover <strong>${ef.months.toFixed(1)} months</strong> of essential outgo (${fmt(ef.monthly)}/month: planned expenses + EMIs)
          from your bank balances${ef.includeFd ? ' and FDs' : ''}. This also drives the cash-buffer part of your Advisor score.</p>`
        : '<p class="muted small">Add budget expenses or loans so the app can work out your monthly essentials.</p>'}
        <div class="btn-row"><button class="btn sm" data-action="ef-settings">Set target</button></div></div>`;

    root.innerHTML = `
      <div class="view-head"><h2>Savings Goals</h2><button class="btn primary" data-action="add">+ New Goal</button></div>
      ${efHtml}
      <div class="cards small-cards">
        <div class="card"><div class="label">Goals</div><div class="value">${goals.length}</div></div>
        <div class="card"><div class="label">Saved Toward Goals</div><div class="value pos">${fmt(tSaved)}</div><div class="muted small">of ${fmt(tTarget)}</div></div>
        <div class="card"><div class="label">Overall Progress</div><div class="value">${tTarget > 0 ? pct((tSaved / tTarget) * 100, 0) : '—'}</div></div>
        <div class="card"><div class="label">Needed Per Month</div><div class="value">${fmt(monthly)}</div><div class="muted small">to hit every deadline</div></div>
      </div>
      <div class="grid-2">${cardsHtml || '<div class="panel"><p class="empty">No goals yet — add one (vacation, car down payment, gadget…).</p></div>'}</div>
      <p class="muted small">Goal money is set aside from your savings; it is already counted in your bank accounts, so it is not added to net worth again.</p>`;

    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      const g = goals.find((x) => x.id === b.dataset.id);
      const check = (v) => { if (!v.name.trim()) throw new Error('Name is required.'); if (!(v.target > 0)) throw new Error('Target must be greater than zero.'); };
      switch (b.dataset.action) {
        case 'ef-settings':
          return FT.ui.openForm({
            title: 'Emergency fund target',
            fields: [
              { name: 'months', label: 'Months of essential outgo to keep', type: 'number', required: true, min: 1, max: 36, step: 1, value: S.state.emergency.months, hint: '6 is the usual guideline; 9–12 if your income is irregular.' },
              { name: 'includeFd', label: 'Count FDs as emergency money?', type: 'select', value: S.state.emergency.includeFd ? 'yes' : 'no',
                options: [{ value: 'no', label: 'No — bank balances only' }, { value: 'yes', label: 'Yes — bank balances + FDs' }] }
            ],
            onSubmit(v) { S.commit((s) => { s.emergency = { months: Math.min(36, Math.max(1, Math.round(v.months))), includeFd: v.includeFd === 'yes' }; }); }
          });
        case 'add':
          return FT.ui.openForm({
            title: 'New Savings Goal', fields: goalFields({ target: '' }),
            onSubmit(v) { check(v); v.name = v.name.trim(); S.commit((s) => { s.goals.push(Object.assign({ id: S.uid('goal') }, v)); }); }
          });
        case 'edit':
          return FT.ui.openForm({
            title: 'Edit Goal', fields: goalFields(g),
            onSubmit(v) { check(v); v.name = v.name.trim(); S.commit(() => { Object.assign(g, v); }); }
          });
        case 'add-money':
          return FT.ui.openForm({
            title: `Add to "${g.name}"`,
            fields: [{ name: 'amt', label: 'Amount (₹) — negative to withdraw', type: 'number', required: true, step: 'any' }],
            onSubmit(v) {
              if (v.amt === 0) throw new Error('Enter a non-zero amount.');
              S.commit(() => { g.saved = Math.max(0, g.saved + v.amt); });
            }
          });
        case 'delete':
          if (confirm(`Delete goal "${g.name}"?`)) S.commit((s) => { s.goals = s.goals.filter((x) => x.id !== g.id); });
      }
    };
    root.onchange = null;
  }

  FT.Goals = { progress, emergency, render };
})();
