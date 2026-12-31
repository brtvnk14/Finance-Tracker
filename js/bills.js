/*
 * bills.js — "what's due soon": credit-card bills, loan EMIs, insurance premiums
 * and other bills, FD maturities and recurring rules, as one list and a month calendar,
 * with optional browser notifications.
 *
 * Notifications only fire while the app is open (a web page cannot run in the
 * background), when you open the app or come back to the tab.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const pad = (n) => String(n).padStart(2, '0');
  const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const toDate = (s) => new Date(s + 'T00:00:00');
  const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const STEP = { once: 0, monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12 };
  const FREQ_LABEL = { once: 'One time', monthly: 'Monthly', quarterly: 'Quarterly', halfyearly: 'Half-yearly', yearly: 'Yearly' };
  const CATEGORIES = ['Insurance', 'LIC', 'Utilities', 'Subscription', 'Tax', 'Rent', 'School fees', 'Other'];
  const ICON = { card: '💳', emi: '🏦', bill: '🧾', fd: '🏷️', auto: '🔁', insurance: '🛡️', reminder: '📥' };
  /** Monthly "import your bank statement" nudge (Data tab setting). Done for a month once a statement was imported in it. */
  const stmtReminder = (state) => {
    const r = (state.settings || {}).statementReminder;
    return r && r.enabled ? { day: Math.min(28, Math.max(1, Math.round(Number(r.day)) || 1)) } : null;
  };
  const stmtDone = (state, date) => { const l = (state.settings || {}).lastStatementImport; return !!l && String(l).slice(0, 7) >= date.slice(0, 7); };
  const stmtItem = (date) => ({ date, kind: 'reminder', icon: ICON.reminder, title: 'Import your bank statement', amount: 0, sub: 'monthly reminder — nothing syncs automatically', view: 'expenses', id: 'stmt' });
  /** Policies that should generate reminders: active, with a renewal date and a premium. */
  const activePolicies = (state) => (state.insurance || []).filter((p) => p.active && p.nextDue && p.premium > 0);

  /** Date `n` months after `s` (YYYY-MM-DD); the day is clamped to the target month's length. */
  function addMonths(s, n) {
    const d = toDate(s);
    const y = d.getFullYear(), m = d.getMonth() + n, dim = new Date(y, m + 1, 0).getDate();
    return localDate(new Date(y, m, Math.min(d.getDate(), dim)));
  }
  /** Date in the month of `ref` (YYYY-MM...) with the given day, clamped. */
  const dayIn = (y, m0, day) => localDate(new Date(y, m0, Math.min(day, new Date(y, m0 + 1, 0).getDate())));

  /** All dated items between two dates (inclusive), sorted by date. */
  function occurrences(state, from, to) {
    const out = [];
    const add = (o) => { if (o.date >= from && o.date <= to) out.push(o); };
    const months = [];
    for (let d = toDate(from.slice(0, 7) + '-01'), i = 0; d <= toDate(to) && i < 40; d = new Date(d.getFullYear(), d.getMonth() + 1, 1), i++) months.push([d.getFullYear(), d.getMonth()]);

    // Credit cards — payment due day
    (state.cards || []).forEach((c) => {
      if (c.outstanding <= 0) return;
      months.forEach(([y, m0]) => {
        const date = dayIn(y, m0, c.dueDay);
        const paid = FT.Cards.paidThisMonth(c) && date.slice(0, 7) === localDate().slice(0, 7);
        if (!paid) add({ date, kind: 'card', icon: ICON.card, title: `${c.name} bill`, amount: FT.Cards.minDue(c), sub: `minimum due · ${c.outstanding > 0 ? 'owed ' + FT.ui.fmt(c.outstanding) : ''}`, view: 'cards' });
      });
    });

    // Loan EMIs — only for loans with a due day
    state.loans.forEach((l) => {
      if (!(l.dueDay > 0) || l.balance <= 0.5) return;
      months.forEach(([y, m0]) => {
        const date = dayIn(y, m0, l.dueDay);
        const paid = (l.payments || []).some((p) => p.date.slice(0, 7) === date.slice(0, 7));
        if (!paid) add({ date, kind: 'emi', icon: ICON.emi, title: `${l.name} EMI`, amount: l.emi, sub: 'loan EMI', view: 'loans', id: l.id });
      });
    });

    // Other bills (insurance, subscriptions…), stepping by frequency
    state.bills.forEach((b) => {
      if (!b.active) return;
      const step = STEP[b.freq];
      for (let n = 0; n < 400; n++) {
        const date = step ? addMonths(b.nextDue, n * step) : b.nextDue;
        if (date > to) break;
        add({ date, kind: 'bill', icon: ICON.bill, title: b.name, amount: b.amount, sub: `${b.category} · ${FREQ_LABEL[b.freq].toLowerCase()}`, view: 'bills', id: b.id, first: n === 0 });
        if (!step) break;
      }
    });

    // Insurance policies with a renewal date (managed on the Insurance tab)
    activePolicies(state).forEach((p) => {
      const step = STEP[p.freq];
      for (let n = 0; n < 400; n++) {
        const date = step ? addMonths(p.nextDue, n * step) : p.nextDue;
        if (date > to) break;
        add({ date, kind: 'insurance', icon: ICON.insurance, title: `${p.name} premium`, amount: p.premium, sub: `${p.insurer ? p.insurer + ' · ' : ''}insurance · ${FREQ_LABEL[p.freq].toLowerCase()}`, view: 'insurance', id: p.id, first: n === 0 });
        if (!step) break;
      }
    });

    // Monthly statement-import reminder
    const sr = stmtReminder(state);
    if (sr) months.forEach(([y, m0]) => { const date = dayIn(y, m0, sr.day); if (!stmtDone(state, date)) add(stmtItem(date)); });

    // FD / deposit maturities
    state.investments.forEach((i) => {
      if (i.maturityDate) add({ date: String(i.maturityDate).slice(0, 10), kind: 'fd', icon: ICON.fd, title: `${i.name} matures`, amount: FT.Investments.value(i), sub: FT.Investments.typeLabel(i.type), view: 'investments' });
    });

    // Recurring rules (they post automatically)
    state.recurring.forEach((r) => {
      if (!r.active) return;
      const sim = { ...r };
      for (let i = 0; i < 400; i++) {
        const d = FT.Recurring.nextOccurrence(sim);
        if (!d || d > to) break;
        if (d >= from) out.push({ date: d, kind: 'auto', icon: ICON.auto, title: r.name || r.category || r.type, amount: r.amount, sub: 'auto-posts', view: 'recurring' });
        sim.lastDate = d; sim.count = (sim.count || 0) + 1;
      }
    });
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }

  /** Upcoming list: overdue items plus everything in the next `days` days. */
  function upcoming(state, days = 60, today = localDate()) {
    const items = occurrences(state, today, addDays(today, days));
    // overdue: unpaid custom bills in the past, and EMIs whose due day has passed this month without a payment
    state.bills.forEach((b) => {
      if (b.active && b.nextDue < today) items.push({ date: b.nextDue, kind: 'bill', icon: ICON.bill, title: b.name, amount: b.amount, sub: `${b.category} · ${FREQ_LABEL[b.freq].toLowerCase()}`, view: 'bills', id: b.id, first: true });
    });
    activePolicies(state).forEach((p) => {
      if (p.nextDue < today) items.push({ date: p.nextDue, kind: 'insurance', icon: ICON.insurance, title: `${p.name} premium`, amount: p.premium, sub: `${p.insurer ? p.insurer + ' · ' : ''}insurance · ${FREQ_LABEL[p.freq].toLowerCase()}`, view: 'insurance', id: p.id, first: true });
    });
    const sr = stmtReminder(state);
    if (sr) { const d = dayIn(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, sr.day); if (d < today && !stmtDone(state, d)) items.push(stmtItem(d)); }
    const ym = today.slice(0, 7);
    state.loans.forEach((l) => {
      if (!(l.dueDay > 0) || l.balance <= 0.5) return;
      const date = dayIn(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, l.dueDay);
      if (date < today && !(l.payments || []).some((p) => p.date.slice(0, 7) === ym)) items.push({ date, kind: 'emi', icon: ICON.emi, title: `${l.name} EMI`, amount: l.emi, sub: 'loan EMI', view: 'loans', id: l.id });
    });
    return items.map((i) => Object.assign(i, { days: daysBetween(today, i.date) })).sort((a, b) => a.date.localeCompare(b.date));
  }
  function addDays(s, n) { const d = toDate(s); d.setDate(d.getDate() + n); return localDate(d); }

  /** Things that need attention within `days` days (overdue, due today…), excluding auto-posting rules and cards (alerted separately). */
  function dueSoon(state, days = 3) {
    return upcoming(state, days).filter((i) => i.kind !== 'auto' && i.kind !== 'card' && i.days <= days);
  }

  /* ------------------------------ Notifications ------------------------------ */

  const NOTIFY_KEY = 'financeTracker.notify', NOTIFIED_KEY = 'financeTracker.notified';
  const notifyEnabled = () => { try { return localStorage.getItem(NOTIFY_KEY) === '1'; } catch (e) { return false; } };
  const notifySupported = () => typeof Notification !== 'undefined';

  /** Show a browser notification for items due today / tomorrow / overdue (once per item per day). */
  function maybeNotify(state) {
    if (!notifySupported() || !notifyEnabled() || Notification.permission !== 'granted') return 0;
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem(NOTIFIED_KEY) || '{}'); } catch (e) { seen = {}; }
    const today = localDate();
    Object.keys(seen).forEach((k) => { if (seen[k] !== today) delete seen[k]; });
    const all = upcoming(state, 2).filter((i) => i.kind !== 'auto' && i.days <= 1);
    let n = 0;
    all.forEach((i) => {
      const key = `${i.kind}|${i.title}|${i.date}`;
      if (seen[key]) return;
      seen[key] = today;
      const when = i.days < 0 ? `overdue by ${-i.days} day${-i.days === 1 ? '' : 's'}` : i.days === 0 ? 'due today' : 'due tomorrow';
      try { new Notification(`${i.icon} ${i.title} — ${when}`, { body: i.amount ? `Amount: ${FT.ui.fmt(i.amount)}` : 'Open Finance Tracker for details.', tag: key }); n++; } catch (e) { /* blocked */ }
    });
    try { localStorage.setItem(NOTIFIED_KEY, JSON.stringify(seen)); } catch (e) { /* ignore */ }
    return n;
  }

  /* ------------------------------ View ------------------------------ */

  let calMonth = localDate().slice(0, 7);

  function billFields(state, b = {}) {
    return [
      { name: 'name', label: 'Bill name (e.g. LIC premium, car insurance)', type: 'text', required: true, value: b.name || '' },
      { name: 'category', label: 'Category', type: 'select', options: CATEGORIES.map((c) => ({ value: c, label: c })), value: b.category || 'Insurance' },
      { name: 'amount', label: 'Amount (₹)', type: 'number', required: true, min: 0, step: 'any', value: b.amount },
      { name: 'freq', label: 'How often', type: 'select', options: Object.keys(FREQ_LABEL).map((k) => ({ value: k, label: FREQ_LABEL[k] })), value: b.freq || 'yearly' },
      { name: 'nextDue', label: 'Next due date', type: 'date', required: true, value: b.nextDue || localDate() },
      { name: 'accountId', label: 'Usually paid from', type: 'select', options: FT.Accounts.options(state), value: b.accountId || '' },
      { name: 'note', label: 'Note (policy number…)', type: 'text', value: b.note || '' }
    ];
  }

  function render(root) {
    const { fmt, esc } = FT.ui;
    const S = FT.Storage, st = S.state;
    const today = localDate();
    const list = upcoming(st, 60);
    const overdue = list.filter((i) => i.days < 0 && i.kind !== 'auto');
    const week = list.filter((i) => i.days >= 0 && i.days <= 7 && i.kind !== 'auto');
    const month = list.filter((i) => i.days >= 0 && i.days <= 30 && i.kind !== 'auto');
    const sum = (a) => a.reduce((s, i) => s + (i.amount || 0), 0);

    const groups = [
      ['Overdue', list.filter((i) => i.days < 0)],
      ['Today', list.filter((i) => i.days === 0)],
      ['This week', list.filter((i) => i.days >= 1 && i.days <= 7)],
      ['Later this month', list.filter((i) => i.days >= 8 && i.days <= 30)],
      ['Next 30–60 days', list.filter((i) => i.days > 30)]
    ].filter(([, a]) => a.length);

    const actions = (i) => i.kind === 'bill'
      ? `<button class="btn sm primary" data-action="paid" data-id="${i.id}">Mark paid</button>`
      : i.kind === 'reminder'
        ? `<button class="btn sm primary" data-action="import-now">Import now</button> <button class="btn sm" data-action="stmt-done">Done</button>`
        : `<button class="btn sm" data-view-link="${i.view}">Open</button>`;
    const listHtml = groups.map(([name, arr]) => `<h4 style="margin:1rem 0 .3rem;color:${name === 'Overdue' ? 'var(--neg)' : 'var(--muted)'}">${name} (${arr.length})</h4>
      <div class="table-wrap"><table><tbody>${arr.map((i) => `<tr>
        <td style="width:6.5rem">${esc(i.date.slice(8))} ${MONTHS[Number(i.date.slice(5, 7)) - 1]}<div class="muted small">${i.days < 0 ? `${-i.days}d overdue` : i.days === 0 ? 'today' : `in ${i.days}d`}</div></td>
        <td>${i.icon} <strong>${esc(i.title)}</strong><div class="muted small">${esc(i.sub)}</div></td>
        <td class="num">${i.amount ? fmt(i.amount) : ''}</td><td class="actions">${i.kind === 'auto' ? '<span class="muted small">auto</span>' : actions(i)}</td></tr>`).join('')}</tbody></table></div>`).join('');

    // Calendar grid
    const [cy, cm] = calMonth.split('-').map(Number);
    const first = new Date(cy, cm - 1, 1), dim = new Date(cy, cm, 0).getDate();
    const lead = (first.getDay() + 6) % 7; // Monday first
    const monthItems = occurrences(st, `${calMonth}-01`, `${calMonth}-${pad(dim)}`);
    const byDay = {};
    monthItems.forEach((i) => { (byDay[Number(i.date.slice(8))] = byDay[Number(i.date.slice(8))] || []).push(i); });
    let cells = '';
    for (let c = 0; c < lead; c++) cells += '<div class="cal-cell cal-empty"></div>';
    for (let d = 1; d <= dim; d++) {
      const ds = `${calMonth}-${pad(d)}`, its = byDay[d] || [];
      cells += `<div class="cal-cell ${ds === today ? 'cal-today' : ''}"><div class="cal-day">${d}</div>
        ${its.slice(0, 3).map((i) => `<div class="cal-item ${i.date < today && i.kind !== 'auto' ? 'cal-over' : ''}" title="${esc(i.title)}${i.amount ? ' — ' + fmt(i.amount) : ''}">${i.icon} ${esc(i.title.length > 14 ? i.title.slice(0, 13) + '…' : i.title)}</div>`).join('')}
        ${its.length > 3 ? `<div class="muted small">+${its.length - 3} more</div>` : ''}</div>`;
    }

    const billRows = st.bills.map((b) => `<tr class="${b.active ? '' : 'row-auto'}"><td><strong>${esc(b.name)}</strong><div class="muted small">${esc(b.category)}${b.note ? ' · ' + esc(b.note) : ''}</div></td>
      <td class="num">${fmt(b.amount)}</td><td>${esc(FREQ_LABEL[b.freq])}</td><td>${esc(b.nextDue)}</td>
      <td class="actions"><button class="btn sm primary" data-action="paid" data-id="${b.id}">Mark paid</button>
        <button class="btn sm" data-action="toggle" data-id="${b.id}">${b.active ? 'Pause' : 'Resume'}</button>
        <button class="btn sm" data-action="edit" data-id="${b.id}">Edit</button>
        <button class="btn sm danger" data-action="delete" data-id="${b.id}">Delete</button></td></tr>`).join('');

    const permission = notifySupported() ? Notification.permission : 'unsupported';
    root.innerHTML = `
      <div class="view-head"><h2>Bills & Due Dates</h2><button class="btn primary" data-action="add">+ Add Bill</button></div>
      <div class="cards small-cards">
        <div class="card"><div class="label">Overdue</div><div class="value ${overdue.length ? 'neg' : 'pos'}">${overdue.length}</div><div class="muted small">${overdue.length ? fmt(sum(overdue)) : 'all clear'}</div></div>
        <div class="card"><div class="label">Due in 7 days</div><div class="value">${week.length}</div><div class="muted small">${fmt(sum(week))}</div></div>
        <div class="card"><div class="label">Due in 30 days</div><div class="value">${month.length}</div><div class="muted small">${fmt(sum(month))}</div></div>
      </div>
      <div class="panel"><h3>Coming up</h3>${listHtml || '<p class="empty">Nothing due in the next 60 days. Add insurance premiums and other bills with “+ Add Bill”; set due days on cards and loans.</p>'}</div>
      <div class="panel"><div class="view-head"><h3>Calendar — ${MONTHS[cm - 1]} ${cy}</h3>
        <div class="btn-row"><button class="btn sm" data-action="prev">◀</button><button class="btn sm" data-action="today">Today</button><button class="btn sm" data-action="next">▶</button></div></div>
        <div class="cal-grid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="cal-head">${d}</div>`).join('')}${cells}</div></div>
      <div class="panel"><h3>My bills</h3><div class="table-wrap"><table>
        <thead><tr><th>Bill</th><th class="num">Amount</th><th>Repeats</th><th>Next due</th><th></th></tr></thead>
        <tbody>${billRows || '<tr><td colspan="5" class="empty">No bills yet — add your LIC / insurance premiums, subscriptions and taxes.</td></tr>'}</tbody></table></div>
        <p class="muted small">Card bills come from each card's due day, EMIs from each loan's "EMI due day", and FD maturities from the maturity date on the holding.</p></div>
      <div class="panel"><h3>Notifications</h3>
        ${!notifySupported() ? '<p class="muted">This browser does not support notifications.</p>' : `
        <label class="check"><input type="checkbox" id="bill-notify" ${notifyEnabled() && permission === 'granted' ? 'checked' : ''}> Notify me about bills due today, tomorrow or overdue</label>
        <p class="muted small">${permission === 'denied' ? '⚠ Notifications are blocked for this site in your browser settings.' : 'Notifications appear when you open the app or return to this tab — a web page cannot run in the background. Installing the app and keeping it open works best.'}</p>`}</div>`;

    root.onclick = (e) => {
      const l = e.target.closest('[data-view-link]');
      if (l) return FT.App.navigate(l.dataset.viewLink);
      const b = e.target.closest('[data-action]');
      if (!b) return;
      const bill = st.bills.find((x) => x.id === b.dataset.id);
      switch (b.dataset.action) {
        case 'import-now': return FT.Importer.start();
        case 'stmt-done':
          return S.commit((s) => { s.settings = Object.assign({}, s.settings, { lastStatementImport: today }); }, { noUndo: true });
        case 'prev': calMonth = addMonths(calMonth + '-01', -1).slice(0, 7); return FT.App.render();
        case 'next': calMonth = addMonths(calMonth + '-01', 1).slice(0, 7); return FT.App.render();
        case 'today': calMonth = today.slice(0, 7); return FT.App.render();
        case 'add':
          return FT.ui.openForm({
            title: 'Add Bill', fields: billFields(st),
            onSubmit(v) { if (!v.name.trim()) throw new Error('Name is required.'); S.commit((s) => { s.bills.push(Object.assign({ id: S.uid('bill'), active: true }, v, { name: v.name.trim() })); }); }
          });
        case 'edit':
          return FT.ui.openForm({
            title: 'Edit Bill', fields: billFields(st, bill),
            onSubmit(v) { if (!v.name.trim()) throw new Error('Name is required.'); S.commit(() => { Object.assign(bill, v, { name: v.name.trim() }); }); }
          });
        case 'toggle': return S.commit(() => { bill.active = !bill.active; });
        case 'delete':
          if (confirm(`Delete "${bill.name}"?`)) S.commit((s) => { s.bills = s.bills.filter((x) => x.id !== bill.id); });
          return;
        case 'paid': {
          const step = STEP[bill.freq];
          return FT.ui.openForm({
            title: `Mark paid — ${bill.name}`, submitLabel: 'Record payment',
            fields: [
              { name: 'date', label: 'Paid on', type: 'date', required: true, value: today },
              { name: 'amount', label: 'Amount paid (₹)', type: 'number', required: true, min: 0, step: 'any', value: bill.amount },
              { name: 'accountId', label: 'Paid from', type: 'select', options: FT.Accounts.options(st), value: bill.accountId || '' },
              { name: 'log', label: 'Log it as an expense?', type: 'select', value: 'yes', options: [{ value: 'yes', label: 'Yes — add to Income & Expenses and debit the account' }, { value: 'no', label: 'No — just move the due date' }],
                hint: step ? `The next due date moves ${step === 1 ? 'a month' : step + ' months'} ahead.` : 'This one-time bill will be marked finished.' }
            ],
            onSubmit(v) {
              S.commit((s) => {
                const bb = s.bills.find((x) => x.id === bill.id);
                if (v.log === 'yes' && v.amount > 0) {
                  s.expenses.push({ id: S.uid('x'), type: 'expense', date: v.date, category: bb.category, amount: v.amount, accountId: v.accountId, toId: '', note: bb.name, source: '', refId: '', paymentId: '', recurId: '' });
                  FT.Accounts.adjust(s, v.accountId, -v.amount);
                }
                if (step) bb.nextDue = addMonths(bb.nextDue, step); else bb.active = false;
              });
              FT.ui.toast('Payment recorded');
            }
          });
        }
      }
    };
    root.onchange = (e) => {
      if (e.target.id !== 'bill-notify') return;
      if (!e.target.checked) { try { localStorage.setItem(NOTIFY_KEY, '0'); } catch (err) { /* ignore */ } return FT.App.render(); }
      Notification.requestPermission().then((p) => {
        try { localStorage.setItem(NOTIFY_KEY, p === 'granted' ? '1' : '0'); } catch (err) { /* ignore */ }
        if (p === 'granted') { FT.ui.toast('Notifications on'); maybeNotify(S.state); } else FT.ui.toast('Permission was not granted.', 'error');
        FT.App.render();
      });
    };
  }

  FT.Bills = { occurrences, upcoming, dueSoon, maybeNotify, addMonths, render };
})();
