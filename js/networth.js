(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const TYPE_LABELS = { stock: 'Stocks', 'mutual-fund': 'Mutual funds', fd: 'Fixed deposits', ppf: 'PPF', epf: 'EPF', nps: 'NPS', gold: 'Gold' };
  function monthKey(date) { return String(date || '').slice(0, 7); }
  function monthName(date) {
    const value = String(date || ''), match = /^(\d{4})-(\d{2})/.exec(value);
    if (!match) return '';
    if (Number(match[2]) < 1 || Number(match[2]) > 12) return '';
    const parsed = new Date(Number(match[1]), Number(match[2]) - 1, 1);
    return Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  }
  function compute(state) {
    state = state || {};
    const assetItems = [], liabilityItems = [], byType = {};
    (state.accounts || []).forEach(function (item) {
      const amount = Math.max(0, Number(item.balance) || 0);
      assetItems.push({ id: item.id, name: item.name || 'Bank account', type: 'Bank accounts', amount: amount });
      byType['Bank accounts'] = (byType['Bank accounts'] || 0) + amount;
    });
    (state.investments || []).forEach(function (item) {
      const type = TYPE_LABELS[item.type] || item.type || 'Investments';
      let amount;
      if (item.type === 'stock') amount = (Number(item.quantity) || 0) * (Number(item.currentPrice) || 0);
      else amount = Number(item.value) || 0;
      amount = Math.max(0, amount);
      assetItems.push({ id: item.id, name: item.name || type, type: type, amount: amount });
      byType[type] = (byType[type] || 0) + amount;
    });
    (state.loans || []).forEach(function (item) {
      const amount = Math.max(0, Number(item.balance) || 0);
      liabilityItems.push({ id: item.id, name: item.name || 'Loan', type: 'Loan', amount: amount });
    });
    (state.cards || []).forEach(function (item) {
      const amount = Math.max(0, Number(item.outstanding) || 0);
      liabilityItems.push({ id: item.id, name: item.name || 'Credit card', type: 'Credit card', amount: amount });
    });
    const assets = assetItems.reduce(function (sum, item) { return sum + item.amount; }, 0);
    const liabilities = liabilityItems.reduce(function (sum, item) { return sum + item.amount; }, 0);
    return { assets: assets, liabilities: liabilities, totalAssets: assets, totalLiabilities: liabilities, netWorth: assets - liabilities, assetItems: assetItems, liabilityItems: liabilityItems, byType: byType };
  }
  function upsertSnapshot(state, today) {
    state = state || {};
    const stamp = today || new Date().toISOString().slice(0, 10), key = monthKey(stamp), totals = compute(state);
    if (!key) return null;
    if (!Array.isArray(state.snapshots)) state.snapshots = [];
    state.snapshots = state.snapshots.filter(function (item) { return monthKey(item.date) !== key; });
    const snapshot = { date: stamp, assets: totals.assets, debt: totals.liabilities, netWorth: totals.netWorth };
    state.snapshots.push(snapshot);
    state.snapshots.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    if (state.snapshots.length > 240) state.snapshots = state.snapshots.slice(-240);
    return snapshot;
  }
  function lastDay(month) {
    const parts = String(month || '').split('-');
    if (parts.length !== 2 || !/^\d{4}$/.test(parts[0]) || !/^\d{2}$/.test(parts[1])) return '';
    const year = Number(parts[0]), m = Number(parts[1]);
    if (m < 1 || m > 12) return '';
    return year + '-' + String(m).padStart(2, '0') + '-' + String(new Date(year, m, 0).getDate()).padStart(2, '0');
  }
  function previousMonth(month) {
    const parts = String(month || '').split('-'), date = new Date(Number(parts[0]), Number(parts[1]) - 2, 1);
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
  }
  function render(root) {
    const state = FT.Storage.state, now = new Date().toISOString().slice(0, 10), currentMonth = monthKey(now);
    if (!(state.snapshots || []).some(function (item) { return monthKey(item.date) === currentMonth; })) {
      FT.Storage.commit(function () {}, { noUndo: true });
      return;
    }
    const totals = compute(state), snapshots = (state.snapshots || []).slice().sort(function (a, b) { return a.date.localeCompare(b.date); });
    const rows = snapshots.slice().reverse().map(function (item, index, list) {
      const current = monthKey(item.date) === currentMonth, nextOlder = list[index + 1], change = nextOlder ? item.netWorth - nextOlder.netWorth : null;
      return '<tr><td>' + FT.ui.esc(monthName(item.date)) + (current ? ' (Live)' : '') + '</td><td>' + FT.ui.fmt(item.assets) + '</td><td>' + FT.ui.fmt(item.debt) + '</td><td>' + FT.ui.fmt(item.netWorth) + '</td><td>' + (change == null ? '—' : FT.ui.fmt(change)) + '</td><td>' + (current ? 'Live' : '<button type="button" class="button secondary" data-snapshot-edit="' + FT.ui.esc(item.date) + '">Edit</button> <button type="button" class="button secondary" data-snapshot-delete="' + FT.ui.esc(item.date) + '">Delete</button>') + '</td></tr>';
    }).join('');
    const assetRows = totals.assetItems.map(function (item) { return '<tr><td>' + FT.ui.esc(item.name) + '</td><td>' + FT.ui.esc(item.type) + '</td><td>' + FT.ui.fmt(item.amount) + '</td></tr>'; }).join('');
    const liabilityRows = totals.liabilityItems.map(function (item) { return '<tr><td>' + FT.ui.esc(item.name) + '</td><td>' + FT.ui.esc(item.type) + '</td><td>' + FT.ui.fmt(item.amount) + '</td></tr>'; }).join('');
    root.innerHTML = '<section class="panel"><h1>Net Worth</h1><div class="card-grid"><article class="card">Assets <strong>' + FT.ui.fmt(totals.assets) + '</strong></article><article class="card">Liabilities <strong>' + FT.ui.fmt(totals.liabilities) + '</strong></article><article class="card">Net worth <strong>' + FT.ui.fmt(totals.netWorth) + '</strong></article></div>' +
      '<h2>Assets</h2><div class="table-scroll"><table><thead><tr><th>Name</th><th>Type</th><th>Value</th></tr></thead><tbody>' + (assetRows || '<tr><td colspan="3">No assets recorded.</td></tr>') + '</tbody></table></div>' +
      '<h2>Liabilities</h2><div class="table-scroll"><table><thead><tr><th>Name</th><th>Type</th><th>Balance</th></tr></thead><tbody>' + (liabilityRows || '<tr><td colspan="3">No liabilities recorded.</td></tr>') + '</tbody></table></div>' +
      '<h2>Net-worth growth</h2><canvas id="networth-chart" data-height="280" aria-label="Assets, liabilities and net worth over time"></canvas>' +
      '<h2>Monthly history</h2><button type="button" class="button secondary" id="snapshot-add">Add past month</button><div class="table-scroll"><table><thead><tr><th>Month</th><th>Assets</th><th>Liabilities</th><th>Net worth</th><th>Change</th><th>Actions</th></tr></thead><tbody>' + (rows || '<tr><td colspan="6">No monthly history.</td></tr>') + '</tbody></table></div></section>';
    const labels = snapshots.map(function (item) { return monthName(item.date); });
    FT.Charts.multiLine(root.querySelector('#networth-chart'), labels, [
      { name: 'Assets', values: snapshots.map(function (item) { return item.assets; }) },
      { name: 'Liabilities', values: snapshots.map(function (item) { return item.debt; }) },
      { name: 'Net worth', values: snapshots.map(function (item) { return item.netWorth; }) }
    ]);
    root.querySelector('#snapshot-add').addEventListener('click', function () { snapshotForm(); });
    root.querySelectorAll('[data-snapshot-edit]').forEach(function (button) { button.addEventListener('click', function () { const item = snapshots.find(function (entry) { return entry.date === button.dataset.snapshotEdit; }); if (item) snapshotForm(item); }); });
    root.querySelectorAll('[data-snapshot-delete]').forEach(function (button) { button.addEventListener('click', function () {
      if (!window.confirm('Delete this monthly snapshot?')) return;
      FT.Storage.commit(function (draft) { draft.snapshots = draft.snapshots.filter(function (item) { return item.date !== button.dataset.snapshotDelete; }); });
    }); });
    function snapshotForm(item) {
      item = item || {};
      const month = monthKey(item.date) || previousMonth(currentMonth);
      if (item.date && month === currentMonth) { FT.ui.toast('The current month is live and cannot be edited.', 'error'); return; }
      FT.ui.openForm({ title: item.date ? 'Edit monthly snapshot' : 'Add past snapshot', fields: [
        { name: 'month', label: 'Month', type: 'month', required: true, value: month },
        { name: 'assets', label: 'Assets', type: 'number', min: 0, required: true, value: item.assets == null ? 0 : item.assets },
        { name: 'debt', label: 'Liabilities', type: 'number', min: 0, required: true, value: item.debt == null ? 0 : item.debt }
      ], onSubmit: function (values) {
        const date = lastDay(values.month);
        if (!date || monthKey(date) >= currentMonth) throw new Error('Choose a valid past month.');
        FT.Storage.commit(function (draft) {
          draft.snapshots = draft.snapshots.filter(function (entry) { return monthKey(entry.date) !== monthKey(date); });
          draft.snapshots.push({ date: date, assets: values.assets, debt: values.debt, netWorth: values.assets - values.debt });
          draft.snapshots.sort(function (a, b) { return a.date.localeCompare(b.date); });
          if (draft.snapshots.length > 240) draft.snapshots = draft.snapshots.slice(-240);
        });
      } });
    }
  }
  FT.NetWorth = { compute: compute, upsertSnapshot: upsertSnapshot, monthName: monthName, render: render };
  FT.App.register({ id: 'net-worth', label: 'Net Worth', render: render });
}());
