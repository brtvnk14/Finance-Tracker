/*
 * investments.js — mutual funds, stocks, FD, PPF, EPF, NPS, gold.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const TYPES = [
    { value: 'mutual-fund', label: 'Mutual Funds' },
    { value: 'stock', label: 'Stocks' },
    { value: 'fd', label: 'FD' },
    { value: 'ppf', label: 'PPF' },
    { value: 'epf', label: 'EPF' },
    { value: 'nps', label: 'NPS' },
    { value: 'gold', label: 'Gold' }
  ];
  const typeLabel = (t) => (TYPES.find((x) => x.value === t) || { label: t }).label;

  /** Amount invested in one holding. */
  function invested(i) {
    return i.type === 'stock' ? Number(i.quantity) * Number(i.buyPrice) : Number(i.invested || 0);
  }
  /** Current value of one holding. */
  function value(i) {
    return i.type === 'stock' ? Number(i.quantity) * Number(i.currentPrice) : Number(i.value || 0);
  }

  /** Per-stock metrics. */
  function stockMetrics(i) {
    const inv = invested(i), cur = value(i);
    return { invested: inv, current: cur, pl: cur - inv, plPct: inv > 0 ? ((cur - inv) / inv) * 100 : 0 };
  }

  /** Total of current values for one type. */
  function totalByType(state, type) {
    return state.investments.filter((i) => i.type === type).reduce((s, i) => s + value(i), 0);
  }

  function monthlySip(state) {
    return state.investments.reduce((s, i) => s + (i.type === 'stock' ? 0 : Number(i.sip || 0)), 0);
  }

  function portfolio(state, filter) {
    const list = filter ? state.investments.filter(filter) : state.investments;
    const inv = list.reduce((s, i) => s + invested(i), 0);
    const cur = list.reduce((s, i) => s + value(i), 0);
    return { invested: inv, current: cur, gain: cur - inv, gainPct: inv > 0 ? ((cur - inv) / inv) * 100 : 0 };
  }

  /* ------------------------------ Returns & projections ------------------------------ */

  const DAY = 86400000;

  /** Compound annual growth rate in % from the start date, or null when it can't be computed (< 30 days, no cost). */
  function cagr(investedAmt, currentValue, since, now = new Date()) {
    if (!since || !(investedAmt > 0) || !(currentValue > 0)) return null;
    const d = new Date(since + 'T00:00:00');
    const years = (now - d) / (365.25 * DAY);
    if (!(years >= 30 / 365.25)) return null;
    return (Math.pow(currentValue / investedAmt, 1 / years) - 1) * 100;
  }

  /**
   * XIRR in % for dated cash flows [{ date: Date, amount }] (outflows negative).
   * Solved by bisection; returns null when there is no sign change (e.g. all inflows).
   */
  function xirr(flows) {
    const f = flows.filter((c) => c.amount !== 0 && c.date instanceof Date && !isNaN(c.date));
    if (f.length < 2 || !f.some((c) => c.amount < 0) || !f.some((c) => c.amount > 0)) return null;
    const t0 = Math.min(...f.map((c) => c.date.getTime()));
    const npv = (r) => f.reduce((sum, c) => sum + c.amount / Math.pow(1 + r, (c.date.getTime() - t0) / (365 * DAY)), 0);
    let lo = -0.99, hi = 10;
    let flo = npv(lo), fhi = npv(hi);
    if (!isFinite(flo) || !isFinite(fhi) || flo * fhi > 0) return null;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2, fm = npv(mid);
      if (Math.abs(fm) < 1e-7) return mid * 100;
      if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
    }
    return ((lo + hi) / 2) * 100;
  }

  /** XIRR of all holdings that have a start date (cost at that date, today's value as the inflow). */
  function portfolioXirr(state, now = new Date()) {
    const dated = state.investments.filter((i) => i.since && invested(i) > 0);
    if (!dated.length) return null;
    const flows = dated.map((i) => ({ date: new Date(i.since + 'T00:00:00'), amount: -invested(i) }));
    flows.push({ date: now, amount: dated.reduce((sum, i) => sum + value(i), 0) });
    return xirr(flows);
  }

  /**
   * Future value of a monthly SIP (invested at the start of each month).
   * annualPct = expected return, stepUpPct = yearly SIP increase, existing = lump sum already invested.
   * Returns yearly points [{ year, invested, value }] (year 0 = today).
   */
  function sipProjection(sip, annualPct, years, stepUpPct = 0, existing = 0) {
    const r = annualPct / 1200;
    let bal = existing, put = existing, cur = sip;
    const out = [{ year: 0, invested: put, value: bal }];
    for (let m = 1; m <= Math.round(years * 12); m++) {
      bal = (bal + cur) * (1 + r);
      put += cur;
      if (m % 12 === 0) { out.push({ year: m / 12, invested: put, value: bal }); cur *= 1 + stepUpPct / 100; }
    }
    return out;
  }

  /** Monthly SIP needed to reach `target` in `years` at the given return (bisection; null if impossible). */
  function sipRequired(target, annualPct, years, stepUpPct = 0, existing = 0) {
    const fv = (p) => { const pr = sipProjection(p, annualPct, years, stepUpPct, existing); return pr[pr.length - 1].value; };
    if (existing > 0 && fv(0) >= target) return 0;
    let lo = 0, hi = Math.max(target, 1);
    if (fv(hi) < target) return null;
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (fv(mid) < target) lo = mid; else hi = mid; }
    return hi;
  }

  // Calculator inputs (kept while the page is open)
  const calc = { sip: null, ret: 12, years: 10, step: 0, existing: false, target: 1000000 };

  /* ------------------------------ View ------------------------------ */

  function stockFields(i = {}) {
    return [
      { name: 'symbol', label: 'Symbol', type: 'text', required: true, value: i.symbol || '' },
      { name: 'name', label: 'Company (optional)', type: 'text', value: i.name || '' },
      { name: 'quantity', label: 'Quantity', type: 'number', required: true, min: 0, step: 'any', value: i.quantity },
      { name: 'buyPrice', label: 'Buy Price (₹)', type: 'number', required: true, min: 0, step: 'any', value: i.buyPrice },
      { name: 'currentPrice', label: 'Current Price (₹)', type: 'number', required: true, min: 0, step: 'any', value: i.currentPrice },
      { name: 'since', label: 'Buy date (optional — enables CAGR / XIRR)', type: 'date', value: i.since || '' }
    ];
  }
  function holdingFields(i = {}, linked = false) {
    return [
      { name: 'type', label: 'Type', type: 'select', value: i.type || 'mutual-fund', options: TYPES.filter((t) => t.value !== 'stock') },
      { name: 'name', label: 'Name', type: 'text', required: true, value: i.name || '' },
      { name: 'invested', label: 'Amount Invested (₹)', type: 'number', required: true, min: 0, step: 'any', value: i.invested },
      { name: 'value', label: 'Current Value (₹)', type: 'number', required: true, min: 0, step: 'any', value: i.value },
      { name: 'sip', label: linked ? 'Monthly SIP (₹) — follows its recurring rule' : 'Monthly SIP (₹)', type: 'number', min: 0, step: 'any', value: i.sip || 0,
        hint: linked ? 'Changing this updates the recurring SIP rule on the Recurring tab.' : 'Use "Automate" in the table to post it every month by itself.' },
      { name: 'since', label: 'Invested since (optional — enables CAGR / XIRR)', type: 'date', value: i.since || '' },
      { name: 'schemeCode', label: 'Mutual fund scheme code (optional, for live NAV)', type: 'text', value: i.schemeCode || '', hint: 'Digits only. Use "Find a scheme code" in the Live prices panel below.' },
      { name: 'units', label: 'Units held (optional, for live NAV)', type: 'number', min: 0, step: 'any', value: i.units || 0 },
      { name: 'maturityDate', label: 'Maturity date (optional — FD etc., for reminders)', type: 'date', value: i.maturityDate || '' }
    ];
  }

  const plClass = (n) => (n >= 0 ? 'pos' : 'neg');

  function render(root) {
    const { fmt, pct, esc } = FT.ui;
    const S = FT.Storage;
    const st = S.state;
    const all = portfolio(st);
    const stocks = st.investments.filter((i) => i.type === 'stock');
    const others = st.investments.filter((i) => i.type !== 'stock');
    const sp = portfolio(st, (i) => i.type === 'stock');

    const cagrCell = (v) => (v === null ? '<span class="muted">—</span>' : `<span class="${plClass(v)}">${pct(v, 1)}</span>`);
    const stockRows = stocks.map((i) => {
      const m = stockMetrics(i);
      return `<tr><td><strong>${esc(i.symbol)}</strong><div class="muted small">${esc(i.name || '')}</div></td>
        <td class="num">${i.quantity}</td><td class="num">${fmt(i.buyPrice)}</td><td class="num">${fmt(i.currentPrice)}${i.priceDate ? `<div class="muted small">as of ${esc(i.priceDate)}</div>` : ''}</td>
        <td class="num">${fmt(m.current)}</td><td class="num ${plClass(m.pl)}">${fmt(m.pl)}</td><td class="num ${plClass(m.pl)}">${pct(m.plPct, 2)}</td>
        <td class="num">${cagrCell(cagr(m.invested, m.current, i.since))}</td>
        <td class="actions"><button class="btn sm" data-action="edit-stock" data-id="${i.id}">Edit</button>
        <button class="btn sm danger" data-action="delete" data-id="${i.id}">Delete</button></td></tr>`;
    }).join('');

    // SIP column: the amount, plus whether a recurring rule posts it (or a button to set one up)
    const sipCell = (i) => {
      const rs = FT.Recurring ? FT.Recurring.sipRules(st, i.id) : [];
      const live = rs.find((x) => x.live);
      if (live) {
        const next = FT.Recurring.nextOccurrence(live.rule);
        return `${fmt(i.sip)}<div class="muted small" title="Posted automatically by a recurring rule">🔁 auto${rs.filter((x) => x.live).length > 1 ? ` (${rs.filter((x) => x.live).length} rules)` : ''}${next ? ` · next ${esc(next)}` : ''}</div>`;
      }
      if (rs.length) return `${i.sip ? fmt(i.sip) : '—'}<div class="muted small">🔁 rule paused / finished</div>`;
      return i.sip ? `${fmt(i.sip)}<div><button class="btn sm" data-action="auto-sip" data-id="${i.id}" title="Create a recurring rule that debits and invests it every month">Automate</button></div>` : '—';
    };
    const otherRows = others.map((i) => {
      const gain = value(i) - invested(i);
      return `<tr><td>${esc(i.name)}</td><td>${esc(typeLabel(i.type))}</td>
        <td class="num">${fmt(invested(i))}</td><td class="num">${fmt(value(i))}${i.navDate ? `<div class="muted small">NAV as of ${esc(i.navDate)}</div>` : ''}</td>
        <td class="num ${plClass(gain)}">${fmt(gain)}</td><td class="num">${sipCell(i)}</td>
        <td class="num">${cagrCell(cagr(invested(i), value(i), i.since))}</td>
        <td class="actions"><button class="btn sm" data-action="edit" data-id="${i.id}">Edit</button>
        <button class="btn sm danger" data-action="delete" data-id="${i.id}">Delete</button></td></tr>`;
    }).join('');

    const byType = TYPES.map((t) => {
      const p = portfolio(st, (i) => i.type === t.value);
      return `<tr><td>${t.label}</td><td class="num">${fmt(p.invested)}</td><td class="num">${fmt(p.current)}</td>
        <td class="num ${plClass(p.gain)}">${fmt(p.gain)}</td></tr>`;
    }).join('');

    const xi = portfolioXirr(st);

    // Target allocation vs actual (by investment type, on current value)
    const totalVal = all.current;
    const targets = st.targetAlloc || {};
    const hasTargets = Object.keys(targets).length > 0;
    const allocRows = TYPES.map((t) => {
      const cur = portfolio(st, (i) => i.type === t.value).current;
      const actual = totalVal > 0 ? (cur / totalVal) * 100 : 0;
      const target = targets[t.value] || 0;
      const diff = target - actual;
      const amt = (diff / 100) * totalVal;
      const hint = !hasTargets ? '' : Math.abs(diff) < 1 ? '<span class="muted">on target</span>'
        : diff > 0 ? `<span class="pos">Buy ${fmt(amt)}</span>` : `<span class="neg">Sell ${fmt(-amt)}</span>`;
      return `<tr><td>${t.label}</td><td class="num">${pct(actual, 1)}</td><td class="num">${hasTargets ? pct(target, 1) : '—'}</td>
        <td class="num ${Math.abs(diff) < 1 ? '' : diff > 0 ? 'pos' : 'neg'}">${hasTargets ? (diff >= 0 ? '+' : '') + diff.toFixed(1) + '%' : '—'}</td><td>${hint}</td></tr>`;
    }).join('');

    // SIP calculators
    if (calc.sip === null) calc.sip = monthlySip(st) || 5000;
    const existingVal = calc.existing ? totalByType(st, 'mutual-fund') : 0;
    const proj = sipProjection(calc.sip, calc.ret, calc.years, calc.step, existingVal);
    const last = proj[proj.length - 1];
    const need = sipRequired(calc.target, calc.ret, calc.years, calc.step, existingVal);

    root.innerHTML = `
      <div class="view-head"><h2>Investments</h2>
        <div><button class="btn" data-action="import-prices">⬆ Import Prices (CSV / Excel)</button>
        <button class="btn danger" data-action="clear" ${st.investments.length ? '' : 'disabled'}>Clear All</button>
        <button class="btn" data-action="add-stock">+ Add Stock</button>
        <button class="btn primary" data-action="add">+ Add Investment</button></div></div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Invested Value</div><div class="value">${fmt(all.invested)}</div></div>
        <div class="card"><div class="label">Current Value</div><div class="value">${fmt(all.current)}</div></div>
        <div class="card"><div class="label">Gain / Loss</div><div class="value ${plClass(all.gain)}">${fmt(all.gain)}</div><div class="muted small">${pct(all.gainPct, 2)}</div></div>
        <div class="card"><div class="label">Monthly SIP</div><div class="value">${fmt(monthlySip(st))}</div></div>
        <div class="card"><div class="label">Portfolio XIRR</div><div class="value ${xi !== null && xi < 0 ? 'neg' : 'pos'}">${xi === null ? '—' : pct(xi, 1)}</div>
          <div class="muted small">${xi === null ? 'add start dates to holdings' : 'holdings with a start date'}</div></div>
      </div>
      <div class="panel"><h3>Stock Portfolio</h3>
        <p class="muted">Invested ${fmt(sp.invested)} · Current ${fmt(sp.current)} · <span class="${plClass(sp.gain)}">${fmt(sp.gain)} (${pct(sp.gainPct, 2)})</span></p>
        <div class="table-wrap"><table>
        <thead><tr><th>Symbol</th><th class="num">Qty</th><th class="num">Buy</th><th class="num">Current</th><th class="num">Value</th><th class="num">P/L</th><th class="num">P/L %</th><th class="num" title="Needs a buy date">CAGR</th><th></th></tr></thead>
        <tbody>${stockRows || '<tr><td colspan="9" class="empty">No stocks added.</td></tr>'}</tbody></table></div></div>
      <div class="panel"><h3>Other Investments</h3><div class="table-wrap"><table>
        <thead><tr><th>Name</th><th>Type</th><th class="num">Invested</th><th class="num">Current</th><th class="num">Gain</th><th class="num">SIP / mo</th><th class="num" title="Needs an invested-since date">CAGR</th><th></th></tr></thead>
        <tbody>${otherRows || '<tr><td colspan="8" class="empty">No investments added.</td></tr>'}</tbody></table></div></div>
      <div class="panel"><h3>Summary by Type</h3><div class="table-wrap"><table>
        <thead><tr><th>Type</th><th class="num">Invested</th><th class="num">Current</th><th class="num">Gain</th></tr></thead>
        <tbody>${byType}</tbody></table></div></div>
      <div class="panel"><div class="view-head"><h3>Target Allocation</h3><button class="btn sm" data-action="targets">Set targets</button></div>
        <div class="table-wrap"><table>
        <thead><tr><th>Type</th><th class="num">Actual</th><th class="num">Target</th><th class="num">Difference</th><th>To rebalance</th></tr></thead>
        <tbody>${allocRows}</tbody></table></div>
        <p class="muted small">Based on current value. Buy/sell amounts are what it would take to match your targets exactly; contributions (new money) are the cheapest way to rebalance.</p></div>
      ${FT.LivePrices ? FT.LivePrices.panel(st) : ''}
      <div class="panel"><h3>SIP Calculator</h3>
        <div class="form-inline">
          <label class="field"><span>Monthly SIP (₹)</span><input type="number" id="sip-sip" min="0" step="500" value="${calc.sip}"></label>
          <label class="field"><span>Expected return (% / year)</span><input type="number" id="sip-ret" min="0" max="50" step="0.5" value="${calc.ret}"></label>
          <label class="field"><span>Years</span><input type="number" id="sip-years" min="1" max="50" step="1" value="${calc.years}"></label>
          <label class="field"><span>Yearly SIP step-up (%)</span><input type="number" id="sip-step" min="0" max="50" step="1" value="${calc.step}"></label>
        </div>
        <label class="check"><input type="checkbox" id="sip-existing" ${calc.existing ? 'checked' : ''}> Include my current mutual fund value (${fmt(totalByType(st, 'mutual-fund'))})</label>
        <div class="cards small-cards" style="margin-top:.8rem">
          <div class="card"><div class="label">You invest</div><div class="value">${fmt(last.invested)}</div></div>
          <div class="card"><div class="label">Projected value</div><div class="value pos">${fmt(last.value)}</div></div>
          <div class="card"><div class="label">Estimated gain</div><div class="value pos">${fmt(last.value - last.invested)}</div></div>
        </div>
        <div class="chart-box"><canvas id="c-sip" data-height="260"></canvas></div>
        <h4>How much SIP do I need?</h4>
        <div class="form-inline"><label class="field"><span>Target amount (₹)</span><input type="number" id="sip-target" min="1" step="10000" value="${calc.target}"></label></div>
        <p>${need === null ? '<span class="neg">Not reachable at these settings.</span>'
          : need === 0 ? '<span class="pos">Your current investments alone reach this target — no SIP needed.</span>'
          : `To reach <strong>${fmt(calc.target)}</strong> in ${calc.years} years at ${calc.ret}% you need about <strong>${fmt(need)}</strong> per month${calc.step ? ' (rising ' + calc.step + '% a year)' : ''}.`}</p>
        <p class="muted small">A projection, not a promise: returns vary and are not guaranteed. SIP is assumed invested at the start of each month.</p></div>`;

    FT.Charts.multiLine(root.querySelector('#c-sip'), proj.map((p) => (p.year === 0 ? 'Now' : 'Yr ' + p.year)), [
      { name: 'Amount invested', values: proj.map((p) => p.invested), color: '#64748b' },
      { name: 'Projected value', values: proj.map((p) => p.value), color: '#22c55e' }]);

    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b || b.disabled) return;
      if (b.dataset.action.startsWith('lp-')) return FT.LivePrices.handle(b.dataset.action);
      if (b.dataset.action === 'import-prices') return FT.Importer.startPrices();
      if (b.dataset.action === 'targets') {
        return FT.ui.openForm({
          title: 'Target allocation (% of portfolio)',
          fields: TYPES.map((t) => ({ name: 't_' + t.value, label: t.label, type: 'number', min: 0, max: 100, step: 'any', value: (st.targetAlloc || {})[t.value] || 0 })),
          onSubmit(v) {
            const sum = TYPES.reduce((acc, t) => acc + v['t_' + t.value], 0);
            if (sum !== 0 && Math.abs(sum - 100) > 0.01) throw new Error(`Targets add up to ${sum}% — they must total 100% (or all 0 to clear).`);
            S.commit((s) => { s.targetAlloc = Object.fromEntries(TYPES.map((t) => [t.value, v['t_' + t.value]]).filter(([, x]) => x > 0)); });
          }
        });
      }
      if (b.dataset.action === 'clear') {
        if (confirm(`Delete all ${st.investments.length} investments (stocks, mutual funds, FD, PPF, EPF, NPS, gold)? Net worth will drop accordingly. Consider a backup first.`)) {
          S.commit((s) => { s.investments = []; s.recurring = s.recurring.filter((r) => r.type !== 'sip'); });
          FT.ui.toast('Investments cleared');
        }
        return;
      }
      const item =st.investments.find((i) => i.id === b.dataset.id);
      switch (b.dataset.action) {
        case 'add-stock':
          return FT.ui.openForm({
            title: 'Add Stock', fields: stockFields(),
            onSubmit(v) {
              S.commit((s) => { s.investments.push(Object.assign({ id: S.uid('i'), type: 'stock' }, v, { symbol: v.symbol.trim().toUpperCase() })); });
            }
          });
        case 'edit-stock':
          return FT.ui.openForm({
            title: 'Edit Stock', fields: stockFields(item),
            onSubmit(v) {
              S.commit(() => {
                if (v.currentPrice !== item.currentPrice) delete item.priceDate; // manual change: drop the import date
                Object.assign(item, v, { symbol: v.symbol.trim().toUpperCase() });
              });
            }
          });
        case 'add':
          return FT.ui.openForm({
            title: 'Add Investment', fields: holdingFields(),
            onSubmit(v) { S.commit((s) => { s.investments.push(Object.assign({ id: S.uid('i') }, v)); }); }
          });
        case 'edit': {
          const rs = FT.Recurring ? FT.Recurring.sipRules(st, item.id) : [];
          return FT.ui.openForm({
            title: 'Edit Investment', fields: holdingFields(item, rs.length > 0),
            onSubmit(v) {
              const live = rs.filter((x) => x.live);
              const changed = rs.length > 0 && Math.abs(v.sip - (item.sip || 0)) > 0.005;
              if (changed && !live.length) throw new Error('This fund\'s SIP rules are paused or finished — resume one on the Recurring tab, or add a new rule.');
              if (changed && live.length > 1) throw new Error('This fund has several recurring SIP rules — change their amounts on the Recurring tab.');
              S.commit((s) => {
                const it = s.investments.find((x) => x.id === item.id);
                if (changed) {                                               // the single live rule takes the new monthly amount
                  const rule = s.recurring.find((r) => r.id === live[0].rule.id);
                  const f = rule.freq || 'monthly';
                  rule.amount = Math.round((f === 'weekly' ? (v.sip * 12) / 52 : f === 'yearly' ? v.sip * 12 : v.sip) * 100) / 100;
                }
                if (v.value !== it.value) delete it.navDate;
                Object.assign(it, v);
              });
            }
          });
        }
        case 'auto-sip': {
          if (!st.accounts.length) return FT.ui.toast('Add a bank account first — the SIP is debited from it.', 'error');
          const today = new Date().toLocaleDateString('en-CA');
          return FT.ui.openForm({
            title: `Automate SIP — ${item.name}`, submitLabel: 'Create rule',
            fields: [
              { name: 'amount', label: 'Monthly amount (₹)', type: 'number', required: true, min: 0.01, step: 'any', value: item.sip || '' },
              { name: 'accountId', label: 'Debit from', type: 'select', options: FT.Accounts.options(st, { none: false, cards: false }), value: st.accounts[0].id },
              { name: 'day', label: 'Day of month', type: 'number', required: true, min: 1, max: 31, step: 1, value: Number(today.slice(8)) <= 28 ? Number(today.slice(8)) : 1,
                hint: 'Short months use their last day. The first posting is on or after the start date.' },
              { name: 'startDate', label: 'Starts on', type: 'date', required: true, value: today }
            ],
            onSubmit(v) {
              if (!(v.amount > 0)) throw new Error('Amount must be greater than zero.');
              S.commit((s) => {
                s.recurring.push({ id: S.uid('rec'), type: 'sip', name: `${item.name} SIP`, category: 'SIP', amount: v.amount, accountId: v.accountId, refId: item.id, toId: '',
                  day: Math.round(v.day), startDate: v.startDate, freq: 'monthly', endDate: '', maxCount: 0, active: true, lastMonth: '', lastDate: '', count: 0 });
              });
              if (FT.Recurring) FT.Recurring.run();
              FT.ui.toast('Recurring SIP created');
            }
          });
        }
        case 'delete': {
          const nRules = FT.Recurring ? FT.Recurring.sipRules(st, b.dataset.id).length : 0;
          if (confirm(`Delete this holding?${nRules ? ` Its ${nRules} recurring SIP rule${nRules === 1 ? '' : 's'} will be removed too.` : ''}`)) {
            S.commit((s) => {
              s.investments = s.investments.filter((i) => i.id !== b.dataset.id);
              s.recurring = s.recurring.filter((r) => !(r.type === 'sip' && r.refId === b.dataset.id));
            });
          }
          return;
        }
      }
    };
    root.onchange = (e) => {
      const id = e.target.id;
      const n = Number(e.target.value);
      if (id === 'sip-existing') calc.existing = e.target.checked;
      else if (id === 'sip-sip') calc.sip = Math.max(0, n) || 0;
      else if (id === 'sip-ret') calc.ret = Math.min(50, Math.max(0, n)) || 0;
      else if (id === 'sip-years') calc.years = Math.min(50, Math.max(1, Math.round(n))) || 1;
      else if (id === 'sip-step') calc.step = Math.min(50, Math.max(0, n)) || 0;
      else if (id === 'sip-target') calc.target = Math.max(1, n) || 1;
      else return;
      FT.App.render();
    };
  }

  FT.Investments = {
    cagr, xirr, portfolioXirr, sipProjection, sipRequired, TYPES, typeLabel, invested, value, stockMetrics, totalByType, monthlySip, portfolio, render };
})();
