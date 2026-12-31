/*
 * recurring.js — recurring transactions that post automatically:
 * salary credits, rent / subscriptions, SIP debits, loan EMIs, transfers
 * between accounts and credit-card bill payments.
 *
 * Frequency: weekly, monthly (a day of the month) or yearly. A rule can end on a
 * date or after a number of postings (e.g. the last of 24 EMIs).
 *
 * Rules are checked when the app opens (and when you return to the tab). Each
 * occurrence is posted once (progress is kept in rule.lastDate); occurrences that
 * were missed while the app was closed are caught up, up to 120 per rule per run.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const TYPE_LABEL = { income: 'Income', expense: 'Expense', sip: 'SIP', emi: 'EMI', transfer: 'Transfer', cardpay: 'Card bill' };
  const pad = (n) => String(n).padStart(2, '0');
  const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /** Date (YYYY-MM-DD) in month m0 (0-based) of year y; the day is clamped to the month length (31 → 28/30). */
  function dueDate(y, m0, day) {
    const dim = new Date(y, m0 + 1, 0).getDate();
    return `${y}-${pad(m0 + 1)}-${pad(Math.min(day, dim))}`;
  }

  /** Date of the last posted occurrence ('' = none yet). Understands the older per-month "lastMonth" field. */
  const lastOf = (r) => r.lastDate || (r.lastMonth ? r.lastMonth + '-31' : '');

  /** The next occurrence date for a rule, or '' when it has ended (end date reached / posting limit hit). */
  function nextOccurrence(r) {
    const start = r.startDate || '2000-01-01';
    const after = lastOf(r);
    const freq = r.freq || 'monthly';
    let d = '';

    if (freq === 'weekly') {
      if (!after || after < start) d = start;
      else {
        const s = new Date(start + 'T00:00:00'), a = new Date(after + 'T00:00:00');
        const k = Math.floor(Math.round((a - s) / 86400000) / 7) + 1;
        d = localDate(new Date(s.getFullYear(), s.getMonth(), s.getDate() + 7 * k));
      }
    } else if (freq === 'yearly') {
      const [sy, sm, sd] = start.split('-').map(Number);
      for (let y = sy, i = 0; i < 200; i++, y++) {
        const c = dueDate(y, sm - 1, sd);
        if (c >= start && c > after) { d = c; break; }
      }
    } else {
      let y = Number(start.slice(0, 4)), m0 = Number(start.slice(5, 7)) - 1;
      if (after && after.slice(0, 7) > start.slice(0, 7)) { y = Number(after.slice(0, 4)); m0 = Number(after.slice(5, 7)) - 1; }
      for (let i = 0; i < 4; i++) {
        const c = dueDate(y, m0, r.day || 1);
        if (c >= start && c > after) { d = c; break; }
        m0++; if (m0 > 11) { m0 = 0; y++; }
      }
    }
    if (!d) return '';
    if (r.endDate && d > r.endDate) return '';
    if (r.maxCount > 0 && (r.count || 0) >= r.maxCount) return '';
    return d;
  }

  const nextDue = (r) => nextOccurrence(r);
  const hasDue = (state, today = localDate()) => state.recurring.some((r) => { if (!r.active) return false; const d = nextOccurrence(r); return d && d <= today; });

  /** Create the transaction(s) for one occurrence. Returns false when the target no longer exists. */
  function post(state, r, date) {
    const adj = (id, delta) => FT.Accounts.adjust(state, id, delta);
    const label = r.name || r.category || TYPE_LABEL[r.type];
    const tx = (extra) => Object.assign({
      id: FT.Storage.uid('x'), type: 'expense', date, category: r.category || 'Other', amount: r.amount,
      accountId: r.accountId, toId: '', note: label, source: '', refId: '', paymentId: '', recurId: r.id
    }, extra);

    switch (r.type) {
      case 'income':
        state.expenses.push(tx({ type: 'income', category: r.category || 'Other Income' }));
        adj(r.accountId, r.amount);
        return true;
      case 'expense':
        state.expenses.push(tx({}));
        adj(r.accountId, -r.amount);
        return true;
      case 'sip': {
        const inv = state.investments.find((i) => i.id === r.refId);
        if (!inv) return false;
        state.expenses.push(tx({ category: 'SIP', source: 'sip', refId: inv.id, note: `${label} SIP` }));
        adj(r.accountId, -r.amount);
        inv.invested = Number(inv.invested || 0) + r.amount; // units bought at market value
        inv.value = Number(inv.value || 0) + r.amount;
        return true;
      }
      case 'emi': {
        const loan = state.loans.find((l) => l.id === r.refId);
        if (!loan || loan.balance <= 0.5) return false;
        FT.Loans.payEmi(state, loan, { date, amount: r.amount, accountId: r.accountId, recurId: r.id });
        return true;
      }
      case 'transfer': {
        if (!r.accountId || !r.toId || r.accountId === r.toId || !FT.Accounts.findTarget(state, r.accountId) || !FT.Accounts.findTarget(state, r.toId)) return false;
        state.expenses.push(tx({ type: 'transfer', category: 'Transfer', toId: r.toId }));
        adj(r.accountId, -r.amount); adj(r.toId, r.amount);
        const card = state.cards.find((c) => c.id === r.toId);
        if (card) card.payments.push({ date, amount: r.amount });
        return true;
      }
      case 'cardpay': {
        const card = state.cards.find((c) => c.id === r.refId);
        if (!card) return false;
        const amount = r.amount > 0 ? r.amount : Math.max(0, card.outstanding); // amount 0 = pay everything owed
        if (!(amount > 0)) return false;
        state.expenses.push(tx({ type: 'transfer', category: 'Card Payment', amount, toId: card.id, note: `${card.name} bill` }));
        adj(r.accountId, -amount); adj(card.id, amount);
        card.payments.push({ date, amount });
        return true;
      }
    }
    return false;
  }

  /** Post everything that is due (call inside Storage.commit). Returns the number of postings. */
  function process(state, today = localDate()) {
    let n = 0;
    state.recurring.forEach((r) => {
      if (!r.active) return;
      for (let i = 0; i < 120; i++) {
        const d = nextOccurrence(r);
        if (!d || d > today) break;
        if (post(state, r, d)) { n++; r.count = (r.count || 0) + 1; }
        r.lastDate = d; r.lastMonth = d.slice(0, 7);
      }
    });
    return n;
  }

  /** What a rule amounts to per month (weekly × 52/12, yearly ÷ 12). */
  function monthlyEquivalent(r) {
    const f = r.freq || 'monthly', a = Number(r.amount) || 0;
    return f === 'weekly' ? (a * 52) / 12 : f === 'yearly' ? a / 12 : a;
  }

  /** The SIP rules that point at a holding: [{ rule, live }] (live = active and not finished). */
  function sipRules(state, invId) {
    return state.recurring.filter((r) => r.type === 'sip' && r.refId === invId).map((rule) => ({ rule, live: !!(rule.active && nextOccurrence(rule)) }));
  }

  /**
   * Keep each holding's "Monthly SIP" in line with its recurring SIP rules (call inside Storage.commit).
   * A holding that has rules gets the monthly total of its live ones; a holding without rules is left as typed.
   */
  function syncSips(state) {
    (state.investments || []).forEach((inv) => {
      if (inv.type === 'stock') return;
      const rs = sipRules(state, inv.id);
      if (!rs.length) return;
      inv.sip = Math.round(rs.filter((x) => x.live).reduce((s, x) => s + monthlyEquivalent(x.rule), 0) * 100) / 100;
    });
  }

  /**
   * A SIP was recorded by hand (e.g. imported from a statement): tell the matching rule that this month's
   * occurrence is done so it does not post it a second time. Returns true when a rule was advanced.
   */
  function markPosted(state, invId, date) {
    const day = (s) => Math.round(new Date(s + 'T00:00:00').getTime() / 86400000);
    for (const { rule, live } of sipRules(state, invId)) {
      if (!live) continue;
      const nxt = nextOccurrence(rule);
      if (!nxt || Math.abs(day(nxt) - day(date)) > 10) continue;
      rule.lastDate = nxt; rule.lastMonth = nxt.slice(0, 7); rule.count = (rule.count || 0) + 1;
      return true;
    }
    return false;
  }

  /** Reverse a SIP posting (call inside Storage.commit). */
  function undoSip(state, tx) {
    const inv = state.investments.find((i) => i.id === tx.refId);
    if (inv) {
      inv.invested = Math.max(0, Number(inv.invested || 0) - tx.amount);
      inv.value = Math.max(0, Number(inv.value || 0) - tx.amount);
    }
    FT.Accounts.adjust(state, tx.accountId, tx.amount);
    state.expenses = state.expenses.filter((x) => x.id !== tx.id);
  }

  /** Post due rules now, if any. Returns the number posted. Automatic, so not undoable one by one. */
  function run() {
    const S = FT.Storage;
    if (!S.state || !hasDue(S.state)) return 0;
    let n = 0;
    S.commit((s) => { n = process(s); }, { noUndo: true });
    if (n && FT.ui) FT.ui.toast(`Posted ${n} recurring transaction${n > 1 ? 's' : ''}`);
    return n;
  }

  /* ------------------------------ View ------------------------------ */

  const FREQ_OPTIONS = [{ value: 'monthly', label: 'Every month (on the day below)' }, { value: 'weekly', label: 'Every week (same weekday as start date)' }, { value: 'yearly', label: 'Every year (same date as start date)' }];

  function ruleFields(state, type, r) {
    const { fmt } = FT.ui;
    const E = FT.Expenses;
    r = r || {};
    const accOpts = FT.Accounts.options(state);
    const bankOpts = state.accounts.map((a) => ({ value: a.id, label: `${a.name} (${fmt(a.balance)})` }));
    const f = [{ name: 'name', label: 'Name (e.g. Rent, Netflix, Salary)', type: 'text', value: r.name || '' }];

    if (type === 'income') {
      f.push({ name: 'category', label: 'Category', type: 'select', value: r.category || 'Salary', options: E.INCOME_CATS.map((c) => ({ value: c, label: c })) });
    } else if (type === 'expense') {
      const cats = E.categories(state);
      if (r.category && !cats.includes(r.category)) cats.push(r.category);
      if (!cats.includes(E.OTHER)) cats.push(E.OTHER);
      f.push({ name: 'category', label: 'Category', type: 'select', value: r.category || cats[0], options: cats.map((c) => ({ value: c, label: `${E.iconFor(state, c)}  ${c}` })) });
    } else if (type === 'sip') {
      f.push({ name: 'refId', label: 'Invest into', type: 'select', value: r.refId || '', hint: 'The fund\'s "Monthly SIP" on the Investments tab follows this rule.',
        options: state.investments.filter((i) => i.type !== 'stock').map((i) => ({ value: i.id, label: `${i.name} (${FT.Investments.typeLabel(i.type)})` })) });
    } else if (type === 'emi') {
      f.push({ name: 'refId', label: 'Loan', type: 'select', value: r.refId || (state.loans[0] ? state.loans[0].id : ''),
        options: state.loans.map((l) => ({ value: l.id, label: `${l.name} (EMI ${fmt(l.emi)})` })) });
    } else if (type === 'cardpay') {
      f.push({ name: 'refId', label: 'Credit card', type: 'select', value: r.refId || (state.cards[0] ? state.cards[0].id : ''),
        options: state.cards.map((c) => ({ value: c.id, label: `💳 ${c.name} (owed ${fmt(c.outstanding)})` })) });
    }

    const amountHint = type === 'cardpay' ? 'Enter 0 to pay the full amount owed each time.' : undefined;
    const defAmount = r.amount !== undefined ? r.amount : (type === 'emi' && state.loans[0] ? state.loans[0].emi : (type === 'cardpay' ? 0 : ''));
    f.push({ name: 'amount', label: 'Amount (₹)', type: 'number', required: true, min: type === 'cardpay' ? 0 : 0.01, step: 'any', value: defAmount, hint: amountHint });

    if (type === 'transfer') {
      f.push({ name: 'accountId', label: 'From account', type: 'select', options: bankOpts.concat((state.cards || []).map((c) => ({ value: c.id, label: `💳 ${c.name}` }))), value: r.accountId || (bankOpts[0] ? bankOpts[0].value : '') });
      f.push({ name: 'toId', label: 'To account / card', type: 'select', options: bankOpts.concat((state.cards || []).map((c) => ({ value: c.id, label: `💳 ${c.name} (pays the card)` }))), value: r.toId || (bankOpts[1] ? bankOpts[1].value : '') });
    } else {
      f.push({ name: 'accountId', label: type === 'income' ? 'Credited to account' : 'Paid from account', type: 'select', options: type === 'cardpay' ? bankOpts : accOpts,
        value: r.id ? r.accountId : (state.accounts[0] ? state.accounts[0].id : '') });
    }
    f.push(
      { name: 'freq', label: 'How often', type: 'select', options: FREQ_OPTIONS, value: r.freq || 'monthly' },
      { name: 'day', label: 'Day of month (monthly rules, 1–31)', type: 'number', required: true, min: 1, max: 31, step: 1, value: r.day || 1, hint: 'Short months use their last day (31 → 28/30).' },
      { name: 'startDate', label: 'Starts on', type: 'date', required: true, value: r.startDate || localDate(), hint: 'Occurrences before this date are not posted.' },
      { name: 'endDate', label: 'Ends on (optional)', type: 'date', value: r.endDate || '' },
      { name: 'maxCount', label: 'Stop after this many postings (0 = no limit)', type: 'number', min: 0, step: 1, value: r.maxCount || 0, hint: 'For example 24 for the last 24 EMIs.' }
    );
    return f;
  }

  function openRule(type, r) {
    const S = FT.Storage, st = S.state;
    const need = { sip: [st.investments.some((i) => i.type !== 'stock'), 'Add a mutual fund or other investment first.'],
      emi: [st.loans.length > 0, 'Add a loan first.'], cardpay: [st.cards.length > 0 && st.accounts.length > 0, 'Add a credit card and a bank account first.'],
      transfer: [st.accounts.length + st.cards.length >= 2, 'You need at least two accounts to transfer between.'] }[type];
    if (need && !need[0]) return FT.ui.toast(need[1], 'error');
    FT.ui.openForm({
      title: `${r ? 'Edit' : 'New'} recurring ${TYPE_LABEL[type].toLowerCase()}`,
      fields: ruleFields(st, type, r),
      onSubmit(v) {
        if (type !== 'cardpay' && !(v.amount > 0)) throw new Error('Amount must be greater than zero.');
        if ((type === 'sip' || type === 'emi' || type === 'cardpay') && !v.refId) throw new Error('Choose a target.');
        if (type === 'transfer' && (!v.accountId || !v.toId || v.accountId === v.toId)) throw new Error('Choose two different accounts.');
        if (type === 'cardpay' && !v.accountId) throw new Error('Choose the account the bill is paid from.');
        if (v.endDate && v.endDate < v.startDate) throw new Error('The end date is before the start date.');
        const rule = {
          type, name: v.name.trim(), category: v.category || (type === 'sip' ? 'SIP' : type === 'emi' ? 'EMI' : ''),
          amount: v.amount, accountId: v.accountId, refId: v.refId || '', toId: v.toId || '', day: Math.round(v.day), startDate: v.startDate,
          freq: v.freq, endDate: v.endDate, maxCount: Math.max(0, Math.round(v.maxCount))
        };
        if (!rule.name && (type === 'income' || type === 'expense')) rule.name = rule.category;
        S.commit((s) => {
          if (r) Object.assign(s.recurring.find((x) => x.id === r.id), rule);
          else s.recurring.push(Object.assign({ id: S.uid('rec'), active: true, lastMonth: '', lastDate: '', count: 0 }, rule));
        });
        run(); // post immediately if it is already due (e.g. starts today)
      }
    });
  }

  function whenText(r) {
    const f = r.freq || 'monthly';
    const s = r.startDate ? new Date(r.startDate + 'T00:00:00') : new Date();
    const base = f === 'weekly' ? `Weekly · ${WEEKDAYS[s.getDay()]}` : f === 'yearly' ? `Yearly · ${s.getDate()} ${MONTHS[s.getMonth()]}` : `Monthly · day ${r.day}`;
    const lim = [r.maxCount > 0 ? `${r.count || 0}/${r.maxCount} done` : '', r.endDate ? `until ${r.endDate}` : ''].filter(Boolean).join(', ');
    return { base, lim };
  }

  function render(root) {
    const { fmt, esc } = FT.ui;
    const S = FT.Storage, st = S.state;
    const accName = (id) => FT.Accounts.targetName(st, id);
    const target = (r) => {
      if (r.type === 'sip') { const i = st.investments.find((x) => x.id === r.refId); return i ? i.name : '(missing)'; }
      if (r.type === 'emi') { const l = st.loans.find((x) => x.id === r.refId); return l ? l.name : '(missing)'; }
      if (r.type === 'cardpay') { const c = st.cards.find((x) => x.id === r.refId); return c ? '💳 ' + c.name : '(missing)'; }
      if (r.type === 'transfer') return `${accName(r.accountId)} → ${accName(r.toId)}`;
      return r.category;
    };

    const rows = st.recurring.map((r) => {
      const due = nextOccurrence(r);
      const w = whenText(r);
      const sign = r.type === 'income' ? '+' : r.type === 'transfer' ? '' : '−';
      return `<tr class="${r.active ? '' : 'row-auto'}">
        <td><strong>${esc(r.name || target(r))}</strong><div class="muted small">${esc(target(r))}${r.type === 'sip' && st.investments.find((x) => x.id === r.refId) ? ` · now worth ${fmt(FT.Investments.value(st.investments.find((x) => x.id === r.refId)))} <a href="#investments">open</a>` : ''}</div></td>
        <td><span class="tag ${r.type === 'income' ? 'saving' : r.type === 'transfer' ? '' : 'expense'}">${TYPE_LABEL[r.type]}</span></td>
        <td class="num ${r.type === 'income' ? 'pos' : r.type === 'transfer' ? '' : 'neg'}">${r.type === 'cardpay' && !(r.amount > 0) ? 'full bill' : sign + fmt(r.amount)}</td>
        <td>${esc(w.base)}${w.lim ? `<div class="muted small">${esc(w.lim)}</div>` : ''}</td>
        <td>${r.type === 'transfer' ? '' : esc(accName(r.accountId))}</td>
        <td>${!r.active ? '<span class="muted">Paused</span>' : due ? esc(due) : '<span class="muted">Finished</span>'}</td>
        <td class="actions"><button class="btn sm" data-action="toggle" data-id="${r.id}">${r.active ? 'Pause' : 'Resume'}</button>
          <button class="btn sm" data-action="edit" data-id="${r.id}">Edit</button>
          <button class="btn sm danger" data-action="delete" data-id="${r.id}">Delete</button></td></tr>`;
    }).join('');

    root.innerHTML = `
      <div class="view-head"><h2>Recurring Transactions</h2>
        <div class="btn-row">
          <button class="btn" data-action="run">Post due now</button>
          <button class="btn primary" data-action="add-income">+ Income</button>
          <button class="btn primary" data-action="add-expense">+ Expense</button>
          <button class="btn primary" data-action="add-sip">+ SIP</button>
          <button class="btn primary" data-action="add-emi">+ Loan EMI</button>
          <button class="btn primary" data-action="add-transfer">+ Transfer</button>
          <button class="btn primary" data-action="add-cardpay">+ Card bill</button>
        </div></div>
      <div class="panel"><div class="table-wrap"><table>
        <thead><tr><th>Name</th><th>Type</th><th class="num">Amount</th><th>When</th><th>Account</th><th>Next due</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7" class="empty">No recurring transactions yet. Add your salary, rent, subscriptions, SIPs, EMIs, transfers and card bills to stop entering them by hand.</td></tr>'}</tbody></table></div>
        <p class="muted small">Rules post automatically when you open the app on or after the due date (missed occurrences are caught up). Posted items appear in
        Income & Expenses marked 🔁 auto and update your balances. A SIP also adds the amount to the chosen fund; an EMI lowers the loan balance by its principal part;
        a card bill pays the card down. A rule with a posting limit or end date finishes by itself. If you delete a posted entry it is not posted again.</p></div>`;

    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      const r = st.recurring.find((x) => x.id === b.dataset.id);
      const a = b.dataset.action;
      if (a.startsWith('add-')) return openRule(a.slice(4));
      switch (a) {
        case 'edit': return openRule(r.type, r);
        case 'toggle': return S.commit(() => { r.active = !r.active; });
        case 'delete':
          if (confirm(`Delete "${r.name || target(r)}"? Transactions already posted are kept.${r.type === 'sip' ? ' The fund\'s Monthly SIP stays at its last value; edit it on the Investments tab.' : ''}`)) S.commit((s) => { s.recurring = s.recurring.filter((x) => x.id !== r.id); });
          return;
        case 'run':
          if (!run()) FT.ui.toast('Nothing is due right now.');
      }
    };
    root.onchange = null;
  }

  FT.Recurring = { monthlyEquivalent, sipRules, syncSips, markPosted, process, run, undoSip, nextDue, nextOccurrence, hasDue, render };
})();
