(function () {
  'use strict';
  const FT = window.FT = window.FT || {};

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }
  function safeKey(key) { return key !== '__proto__' && key !== 'constructor' && key !== 'prototype'; }
  function deepCopy(value) {
    if (Array.isArray(value)) return value.map(deepCopy);
    if (isPlainObject(value)) {
      const copy = {};
      Object.keys(value).forEach(function (key) { if (key !== '__proto__' && key !== 'constructor' && key !== 'prototype') copy[key] = deepCopy(value[key]); });
      return copy;
    }
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
    return null;
  }
  function isoDate(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    const date = String(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
    const parts = date.split('-').map(Number), year = parts[0], month = parts[1], day = parts[2];
    if (year < 1 || month < 1 || month > 12) return '';
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0), days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day >= 1 && day <= days[month - 1] ? date : '';
  }
  function isoMonth(value) { return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : ''; }
  function uid(prefix) {
    const random = window.crypto && window.crypto.getRandomValues ? Array.from(window.crypto.getRandomValues(new Uint32Array(2)), function (n) { return n.toString(36); }).join('') : Math.random().toString(36).slice(2, 12);
    return String(prefix || 'id') + '-' + Date.now().toString(36) + '-' + random;
  }
  function text(value, fallback, maxLength) {
    if (value == null) return fallback || '';
    let result = (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') ? String(value) : (fallback || '');
    if (maxLength != null) result = result.slice(0, maxLength);
    return result;
  }
  function number(value, min, max, fallback) {
    const parsed = value === '' || value == null ? NaN : Number(value);
    if (!Number.isFinite(parsed)) return fallback == null ? Math.max(min, Math.min(max == null ? Number.MAX_SAFE_INTEGER : max, 0)) : fallback;
    return Math.max(min, Math.min(max == null ? Number.MAX_SAFE_INTEGER : max, parsed));
  }
  function integer(value, min, max, fallback) { return Math.round(number(value, min, max, fallback)); }
  function boolean(value, fallback) {
    if (value === true || value === 1 || value === 'true' || value === '1') return true;
    if (value === false || value === 0 || value === 'false' || value === '0') return false;
    return !!fallback;
  }
  function choice(value, allowed, fallback) { return allowed.indexOf(value) >= 0 ? value : fallback; }
  function recordDrop(report, label, amount) {
    if (!report || typeof report !== 'object' || !amount) return;
    report[label] = (Number(report[label]) || 0) + amount;
  }
  function keep(label, list, predicate, report) {
    if (list == null) return [];
    if (!Array.isArray(list)) { recordDrop(report, label, 1); return []; }
    const result = [];
    list.forEach(function (item) { if (predicate(item)) result.push(item); else recordDrop(report, label, 1); });
    return result;
  }
  function objectList(label, list, report, normalizeItem) {
    return keep(label, list, isPlainObject, report).map(normalizeItem);
  }
  function mappedKeep(label, list, report, normalizeItem, predicate) {
    return keep(label, keep(label, list, isPlainObject, report).map(normalizeItem), predicate, report);
  }
  function normalize(d, report) {
    if (!isPlainObject(d)) throw new TypeError('Data must be a plain object');
    if (!Array.isArray(d.loans)) throw new TypeError('loans must be an array');
    const retirement = isPlainObject(d.retirement) ? d.retirement : {};
    const result = {
      version: 1,
      updatedAt: typeof d.updatedAt === 'string' && Number.isFinite(Date.parse(d.updatedAt)) ? d.updatedAt : new Date().toISOString(),
      salary: number(d.salary, 0),
      accounts: objectList('accounts', d.accounts, report, function (item) {
        return { id: text(item.id, '') || uid('acct'), name: text(item.name), bank: text(item.bank), type: choice(item.type, ['savings','salary','current','other'], 'savings'), last4: text(item.last4).slice(-4), balance: number(item.balance, -Number.MAX_SAFE_INTEGER), reconciledOn: isoDate(item.reconciledOn) };
      }),
      settings: isPlainObject(d.settings) ? deepCopy(d.settings) : {},
      loans: objectList('loans', d.loans, report, function (item) {
        const prepayments = objectList('loan prepayments', item.prepayments, report, function (p) { return { date: isoDate(p.date), amount: number(p.amount, 0) }; }).filter(function (p) { return !!p.date && p.amount > 0; });
        const rawPrepayments = Array.isArray(item.prepayments) ? item.prepayments.length : 0;
        recordDrop(report, 'loan prepayments', rawPrepayments - prepayments.length - (Array.isArray(item.prepayments) ? item.prepayments.filter(function (p) { return !isPlainObject(p); }).length : 0));
        const payments = objectList('loan payments', item.payments, report, function (p) { return { id: text(p.id, '') || uid('pay'), date: isoDate(p.date), amount: number(p.amount, 0), interest: number(p.interest, 0), principal: number(p.principal, 0), accountId: text(p.accountId), txId: text(p.txId) }; }).filter(function (p) { return !!p.date && p.amount > 0; });
        const rawPayments = Array.isArray(item.payments) ? item.payments.length : 0;
        recordDrop(report, 'loan payments', rawPayments - payments.length - (Array.isArray(item.payments) ? item.payments.filter(function (p) { return !isPlainObject(p); }).length : 0));
        const rateChanges = objectList('loan rateChanges', item.rateChanges, report, function (change) { return { id: text(change.id, '') || uid('rate'), from: isoDate(change.from), rate: number(change.rate, 0, 100), mode: choice(change.mode, ['emi','tenure'], 'emi'), applied: boolean(change.applied, false) }; }).filter(function (change) { return !!change.from; });
        const rawChanges = Array.isArray(item.rateChanges) ? item.rateChanges.length : 0;
        recordDrop(report, 'loan rateChanges', rawChanges - rateChanges.length - (Array.isArray(item.rateChanges) ? item.rateChanges.filter(function (p) { return !isPlainObject(p); }).length : 0));
        const rateHistory = objectList('loan rateHistory', item.rateHistory, report, function (entry) { return { date: isoDate(entry.date), rate: number(entry.rate, 0, 100), emi: number(entry.emi, 0) }; }).filter(function (entry) { return !!entry.date; });
        const rawHistory = Array.isArray(item.rateHistory) ? item.rateHistory.length : 0;
        recordDrop(report, 'loan rateHistory', rawHistory - rateHistory.length - (Array.isArray(item.rateHistory) ? item.rateHistory.filter(function (p) { return !isPlainObject(p); }).length : 0));
        return { id: text(item.id, '') || uid('loan'), type: text(item.type), name: text(item.name), lender: text(item.lender), original: number(item.original, 0), balance: number(item.balance, 0), rate: number(item.rate, 0, 100), emi: number(item.emi, 0), tenure: integer(item.tenure, 0, 1200), startDate: isoDate(item.startDate), extraMonthly: number(item.extraMonthly, 0), prepayments: prepayments, payments: payments, dueDay: integer(item.dueDay, 0, 31), rateChanges: rateChanges, rateHistory: rateHistory };
      }),
      budget: objectList('budget', d.budget, report, function (item) { return { id: text(item.id, '') || uid('budget'), name: text(item.name), amount: number(item.amount, 0), type: choice(item.type, ['expense','saving'], 'expense'), icon: text(item.icon), rollover: boolean(item.rollover, false) }; }),
      expenses: keep('expenses', d.expenses, function (item) { return isPlainObject(item) && number(item.amount, 0) > 0 && !!isoDate(item.date); }, report).map(function (item) {
        const tags = Array.isArray(item.tags) ? item.tags : typeof item.tags === 'string' ? item.tags.split(',') : [];
        return { id: text(item.id, '') || uid('tx'), type: choice(item.type, ['expense','income','transfer'], 'expense'), toId: text(item.toId), date: isoDate(item.date), category: text(item.category), amount: number(item.amount, 0), accountId: text(item.accountId), note: text(item.note), source: choice(item.source, ['emi','sip',''], ''), refId: text(item.refId), paymentId: text(item.paymentId), recurId: text(item.recurId), tags: tags.map(function (tag) { return text(tag).replace(/#/g, '').trim(); }).filter(Boolean), receipt: text(item.receipt), splitId: text(item.splitId) };
      }),
      recurring: objectList('recurring', d.recurring, report, function (item) { return { id: text(item.id, '') || uid('recur'), type: choice(item.type, ['income','expense','sip','emi','transfer','cardpay'], 'expense'), name: text(item.name), category: text(item.category), amount: number(item.amount, 0), accountId: text(item.accountId), refId: text(item.refId), toId: text(item.toId), day: integer(item.day, 1, 31, 1), startDate: isoDate(item.startDate), active: boolean(item.active, true), lastMonth: isoMonth(item.lastMonth), freq: choice(item.freq, ['weekly','monthly','yearly'], 'monthly'), endDate: isoDate(item.endDate), maxCount: integer(item.maxCount, 0), count: integer(item.count, 0), lastDate: isoDate(item.lastDate) }; }),
      cards: objectList('cards', d.cards, report, function (item) { return { id: text(item.id, '') || uid('card'), name: text(item.name), bank: text(item.bank), last4: text(item.last4).slice(-4), limit: number(item.limit, 0), outstanding: number(item.outstanding, 0), billDay: integer(item.billDay, 1, 31, 1), dueDay: integer(item.dueDay, 1, 31, 1), minDue: number(item.minDue, 0), payments: mappedKeep('card payments', item.payments, report, function (p) { return { date: isoDate(p.date), amount: number(p.amount, 0) }; }, function (p) { return !!p.date && p.amount > 0; }) }; }),
      goals: objectList('goals', d.goals, report, function (item) { return { id: text(item.id, '') || uid('goal'), name: text(item.name), icon: text(item.icon, '🎯') || '🎯', target: number(item.target, 0), saved: number(item.saved, 0), deadline: isoDate(item.deadline), note: text(item.note) }; }),
      targetAlloc: {}, bills: objectList('bills', d.bills, report, function (item) { return { id: text(item.id, '') || uid('bill'), name: text(item.name), category: text(item.category), amount: number(item.amount, 0), freq: choice(item.freq, ['once','monthly','quarterly','halfyearly','yearly'], 'monthly'), nextDue: isoDate(item.nextDue), accountId: text(item.accountId), note: text(item.note), active: boolean(item.active, true) }; }),
      monthBudgets: {},
      retirement: { age: integer(retirement.age, 18, 80, 30), retireAge: integer(retirement.retireAge, 30, 80, 60), lifeExpectancy: integer(retirement.lifeExpectancy, 50, 110, 85), expenses: number(retirement.expenses, 0), inflation: number(retirement.inflation, 0, 100), preReturn: number(retirement.preReturn, 0, 100), postReturn: number(retirement.postReturn, 0, 100), useInvestments: boolean(retirement.useInvestments, false), corpus: number(retirement.corpus, 0), sip: number(retirement.sip, 0), step: number(retirement.step, 0, 100) },
      salaryPlan: keep('salaryPlan', d.salaryPlan, function (item) { return isPlainObject(item) && !!isoMonth(item.from); }, report).map(function (item) { return { id: text(item.id, '') || uid('salary'), from: isoMonth(item.from), salary: number(item.salary, 0), applied: boolean(item.applied, false) }; }),
      investments: objectList('investments', d.investments, report, function (item) {
        const copy = deepCopy(item);
        copy.id = text(item.id, '') || uid('investment'); copy.type = text(item.type); copy.name = text(item.name);
        ['quantity','buyPrice','currentPrice','invested','value','sip','units'].forEach(function (key) { copy[key] = number(item[key], 0); });
        copy.since = isoDate(item.since); copy.navDate = isoDate(item.navDate); copy.schemeCode = text(item.schemeCode).replace(/\D/g, '');
        return copy;
      }),
      insurance: objectList('insurance', d.insurance, report, function (item) { return { id: text(item.id, '') || uid('insurance'), type: choice(item.type, ['life','term','health','motor','home','travel','other'], 'other'), name: text(item.name), insurer: text(item.insurer), policyNo: text(item.policyNo), holder: text(item.holder), forWhom: choice(item.forWhom, ['self','parents'], 'self'), cover: number(item.cover, 0), premium: number(item.premium, 0), freq: choice(item.freq, ['once','monthly','quarterly','halfyearly','yearly'], 'yearly'), nextDue: isoDate(item.nextDue), startDate: isoDate(item.startDate), endDate: isoDate(item.endDate), nominee: text(item.nominee), nomineeRelation: text(item.nomineeRelation), taxSection: choice(item.taxSection, ['80C','80D',''], ''), docLocation: text(item.docLocation), note: text(item.note), active: boolean(item.active, true) }; }),
      emergency: { months: 6, includeFd: false },
      tax: {},
      snapshots: keep('snapshots', d.snapshots, function (item) { return isPlainObject(item) && !!isoDate(item.date); }, report).map(function (item) { return { date: isoDate(item.date), debt: number(item.debt, 0), assets: number(item.assets, 0), netWorth: number(item.netWorth, -Number.MAX_SAFE_INTEGER) }; })
    };

    if (result.accounts.length === 0 && d.savingsAccount != null && Number.isFinite(Number(d.savingsAccount))) {
      result.accounts.push({ id: uid('acct'), name: 'Savings Account', bank: '', type: 'savings', last4: '', balance: Number(d.savingsAccount), reconciledOn: '' });
    }
    if (isPlainObject(d.targetAlloc)) Object.keys(d.targetAlloc).forEach(function (key) { const value = Number(d.targetAlloc[key]); if (safeKey(key) && Number.isFinite(value)) result.targetAlloc[text(key)] = Math.max(0, Math.min(100, value)); });
    if (isPlainObject(d.monthBudgets)) Object.keys(d.monthBudgets).forEach(function (month) {
      const validMonth = isoMonth(month), source = d.monthBudgets[month];
      if (!validMonth || !isPlainObject(source)) { recordDrop(report, 'monthBudgets', 1); return; }
      const categories = {};
      Object.keys(source).forEach(function (category) { const amount = Number(source[category]); if (safeKey(category) && Number.isFinite(amount)) categories[text(category)] = Math.max(0, amount); else recordDrop(report, 'monthBudgets', 1); });
      result.monthBudgets[validMonth] = categories;
    });
    if (isPlainObject(d.emergency)) result.emergency = { months: integer(d.emergency.months, 1, 36, 6), includeFd: boolean(d.emergency.includeFd, false) };
    const tax = isPlainObject(d.tax) ? d.tax : {};
    result.tax = { grossAnnual: number(tax.grossAnnual, 0), selfSenior: boolean(tax.selfSenior, false), parentsSenior: boolean(tax.parentsSenior, false), c80: number(tax.c80, 0), nps1b: number(tax.nps1b, 0), employerNps: number(tax.employerNps, 0), hra: number(tax.hra, 0), homeInterest: number(tax.homeInterest, 0), other: number(tax.other, 0) };
    return result;
  }

  const sampleData = {
    version: 1, updatedAt: '2026-11-30T12:00:00.000Z', salary: 136043,
    accounts: [
      { id: 'acct-hdfc-salary', name: 'HDFC Salary Account', bank: 'HDFC', type: 'salary', last4: '1234', balance: 28000, reconciledOn: '2026-11-30' },
      { id: 'acct-sbi-savings', name: 'SBI Savings', bank: 'SBI', type: 'savings', last4: '5678', balance: 12000, reconciledOn: '2026-11-30' }
    ], settings: {},
    loans: [
      { id: 'loan-home', type: 'home', name: 'Home Loan', lender: 'HDFC Bank', original: 4200000, balance: 3650000, rate: 8.25, emi: 35500, tenure: 210, startDate: '2021-06-01', dueDay: 5, prepayments: [], payments: [], rateChanges: [], rateHistory: [] },
      { id: 'loan-personal', type: 'personal', name: 'Personal Loan', lender: 'SBI', original: 600000, balance: 318000, rate: 9.99, emi: 15200, tenure: 26, startDate: '2024-10-01', dueDay: 10, prepayments: [], payments: [], rateChanges: [], rateHistory: [] },
      { id: 'loan-card', type: 'other', name: 'Credit-card Loan', lender: 'ICICI', original: 150000, balance: 72000, rate: 10.8, emi: 8000, tenure: 10, startDate: '2026-02-01', dueDay: 15, prepayments: [], payments: [], rateChanges: [], rateHistory: [] }
    ],
    budget: [
      { id: 'budget-home', name: 'Home & utilities', amount: 26000, type: 'expense', icon: '🏠', rollover: false },
      { id: 'budget-food', name: 'Food', amount: 14000, type: 'expense', icon: '🍲', rollover: false },
      { id: 'budget-travel', name: 'Travel', amount: 9000, type: 'expense', icon: '🚗', rollover: false },
      { id: 'budget-health', name: 'Health', amount: 5000, type: 'expense', icon: '🩺', rollover: false },
      { id: 'budget-personal', name: 'Personal', amount: 8000, type: 'expense', icon: '🛍️', rollover: false },
      { id: 'budget-invest', name: 'Investments', amount: 25000, type: 'saving', icon: '📈', rollover: true },
      { id: 'budget-buffer', name: 'Monthly buffer', amount: 6000, type: 'saving', icon: '🪙', rollover: true }
    ], expenses: [], recurring: [],
    cards: [{ id: 'card-hdfc', name: 'HDFC Millennia', bank: 'HDFC', last4: '2468', limit: 250000, outstanding: 18400, billDay: 20, dueDay: 8, minDue: 920, payments: [] }],
    goals: [{ id: 'goal-vacation', name: 'Vacation', icon: '🏖️', target: 180000, saved: 45000, deadline: '2027-12-31', note: 'Annual trip fund' }],
    targetAlloc: { equity: 65, debt: 25, gold: 10 }, bills: [], monthBudgets: {}, retirement: {}, salaryPlan: [],
    investments: [
      { id: 'inv-mf', type: 'mutual-fund', name: 'Nifty 50 Index Fund', quantity: 0, buyPrice: 0, currentPrice: 0, invested: 180000, value: 214000, sip: 10000, units: 920.5, since: '2022-04-01', navDate: '2026-11-29', schemeCode: '120503' },
      { id: 'inv-stock-1', type: 'stock', name: 'Reliance Industries', quantity: 20, buyPrice: 2450, currentPrice: 2870, invested: 49000, value: 57400, sip: 0, units: 20, since: '2023-01-10', navDate: '2026-11-29', schemeCode: '' },
      { id: 'inv-stock-2', type: 'stock', name: 'HDFC Bank', quantity: 35, buyPrice: 1480, currentPrice: 1725, invested: 51800, value: 60375, sip: 0, units: 35, since: '2023-06-12', navDate: '2026-11-29', schemeCode: '' },
      { id: 'inv-stock-3', type: 'stock', name: 'TCS', quantity: 12, buyPrice: 3350, currentPrice: 4120, invested: 40200, value: 49440, sip: 0, units: 12, since: '2024-02-20', navDate: '2026-11-29', schemeCode: '' },
      { id: 'inv-fd', type: 'fd', name: 'SBI Fixed Deposit', quantity: 1, buyPrice: 100000, currentPrice: 108200, invested: 100000, value: 108200, sip: 0, units: 1, since: '2025-01-15', navDate: '2026-11-29', schemeCode: '' },
      { id: 'inv-ppf', type: 'ppf', name: 'Public Provident Fund', quantity: 1, buyPrice: 95000, currentPrice: 106500, invested: 95000, value: 106500, sip: 0, units: 1, since: '2020-04-01', navDate: '2026-11-29', schemeCode: '' },
      { id: 'inv-epf', type: 'epf', name: 'Employee Provident Fund', quantity: 1, buyPrice: 285000, currentPrice: 326000, invested: 285000, value: 326000, sip: 0, units: 1, since: '2018-07-01', navDate: '2026-11-29', schemeCode: '' },
      { id: 'inv-nps', type: 'nps', name: 'National Pension System', quantity: 1, buyPrice: 80000, currentPrice: 92500, invested: 80000, value: 92500, sip: 5000, units: 1, since: '2021-08-01', navDate: '2026-11-29', schemeCode: '' },
      { id: 'inv-gold', type: 'gold', name: 'Sovereign Gold Bonds', quantity: 10, buyPrice: 5200, currentPrice: 7350, invested: 52000, value: 73500, sip: 0, units: 10, since: '2022-11-01', navDate: '2026-11-29', schemeCode: '' }
    ], insurance: [], emergency: { months: 6, includeFd: false }, tax: {},
    snapshots: [
      { date: '2026-07-31', debt: 4210000, assets: 1080000, netWorth: -3130000 },
      { date: '2026-08-31', debt: 4150000, assets: 1110000, netWorth: -3040000 },
      { date: '2026-09-30', debt: 4090000, assets: 1145000, netWorth: -2945000 },
      { date: '2026-10-31', debt: 4030000, assets: 1170000, netWorth: -2860000 },
      { date: '2026-11-30', debt: 3970000, assets: 1200000, netWorth: -2770000 }
    ]
  };

  let state = normalize({ loans: [] });
  const undoStack = [], redoStack = [], listeners = new Set();
  let theme = 'light';
  try { theme = localStorage.getItem('ft-theme') || ''; } catch (_) {}
  if (theme !== 'dark' && theme !== 'light') theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  function notify() { listeners.forEach(function (listener) { listener(state); }); }
  function clone(value) { return deepCopy(value); }
  FT.Storage = {
    get state() { return state; },
    normalize: normalize,
    isoDate: isoDate,
    uid: uid,
    getSampleData: function () { return clone(sampleData); },
    commit: function (mutator, options) {
      if (typeof mutator !== 'function') throw new TypeError('commit expects a mutator');
      const draft = clone(state), replacement = mutator(draft), candidate = replacement && isPlainObject(replacement) ? replacement : draft;
      candidate.updatedAt = new Date().toISOString();
      const next = normalize(candidate);
      if (!(options && options.noUndo)) { undoStack.push(clone(state)); redoStack.length = 0; }
      state = next; notify(); return state;
    },
    subscribe: function (listener) { if (typeof listener !== 'function') throw new TypeError('subscribe expects a function'); listeners.add(listener); return function () { listeners.delete(listener); }; },
    canUndo: function () { return undoStack.length > 0; },
    canRedo: function () { return redoStack.length > 0; },
    undo: function () { if (!undoStack.length) return false; redoStack.push(clone(state)); const previous = undoStack.pop(); FT.Storage.commit(function () { return previous; }, { noUndo: true }); return true; },
    redo: function () { if (!redoStack.length) return false; undoStack.push(clone(state)); const next = redoStack.pop(); FT.Storage.commit(function () { return next; }, { noUndo: true }); return true; },
    getTheme: function () { return theme; },
    setTheme: function (value) { theme = value === 'dark' ? 'dark' : 'light'; try { localStorage.setItem('ft-theme', theme); } catch (_) {} return theme; }
  };
}());
