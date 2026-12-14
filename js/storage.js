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
    let random;
    try { random = window.crypto && window.crypto.getRandomValues ? Array.from(window.crypto.getRandomValues(new Uint32Array(2)), function (n) { return n.toString(36); }).join('') : ''; } catch (_) { random = ''; }
    if (!random) random = Math.random().toString(36).slice(2, 12);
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
        return { id: text(item.id, '') || uid('loan'), type: text(item.type), name: text(item.name), lender: text(item.lender), original: number(item.original, 0), balance: number(item.balance, 0), rate: number(item.rate, 0, 100), emi: number(item.emi, 0), tenure: integer(item.tenure, 0, 1200), startDate: isoDate(item.startDate) || (isoMonth(item.startDate) ? item.startDate + '-01' : ''), extraMonthly: number(item.extraMonthly, 0), prepayments: prepayments, payments: payments, dueDay: integer(item.dueDay, 0, 31), rateChanges: rateChanges, rateHistory: rateHistory };
      }),
      budget: objectList('budget', d.budget, report, function (item) { return { id: text(item.id, '') || uid('budget'), name: text(item.name), amount: number(item.amount, 0), type: choice(item.type, ['expense','saving'], 'expense'), icon: text(item.icon), rollover: boolean(item.rollover, false) }; }),
      expenses: keep('expenses', d.expenses, function (item) { return isPlainObject(item) && number(item.amount, 0) > 0 && !!isoDate(item.date); }, report).map(function (item) {
        const tags = Array.isArray(item.tags) ? item.tags : typeof item.tags === 'string' ? item.tags.split(',') : [];
        return { id: text(item.id, '') || uid('tx'), type: choice(item.type, ['expense','income','transfer'], 'expense'), toId: text(item.toId), date: isoDate(item.date), category: text(item.category), fileCat: text(item.fileCat), amount: number(item.amount, 0), accountId: text(item.accountId), note: text(item.note || item.description), source: choice(item.source, ['emi','sip',''], ''), refId: text(item.refId), paymentId: text(item.paymentId), recurId: text(item.recurId), tags: tags.map(function (tag) { return text(tag).replace(/#/g, '').trim(); }).filter(Boolean), receipt: text(item.receipt), splitId: text(item.splitId) };
      }),
      recurring: objectList('recurring', d.recurring, report, function (item) { return { id: text(item.id, '') || uid('recur'), type: choice(item.type, ['salary','income','expense','sip','emi','transfer','cardpay'], 'expense'), name: text(item.name), category: text(item.category), amount: number(item.amount, 0), accountId: text(item.accountId), refId: text(item.refId), toId: text(item.toId), day: integer(item.day, 1, 31, 1), startDate: isoDate(item.startDate), active: boolean(item.active, true), lastMonth: isoMonth(item.lastMonth), freq: choice(item.freq, ['weekly','monthly','yearly'], 'monthly'), endDate: isoDate(item.endDate), maxCount: integer(item.maxCount, 0), count: integer(item.count, 0), lastDate: isoDate(item.lastDate) }; }),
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

    if (isPlainObject(result.settings.statementReminder)) {
      const reminder = result.settings.statementReminder;
      result.settings.statementReminder = { enabled: boolean(reminder.enabled, false), day: integer(reminder.day, 1, 28, 1) };
    } else if (result.settings.statementReminder != null) delete result.settings.statementReminder;
    if (result.settings.lastStatementImport != null) result.settings.lastStatementImport = isoDate(result.settings.lastStatementImport);
    if (isPlainObject(result.settings.categoryMap)) {
      const map = {};
      Object.keys(result.settings.categoryMap).forEach(function (key) {
        const cleanKey = String(key).trim().toLowerCase();
        if (cleanKey) map[cleanKey] = text(result.settings.categoryMap[key]);
      });
      result.settings.categoryMap = map;
    } else if (result.settings.categoryMap != null) delete result.settings.categoryMap;
    if (isPlainObject(result.settings.ruleEdits)) {
      const edits = {};
      ['expense','income'].forEach(function (type) {
        if (!Array.isArray(result.settings.ruleEdits[type])) return;
        edits[type] = result.settings.ruleEdits[type].filter(isPlainObject).map(function (item) {
          const copy = { category: text(item.category), builtin: text(item.builtin) };
          if (item.keywords != null) copy.keywords = Array.isArray(item.keywords) ? item.keywords.map(function (keyword) { return text(String(keyword)); }).filter(Boolean) : [];
          if (item.off) copy.off = true;
          return copy;
        });
      });
      result.settings.ruleEdits = edits;
    } else if (result.settings.ruleEdits != null) delete result.settings.ruleEdits;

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
    result.tax = { grossAnnual: number(tax.grossAnnual, 0), selfSenior: boolean(tax.selfSenior, false), parentsSenior: boolean(tax.parentsSenior, false), other80c: number(tax.other80c, number(tax.c80, 0)), extraNps: number(tax.extraNps, number(tax.nps1b, 0)), employerNps: number(tax.employerNps, 0), hra: number(tax.hra, 0), homeInterestOverrideOn: boolean(tax.homeInterestOverrideOn, Number(tax.homeInterestOverride == null ? tax.homeInterest : tax.homeInterestOverride) > 0), homeInterestOverride: number(tax.homeInterestOverride, number(tax.homeInterest, 0)), otherDeductions: number(tax.otherDeductions, number(tax.other, 0)), c80: number(tax.c80, number(tax.other80c, 0)), nps1b: number(tax.nps1b, number(tax.extraNps, 0)), other: number(tax.other, number(tax.otherDeductions, 0)) };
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

  const BASE_KEY = 'financeTracker.data.v1', PROFILES_KEY = 'financeTracker.profiles', DB_NAME = 'financeTracker', STORE_NAME = 'kv', IDB_TIMEOUT = 6000;
  const MAX_HISTORY = 30, MAX_HISTORY_BYTES = 30 * 1024 * 1024;
  let state = normalize(sampleData), activeProfileId = 'default', backend = 'memory', dbPromise = null, db = null, savesBlocked = false;
  let lastStamp = Date.parse(state.updatedAt) || 0, failureCount = 0, idbFailureCount = 0, lastDropped = {}, profilesCache = null, changeRevision = 0;
  let writeQueue = Promise.resolve(), theme = 'light', channel = null;
  const undoStack = [], redoStack = [], listeners = new Set(), memoryData = new Map(), memoryMeta = new Map(), deleteLocalAfterIdbWrite = new Set(), corruptPending = new Map();
  try { theme = localStorage.getItem('ft-theme') || ''; } catch (_) {}
  if (theme !== 'dark' && theme !== 'light') theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  function clone(value) { return deepCopy(value); }
  function notify() { listeners.forEach(function (listener) { try { listener(state); } catch (error) { setTimeout(function () { throw error; }, 0); } }); }
  function toast(message, type) { if (FT.ui && typeof FT.ui.toast === 'function') FT.ui.toast(message, type || 'ok'); }
  function safeLocalGet(key) { try { return { available: true, value: localStorage.getItem(key) }; } catch (_) { return { available: false, value: null }; } }
  function safeLocalSet(key, value) { try { localStorage.setItem(key, value); return true; } catch (_) { return false; } }
  function safeLocalRemove(key) { try { localStorage.removeItem(key); return true; } catch (_) { return false; } }
  function storageKey(profileId) { return profileId === 'default' ? BASE_KEY : BASE_KEY + '.p.' + profileId; }
  function withTimeout(promise, label) {
    let timer;
    return Promise.race([promise, new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error(label + ' timed out')); }, IDB_TIMEOUT); })]).finally(function () { clearTimeout(timer); });
  }
  function openDatabase(name) {
    if (name === DB_NAME && db) return Promise.resolve(db);
    if (name === DB_NAME && dbPromise) return dbPromise;
    const indexed = window.indexedDB;
    if (!indexed) return Promise.reject(new Error('IndexedDB unavailable'));
    let timedOut = false;
    const requestPromise = new Promise(function (resolve, reject) {
      let request;
      try { request = indexed.open(name, 1); } catch (error) { reject(error); return; }
      request.onupgradeneeded = function () { const opened = request.result; if (!opened.objectStoreNames.contains(STORE_NAME)) opened.createObjectStore(STORE_NAME); };
      request.onsuccess = function () {
        const opened = request.result;
        if (timedOut) { opened.close(); return; }
        opened.onversionchange = function () { opened.close(); if (name === DB_NAME) { db = null; dbPromise = null; } };
        if (name === DB_NAME) db = opened;
        resolve(opened);
      };
      request.onerror = function () { reject(request.error || new Error('IndexedDB open failed')); };
      request.onblocked = function () { reject(new Error('IndexedDB open was blocked')); };
    });
    const pending = withTimeout(requestPromise, 'IndexedDB open').catch(function (error) { timedOut = true; if (name === DB_NAME) { db = null; dbPromise = null; } throw error; });
    if (name === DB_NAME) dbPromise = pending;
    return pending;
  }
  function idbOperation(mode, action) {
    return openDatabase(DB_NAME).then(function (database) {
      return new Promise(function (resolve, reject) {
        let tx, result, finished = false;
        try { tx = database.transaction(STORE_NAME, mode); action(tx.objectStore(STORE_NAME), function (value) { result = value; }); }
        catch (error) { reject(error); return; }
        const timer = setTimeout(function () { if (finished) return; finished = true; try { tx.abort(); } catch (_) {} reject(new Error('IndexedDB ' + mode + ' timed out')); }, IDB_TIMEOUT);
        tx.oncomplete = function () { if (finished) return; finished = true; clearTimeout(timer); resolve(result); };
        tx.onerror = tx.onabort = function () { if (finished) return; finished = true; clearTimeout(timer); reject(tx.error || new Error('IndexedDB ' + mode + ' failed')); };
      });
    });
  }
  function idbGet(key) {
    return idbOperation('readonly', function (store, setResult) { const request = store.get(key); request.onsuccess = function () { setResult(request.result); }; request.onerror = function () { /* transaction error handler rejects the operation */ }; });
  }
  function idbPut(key, value) {
    return idbOperation('readwrite', function (store) { const request = store.put(value, key); request.onerror = function () { try { request.transaction.abort(); } catch (_) {} }; });
  }
  function idbDelete(key) { return idbOperation('readwrite', function (store) { const request = store.delete(key); request.onerror = function () { try { request.transaction.abort(); } catch (_) {} }; }); }
  function deleteDatabase(name) {
    if (!window.indexedDB) return Promise.resolve();
    return withTimeout(new Promise(function (resolve, reject) {
      let request;
      try { request = window.indexedDB.deleteDatabase(name); } catch (error) { reject(error); return; }
      request.onsuccess = function () { resolve(); }; request.onerror = function () { reject(request.error || new Error('Database deletion failed')); };
      request.onblocked = function () { /* keep waiting until the bounded timeout */ };
    }), 'IndexedDB delete');
  }
  function parseStored(raw) {
    if (raw == null) return { valid: false, missing: true };
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw, report = {};
      const normalized = normalize(parsed, report);
      return { valid: true, data: normalized, report: report };
    } catch (error) { return { valid: false, corrupt: true, error: error }; }
  }
  async function readCopies(key, preserveCorrupt) {
    let idbRaw = null, idbAvailable = false;
    try { idbRaw = await idbGet(key); idbAvailable = true; backend = 'indexedDB'; } catch (_) { backend = 'localStorage'; }
    const local = safeLocalGet(key), localRaw = local.value;
    if (!idbAvailable && !local.available) backend = 'memory';
    const candidates = [
      { source: 'indexedDB', priority: 2, parsed: parseStored(idbRaw), raw: idbRaw, available: idbAvailable },
      { source: 'localStorage', priority: 1, parsed: parseStored(localRaw), raw: localRaw, available: local.available },
      { source: 'memory', priority: 0, parsed: parseStored(memoryData.get(key)), raw: memoryData.get(key), available: memoryData.has(key) }
    ];
    let foundCorrupt = false, preservedCorrupt = false, corruptNeedsBackup;
    for (const candidate of candidates) {
      if (candidate.available && candidate.parsed.corrupt) {
        foundCorrupt = true;
        if (preserveCorrupt && !preservedCorrupt) { const saved = await preserveCorruptValue(key, candidate.raw); if (!saved) corruptNeedsBackup = candidate.raw; preservedCorrupt = true; }
      }
    }
    const valid = candidates.filter(function (candidate) { return candidate.available && candidate.parsed.valid; });
    valid.sort(function (a, b) {
      const difference = (Date.parse(a.parsed.data.updatedAt) || 0) - (Date.parse(b.parsed.data.updatedAt) || 0);
      return difference || a.priority - b.priority;
    });
    return { winner: valid[valid.length - 1] || null, foundCorrupt: foundCorrupt, corruptNeedsBackup: corruptNeedsBackup, idbAvailable: idbAvailable, localRaw: localRaw, localAvailable: local.available };
  }
  async function preserveCorruptValue(key, raw) {
    const backupKey = key + '.corrupt';
    try { await idbPut(backupKey, raw); backend = 'indexedDB'; return true; } catch (_) {}
    let value = typeof raw === 'string' ? raw : '';
    if (typeof raw !== 'string') { try { value = JSON.stringify(raw); } catch (_) { value = String(raw); } }
    if (safeLocalSet(backupKey, value)) { backend = 'localStorage'; return true; }
    memoryData.set(backupKey, raw); return false;
  }
  function readProfiles() {
    if (profilesCache) return profilesCache;
    const stored = safeLocalGet(PROFILES_KEY);
    if (stored.value) {
      try {
        const parsed = JSON.parse(stored.value);
        if (Array.isArray(parsed)) profilesCache = parsed.filter(function (profile) { return isPlainObject(profile) && /^[a-zA-Z0-9_-]{1,80}$/.test(profile.id) && text(profile.name).trim(); }).map(function (profile) { return { id: profile.id, name: text(profile.name).slice(0, 80) }; });
      } catch (_) {}
    }
    if (!profilesCache || !profilesCache.length) { profilesCache = [{ id: 'default', name: 'Personal' }]; storeProfiles(profilesCache); }
    else if (!stored.value) storeProfiles(profilesCache);
    return profilesCache;
  }
  function storeProfiles(list) {
    profilesCache = list.map(function (profile) { return { id: profile.id, name: profile.name }; });
    safeLocalSet(PROFILES_KEY, JSON.stringify(profilesCache));
    return profilesCache;
  }
  function clearHistory() { undoStack.length = 0; redoStack.length = 0; }
  function historySize(list) { return list.reduce(function (total, snapshot) { return total + snapshot.length * 2; }, 0); }
  function pushHistory(list, data) {
    let snapshot;
    try { snapshot = JSON.stringify(data); } catch (_) { return; }
    if (snapshot.length * 2 > MAX_HISTORY_BYTES) return;
    list.push(snapshot);
    while (list.length > MAX_HISTORY || historySize(list) > MAX_HISTORY_BYTES) list.shift();
  }
  function nextTimestamp() {
    const previous = Date.parse(state.updatedAt) || 0;
    lastStamp = Math.max(Date.now(), lastStamp + 1, previous + 1);
    return new Date(lastStamp).toISOString();
  }
  function announce(key, updatedAt) { if (channel) { try { channel.postMessage({ key: key, updatedAt: updatedAt }); } catch (_) {} } }
  async function waitForWrites() { let pending; do { pending = writeQueue; await pending; } while (pending !== writeQueue); }
  function saveData() {
    if (savesBlocked) return Promise.resolve(false);
    state.updatedAt = nextTimestamp();
    let snapshot;
    try { snapshot = JSON.stringify(state); } catch (error) { toast('Could not save finance data.', 'error'); return Promise.resolve(false); }
    const key = storageKey(activeProfileId), updatedAt = state.updatedAt;
    const operation = writeQueue.then(async function () {
      if (savesBlocked) return false;
      if (corruptPending.has(key)) {
        const preserved = await preserveCorruptValue(key, corruptPending.get(key));
        if (!preserved) return false;
        corruptPending.delete(key);
      }
      memoryData.set(key, snapshot);
      try {
        await idbPut(key, snapshot); backend = 'indexedDB'; failureCount = 0; idbFailureCount = 0;
        if (deleteLocalAfterIdbWrite.has(key)) { safeLocalRemove(key); deleteLocalAfterIdbWrite.delete(key); }
        announce(key, updatedAt); return true;
      } catch (_) {
        idbFailureCount++;
        if (safeLocalSet(key, snapshot)) { backend = 'localStorage'; failureCount = 0; if (idbFailureCount === 2) toast('IndexedDB saves failed repeatedly. Data is being saved in localStorage.', 'error'); announce(key, updatedAt); return true; }
        backend = 'memory'; failureCount++;
        announce(key, updatedAt);
        if (failureCount === 2) toast('Saving failed repeatedly. Your latest changes are only in memory.', 'error');
        return false;
      }
    });
    writeQueue = operation.catch(function () { return false; });
    return writeQueue;
  }
  async function requestPersistentStorage() {
    try { if (navigator.storage && typeof navigator.storage.persist === 'function') navigator.storage.persist().catch(function () {}); } catch (_) {}
  }
  async function loadProfile(profileId) {
    const id = profileId || activeProfileId, revision = changeRevision;
    const key = storageKey(id), copies = await readCopies(key, true);
    if (id !== activeProfileId || revision !== changeRevision) return state;
    if (copies.corruptNeedsBackup !== undefined) corruptPending.set(key, copies.corruptNeedsBackup);
    lastDropped = {};
    if (copies.winner) {
      state = normalize(copies.winner.parsed.data, copies.winner.parsed.report);
      lastDropped = copies.winner.parsed.report;
      lastStamp = Math.max(lastStamp, Date.parse(state.updatedAt) || 0);
      if (Object.keys(lastDropped).length) toast('Some invalid records were skipped while loading your data.', 'error');
    } else {
      state = normalize(id === 'default' ? clone(sampleData) : { loans: [], settings: {} });
      lastStamp = Math.max(lastStamp, Date.parse(state.updatedAt) || 0);
    }
    try { if (FT.Recurring && typeof FT.Recurring.syncSips === 'function') FT.Recurring.syncSips(state); } catch (_) {}
    if (copies.idbAvailable && copies.localRaw != null) deleteLocalAfterIdbWrite.add(key);
    if (copies.foundCorrupt) toast(copies.corruptNeedsBackup === undefined ? 'Saved data was corrupt. A copy was preserved before starting fresh.' : 'Saved data is corrupt and could not be backed up. It was left untouched.', 'error');
    clearHistory(); firstSeen(); notify();
    if (!copies.winner) await saveData();
    return state;
  }
  function persistRegistryFirstTime() {
    const stored = safeLocalGet(PROFILES_KEY);
    if (!stored.value) storeProfiles([{ id: 'default', name: 'Personal' }]);
  }
  function deepMerge(a, b) {
    const output = isPlainObject(a) ? clone(a) : {};
    if (!isPlainObject(b)) return output;
    Object.keys(b).forEach(function (key) {
      if (!safeKey(key)) return;
      output[key] = isPlainObject(b[key]) && isPlainObject(output[key]) ? deepMerge(output[key], b[key]) : clone(b[key]);
    });
    return output;
  }
  function mergeState(current, incoming) {
    const left = normalize(current), right = normalize(incoming), merged = clone(left);
    const byId = ['accounts','loans','cards','goals','investments','recurring','bills','salaryPlan','insurance'];
    byId.forEach(function (key) {
      const items = new Map();
      (left[key] || []).forEach(function (item) { items.set(item.id, clone(item)); });
      (right[key] || []).forEach(function (item) { if (!items.has(item.id)) items.set(item.id, clone(item)); });
      merged[key] = Array.from(items.values());
    });
    const budgetKeys = new Set((left.budget || []).map(function (item) { return item.type + '\u0000' + item.name.trim().toLocaleLowerCase(); }));
    merged.budget = (left.budget || []).map(clone).concat((right.budget || []).filter(function (item) { const key = item.type + '\u0000' + item.name.trim().toLocaleLowerCase(); if (budgetKeys.has(key)) return false; budgetKeys.add(key); return true; }).map(clone));
    const transactionKeys = new Set();
    function transactionKey(item) { return JSON.stringify([item.date,item.type,item.amount,item.accountId,item.toId,item.category,item.note]); }
    merged.expenses = (left.expenses || []).map(function (item) { transactionKeys.add(transactionKey(item)); return clone(item); }).concat((right.expenses || []).filter(function (item) { const key = transactionKey(item); if (transactionKeys.has(key)) return false; transactionKeys.add(key); return true; }).map(clone));
    const snapshotMonths = new Set();
    merged.snapshots = (left.snapshots || []).map(function (item) { snapshotMonths.add(item.date.slice(0,7)); return clone(item); }).concat((right.snapshots || []).filter(function (item) { const month = item.date.slice(0,7); if (snapshotMonths.has(month)) return false; snapshotMonths.add(month); return true; }).map(clone));
    function currentWins(a, b) { const output = isPlainObject(b) ? clone(b) : {}; if (isPlainObject(a)) Object.keys(a).forEach(function (key) { output[key] = isPlainObject(a[key]) && isPlainObject(output[key]) ? currentWins(a[key], output[key]) : clone(a[key]); }); return output; }
    merged.monthBudgets = currentWins(left.monthBudgets, right.monthBudgets);
    merged.settings = currentWins(left.settings, right.settings);
    Object.keys(right).forEach(function (key) { if (!Array.isArray(right[key]) && key !== 'settings' && key !== 'monthBudgets' && key !== 'updatedAt' && key !== 'salary') merged[key] = clone(right[key]); });
    if (!(left.salary > 0)) merged.salary = right.salary;
    merged.updatedAt = (Date.parse(left.updatedAt) > Date.parse(right.updatedAt) ? left.updatedAt : right.updatedAt);
    return normalize(merged);
  }
  function backupEnvelope() { return { format: 'finance-tracker-backup', version: 1, profileId: activeProfileId, exportedAt: new Date().toISOString(), state: clone(state) }; }
  function bytesToBase64(buffer) { let binary = ''; new Uint8Array(buffer).forEach(function (byte) { binary += String.fromCharCode(byte); }); return btoa(binary); }
  function base64ToBytes(value) { const binary = atob(value); return Uint8Array.from(binary, function (character) { return character.charCodeAt(0); }); }
  function hasCrypto() { return !!(window.crypto && window.crypto.subtle && window.crypto.getRandomValues && window.TextEncoder && window.TextDecoder && window.btoa && window.atob); }
  async function deriveKey(password, salt, iterations) {
    const material = await window.crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return window.crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt','decrypt']);
  }
  function encryptedObject(value) { if (typeof value === 'string') { try { value = JSON.parse(value); } catch (_) { return null; } } return isPlainObject(value) && (value.format === 'finance-tracker-encrypted-v1' || value.format === 'finance-tracker-encrypted') ? value : null; }
  async function parseBackupText(input, password) {
    const parsed = typeof input === 'string' ? JSON.parse(input) : input;
    const encrypted = encryptedObject(parsed);
    if (!encrypted) return parsed;
    if (!password) { const error = new Error('A password is required for this encrypted backup.'); error.code = 'ENCRYPTED'; throw error; }
    const plainText = await decryptBackup(encrypted, password);
    return JSON.parse(plainText);
  }
  async function encryptBackup(value, password) {
    if (!hasCrypto()) throw new Error('Encryption is unavailable in this browser.');
    if (!password) throw new Error('Enter a password to encrypt the backup.');
    const iterations = 250000, salt = window.crypto.getRandomValues(new Uint8Array(16)), iv = window.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(String(password), salt, iterations), plain = typeof value === 'string' ? value : JSON.stringify(value);
    const cipher = await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(plain));
    return JSON.stringify({ format: 'finance-tracker-encrypted-v1', kdf: 'PBKDF2-SHA256', iterations: iterations, salt: bytesToBase64(salt), iv: bytesToBase64(iv), data: bytesToBase64(cipher) });
  }
  async function decryptBackup(value, password) {
    if (!hasCrypto()) throw new Error('Decryption is unavailable in this browser.');
    if (!password) { const error = new Error('A password is required for this encrypted backup.'); error.code = 'ENCRYPTED'; throw error; }
    const encrypted = encryptedObject(value); if (!encrypted) throw new Error('This is not an encrypted Finance Tracker backup.');
    try {
      const iterations = Math.max(100000, Math.min(1000000, Number(encrypted.iterations) || 250000));
      const key = await deriveKey(String(password), base64ToBytes(encrypted.salt), iterations);
      const cipher = encrypted.data || encrypted.ciphertext;
      const plain = await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(encrypted.iv) }, key, base64ToBytes(cipher));
      return new TextDecoder().decode(plain);
    } catch (_) { throw new Error('Wrong password, or the file is damaged.'); }
  }

  let startupPromise;
  persistRegistryFirstTime();
  const registeredProfiles = readProfiles();
  if (!registeredProfiles.some(function (profile) { return profile.id === 'default'; })) { activeProfileId = registeredProfiles[0].id; state = normalize({ loans: [], settings: {} }); }
  try { if (typeof BroadcastChannel === 'function') { channel = new BroadcastChannel('financeTracker.sync'); channel.onmessage = function (event) { syncFromOtherTab(event.data).catch(function () {}); }; } } catch (_) {}
  const storage = {
    get state() { return state; },
    get backend() { return backend; },
    get persistent() { return backend !== 'memory'; },
    get lastDropped() { return clone(lastDropped); },
    get profileId() { return activeProfileId; },
    get ready() { return startupPromise || Promise.resolve(state); },
    get SAMPLE() { return clone(sampleData); },
    getSampleData: function () { return clone(sampleData); },
    normalize: normalize,
    isoDate: isoDate,
    uid: uid,
    num: number,
    profiles: function () { return readProfiles().map(clone); },
    firstSeen: function (profileId) {
      const id = profileId || activeProfileId, key = 'financeTracker.firstSeen.' + id, stored = safeLocalGet(key);
      if (stored.value) return stored.value;
      const value = memoryMeta.get(key) || new Date().toISOString(); memoryMeta.set(key, value); safeLocalSet(key, value); return value;
    },
    lastBackup: function (profileId) { const key = 'financeTracker.lastBackup.' + (profileId || activeProfileId); return safeLocalGet(key).value || memoryMeta.get(key) || ''; },
    backupAgeDays: function (profileId) { const stamp = Date.parse(storage.lastBackup(profileId)); return Number.isFinite(stamp) ? Math.floor(Math.max(0, Date.now() - stamp) / 86400000) : null; },
    markBackup: function (profileId) { const key = 'financeTracker.lastBackup.' + (profileId || activeProfileId), value = new Date().toISOString(); memoryMeta.set(key, value); safeLocalSet(key, value); return value; },
    backupFileName: function (ext, kind) { let extension = text(ext, '.json'); if (extension && extension[0] !== '.') extension = '.' + extension; const cleanProfile = activeProfileId.replace(/[^a-zA-Z0-9_-]/g, '-'), cleanKind = text(kind, 'backup').replace(/[^a-zA-Z0-9_-]/g, '-'); return 'finance-tracker-' + cleanProfile + '-' + (cleanKind || 'backup') + '-' + new Date().toISOString().slice(0,10) + (extension || '.json'); },
    commit: function (mutator, options) {
      if (typeof mutator !== 'function') throw new TypeError('commit expects a mutator');
      const draft = clone(state), replacement = mutator(draft), candidate = replacement && isPlainObject(replacement) ? replacement : draft;
      try { if (FT.NetWorth && typeof FT.NetWorth.upsertSnapshot === 'function') FT.NetWorth.upsertSnapshot(candidate); } catch (_) {}
      try { if (FT.Recurring && typeof FT.Recurring.syncSips === 'function') FT.Recurring.syncSips(candidate); } catch (_) {}
      candidate.updatedAt = new Date().toISOString();
      const next = normalize(candidate);
      if (!(options && options.noUndo)) { pushHistory(undoStack, state); redoStack.length = 0; }
      else if (!(options && options.preserveRedo)) redoStack.length = 0;
      state = next; changeRevision++; saveData(); notify(); return state;
    },
    saveData: saveData,
    loadData: function () { return loadProfile(activeProfileId); },
    loadProfile: loadProfile,
    eraseEverything: async function () {
      savesBlocked = true; await waitForWrites();
      if (db) { try { db.close(); } catch (_) {} db = null; } dbPromise = null;
      const removals = [deleteDatabase(DB_NAME), deleteDatabase('financeTracker.autobackup')]; await Promise.allSettled(removals);
      try { for (let i = localStorage.length - 1; i >= 0; i--) { const key = localStorage.key(i); if (key && key.indexOf('financeTracker.') === 0) localStorage.removeItem(key); } } catch (_) {}
      memoryData.clear(); memoryMeta.clear(); deleteLocalAfterIdbWrite.clear(); corruptPending.clear(); profilesCache = [{ id: 'default', name: 'Personal' }];
      activeProfileId = 'default'; clearHistory(); state = normalize({ loans: [], settings: {} }); backend = 'memory'; changeRevision++; notify(); savesBlocked = false; return true;
    },
    switchProfile: async function (id) {
      if (!readProfiles().some(function (profile) { return profile.id === id; })) throw new Error('Profile not found.');
      await waitForWrites(); if (id === activeProfileId) return state;
      activeProfileId = id; clearHistory(); return loadProfile(id);
    },
    createProfile: function (name) {
      const cleanName = text(name).trim().slice(0,80); if (!cleanName) throw new Error('Enter a profile name.');
      const list = readProfiles(), id = uid('profile').replace(/[^a-zA-Z0-9_-]/g, '-');
      const profile = { id: id, name: cleanName }; storeProfiles(list.concat(profile)); storage.firstSeen(id); return clone(profile);
    },
    renameProfile: function (id, name) {
      if (name === undefined) { name = id; id = activeProfileId; }
      const cleanName = text(name).trim().slice(0,80); if (!cleanName) throw new Error('Enter a profile name.');
      const list = readProfiles(), profile = list.find(function (item) { return item.id === id; }); if (!profile) throw new Error('Profile not found.');
      profile.name = cleanName; storeProfiles(list); return clone(profile);
    },
    deleteProfile: async function (id) {
      id = id || activeProfileId; const list = readProfiles(); if (!list.some(function (item) { return item.id === id; })) return false;
      if (list.length <= 1) return false;
      await waitForWrites();
      const key = storageKey(id); memoryData.delete(key); memoryData.delete(key + '.corrupt');
      corruptPending.delete(key);
      try { await idbDelete(key); await idbDelete(key + '.corrupt'); } catch (_) {}
      safeLocalRemove(key); safeLocalRemove(key + '.corrupt'); safeLocalRemove('financeTracker.lastBackup.' + id); safeLocalRemove('financeTracker.firstSeen.' + id);
      memoryMeta.delete('financeTracker.lastBackup.' + id); memoryMeta.delete('financeTracker.firstSeen.' + id);
      const remaining = list.filter(function (item) { return item.id !== id; }); storeProfiles(remaining);
      if (id === activeProfileId) { activeProfileId = remaining[0].id; clearHistory(); await loadProfile(activeProfileId); }
      return true;
    },
    download: function (filename, contents, mimeType) {
      if (!document || !window.URL || !window.Blob) return false;
      const blob = contents instanceof Blob ? contents : new Blob([typeof contents === 'string' ? contents : JSON.stringify(contents, null, 2)], { type: mimeType || 'application/json' });
      const url = URL.createObjectURL(blob), anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.style.display = 'none'; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000); return true;
    },
    backupData: function () { return JSON.stringify(backupEnvelope(), null, 2); },
    restoreData: async function (input, password, options) { const value = typeof Blob !== 'undefined' && input instanceof Blob ? await storage.readFileText(input) : input; const parsed = await parseBackupText(value, password); return storage.applyBackup(parsed, options); },
    resetToSample: function () { clearHistory(); return storage.commit(function () { return clone(sampleData); }, { noUndo: true }); },
    clearAll: function () { clearHistory(); return storage.commit(function () { return { loans: [], settings: {} }; }, { noUndo: true }); },
    backupEncrypted: async function (password) { return encryptBackup(storage.backupData(), password); },
    encryptBackup: encryptBackup,
    decryptBackup: decryptBackup,
    isEncryptedBackup: function (value) { return !!encryptedObject(value); },
    parseBackupText: parseBackupText,
    readFileText: function (file) {
      if (!file) return Promise.reject(new Error('Choose a backup file.'));
      if (typeof file.text === 'function') return file.text();
      return new Promise(function (resolve, reject) { const reader = new FileReader(); reader.onload = function () { resolve(String(reader.result)); }; reader.onerror = function () { reject(reader.error || new Error('Could not read the file.')); }; reader.readAsText(file); });
    },
    applyBackup: async function (backup, options) {
      options = options || {}; const raw = isPlainObject(backup) && (backup.state || backup.data) ? backup.state || backup.data : backup, report = {};
      let normalized = normalize(raw, report); if (options.merge || options.mode === 'merge') normalized = mergeState(state, normalized);
      lastDropped = report;
      const dropped = Object.keys(report).filter(function (key) { return report[key] > 0; }).map(function (key) { return report[key] + ' ' + key; });
      if (dropped.length) toast('Imported, but skipped invalid records: ' + dropped.join(', '), 'error');
      storage.commit(function () { return normalized; }); await writeQueue; return state;
    },
    mergeState: mergeState,
    hasCrypto: hasCrypto,
    undo: function () { if (!undoStack.length) return false; pushHistory(redoStack, state); const previous = JSON.parse(undoStack.pop()); storage.commit(function () { return previous; }, { noUndo: true, preserveRedo: true }); return true; },
    redo: function () { if (!redoStack.length) return false; pushHistory(undoStack, state); const next = JSON.parse(redoStack.pop()); storage.commit(function () { return next; }, { noUndo: true, preserveRedo: true }); return true; },
    canUndo: function () { return undoStack.length > 0; },
    canRedo: function () { return redoStack.length > 0; },
    clearHistory: clearHistory,
    subscribe: function (listener) { if (typeof listener !== 'function') throw new TypeError('subscribe expects a function'); listeners.add(listener); return function () { listeners.delete(listener); }; },
    syncFromOtherTab: syncFromOtherTab,
    getTheme: function () { return theme; },
    setTheme: function (value) { theme = value === 'dark' ? 'dark' : 'light'; safeLocalSet('ft-theme', theme); return theme; }
  };
  FT.Storage = storage;
  function syncFromOtherTab(message) {
    if (!message || message.key !== storageKey(activeProfileId)) return Promise.resolve(false);
    return readCopies(message.key, true).then(function (copies) {
      if (copies.corruptNeedsBackup !== undefined) corruptPending.set(message.key, copies.corruptNeedsBackup);
      const winner = copies.winner;
      if (!winner || (Date.parse(winner.parsed.data.updatedAt) || 0) <= (Date.parse(state.updatedAt) || 0)) return false;
      state = normalize(winner.parsed.data, winner.parsed.report); lastDropped = winner.parsed.report; lastStamp = Math.max(lastStamp, Date.parse(state.updatedAt) || 0);
      try { if (FT.Recurring && typeof FT.Recurring.syncSips === 'function') FT.Recurring.syncSips(state); } catch (_) {}
      changeRevision++; clearHistory(); notify(); toast('Updated with changes made in another tab.', 'ok'); return true;
    });
  }
  window.addEventListener('pagehide', function () { if (channel) { try { channel.close(); } catch (_) {} channel = null; } });
  startupPromise = (async function () {
    requestPersistentStorage();
    try { await loadProfile(activeProfileId); } catch (_) { backend = 'memory'; toast('Storage could not be opened. Changes will stay in memory.', 'error'); }
    return state;
  }());
}());
