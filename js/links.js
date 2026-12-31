/*
 * links.js — connect imported bank rows (statement CSV/Excel or pasted SMS) to the rest of the app:
 *   loan EMI        → records a real EMI payment (interest/principal split, lower loan balance)
 *   credit card bill→ pays the card down and logs a card payment (a transfer, not spending)
 *   own-account move→ one transfer instead of an expense plus an income
 *   SIP             → adds to the investment holding
 *   insurance / bill→ logs the premium and moves the next due date
 *
 * suggest()  proposes a link for a row (with a "sure" flag; unsure ones are only offered, never applied by default)
 * options()  lists everything a row could be linked to (for the dropdown)
 * resolve()  turns a chosen "kind:id" key into a link
 * apply()    performs the link inside Storage.commit
 * A row is { date, type:'expense'|'income', amount, note, accountId }.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const GEN = new Set(['bank', 'ltd', 'limited', 'pvt', 'private', 'india', 'indian', 'finance', 'financial', 'card', 'cards', 'credit', 'debit', 'account', 'payment',
    'the', 'and', 'for', 'upi', 'neft', 'imps', 'rtgs', 'nach', 'ach', 'ecs', 'auto', 'transfer', 'trf', 'policy', 'plan', 'fund', 'mutual', 'growth', 'direct',
    'regular', 'savings', 'salary', 'current', 'loan', 'emi', 'home', 'personal', 'housing', 'service', 'services', 'corp', 'company', 'mob', 'ref', 'info', 'bill',
    'paid', 'from', 'via', 'self', 'own', 'life', 'health', 'insurance', 'premium', 'account', 'a/c']);
  const brand = (s) => norm(s).split(' ').filter((w) => w.length >= 3 && !GEN.has(w) && !/^\d+$/.test(w));
  const hits = (words, text) => words.filter((w) => text.includes(w)).length;
  const day = (s) => Math.round(new Date(s + 'T00:00:00').getTime() / 86400000);
  const near = (a, b, days) => Math.abs(day(a) - day(b)) <= days;
  const sameAmt = (a, b) => Math.abs(a - b) <= 0.5;
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  const STEP = { once: 0, monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12 };

  const LOAN_TYPE = { home: /\b(home|housing|hl|mortgage)\b/, personal: /\b(personal|pl)\b/, car: /\b(car|auto|vehicle|vl)\b/, education: /\b(education|edu|student)\b/, 'credit-card': /\b(credit card|cc)\b/ };

  /** Pick the best candidate: sure when it is clearly ahead of the runner-up. */
  function pick(cands, min) {
    const ok = cands.filter((c) => c.ev && c.score >= min).sort((a, b) => b.score - a.score);
    if (!ok.length) return null;
    const lead = ok.length === 1 || ok[0].score - ok[1].score >= 2;
    return Object.assign({}, ok[0], { sure: lead && ok[0].score >= min + 1 });
  }

  /* ------------------------------ Candidates ------------------------------ */

  function loanLink(state, row) {
    if (row.type !== 'expense') return null;
    const t = norm(row.note);
    const emiWord = /\b(emi|loan|nach|ach|ecs|instal\w*|repay\w*|lan|pl|hl)\b/.test(t);
    const cands = state.loans.filter((l) => l.balance > 0.5 && l.emi > 0).map((l) => {
      let s = 0, ev = emiWord;
      const lh = hits(brand(l.lender), t), nh = hits(brand(l.name), t), th = LOAN_TYPE[l.type] && LOAN_TYPE[l.type].test(t);
      s += lh * 2 + nh + (th ? 2 : 0) + (emiWord ? 1 : 0);
      if (lh || nh || th) ev = true;
      const d = Math.abs(row.amount - l.emi);
      s += d <= Math.max(1, l.emi * 0.005) ? 3 : d <= l.emi * 0.1 ? 1 : -2;
      const exists = (l.payments || []).some((p) => p.date.slice(0, 7) === row.date.slice(0, 7) && Math.abs(p.amount - row.amount) < 1);
      return { kind: 'loan', id: l.id, score: s, ev, exists, label: `Loan EMI — ${l.name}` };
    });
    return pick(cands, 4);
  }

  function cardLink(state, row) {
    if (row.type !== 'expense' || !(state.cards || []).length) return null;
    const raw = String(row.note || ''), t = norm(raw);
    const cardWord = /\b(credit card|cc pay\w*|ccpay\w*|card bill|card payment|cardpay\w*|card repay\w*|card dues|billdesk|cred club|cred)\b/.test(t) || /\bcc\b/.test(t);
    if (!cardWord) return null;
    const cands = state.cards.map((c) => {
      let s = 2;
      if (c.last4 && new RegExp('(^|[^0-9])' + c.last4 + '([^0-9]|$)').test(raw)) s += 3;
      s += hits(brand(c.bank), t) * 2 + hits(brand(c.name), t);
      const exists = state.expenses.some((x) => x.type === 'transfer' && x.toId === c.id && sameAmt(x.amount, row.amount) && near(x.date, row.date, 2));
      return { kind: 'card', id: c.id, score: s, ev: true, exists, label: `Card bill — ${c.name}` };
    });
    // One card → sure; several → need a distinguishing hit
    if (cands.length === 1) return Object.assign({}, cands[0], { sure: true });
    return pick(cands, 4);
  }

  /** The other half of a transfer already recorded in `acc` (an unlinked opposite entry, same amount, ±1 day). */
  function counterpart(state, row, acc) {
    const want = row.type === 'expense' ? 'income' : 'expense';
    return state.expenses.find((x) => x.type === want && x.accountId === acc.id && !x.source && !x.paymentId && !x.recurId
      && sameAmt(x.amount, row.amount) && near(x.date, row.date, 1)) || null;
  }

  function transferLinks(state, row) {
    if (!row.accountId || !state.accounts.some((a) => a.id === row.accountId)) return null;
    const raw = String(row.note || ''), t = norm(raw);
    const mine = state.accounts.find((a) => a.id === row.accountId);
    const myBrand = new Set(brand(mine.name).concat(brand(mine.bank)));
    const word = /\b(self|own|transfer|trf|neft|imps|rtgs|fund transfer|ib funds|to a c|from a c|a c)\b/.test(t) || /\bupi\b/.test(t);
    const cands = state.accounts.filter((a) => a.id !== row.accountId).map((a) => {
      let note = 0;
      if (a.last4 && new RegExp('(^|[^0-9])' + a.last4 + '([^0-9]|$)').test(raw)) note += 3;
      const own = brand(a.name).concat(brand(a.bank)).filter((w) => !myBrand.has(w));   // words that name this account but not the statement's own
      if (word && hits(own, t)) note += 2;
      const cp = counterpart(state, row, a);
      const exists = state.expenses.some((x) => x.type === 'transfer' && sameAmt(x.amount, row.amount) && near(x.date, row.date, 1)
        && (row.type === 'expense' ? x.accountId === row.accountId && x.toId === a.id : x.accountId === a.id && x.toId === row.accountId));
      const dir = row.type === 'expense' ? 'to' : 'from';
      return { kind: 'transfer', id: a.id, score: note + (cp ? 2 : 0), ev: note > 0 || !!cp, noteEv: note > 0, exists, convertId: cp ? cp.id : '',
        label: `Transfer ${dir} — ${a.name}${cp ? ` (matches ${FT.ui.fmt(cp.amount)} already recorded)` : ''}` };
    });
    const best = pick(cands, 2);
    if (!best) return null;
    return Object.assign(best, { sure: best.noteEv && best.sure });   // a coincidence of amounts alone is only a suggestion
  }

  function sipLink(state, row) {
    if (row.type !== 'expense') return null;
    const t = norm(row.note);
    const sipWord = /\b(sip|mutual fund|mf|bse star|amc|nps|ppf|zerodha coin|groww|kuvera|etmoney|smallcase|elss)\b/.test(t);
    const cands = state.investments.filter((i) => i.type !== 'stock').map((i) => {
      const nh = hits(brand(i.name), t);
      let s = nh * 2;
      if ((i.type === 'nps' && /\bnps\b/.test(t)) || (i.type === 'ppf' && /\bppf\b/.test(t)) || (i.type === 'epf' && /\bepf\b/.test(t))) s += 2;
      if (i.type === 'mutual-fund' && /\b(sip|mutual fund|mf|elss|bse star|amc)\b/.test(t)) s += 1;
      if (i.sip > 0) s += Math.abs(row.amount - i.sip) <= 1 ? 3 : 0;
      const exists = state.expenses.some((x) => x.source === 'sip' && x.refId === i.id && sameAmt(x.amount, row.amount) && near(x.date, row.date, 3));
      return { kind: 'sip', id: i.id, score: s, ev: sipWord || nh > 0, exists, label: `SIP — ${i.name}` };
    });
    return pick(cands, 4);
  }

  function coverLink(state, row) {
    if (row.type !== 'expense') return null;
    const raw = String(row.note || ''), t = norm(raw);
    const insWord = /\b(insurance|premium|lic|life|policy|health|mediclaim)\b/.test(t);
    const m = (amount) => { const d = Math.abs(row.amount - amount); return d <= Math.max(1, amount * 0.02) ? 3 : d <= amount * 0.25 ? 1 : -2; };
    const cands = [];
    (state.insurance || []).filter((p) => p.active && p.premium > 0).forEach((p) => {
      let s = 0, ev = false;
      const no = String(p.policyNo || '').replace(/\D/g, '');
      if (no.length >= 5 && raw.replace(/\D/g, ' ').split(' ').some((n) => n === no || (n.length >= 5 && no.endsWith(n)))) { s += 5; ev = true; }
      const ih = hits(brand(p.insurer), t), nh = hits(brand(p.name), t);
      if (ih || nh) ev = true;
      if (insWord) { s += 1; ev = true; }
      s += ih * 2 + nh + m(p.premium);
      cands.push({ kind: 'insurance', id: p.id, score: s, ev, label: `Insurance — ${p.name}` });
    });
    (state.bills || []).filter((b) => b.active && b.amount > 0).forEach((b) => {
      const nh = hits(brand(b.name), t);
      if (!nh) return;
      cands.push({ kind: 'bill', id: b.id, score: nh * 2 + m(b.amount) + 1, ev: true, label: `Bill — ${b.name}` });
    });
    return pick(cands, 4);
  }

  /* ------------------------------ Public API ------------------------------ */

  const keyOf = (l) => (l ? `${l.kind}:${l.id}` : '');

  /** Best suggestion for a row → { kind, id, key, label, sure, exists } or null. */
  function suggest(state, row) {
    const found = [loanLink, cardLink, transferLinks, sipLink, coverLink].map((f) => f(state, row)).filter(Boolean);
    const best = found.find((c) => c.sure) || found[0];
    return best ? Object.assign(best, { key: keyOf(best) }) : null;
  }

  /** Everything this row could be linked to → [{ key, label }]. */
  function options(state, row) {
    const out = [];
    if (row.type === 'expense') {
      state.loans.filter((l) => l.balance > 0.5).forEach((l) => out.push({ key: `loan:${l.id}`, label: `Loan EMI — ${l.name}` }));
      (state.cards || []).forEach((c) => out.push({ key: `card:${c.id}`, label: `Card bill — ${c.name}` }));
    }
    if (row.accountId) state.accounts.filter((a) => a.id !== row.accountId).forEach((a) => out.push({ key: `transfer:${a.id}`, label: `Transfer ${row.type === 'expense' ? 'to' : 'from'} — ${a.name}` }));
    if (row.type === 'expense') {
      state.investments.filter((i) => i.type !== 'stock').forEach((i) => out.push({ key: `sip:${i.id}`, label: `SIP — ${i.name}` }));
      (state.insurance || []).filter((p) => p.active).forEach((p) => out.push({ key: `insurance:${p.id}`, label: `Insurance — ${p.name}` }));
      (state.bills || []).filter((b) => b.active).forEach((b) => out.push({ key: `bill:${b.id}`, label: `Bill — ${b.name}` }));
    }
    return out;
  }

  /** Turn a chosen key into a link object (or null when the target is gone or does not fit the row). */
  function resolve(state, row, key) {
    if (!key) return null;
    const i = key.indexOf(':'), kind = key.slice(0, i), id = key.slice(i + 1);
    const opt = options(state, row).find((o) => o.key === key);
    if (!opt) return null;
    const link = { kind, id, key, label: opt.label };
    if (kind === 'transfer') {
      const acc = state.accounts.find((a) => a.id === id);
      const cp = acc ? counterpart(state, row, acc) : null;
      if (cp) link.convertId = cp.id;
    }
    return link;
  }

  /**
   * Perform a link (call inside Storage.commit). ctx = { accountId, adjust, applyLinks }:
   *   adjust      — change bank-account balances (statement rows already in your balance should not)
   *   applyLinks  — change loan balances, card balances, holdings and due dates
   * Returns true when the row was fully handled, false to fall back to a plain transaction.
   */
  function apply(state, row, link, ctx) {
    const S = FT.Storage, A = FT.Accounts;
    const acc = ctx.accountId || row.accountId || '';
    const moveAcc = (id, delta) => { if (ctx.adjust && id) A.adjust(state, id, delta); };
    const base = (extra) => Object.assign({ id: S.uid('x'), type: 'expense', date: row.date, category: 'Other', amount: row.amount, accountId: acc, toId: '', note: row.note || '', source: '', refId: '', paymentId: '', recurId: '' }, extra);

    switch (link.kind) {
      case 'loan': {
        const loan = state.loans.find((l) => l.id === link.id);
        if (!loan || loan.balance <= 0.5 || !ctx.applyLinks) return false;
        const before = state.expenses.length;
        const pay = FT.Loans.payEmi(state, loan, { date: row.date, amount: row.amount, accountId: acc });
        const tx = state.expenses[before];
        if (tx && row.note) tx.note = row.note;          // keep the statement text so a re-import recognises it
        if (!ctx.adjust && acc) A.adjust(state, acc, pay); // payEmi debited the account; undo that for history imports
        return true;
      }
      case 'card': {
        const card = (state.cards || []).find((c) => c.id === link.id);
        if (!card) return false;
        state.expenses.push(base({ type: 'transfer', category: 'Card Payment', toId: card.id }));
        moveAcc(acc, -row.amount);
        if (ctx.applyLinks) { A.adjust(state, card.id, row.amount); card.payments.push({ date: row.date, amount: row.amount }); }
        return true;
      }
      case 'transfer': {
        const other = state.accounts.find((a) => a.id === link.id);
        if (!other || !acc) return false;
        const out = row.type === 'expense';
        const cp = link.convertId ? state.expenses.find((x) => x.id === link.convertId) : null;
        if (cp) {                                         // the other leg is already recorded: turn it into one transfer
          cp.type = 'transfer'; cp.category = 'Transfer';
          cp.accountId = out ? acc : other.id; cp.toId = out ? other.id : acc;
          moveAcc(acc, out ? -row.amount : row.amount);   // only this statement's account changes; the other leg is already in its balance
          return true;
        }
        state.expenses.push(base({ type: 'transfer', category: 'Transfer', accountId: out ? acc : other.id, toId: out ? other.id : acc }));
        moveAcc(out ? acc : other.id, -row.amount); moveAcc(out ? other.id : acc, row.amount);
        return true;
      }
      case 'sip': {
        const inv = state.investments.find((i) => i.id === link.id);
        if (!inv) return false;
        state.expenses.push(base({ category: 'SIP', source: 'sip', refId: inv.id }));
        moveAcc(acc, -row.amount);
        if (ctx.applyLinks) {
          inv.invested = Number(inv.invested || 0) + row.amount; inv.value = Number(inv.value || 0) + row.amount;
          if (FT.Recurring) FT.Recurring.markPosted(state, inv.id, row.date);   // the recurring rule must not post this month's SIP again
        }
        return true;
      }
      case 'insurance':
      case 'bill': {
        const isIns = link.kind === 'insurance';
        const it = (isIns ? state.insurance : state.bills).find((x) => x.id === link.id);
        if (!it) return false;
        state.expenses.push(base({ category: isIns ? 'Insurance' : (it.category || 'Other') }));
        moveAcc(acc, -row.amount);
        if (ctx.applyLinks && it.nextDue) {
          const step = STEP[it.freq];
          if (step && it.nextDue <= addDays(row.date, 45)) it.nextDue = FT.Bills.addMonths(it.nextDue, step);   // this payment was for the pending due date
          else if (!step && !isIns) it.active = false;
        }
        return true;
      }
    }
    return false;
  }

  /**
   * Pair the two legs of one transfer inside a batch (e.g. pasted SMS from two of your accounts):
   * an expense in A and an income in B, same amount, ±1 day. Sets `pairKey` on the expense row and `paired` on the income row.
   */
  function pairBatch(rows) {
    rows.forEach((r) => {
      if (r.type !== 'expense' || !r.accountId || r.pairKey) return;
      const j = rows.find((o) => o !== r && !o.paired && o.type === 'income' && o.accountId && o.accountId !== r.accountId && sameAmt(o.amount, r.amount) && near(o.date, r.date, 1));
      if (j) { r.pairKey = `transfer:${j.accountId}`; j.paired = true; }
    });
  }

  FT.Links = { suggest, options, resolve, apply, pairBatch, keyOf };
})();
