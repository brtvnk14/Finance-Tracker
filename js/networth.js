/*
 * networth.js — assets, liabilities, net worth and monthly snapshots.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  /** Compute assets, liabilities and net worth from state. */
  function compute(state) {
    const inv = FT.Investments;
    const assets = [
      { name: 'Bank Accounts', value: state.accounts.reduce((s, a) => s + a.balance, 0) },
      { name: 'Stocks', value: inv.totalByType(state, 'stock') },
      { name: 'Mutual Funds', value: inv.totalByType(state, 'mutual-fund') },
      { name: 'FD', value: inv.totalByType(state, 'fd') },
      { name: 'PPF', value: inv.totalByType(state, 'ppf') },
      { name: 'EPF', value: inv.totalByType(state, 'epf') },
      { name: 'NPS', value: inv.totalByType(state, 'nps') },
      { name: 'Gold', value: inv.totalByType(state, 'gold') }
    ];
    const liabilities = state.loans.map((l) => ({ name: l.name, value: l.balance }))
      .concat((state.cards || []).filter((c) => c.outstanding > 0).map((c) => ({ name: '💳 ' + c.name, value: c.outstanding })));
    const totalAssets = assets.reduce((s, a) => s + a.value, 0);
    const totalLiabilities = liabilities.reduce((s, l) => s + l.value, 0);
    return {
      assets, liabilities, totalAssets, totalLiabilities,
      netWorth: totalAssets - totalLiabilities,
    };
  }

  /** Insert/replace the snapshot for the current month. */
  function upsertSnapshot(state) {
    const c = compute(state);
    const now = new Date();
    const key = now.toISOString().slice(0, 7);
    const snap = {
      date: now.toISOString().slice(0, 10),
      debt: Math.round(c.totalLiabilities), assets: Math.round(c.totalAssets),
      netWorth: Math.round(c.netWorth)
    };
    const idx = state.snapshots.findIndex((s) => s.date.slice(0, 7) === key);
    if (idx >= 0) state.snapshots[idx] = snap; else state.snapshots.push(snap);
    state.snapshots.sort((a, b) => a.date.localeCompare(b.date));
    if (state.snapshots.length > 240) state.snapshots = state.snapshots.slice(-240);
  }

  function monthName(dateStr) {
    const d = new Date(dateStr);
    return isNaN(d) ? dateStr : d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
  }

  function render(root) {
    const { fmt, esc } = FT.ui;
    const S = FT.Storage;
    const st = S.state;
    const c = compute(st);
    const hist = st.snapshots;

    const nowKey = new Date().toLocaleDateString('en-CA').slice(0, 7);
    const histRows = hist.slice().reverse().map((h, i, arr) => {
      const prev = arr[i + 1];
      const delta = prev ? h.netWorth - prev.netWorth : null;
      return `<tr><td>${esc(monthName(h.date))}</td><td class="num">${fmt(h.assets)}</td><td class="num">${fmt(h.debt)}</td>
        <td class="num ${h.netWorth >= 0 ? 'pos' : 'neg'}">${fmt(h.netWorth)}</td>
        <td class="num ${delta >= 0 ? 'pos' : 'neg'}">${delta === null ? '—' : (delta >= 0 ? '+' : '') + fmt(delta)}</td>
        <td class="actions">${h.date.slice(0, 7) === nowKey ? '<span class="muted small">live</span>' : `<button class="btn sm" data-action="edit-snap" data-date="${esc(h.date)}">Edit</button>
          <button class="btn sm danger" data-action="del-snap" data-date="${esc(h.date)}">Delete</button>`}</td></tr>`;
    }).join('');

    root.innerHTML = `
      <div class="view-head"><h2>Net Worth</h2>
        <div><button class="btn" data-action="accounts">Manage Bank Accounts</button></div></div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Total Assets</div><div class="value pos">${fmt(c.totalAssets)}</div></div>
        <div class="card"><div class="label">Total Liabilities</div><div class="value neg">${fmt(c.totalLiabilities)}</div></div>
        <div class="card"><div class="label">Net Worth</div><div class="value ${c.netWorth >= 0 ? 'pos' : 'neg'}">${fmt(c.netWorth)}</div></div>
      </div>
      <div class="two-col">
        <div class="panel"><h3>Assets</h3><div class="table-wrap"><table><tbody>
          ${c.assets.map((a) => `<tr><td>${esc(a.name)}</td><td class="num">${fmt(a.value)}</td></tr>`).join('')}
          <tr class="row-total"><td>Total Assets</td><td class="num">${fmt(c.totalAssets)}</td></tr></tbody></table></div></div>
        <div class="panel"><h3>Liabilities</h3><div class="table-wrap"><table><tbody>
          ${c.liabilities.map((a) => `<tr><td>${esc(a.name)}</td><td class="num">${fmt(a.value)}</td></tr>`).join('') || '<tr><td class="empty">No liabilities 🎉</td></tr>'}
          <tr class="row-total"><td>Total Liabilities</td><td class="num">${fmt(c.totalLiabilities)}</td></tr></tbody></table></div></div>
      </div>
      <div class="panel"><h3>Net Worth Growth</h3>
        <div class="chart-box"><canvas id="chart-networth" data-height="280"></canvas></div></div>
      <div class="panel"><div class="view-head"><h3>Monthly History</h3><button class="btn sm" data-action="add-snap">+ Add past month</button></div>
        <p class="muted small">The current month updates automatically; earlier months keep what was saved. You can correct or add past months here.</p>
        <div class="table-wrap"><table>
        <thead><tr><th>Month</th><th class="num">Assets</th><th class="num">Debt</th><th class="num">Net Worth</th><th class="num">Change</th><th></th></tr></thead>
        <tbody>${histRows}</tbody></table></div></div>`;

    FT.Charts.netWorthGrowth(root.querySelector('#chart-networth'), hist);

    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      const snapFields = (h = {}) => [
        { name: 'date', label: 'Month', type: 'month', required: true, value: (h.date || '').slice(0, 7) },
        { name: 'assets', label: 'Total assets (₹)', type: 'number', required: true, min: 0, step: 'any', value: h.assets },
        { name: 'debt', label: 'Total liabilities (₹)', type: 'number', required: true, min: 0, step: 'any', value: h.debt }
      ];
      const save = (v, oldDate) => {
        if (!/^\d{4}-\d{2}$/.test(v.date)) throw new Error('Choose a valid month.');
        if (v.date >= nowKey) throw new Error('Pick a month before the current one — the current month updates automatically.');
        S.commit((s) => {
          s.snapshots = s.snapshots.filter((x) => x.date !== oldDate && x.date.slice(0, 7) !== v.date);
          s.snapshots.push({ date: v.date + '-01', assets: v.assets, debt: v.debt, netWorth: v.assets - v.debt });
          s.snapshots.sort((a, c) => a.date.localeCompare(c.date));
        });
      };
      switch (b.dataset.action) {
        case 'accounts': return FT.App.navigate('accounts');
        case 'add-snap': return FT.ui.openForm({ title: 'Add past month', fields: snapFields(), onSubmit: (v) => save(v, '') });
        case 'edit-snap': {
          const h = st.snapshots.find((x) => x.date === b.dataset.date);
          return FT.ui.openForm({ title: 'Edit month', fields: snapFields(h), onSubmit: (v) => save(v, h.date) });
        }
        case 'del-snap':
          if (confirm('Delete this month from the history?')) S.commit((s) => { s.snapshots = s.snapshots.filter((x) => x.date !== b.dataset.date); });
      }
    };
    root.onchange = null;
  }

  FT.NetWorth = { compute, upsertSnapshot, monthName, render };
})();
