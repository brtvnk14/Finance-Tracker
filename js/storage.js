/*
 * storage.js — LocalStorage persistence, backup/restore, sample data.
 *
 * All modules are classic scripts sharing the global `FT` namespace so the
 * app works when index.html is opened directly from disk (file://), where
 * browsers block ES-module imports.
 */
(function() {
'use strict';
const FT = (window.FT = window.FT || {});

const DATA_KEY = 'financeTracker.data.v1';
const THEME_KEY = 'financeTracker.theme';

/* Embedded copy of data/sample-data.json (fetch() is blocked on file://). */
const SAMPLE = {
  version: 1,
  salary: 136043,
  accounts: [
    {
      id: 'acc-hdfc',
      name: 'HDFC Salary Account',
      bank: 'HDFC Bank',
      type: 'salary',
      last4: '1234',
      balance: 28000
    },
    {
      id: 'acc-sbi',
      name: 'SBI Savings',
      bank: 'State Bank of India',
      type: 'savings',
      last4: '5678',
      balance: 12000
    }
  ],
  settings: {},
  cards: [{
    id: 'card-hdfc',
    name: 'HDFC Regalia',
    bank: 'HDFC Bank',
    last4: '9012',
    limit: 150000,
    outstanding: 12000,
    billDay: 15,
    dueDay: 5,
    minDue: 0,
    payments: []
  }],
  goals: [{
    id: 'goal-trip',
    name: 'Vacation',
    icon: '✈️',
    target: 80000,
    saved: 20000,
    deadline: '2027-06-30',
    note: ''
  }],
  loans: [
    {
      id: 'loan-home',
      type: 'home',
      name: 'Home Loan',
      lender: 'HDFC Bank',
      original: 3000000,
      balance: 2555571,
      rate: 8.25,
      emi: 25375,
      tenure: 172,
      startDate: '2021-04-01',
      extraMonthly: 0,
      prepayments: []
    },
    {
      id: 'loan-personal',
      type: 'personal',
      name: 'Personal Loan',
      lender: 'ICICI Bank',
      original: 1000000,
      balance: 843329,
      rate: 9.99,
      emi: 22304,
      tenure: 46,
      startDate: '2023-01-01',
      extraMonthly: 0,
      prepayments: []
    },
    {
      id: 'loan-cc',
      type: 'credit-card',
      name: 'Credit Card Loan',
      lender: 'SBI Card',
      original: 400000,
      balance: 326233,
      rate: 10.8,
      emi: 9012,
      tenure: 44,
      startDate: '2024-06-01',
      extraMonthly: 0,
      prepayments: []
    }
  ],
  budget: [
    {
      id: 'b-household',
      name: 'Household Expenses',
      amount: 10000,
      type: 'expense'
    },
    {id: 'b-groceries', name: 'Groceries', amount: 8000, type: 'expense'},
    {id: 'b-utilities', name: 'Utilities', amount: 4000, type: 'expense'},
    {id: 'b-insurance', name: 'Insurance', amount: 1500, type: 'expense'}, {
      id: 'b-entertainment',
      name: 'Entertainment',
      amount: 2500,
      type: 'expense'
    },
    {id: 'b-travel', name: 'Travel', amount: 1500, type: 'expense'},
    {id: 'b-lic', name: 'LIC', amount: 8192, type: 'expense'}
  ],
  investments: [
    {
      id: 'i-mf1',
      type: 'mutual-fund',
      name: 'Nifty 50 Index Fund',
      invested: 48000,
      value: 52500,
      sip: 4000
    },
    {
      id: 'i-s1',
      type: 'stock',
      symbol: 'RELIANCE',
      name: 'Reliance Industries',
      quantity: 10,
      buyPrice: 2400,
      currentPrice: 2850
    },
    {
      id: 'i-s2',
      type: 'stock',
      symbol: 'TCS',
      name: 'Tata Consultancy Services',
      quantity: 5,
      buyPrice: 3300,
      currentPrice: 3900
    },
    {
      id: 'i-s3',
      type: 'stock',
      symbol: 'INFY',
      name: 'Infosys',
      quantity: 15,
      buyPrice: 1400,
      currentPrice: 1520
    },
    {
      id: 'i-fd',
      type: 'fd',
      name: 'Bank FD',
      invested: 100000,
      value: 100000,
      sip: 0
    },
    {
      id: 'i-ppf',
      type: 'ppf',
      name: 'PPF Account',
      invested: 140000,
      value: 150000,
      sip: 0
    },
    {
      id: 'i-epf',
      type: 'epf',
      name: 'EPF Balance',
      invested: 340000,
      value: 380000,
      sip: 0
    },
    {
      id: 'i-nps',
      type: 'nps',
      name: 'NPS Tier 1',
      invested: 55000,
      value: 60000,
      sip: 0
    },
    {
      id: 'i-gold',
      type: 'gold',
      name: 'Gold (Sovereign Bonds)',
      invested: 40000,
      value: 45000,
      sip: 0
    }
  ],
  snapshots: [
    {date: '2026-07-01', debt: 4030000, assets: 840000, netWorth: -3190000},
    {date: '2026-08-01', debt: 3965000, assets: 855000, netWorth: -3110000},
    {date: '2026-09-01', debt: 3900000, assets: 872000, netWorth: -3028000},
    {date: '2026-10-01', debt: 3835000, assets: 890000, netWorth: -2945000},
    {date: '2026-11-01', debt: 3780000, assets: 908000, netWorth: -2872000}
  ]
};

let state = null;
const listeners = [];

const clone = (o) => JSON.parse(JSON.stringify(o));
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const uid = (p = 'id') =>
    `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/**
 * 'YYYY-MM-DD' (first 10 chars) when `v` starts with a plausible calendar
 * date, otherwise ''.
 */
function isoDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v == null ? '' : v));
  if (!m) return '';
  const mo = Number(m[2]), day = Number(m[3]);
  return mo >= 1 && mo <= 12 && day >= 1 && day <= 31 ? m[0] : '';
}

/**
 * Validate and fill defaults. Throws Error when the data is unusable.
 * Pass an object as `report` to learn which records were skipped as invalid: {
 * 'expenses': 2, … }.
 */
function normalize(d, report) {
  if (!d || typeof d !== 'object' || Array.isArray(d))
    throw new Error('Data must be a JSON object.');
  if (d.loans !== undefined && !Array.isArray(d.loans))
    throw new Error('"loans" must be an array.');
  const drop = report || {};
  /** Filter a collection, counting the records that are discarded. */
  const keep = (label, list, pred) => {
    const arr = Array.isArray(list) ? list : [];
    const kept = arr.filter(pred);
    if (kept.length < arr.length)
      drop[label] = (drop[label] || 0) + (arr.length - kept.length);
    return kept;
  };
  const out = {
    version: 1,
    updatedAt: Math.max(
        0, num(d.updatedAt)),  // stamped by saveData(); lets us pick the newest
                               // copy when two stores disagree
    salary: Math.max(0, num(d.salary)),
    accounts:
        keep('accounts', d.accounts, (a) => a && a.name)
            .map((a) => ({
                   id: a.id || uid('acc'),
                   name: String(a.name),
                   bank: String(a.bank || ''),
                   type: ['savings', 'salary', 'current', 'other'].includes(
                             a.type) ?
                       a.type :
                       'savings',
                   last4: String(a.last4 || '').slice(0, 4),
                   balance: num(a.balance),
                   reconciledOn: isoDate(a.reconciledOn)
                 })),
    // Free-form app settings: kept (as a plain deep copy) instead of being
    // reset on every load/undo/restore.
    settings: d.settings && typeof d.settings === 'object' &&
            !Array.isArray(d.settings) ?
        clone(d.settings) :
        {},
    loans:
        keep('loans', d.loans, (l) => l && typeof l === 'object')
            .map((l) => ({
                   id: l.id || uid('loan'),
                   type: l.type || 'custom',
                   name: String(l.name || 'Loan'),
                   lender: String(l.lender || ''),
                   original: Math.max(0, num(l.original)),
                   balance: Math.max(0, num(l.balance)),
                   rate: Math.max(0, num(l.rate)),
                   emi: Math.max(0, num(l.emi)),
                   tenure: Math.max(0, Math.round(num(l.tenure))),
                   startDate: isoDate(l.startDate),
                   extraMonthly: Math.max(0, num(l.extraMonthly)),
                   prepayments:
                       keep(
                           'loan prepayments', l.prepayments,
                           (p) => p && isoDate(p.date) && num(p.amount) > 0)
                           .map((p) => ({
                                  date: isoDate(p.date),
                                  amount: num(p.amount)
                                })),
                   // EMI payments recorded with "Pay EMI" (used to undo them
                   // and show "paid" status)
                   payments:
                       keep(
                           'loan payments', l.payments,
                           (p) => p && isoDate(p.date) && num(p.amount) > 0)
                           .map((p) => ({
                                  id: p.id || uid('pay'),
                                  date: isoDate(p.date),
                                  amount: num(p.amount),
                                  interest: num(p.interest),
                                  principal: num(p.principal),
                                  accountId: String(p.accountId || ''),
                                  txId: String(p.txId || '')
                                })),
                   // EMI due day of month (0 = unknown), and floating-rate
                   // changes: scheduled (applied:false) or already applied
                   dueDay: Math.min(31, Math.max(0, Math.round(num(l.dueDay)))),
                   rateChanges:
                       keep(
                           'loan rate changes', l.rateChanges,
                           (c) => c && isoDate(c.from) && num(c.rate, -1) >= 0)
                           .map((c) => ({
                                  id: c.id || uid('rc'),
                                  from: isoDate(c.from),
                                  rate: num(c.rate),
                                  mode: c.mode === 'tenure' ? 'tenure' : 'emi',
                                  applied: !!c.applied
                                })),
                   rateHistory: keep(
                                    'loan rate history', l.rateHistory,
                                    (h) => h && isoDate(h.date))
                                    .map((h) => ({
                                           date: isoDate(h.date),
                                           rate: num(h.rate),
                                           emi: num(h.emi)
                                         }))
                 })),
    budget: keep('budget', d.budget, (b) => b && b.name)
                .map((b) => ({
                       id: b.id || uid('b'),
                       name: String(b.name),
                       amount: Math.max(0, num(b.amount)),
                       type: b.type === 'saving' ? 'saving' : 'expense',
                       icon: String(b.icon || ''),
                       rollover: !!b.rollover
                     })),
    expenses:
        keep('expenses', d.expenses, (x) => x && x.date && num(x.amount) > 0)
            .map((x) => ({
                   id: x.id || uid('x'),
                   type: ['income', 'transfer'].includes(x.type) ? x.type :
                                                                   'expense',
                   toId: String(x.toId || ''),
                   date: String(x.date).slice(0, 10),
                   category: String(x.category || 'Other'),
                   amount: num(x.amount),
                   accountId: String(x.accountId || ''),
                   note: String(x.note || ''),
                   // Links for system-generated entries: source 'emi' | 'sip',
                   // refId = loan / investment id
                   source: ['emi', 'sip'].includes(x.source) ? x.source : '',
                   refId: String(x.refId || ''),
                   paymentId: String(x.paymentId || ''),
                   recurId: String(x.recurId || ''),
                   tags:
                       (Array.isArray(x.tags) ? x.tags :
                                                String(x.tags || '').split(','))
                           .map((t) => String(t).trim().replace(/^#/, ''))
                           .filter(Boolean),
                   receipt: String(x.receipt || ''),
                   splitId: String(x.splitId || '')
                 })),
    recurring:
        keep(
            'recurring', d.recurring,
            (r) => r && (num(r.amount) > 0 || r.type === 'cardpay'))
            .map((r) => ({
                   id: r.id || uid('rec'),
                   type: [
                     'income', 'expense', 'sip', 'emi', 'transfer', 'cardpay'
                   ].includes(r.type) ?
                       r.type :
                       'expense',
                   name: String(r.name || ''),
                   category: String(r.category || ''),
                   amount: num(r.amount),
                   accountId: String(r.accountId || ''),
                   refId: String(r.refId || ''),
                   day: Math.min(31, Math.max(1, Math.round(num(r.day, 1)))),
                   startDate: String(r.startDate || '').slice(0, 10),
                   active: r.active !== false,
                   lastMonth: String(r.lastMonth || ''),
                   // frequency, optional end (date or number of postings), and
                   // progress
                   freq: ['weekly', 'monthly', 'yearly'].includes(r.freq) ?
                       r.freq :
                       'monthly',
                   toId: String(r.toId || ''),
                   endDate: String(r.endDate || '').slice(0, 10),
                   maxCount: Math.max(0, Math.round(num(r.maxCount))),
                   count: Math.max(0, Math.round(num(r.count))),
                   lastDate: String(r.lastDate || '').slice(0, 10) ||
                       (r.lastMonth ? String(r.lastMonth).slice(0, 7) + '-31' :
                                      '')
                 })),
    // Credit cards: outstanding = amount currently owed; billDay/dueDay = day
    // of month
    cards:
        keep('cards', d.cards, (c) => c && c.name)
            .map((c) => ({
                   id: c.id || uid('card'),
                   name: String(c.name),
                   bank: String(c.bank || ''),
                   last4: String(c.last4 || '').slice(0, 4),
                   limit: Math.max(0, num(c.limit)),
                   outstanding: num(c.outstanding),
                   billDay:
                       Math.min(31, Math.max(1, Math.round(num(c.billDay, 1)))),
                   dueDay:
                       Math.min(31, Math.max(1, Math.round(num(c.dueDay, 1)))),
                   minDue: Math.max(
                       0,
                       num(c.minDue)),  // 0 = use 5% of the outstanding amount
                   payments:
                       keep(
                           'card payments', c.payments,
                           (p) => p && isoDate(p.date) && num(p.amount) > 0)
                           .map((p) => ({
                                  date: isoDate(p.date),
                                  amount: num(p.amount)
                                }))
                 })),
    goals: keep('goals', d.goals, (g) => g && g.name)
               .map((g) => ({
                      id: g.id || uid('goal'),
                      name: String(g.name),
                      icon: String(g.icon || '🎯'),
                      target: Math.max(0, num(g.target)),
                      saved: Math.max(0, num(g.saved)),
                      deadline: String(g.deadline || '').slice(0, 10),
                      note: String(g.note || '')
                    })),
    // Target allocation by investment type, in % (should total 100)
    targetAlloc: Object.fromEntries(
        Object
            .entries(
                d.targetAlloc && typeof d.targetAlloc === 'object' ?
                    d.targetAlloc :
                    {})
            .filter(([, v]) => num(v) > 0)
            .map(([k, v]) => [k, num(v)])),
    // Bills that are not transactions yet (insurance premiums, subscriptions,
    // taxes…)
    bills: keep('bills', d.bills, (b) => b && b.name && b.nextDue)
               .map((b) => ({
                      id: b.id || uid('bill'),
                      name: String(b.name),
                      category: String(b.category || 'Insurance'),
                      amount: Math.max(0, num(b.amount)),
                      freq: [
                        'once', 'monthly', 'quarterly', 'halfyearly', 'yearly'
                      ].includes(b.freq) ?
                          b.freq :
                          'yearly',
                      nextDue: String(b.nextDue).slice(0, 10),
                      accountId: String(b.accountId || ''),
                      note: String(b.note || ''),
                      active: b.active !== false
                    })),
    // Budget overrides for specific months: { 'YYYY-MM': { 'Category name':
    // amount } }
    monthBudgets: Object.fromEntries(
        Object
            .entries(
                d.monthBudgets && typeof d.monthBudgets === 'object' ?
                    d.monthBudgets :
                    {})
            .filter(([k]) => /^\d{4}-\d{2}$/.test(k))
            .map(
                ([k, v]) =>
                    [k,
                     Object.fromEntries(
                         Object.entries(v || {})
                             .filter(
                                 ([, x]) => Number.isFinite(Number(x)) &&
                                     Number(x) >= 0)
                             .map(([n, x]) => [n, Number(x)]))])),
    // Retirement planner assumptions (expenses 0 = use my budget's monthly
    // expenses; sip 0 = use my current SIPs)
    retirement: (() => {
      const r =
          d.retirement && typeof d.retirement === 'object' ? d.retirement : {};
      const c = (v, d0, lo, hi) => Math.min(hi, Math.max(lo, num(v, d0)));
      return {
        age: Math.round(c(r.age, 30, 18, 80)),
        retireAge: Math.round(c(r.retireAge, 60, 30, 80)),
        lifeExpectancy: Math.round(c(r.lifeExpectancy, 85, 50, 110)),
        expenses: c(r.expenses, 0, 0, 1e8),
        inflation: c(r.inflation, 6, 0, 20),
        preReturn: c(r.preReturn, 11, 0, 30),
        postReturn: c(r.postReturn, 7, 0, 20),
        useInvestments: r.useInvestments !== false,
        corpus: c(r.corpus, 0, 0, 1e12),
        sip: c(r.sip, 0, 0, 1e8),
        step: c(r.step, 5, 0, 30)
      };
    })(),
    // Planned/applied salary changes
    salaryPlan: keep(
                    'salary plan', d.salaryPlan,
                    (s) => s && s.from && num(s.salary) >= 0)
                    .map((s) => ({
                           id: s.id || uid('hike'),
                           from: String(s.from).slice(0, 7),
                           salary: num(s.salary),
                           applied: !!s.applied
                         })),
    // Holdings keep any extra fields they carry (symbol, since…), but ids, text
    // and numbers are cleaned.
    investments: keep(
                     'investments', d.investments,
                     (i) => i && typeof i === 'object' && i.type)
                     .map((i) => {
                       const o = Object.assign({}, i, {
                         id: i.id || uid('i'),
                         type: String(i.type),
                         name: String(i.name || '')
                       });
                       ['quantity', 'buyPrice', 'currentPrice', 'invested',
                        'value', 'sip', 'units']
                           .forEach((k) => {
                             if (o[k] !== undefined)
                               o[k] = Math.max(0, num(o[k]));
                           });
                       if (o.since !== undefined) o.since = isoDate(o.since);
                       if (o.schemeCode !== undefined)
                         o.schemeCode =
                             String(o.schemeCode)
                                 .replace(
                                     /\D/g,
                                     '');  // mutual fund scheme code (live NAV)
                       if (o.navDate !== undefined)
                         o.navDate = isoDate(o.navDate);
                       return o;
                     }),
    // Insurance policies (cover, premium, renewal, nominee). Premiums also show
    // up in Bills & Due Dates.
    insurance:
        keep(
            'insurance', d.insurance,
            (p) => p && typeof p === 'object' && p.name)
            .map((p) => ({
                   id: p.id || uid('ins'),
                   type: [
                     'life', 'term', 'health', 'motor', 'home', 'travel',
                     'other'
                   ].includes(p.type) ?
                       p.type :
                       'other',
                   name: String(p.name),
                   insurer: String(p.insurer || ''),
                   policyNo: String(p.policyNo || ''),
                   holder: String(p.holder || ''),
                   forWhom: p.forWhom === 'parents' ?
                       'parents' :
                       'self',  // for 80D: self & family, or parents
                   cover: Math.max(0, num(p.cover)),
                   premium: Math.max(0, num(p.premium)),
                   freq: [
                     'once', 'monthly', 'quarterly', 'halfyearly', 'yearly'
                   ].includes(p.freq) ?
                       p.freq :
                       'yearly',
                   nextDue: isoDate(p.nextDue),
                   startDate: isoDate(p.startDate),
                   endDate: isoDate(p.endDate),
                   nominee: String(p.nominee || ''),
                   nomineeRelation: String(p.nomineeRelation || ''),
                   taxSection: ['80C', '80D'].includes(p.taxSection) ?
                       p.taxSection :
                       '',
                   docLocation: String(p.docLocation || ''),
                   note: String(p.note || ''),
                   active: p.active !== false
                 })),
    // Emergency fund target (months of essential outgo) and whether FDs count
    // toward it
    emergency: (() => {
      const e =
          d.emergency && typeof d.emergency === 'object' ? d.emergency : {};
      return {
        months: Math.min(36, Math.max(1, Math.round(num(e.months, 6)))),
        includeFd: !!e.includeFd
      };
    })(),
    // Tax planning inputs (0 = use what the app calculates / not applicable)
    tax: (() => {
      const t = d.tax && typeof d.tax === 'object' ? d.tax : {};
      const n0 = (v) => Math.max(0, num(v));
      return {
        grossAnnual: n0(t.grossAnnual),
        selfSenior: !!t.selfSenior,
        parentsSenior: !!t.parentsSenior,
        c80: n0(t.c80),
        nps1b: n0(t.nps1b),
        employerNps: n0(t.employerNps),
        hra: n0(t.hra),
        homeInterest: n0(t.homeInterest),
        other: n0(t.other)
      };
    })(),
    snapshots: keep('snapshots', d.snapshots, (s) => s && isoDate(s.date))
                   .map((s) => ({
                          date: isoDate(s.date),
                          debt: num(s.debt),
                          assets: num(s.assets),
                          netWorth: num(s.netWorth)
                        }))
  };
  // Migrate the old single "savingsAccount" balance into an account.
  if (!out.accounts.length && num(d.savingsAccount) > 0) {
    out.accounts.push({
      id: uid('acc'),
      name: 'Savings Account',
      bank: '',
      type: 'savings',
      last4: '',
      balance: num(d.savingsAccount)
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Profiles + IndexedDB persistence (falls back to LocalStorage, then memory) */
/* ------------------------------------------------------------------ */

const DB_NAME = 'financeTracker';
const STORE = 'kv';
const PROFILES_KEY = 'financeTracker.profiles';
let db = null;           // open IDBDatabase, or null
let backend = 'memory';  // 'IndexedDB' | 'localStorage' | 'memory'
let persistent = null;   // result of navigator.storage.persist()
let writeChain =
    Promise.resolve();  // serialises writes so the newest state always wins
let migrateFromLocal =
    false;  // old LocalStorage copy to delete after the first IDB write
let savesBlocked = false;  // set while everything is being erased, so no queued
                           // write can resurrect data

// Profile registry: small, kept in LocalStorage so it is available
// synchronously. The "default" profile keeps the original data key, so existing
// data needs no migration.
function readRegistry() {
  try {
    const r = JSON.parse(localStorage.getItem(PROFILES_KEY) || 'null');
    if (r && Array.isArray(r.list) && r.list.length) {
      if (!r.list.some((x) => x.id === r.active)) r.active = r.list[0].id;
      return r;
    }
  } catch (e) { /* fall through */
  }
  return {active: 'default', list: [{id: 'default', name: 'Personal'}]};
}
function writeRegistry() {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(registry));
  } catch (e) { /* ignore */
  }
}
let registry = readRegistry();
const keyFor = (id) => (id === 'default' ? DATA_KEY : `${DATA_KEY}.p.${id}`);
const currentKey = () => keyFor(registry.active);

function openDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB)
      return reject(new Error('IndexedDB is not supported.'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
        reject(req.error || new Error('Could not open IndexedDB.'));
    req.onblocked = () =>
        reject(new Error('IndexedDB is blocked by another tab.'));
  });
}
const idbGet = (key) => new Promise((resolve, reject) => {
  const r = db.transaction(STORE).objectStore(STORE).get(key);
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
const idbSet = (key, val) => new Promise((resolve, reject) => {
  const tx = db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).put(val, key);
  tx.oncomplete = () => resolve();
  tx.onerror = tx.onabort = () =>
      reject(tx.error || new Error('IndexedDB write failed.'));
});
const idbDelete = (key) => new Promise((resolve, reject) => {
  const tx = db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).delete(key);
  tx.oncomplete = () => resolve();
  tx.onerror = tx.onabort = () => reject(tx.error);
});

/**
 * Reject if `promise` does not settle in `ms` — some browsers never answer
 * IndexedDB requests (e.g. blocked storage).
 */
function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
        (v) => {
          clearTimeout(t);
          resolve(v);
        },
        (e) => {
          clearTimeout(t);
          reject(e);
        });
  });
}

function writeLocal(key, json, stamp) {
  try {
    localStorage.setItem(key, json);
    backend = 'localStorage';
    announce(key, stamp);
    return true;
  } catch (e) {
    backend = 'memory';
    if (FT.ui)
      FT.ui.toast(
          'Browser storage unavailable — changes will not persist: ' +
              e.message,
          'error');
    return false;
  }
}

/**
 * Persist state. IndexedDB writes are asynchronous; returns true when
 * queued/saved.
 */
function saveData() {
  if (savesBlocked)
    return false;  // eraseEverything() is wiping the browser data — don't bring
                   // it back
  const key = currentKey();  // captured now, so a later profile switch can't
                             // redirect this write
  // Strictly increasing stamp: lets loadProfile() and other tabs pick the
  // newest copy.
  state.updatedAt = Math.max(Date.now(), state.updatedAt + 1);
  const stamp = state.updatedAt;
  const json = JSON.stringify(
      state);  // snapshot now, so later edits can't race the write
  if (!db) return writeLocal(key, json, stamp);
  writeChain =
      writeChain
          .then(() => {
            if (savesBlocked) return;
            return withTimeout(idbSet(key, json), 8000, 'IndexedDB write')
                .then(() => {
                  if (migrateFromLocal) {
                    try {
                      localStorage.removeItem(key);
                    } catch (e) { /* ignore */
                    }
                    migrateFromLocal = false;
                  }
                  announce(key, stamp);
                });
          })
          .catch((e) => {
            if (savesBlocked) return;
            // The newer data goes to LocalStorage; loadProfile() compares
            // `updatedAt`, so the older IndexedDB copy can't win later.
            console.error(
                'IndexedDB save failed, falling back to LocalStorage', e);
            db = null;
            migrateFromLocal = false;
            writeLocal(key, json, stamp);
          });
  return true;
}

/* ---- cross-tab sync: when another tab saves, pick up its data instead of
 * overwriting it later ---- */

const channel = typeof BroadcastChannel === 'function' ?
    new BroadcastChannel('financeTracker.sync') :
    null;
const announce = (key, updatedAt) => {
  try {
    if (channel) channel.postMessage({key, updatedAt});
  } catch (e) { /* ignore */
  }
};

async function syncFromOtherTab(msg) {
  if (!state || savesBlocked || !msg || msg.key !== currentKey() ||
      !(msg.updatedAt > state.updatedAt))
    return false;
  let best = null;
  const consider = (raw) => {
    if (raw == null) return;
    try {
      const s = normalize(typeof raw === 'string' ? JSON.parse(raw) : raw);
      if (!best || s.updatedAt > best.updatedAt) best = s;
    } catch (e) { /* ignore */
    }
  };
  if (db) {
    try {
      consider(await withTimeout(idbGet(msg.key), 4000, 'IndexedDB read'));
    } catch (e) { /* ignore */
    }
  }
  try {
    consider(localStorage.getItem(msg.key));
  } catch (e) { /* ignore */
  }
  // Re-check after the await: the profile may have switched, or we may have
  // saved something newer meanwhile.
  if (!best || msg.key !== currentKey() || !(best.updatedAt > state.updatedAt))
    return false;
  state = best;
  clearHistory();  // undo history belongs to the old state
  notify();
  if (FT.ui) FT.ui.toast('Updated with changes made in another tab.');
  return true;
}
if (channel)
  channel.onmessage = (e) => {
    syncFromOtherTab(e.data).catch((err) => console.warn('Sync failed', err));
  };

const seenKey = () => `financeTracker.firstSeen.${registry.active}`;
const backupKey = () => `financeTracker.lastBackup.${registry.active}`;
function markFirstSeen() {
  try {
    if (!localStorage.getItem(seenKey()))
      localStorage.setItem(seenKey(), new Date().toISOString());
  } catch (e) { /* ignore */
  }
}

/**
 * Load the ACTIVE profile's state. Order: IndexedDB → old LocalStorage copy
 * (migrated) → fresh. "Fresh" is the sample data for the default profile and an
 * empty profile otherwise. An unreadable stored value is kept under
 * "<key>.corrupt" instead of being overwritten.
 */
async function loadProfile() {
  const key = currentKey();
  const isDefault = registry.active === 'default';
  let idbRaw = null, lsRaw = null;
  if (db) {
    try {
      idbRaw = await withTimeout(idbGet(key), 4000, 'IndexedDB read');
    } catch (e) {
      console.warn('IndexedDB read failed', e);
      db = null;
      backend = 'localStorage';
    }
  }
  try {
    lsRaw = localStorage.getItem(key);
  } catch (e) { /* storage blocked */
  }
  migrateFromLocal =
      lsRaw != null && !!db;  // a LocalStorage copy exists: remove it once the
                              // IndexedDB write succeeds

  // Parse every copy we have. When IndexedDB and LocalStorage both hold data
  // (e.g. a write fell back to LocalStorage), the copy with the newest
  // `updatedAt` wins; a tie goes to IndexedDB.
  const candidates = [];
  let unreadable = null;
  [['idb', idbRaw], ['ls', lsRaw]].forEach(([src, raw]) => {
    if (raw == null) return;
    try {
      candidates.push({
        src,
        st: normalize(typeof raw === 'string' ? JSON.parse(raw) : raw)
      });
    } catch (e) {
      console.error(`Stored data (${src}) unreadable.`, e);
      if (!unreadable) unreadable = raw;
    }
  });
  candidates.sort(
      (a, b) => b.st.updatedAt -
          a.st.updatedAt);  // stable: IndexedDB stays first on a tie

  const fresh = () => normalize(isDefault ? clone(SAMPLE) : {});
  if (candidates.length) {
    state = candidates[0].st;
  } else if (unreadable != null) {
    // Keep the unreadable value BEFORE saveData() overwrites its key — in
    // IndexedDB when available, else in LocalStorage.
    console.error('Stored data unreadable; starting fresh.');
    const text = typeof unreadable === 'string' ? unreadable :
                                                  JSON.stringify(unreadable);
    let kept = false;
    if (db) {
      try {
        await idbSet(key + '.corrupt', text);
        kept = true;
      } catch (e2) { /* fall through to LocalStorage */
      }
    }
    if (!kept) {
      try {
        localStorage.setItem(key + '.corrupt', text);
        kept = true;
      } catch (e3) { /* quota or blocked */
      }
    }
    if (FT.ui)
      FT.ui.toast(
          'Saved data was unreadable — started fresh' +
              (kept ? ' (a copy was kept in the browser).' : '.'),
          'error');
    state = fresh();
    migrateFromLocal = false;
  } else {
    state = fresh();
  }
  saveData();  // also migrates an old LocalStorage copy into IndexedDB
  markFirstSeen();
  return state;
}

/** Open storage and load the active profile (async). */
async function loadData() {
  try {
    db = await withTimeout(openDB(), 4000, 'IndexedDB open');
    backend = 'IndexedDB';
  } catch (e) {
    console.warn('IndexedDB unavailable, using LocalStorage:', e.message);
    db = null;
    backend = 'localStorage';
  }
  await loadProfile();
  // Ask the browser not to evict our data. Not awaited: some browsers never
  // answer, and startup must not wait.
  if (db && navigator.storage && navigator.storage.persist) {
    try {
      navigator.storage.persist().then((v) => {
        persistent = v;
      }, () => {});
    } catch (e) { /* ignore */
    }
  }
  return state;
}

/* ---- profiles ---- */

const profiles = () => ({
  active: registry.active,
  list: registry.list.map((x) => Object.assign({}, x))
});

async function switchProfile(id) {
  if (id === registry.active || !registry.list.some((x) => x.id === id)) return;
  await writeChain;  // let pending writes of the old profile finish
  registry.active = id;
  writeRegistry();
  await loadProfile();
  clearHistory();
  notify();
}
async function createProfile(name) {
  const id = uid('p');
  await writeChain;
  registry.list.push({id, name: String(name).trim() || 'Profile'});
  registry.active = id;
  writeRegistry();
  await loadProfile();
  clearHistory();
  notify();
  return id;
}
function renameProfile(id, name) {
  const p = registry.list.find((x) => x.id === id);
  if (p && String(name).trim()) {
    p.name = String(name).trim();
    writeRegistry();
    notify();
  }
}
async function deleteProfile(id) {
  if (registry.list.length <= 1)
    throw new Error('You need at least one profile.');
  await writeChain;
  const key = keyFor(id);
  if (db) {
    try {
      await idbDelete(key);
      await idbDelete(key + '.corrupt');
    } catch (e) { /* ignore */
    }
  }
  try {
    localStorage.removeItem(key);
    localStorage.removeItem(key + '.corrupt');
    localStorage.removeItem(`financeTracker.lastBackup.${id}`);
    localStorage.removeItem(`financeTracker.firstSeen.${id}`);
  } catch (e) { /* ignore */
  }
  registry.list = registry.list.filter((x) => x.id !== id);
  if (registry.active === id) {
    registry.active = registry.list[0].id;
    writeRegistry();
    await loadProfile();
  } else
    writeRegistry();
  clearHistory();
  notify();
}

/**
 * Wipe EVERYTHING this app stored in the browser (all profiles, settings,
 * lock).
 */
async function eraseEverything() {
  // Block new saves, then let the queued ones drain (they become no-ops) —
  // otherwise a pending write could hit the closed database, fall back to
  // LocalStorage and re-create the data we are about to delete. Saves stay
  // blocked afterwards: the caller is expected to reload the page.
  savesBlocked = true;
  try {
    await writeChain;
  } catch (e) { /* ignore */
  }
  try {
    if (db) {
      db.close();
      db = null;
    }
    await new Promise((resolve) => {
      const r = indexedDB.deleteDatabase(DB_NAME);
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
  } catch (e) { /* ignore */
  }
  try {
    await new Promise((resolve) => {
      const r = indexedDB.deleteDatabase('financeTracker.autobackup');
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
  } catch (e) { /* ignore */
  }
  try {
    Object.keys(localStorage)
        .filter((k) => k.startsWith('financeTracker.'))
        .forEach((k) => localStorage.removeItem(k));
  } catch (e) { /* ignore */
  }
}

/* ---- backup reminder ---- */

function lastBackup() {
  try {
    const v = localStorage.getItem(backupKey());
    return v ? new Date(v) : null;
  } catch (e) {
    return null;
  }
}
/** Days since the last backup — or since first use when you never backed up. */
function backupAgeDays(now = new Date()) {
  let base = lastBackup();
  if (!base) {
    try {
      const v = localStorage.getItem(seenKey());
      base = v ? new Date(v) : null;
    } catch (e) { /* ignore */
    }
  }
  return base ? Math.floor((now - base) / 86400000) : 0;
}

/* ------------------------------------------------------------------ */
/* Undo / redo                                                          */
/* ------------------------------------------------------------------ */

const undoStack = [], redoStack = [];
let undoBytes = 0;
const MAX_UNDO = 30, MAX_UNDO_BYTES = 30e6;

/** Remember the current state so the next change can be undone. */
function pushUndo() {
  const json = JSON.stringify(state);
  undoStack.push(json);
  undoBytes += json.length;
  redoStack.length = 0;
  while (undoStack.length > MAX_UNDO || undoBytes > MAX_UNDO_BYTES)
    undoBytes -= undoStack.shift().length;
}
function clearHistory() {
  undoStack.length = 0;
  redoStack.length = 0;
  undoBytes = 0;
}
const canUndo = () => undoStack.length > 0;
const canRedo = () => redoStack.length > 0;

function swapTo(json, pushTo) {
  pushTo.push(JSON.stringify(state));
  state = normalize(JSON.parse(json));
  saveData();
  notify();
}
/** Undo the last change. Returns false when there is nothing to undo. */
function undo() {
  if (!undoStack.length) return false;
  const json = undoStack.pop();
  undoBytes -= json.length;
  swapTo(json, redoStack);
  return true;
}
function redo() {
  if (!redoStack.length) return false;
  const json = redoStack.pop();
  swapTo(json, undoStack);
  undoBytes += undoStack[undoStack.length - 1].length;
  return true;
}

/* ------------------------------------------------------------------ */
/* Backup: plain JSON, encrypted (AES-GCM), restore (replace or merge)  */
/* ------------------------------------------------------------------ */

const ENC_FORMAT = 'finance-tracker-encrypted-v1';
const PBKDF2_ITERATIONS = 250000;

function download(filename, text, mime = 'application/json') {
  const blob = new Blob([text], {type: mime + ';charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function markBackup() {
  try {
    localStorage.setItem(backupKey(), new Date().toISOString());
    localStorage.removeItem('financeTracker.backupSnooze');
  } catch (e) { /* ignore */
  }
}
function backupFileName(ext, kind = 'backup') {
  const stamp = new Date().toISOString().slice(0, 10);
  const who =
      (registry.list.find((x) => x.id === registry.active) || {}).name ||
      'profile';
  return `finance-tracker-${who.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${
      kind}-${stamp}${ext}`;
}

/** Download a full plain-JSON backup. */
function backupData() {
  download(backupFileName('.json'), JSON.stringify(state, null, 2));
  markBackup();
}

const hasCrypto = () => !!(window.crypto && window.crypto.subtle);
function toB64(buf) {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000)
    s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(str) {
  const s = atob(str), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(password), 'PBKDF2', false,
      ['deriveKey']);
  return crypto.subtle.deriveKey(
      {name: 'PBKDF2', salt, iterations, hash: 'SHA-256'}, base,
      {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}

/** Encrypt `obj` (default: the current state) with a password → JSON text. */
async function encryptBackup(
    password, obj = state, iterations = PBKDF2_ITERATIONS) {
  if (!hasCrypto())
    throw new Error(
        'Encrypted backups need a secure page (https:// or http://localhost), not a plain file.');
  if (!password) throw new Error('Enter a password.');
  const salt = crypto.getRandomValues(new Uint8Array(16)),
        iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, iterations);
  const ct = await crypto.subtle.encrypt(
      {name: 'AES-GCM', iv}, key,
      new TextEncoder().encode(JSON.stringify(obj)));
  return JSON.stringify({
    format: ENC_FORMAT,
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: toB64(salt),
    iv: toB64(iv),
    data: toB64(ct)
  });
}
const isEncryptedBackup = (obj) => !!obj && obj.format === ENC_FORMAT;

async function decryptBackup(obj, password) {
  if (!hasCrypto())
    throw new Error(
        'Opening encrypted backups needs a secure page (https:// or http://localhost).');
  try {
    const key = await deriveKey(
        password, fromB64(obj.salt),
        Number(obj.iterations) || PBKDF2_ITERATIONS);
    const pt = await crypto.subtle.decrypt(
        {name: 'AES-GCM', iv: fromB64(obj.iv)}, key, fromB64(obj.data));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch (e) {
    throw new Error('Wrong password, or the file is damaged.');
  }
}

/** Download an encrypted backup of the active profile. */
async function backupEncrypted(password) {
  const text = await encryptBackup(password);
  download(backupFileName('.encrypted.json'), text);
  markBackup();
}

/**
 * Parse backup text (plain or encrypted). Throws an error with code
 * 'ENCRYPTED' when a password is needed.
 */
async function parseBackupText(text, password) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    throw new Error('This is not a valid backup file.');
  }
  if (isEncryptedBackup(obj)) {
    if (!password) {
      const err = new Error('This backup is encrypted — enter its password.');
      err.code = 'ENCRYPTED';
      throw err;
    }
    obj = await decryptBackup(obj, password);
  }
  return obj;
}

function readFileText(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No file selected.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(file);
  });
}

/**
 * Merge `incoming` (normalized) into `current`: items that are not already
 * there are added; on a clash the current item wins. Returns counts of what was
 * added.
 */
function mergeState(current, incoming) {
  const added = {};
  const byId = (key, extraSkip) => {
    const have = new Set(current[key].map((x) => x.id));
    added[key] = 0;
    incoming[key].forEach((x) => {
      if (have.has(x.id) || (extraSkip && extraSkip(x))) return;
      current[key].push(x);
      have.add(x.id);
      added[key]++;
    });
  };
  byId('accounts');
  byId('loans');
  byId('cards');
  byId('goals');
  byId('investments');
  byId('recurring');
  byId('bills');
  byId('salaryPlan');
  byId('insurance');
  const names =
      new Set(current.budget.map((b) => `${b.type}|${b.name.toLowerCase()}`));
  byId('budget', (b) => names.has(`${b.type}|${b.name.toLowerCase()}`));
  const sig = (x) => `${x.date}|${x.type}|${x.amount.toFixed(2)}|${
      x.accountId}|${x.toId}|${x.category}|${x.note}`;
  const seen = new Set(current.expenses.map(sig));
  byId('expenses', (x) => seen.has(sig(x)));
  const months = new Set(current.snapshots.map((x) => x.date.slice(0, 7)));
  added.snapshots = 0;
  incoming.snapshots.forEach((x) => {
    if (!months.has(x.date.slice(0, 7))) {
      current.snapshots.push(x);
      months.add(x.date.slice(0, 7));
      added.snapshots++;
    }
  });
  current.snapshots.sort((a, b) => a.date.localeCompare(b.date));
  Object.entries(incoming.monthBudgets || {}).forEach(([m, cats]) => {
    current.monthBudgets[m] =
        Object.assign({}, cats, current.monthBudgets[m] || {});
  });
  if (!(current.salary > 0)) current.salary = incoming.salary;
  current.settings = Object.assign(
      {}, incoming.settings, current.settings);  // current values win
  return added;
}

let lastDropped = {};  // records skipped as invalid by the most recent
                       // applyBackup(), e.g. { expenses: 2 }

/**
 * Apply a parsed backup object. mode: 'replace' (default) or 'merge'. The
 * previous state can be undone.
 */
function applyBackup(obj, mode = 'replace') {
  const dropped = {};
  const incoming = normalize(obj, dropped);
  lastDropped = dropped;
  const skipped = Object.entries(dropped).map(([k, n]) => `${n} ${k}`);
  if (skipped.length && FT.ui)
    FT.ui.toast(
        `Imported, but skipped invalid records: ${skipped.join(', ')}.`,
        'error');
  pushUndo();
  let added = null;
  if (mode === 'merge')
    added = mergeState(state, incoming);
  else
    state = incoming;
  saveData();
  notify();
  return added;
}

/** Restore from a File (plain or encrypted JSON backup). */
async function restoreData(file, {mode = 'replace', password} = {}) {
  const obj = await parseBackupText(await readFileText(file), password);
  try {
    return applyBackup(obj, mode);
  } catch (e) {
    throw new Error('Invalid backup file: ' + e.message);
  }
}

/** Replace everything with the bundled sample data. */
function resetToSample() {
  pushUndo();
  state = normalize(clone(SAMPLE));
  if (FT.NetWorth) FT.NetWorth.upsertSnapshot(state);
  saveData();
  notify();
}

/** Remove all data (empty finance profile). */
function clearAll() {
  pushUndo();
  state = normalize({});
  saveData();
  notify();
}

/**
 * Apply a mutation, snapshot, auto-save, and notify subscribers.
 * Pass { noUndo: true } for automatic changes (recurring postings) that
 * shouldn't be undoable.
 */
function commit(mutator, opts = {}) {
  if (!opts.noUndo) pushUndo();
  mutator(state);
  if (FT.Recurring && FT.Recurring.syncSips) FT.Recurring.syncSips(state);   // holdings follow their recurring SIP rules
  if (FT.NetWorth) FT.NetWorth.upsertSnapshot(state);
  saveData();
  notify();
}

function notify() {
  listeners.forEach((fn) => {
    try {
      fn(state);
    } catch (e) {
      console.error(e);
    }
  });
}
function subscribe(fn) {
  listeners.push(fn);
}

function getTheme() {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch (e) {
    return null;
  }
}
function setTheme(t) {
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch (e) { /* ignore */
  }
}

FT.Storage = {
  get state() {
    return state;
  },
  get backend() {
    return backend;
  },
  get persistent() {
    return persistent;
  },
  get lastDropped() {
    return lastDropped;
  },
  markBackup,
  backupFileName,
  syncFromOtherTab,
  profiles,
  switchProfile,
  createProfile,
  renameProfile,
  deleteProfile,
  eraseEverything,
  lastBackup,
  backupAgeDays,
  SAMPLE,
  normalize,
  uid,
  num,
  download,
  saveData,
  loadData,
  backupData,
  restoreData,
  resetToSample,
  clearAll,
  backupEncrypted,
  encryptBackup,
  decryptBackup,
  isEncryptedBackup,
  parseBackupText,
  readFileText,
  applyBackup,
  mergeState,
  hasCrypto,
  undo,
  redo,
  canUndo,
  canRedo,
  clearHistory,
  commit,
  subscribe,
  getTheme,
  setTheme
};

// Convenience globals matching the requested API names.
window.saveData = saveData;
window.loadData = loadData;
window.backupData = backupData;
window.restoreData = restoreData;
})();
