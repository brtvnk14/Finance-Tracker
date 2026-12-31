/*
 * insurance.js — insurance policies and where their documents are kept.
 *
 * Records cover amount, premium and how often it is paid, renewal date, nominee,
 * the policy-document location and (optionally) which tax section it counts toward.
 * Policies with a renewal date and premium appear in Bills & Due Dates automatically,
 * so do not also add the same premium as a separate bill.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const TYPES = [
    { value: 'life', label: 'Life (endowment / LIC)' }, { value: 'term', label: 'Term life' }, { value: 'health', label: 'Health' },
    { value: 'motor', label: 'Motor' }, { value: 'home', label: 'Home' }, { value: 'travel', label: 'Travel' }, { value: 'other', label: 'Other' }
  ];
  const FREQS = [
    { value: 'yearly', label: 'Yearly' }, { value: 'halfyearly', label: 'Half-yearly' }, { value: 'quarterly', label: 'Quarterly' },
    { value: 'monthly', label: 'Monthly' }, { value: 'once', label: 'Single premium' }
  ];
  const PER_YEAR = { yearly: 1, halfyearly: 2, quarterly: 4, monthly: 12, once: 0 };
  const STEP = { yearly: 12, halfyearly: 6, quarterly: 3, monthly: 1, once: 0 };
  const typeLabel = (t) => (TYPES.find((x) => x.value === t) || { label: t }).label;

  const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const daysUntil = (date, today = localDate()) => Math.round((new Date(date + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000);

  /** Premium paid per year. */
  const annualPremium = (p) => p.premium * (PER_YEAR[p.freq] || 0);

  /** Totals and problems worth flagging. */
  function summary(state, today = localDate()) {
    const list = (state.insurance || []).filter((p) => p.active);
    const cover = (types) => list.filter((p) => types.includes(p.type)).reduce((s, p) => s + p.cover, 0);
    const upcoming = list.filter((p) => p.nextDue && p.premium > 0).map((p) => ({ p, days: daysUntil(p.nextDue, today) }))
      .sort((a, b) => a.days - b.days)[0] || null;
    const noNominee = list.filter((p) => ['life', 'term'].includes(p.type) && !p.nominee.trim());
    const expiring = list.filter((p) => p.endDate && daysUntil(p.endDate, today) >= 0 && daysUntil(p.endDate, today) <= 60);
    const lapsed = list.filter((p) => p.endDate && daysUntil(p.endDate, today) < 0);
    return {
      count: list.length, annual: list.reduce((s, p) => s + annualPremium(p), 0),
      lifeCover: cover(['life', 'term']), healthCover: cover(['health']), upcoming, noNominee, expiring, lapsed,
      hasHealth: list.some((p) => p.type === 'health'), hasTerm: list.some((p) => p.type === 'term')
    };
  }

  function fields(p = {}) {
    return [
      { name: 'type', label: 'Type', type: 'select', value: p.type || 'health', options: TYPES },
      { name: 'name', label: 'Policy name', type: 'text', required: true, value: p.name || '' },
      { name: 'insurer', label: 'Insurer', type: 'text', value: p.insurer || '' },
      { name: 'policyNo', label: 'Policy number', type: 'text', value: p.policyNo || '' },
      { name: 'holder', label: 'Insured person(s)', type: 'text', value: p.holder || '', hint: 'e.g. Self, spouse, parents' },
      { name: 'cover', label: 'Cover / sum assured (₹)', type: 'number', min: 0, step: 'any', value: p.cover || 0 },
      { name: 'premium', label: 'Premium per payment (₹)', type: 'number', min: 0, step: 'any', value: p.premium || 0 },
      { name: 'freq', label: 'Premium paid', type: 'select', value: p.freq || 'yearly', options: FREQS },
      { name: 'nextDue', label: 'Next premium / renewal date', type: 'date', value: p.nextDue || '', hint: 'Adds reminders in Bills & Due Dates' },
      { name: 'startDate', label: 'Start date (optional)', type: 'date', value: p.startDate || '' },
      { name: 'endDate', label: 'Ends / matures on (optional)', type: 'date', value: p.endDate || '' },
      { name: 'nominee', label: 'Nominee', type: 'text', value: p.nominee || '' },
      { name: 'nomineeRelation', label: 'Nominee relationship', type: 'text', value: p.nomineeRelation || '' },
      { name: 'taxSection', label: 'Counts toward tax deduction', type: 'select', value: p.taxSection || '',
        options: [{ value: '', label: 'None / not sure' }, { value: '80C', label: 'Section 80C (life insurance)' }, { value: '80D', label: 'Section 80D (health insurance)' }] },
      { name: 'forWhom', label: 'For 80D: covers', type: 'select', value: p.forWhom || 'self',
        options: [{ value: 'self', label: 'Self & family' }, { value: 'parents', label: 'Parents' }] },
      { name: 'docLocation', label: 'Where is the policy document?', type: 'text', value: p.docLocation || '', hint: 'e.g. Google Drive > Insurance, locker, email' },
      { name: 'note', label: 'Note', type: 'text', value: p.note || '' }
    ];
  }

  function render(root) {
    const { fmt, esc } = FT.ui;
    const S = FT.Storage, st = S.state;
    const sm = summary(st);
    const today = localDate();
    const rows = st.insurance.map((p) => {
      const d = p.nextDue ? daysUntil(p.nextDue, today) : null;
      const renew = d === null ? '—' : `${esc(p.nextDue)}<div class="muted small ${d < 0 ? 'neg' : ''}">${d < 0 ? `${-d}d overdue` : d === 0 ? 'today' : `in ${d}d`}</div>`;
      return `<tr class="${p.active ? '' : 'row-auto'}"><td><strong>${esc(p.name)}</strong>
          <div class="muted small">${esc(typeLabel(p.type))}${p.insurer ? ' · ' + esc(p.insurer) : ''}${p.policyNo ? ' · #' + esc(p.policyNo) : ''}${p.holder ? ' · ' + esc(p.holder) : ''}</div>
          ${p.docLocation ? `<div class="muted small">📄 ${esc(p.docLocation)}</div>` : ''}</td>
        <td class="num">${p.cover ? fmt(p.cover) : '—'}</td>
        <td class="num">${p.premium ? fmt(p.premium) : '—'}<div class="muted small">${esc((FREQS.find((f) => f.value === p.freq) || {}).label || '')}</div></td>
        <td>${renew}</td>
        <td>${p.nominee ? esc(p.nominee) + (p.nomineeRelation ? ` <span class="muted small">(${esc(p.nomineeRelation)})</span>` : '') : (['life', 'term'].includes(p.type) ? '<span class="neg">Missing</span>' : '—')}</td>
        <td class="actions">${p.nextDue && p.premium > 0 && STEP[p.freq] ? `<button class="btn sm primary" data-action="renew" data-id="${p.id}">Premium paid</button>` : ''}
          <button class="btn sm" data-action="edit" data-id="${p.id}">Edit</button>
          <button class="btn sm danger" data-action="delete" data-id="${p.id}">Delete</button></td></tr>`;
    }).join('');

    const warnings = [];
    if (sm.lapsed.length) warnings.push(`${sm.lapsed.map((p) => esc(p.name)).join(', ')} ${sm.lapsed.length === 1 ? 'has' : 'have'} passed the end date — renew or mark it inactive by editing the policy.`);
    if (sm.expiring.length) warnings.push(`Ending within 60 days: ${sm.expiring.map((p) => esc(p.name)).join(', ')}.`);
    if (sm.noNominee.length) warnings.push(`No nominee recorded for: ${sm.noNominee.map((p) => esc(p.name)).join(', ')}.`);

    root.innerHTML = `
      <div class="view-head"><h2>Insurance</h2><button class="btn primary" data-action="add">+ Add Policy</button></div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Policies</div><div class="value">${sm.count}</div></div>
        <div class="card"><div class="label">Life Cover</div><div class="value">${fmt(sm.lifeCover)}</div></div>
        <div class="card"><div class="label">Health Cover</div><div class="value">${fmt(sm.healthCover)}</div></div>
        <div class="card"><div class="label">Premiums / Year</div><div class="value">${fmt(sm.annual)}</div></div>
        <div class="card"><div class="label">Next Renewal</div><div class="value">${sm.upcoming ? esc(sm.upcoming.p.nextDue) : '—'}</div><div class="muted small">${sm.upcoming ? esc(sm.upcoming.p.name) : ''}</div></div>
      </div>
      ${warnings.length ? `<div class="panel alerts" style="margin-bottom:1rem"><h3>⚠ Needs attention</h3>${warnings.map((w) => `<div class="alert-row warn"><span>${w}</span></div>`).join('')}</div>` : ''}
      <div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Policy</th><th class="num">Cover</th><th class="num">Premium</th><th>Next due</th><th>Nominee</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6" class="empty">No policies yet — add your life, health, motor and other insurance.</td></tr>'}</tbody></table></div>
        <p class="muted small">Premiums with a due date appear in Bills &amp; Due Dates — do not also add them there. Only the <em>location</em> of your documents is stored, never the files. Policy numbers and nominee names stay on this device and in your backups.</p></div>`;

    const clean = (v) => {
      if (!v.name.trim()) throw new Error('Policy name is required.');
      v.name = v.name.trim();
      if (v.freq !== 'once' && v.premium > 0 && !v.nextDue) { /* allowed: no reminders without a date */ }
      return v;
    };
    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      const p = st.insurance.find((x) => x.id === b.dataset.id);
      switch (b.dataset.action) {
        case 'add':
          return FT.ui.openForm({ title: 'Add Policy', fields: fields(), onSubmit(v) { clean(v); S.commit((s) => { s.insurance.push(Object.assign({ id: S.uid('ins'), active: true }, v)); }); } });
        case 'edit':
          return FT.ui.openForm({
            title: 'Edit Policy',
            fields: fields(p).concat([{ name: 'active', label: 'Status', type: 'select', value: p.active ? 'yes' : 'no', options: [{ value: 'yes', label: 'Active' }, { value: 'no', label: 'Inactive (lapsed / closed)' }] }]),
            onSubmit(v) { clean(v); v.active = v.active === 'yes'; S.commit(() => { Object.assign(p, v); }); }
          });
        case 'delete':
          if (confirm(`Delete "${p.name}"?`)) S.commit((s) => { s.insurance = s.insurance.filter((x) => x.id !== p.id); });
          return;
        case 'renew':
          return FT.ui.openForm({
            title: `Premium paid — ${p.name}`, submitLabel: 'Record',
            fields: [
              { name: 'date', label: 'Paid on', type: 'date', required: true, value: today },
              { name: 'amount', label: 'Amount paid (₹)', type: 'number', required: true, min: 0, step: 'any', value: p.premium },
              { name: 'accountId', label: 'Paid from', type: 'select', options: FT.Accounts.options(st), value: '' },
              { name: 'log', label: 'Log it as an expense?', type: 'select', value: 'yes', options: [{ value: 'yes', label: 'Yes — add to Income & Expenses and debit the account' }, { value: 'no', label: 'No — only move the due date' }],
                hint: `The next due date moves ${STEP[p.freq] === 1 ? 'a month' : STEP[p.freq] + ' months'} ahead.` }
            ],
            onSubmit(v) {
              S.commit((s) => {
                const pp = s.insurance.find((x) => x.id === p.id);
                if (v.log === 'yes' && v.amount > 0) {
                  s.expenses.push({ id: S.uid('x'), type: 'expense', date: v.date, category: 'Insurance', amount: v.amount, accountId: v.accountId, toId: '', note: pp.name, source: '', refId: '', paymentId: '', recurId: '' });
                  FT.Accounts.adjust(s, v.accountId, -v.amount);
                }
                pp.nextDue = FT.Bills.addMonths(pp.nextDue, STEP[pp.freq]);
              });
              FT.ui.toast('Premium recorded');
            }
          });
      }
    };
    root.onchange = null;
  }

  FT.Insurance = { TYPES, typeLabel, annualPremium, summary, render };
})();
