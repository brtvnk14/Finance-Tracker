/*
 * statements.js — helpers for getting bank data in without connecting to the
 * bank:
 *   - category guessing from a transaction description (your own history first,
 * then keyword rules)
 *   - parsing pasted bank SMS alerts into transactions (+ the "Paste SMS"
 * dialog)
 *   - balance reconciliation against a statement balance on a given date
 * Everything runs on this device; nothing is sent anywhere.
 */
(function() {
'use strict';
const FT = (window.FT = window.FT || {});

const localDate = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${
        String(d.getDate()).padStart(2, '0')}`;

/* ------------------------------ Category guessing
 * ------------------------------ */

// [category, other names a budget category might use, pattern]. First match
// wins, so specific rules come first.
const EXPENSE_RULES = [
  [
    'Groceries', ['Grocery', 'Household'],
    /\b(bigbasket|blinkit|zepto|grofers|dmart|d-mart|instamart|reliance fresh|more retail|supermarket|kirana|grocer\w*)\b/
  ],
  [
    'Dining', ['Food', 'Restaurant', 'Eating'],
    /\b(swiggy|zomato|restaurant|cafe|domino\w*|pizza\w*|mcdonald\w*|kfc|burger\w*|starbucks|eatery|dining)\b/
  ],
  [
    'Travel', ['Transport', 'Fuel', 'Commute'],
    /\b(uber|olacabs|ola|rapido|irctc|makemytrip|goibibo|redbus|indigo|air india|vistara|cleartrip|fastag|metro|petrol|fuel|hpcl|bpcl|iocl|indian oil)\b/
  ],
  [
    'Utilities', ['Bills', 'Electric', 'Phone', 'Internet'],
    /\b(electricity|bescom|msedcl|tneb|tata power|adani electricity|water bill|piped gas|bsnl|airtel|jio|vodafone|broadband|fibernet|recharge|dth|tata play|postpaid|prepaid)\b/
  ],
  [
    'Entertainment', ['Movies', 'Subscription', 'OTT'],
    /\b(netflix|hotstar|prime video|spotify|youtube|bookmyshow|pvr|inox|sony ?liv|zee5)\b/
  ],
  [
    'Shopping', ['Clothes', 'Online'],
    /\b(amazon|flipkart|myntra|ajio|nykaa|meesho|decathlon|croma|reliance digital)\b/
  ],
  [
    'Health', ['Medical', 'Medicine', 'Pharmacy'],
    /\b(pharmacy|apollo|medplus|1mg|pharmeasy|hospital|clinic|diagnostic\w*|pathlab)\b/
  ],
  [
    'Insurance', ['LIC'],
    /\b(insurance|lic|hdfc life|icici pru|sbi life|max life|star health|premium)\b/
  ],
  [
    'Education', ['School', 'Tuition', 'Courses'],
    /\b(school|college|tuition|udemy|coursera|byju\w*|unacademy)\b/
  ],
  ['Rent', ['Housing'], /\b(rent|landlord|nobroker)\b/],
  [
    'Cash Withdrawal', ['Cash', 'ATM'], /\b(atm|cash wdl|cash withdrawal|nwd)\b/
  ],
  // Loan payments and investments are tracked by the app itself ("EMI" /
  // "SIP"), never as budget categories.
  ['EMI', [], /\b(emi|loan|nach|ecs|ach d)\b/, true],
  [
    'SIP', [],
    /\b(sip|mutual fund|zerodha|groww|upstox|mf utility|nps|ppf|kuvera)\b/, true
  ],
  [
    'Fees & Charges', ['Bank charges', 'Fees'],
    /\b(charges|chrg|gst|annual fee|sms alert|penalty|late fee)\b/
  ]
];
const INCOME_RULES = [
  ['Salary', ['Pay'], /\b(salary|sal cr|payroll)\b/],
  ['Interest', ['Interest Income'], /\b(interest|int\.? ?cr|int pd)\b/],
  ['Refund', ['Cashback', 'Reversal'], /\b(refund|reversal|cashback)\b/],
  ['Dividend', ['Dividends'], /\b(dividend|div)\b/]
];
const STOP = new Set([
  'upi', 'payment', 'pay',    'from',     'ref',  'neft',     'imps', 'rtgs',
  'pos', 'ecom',    'txn',    'transfer', 'trf',  'the',      'and',  'for',
  'via', 'debit',   'credit', 'card',     'atm',  'vpa',      'bank', 'ltd',
  'pvt', 'india',   'mob',    'bill',     'paid', 'purchase', 'info', 'tpt'
]);

/**
 * First meaningful word of a description, e.g. "UPI-SWIGGY-swiggy@icici-123" →
 * "swiggy".
 */
function merchantKey(note) {
  const tokens = String(note || '')
                     .toLowerCase()
                     .replace(/@[a-z0-9.\-]+/g, ' ')
                     .split(/[^a-z]+/)
                     .filter((t) => t.length >= 3 && !STOP.has(t));
  return tokens[0] || '';
}

/**
 * Map "type|merchant" → most used category in the user's existing
 * transactions.
 */
function buildHistory(state) {
  const tally = {};
  state.expenses.forEach((x) => {
    if (!x.category ||
        /^(other|other income|balance adjustment|transfer)$/i.test(
            x.category) ||
        x.type === 'transfer')
      return;
    const k = merchantKey(x.note);
    if (!k) return;
    const key = `${x.type}|${k}`;
    (tally[key] = tally[key] || {})[x.category] =
        (tally[key][x.category] || 0) + 1;
  });
  const out = {};
  Object.entries(tally).forEach(([k, cats]) => {
    out[k] = Object.entries(cats).sort((a, b) => b[1] - a[1])[0][0];
  });
  return out;
}

/**
 * The user's own budget category that best fits a rule, else the rule's
 * default name.
 */
function resolveCategory(rule, state) {
  if (rule[3]) return rule[0];  // fixed app category (EMI / SIP)
  const names = state.budget.map((b) => b.name);
  const wanted = [rule[0]].concat(rule[1]).map((s) => s.toLowerCase());
  const hit = names.find((n) => wanted.some((w) => n.toLowerCase() === w)) ||
      names.find((n) => wanted.some((w) => n.toLowerCase().includes(w)));
  return hit || rule[0];
}

/**
 * Guess a category for a transaction description: your own history first (same
 * merchant → the category you used before), then keyword rules. Returns '' when
 * nothing matches. Pass a prebuilt `history` (buildHistory) when guessing many
 * rows.
 */
function suggestCategory(note, type, state, history) {
  const text = String(note || '').toLowerCase();
  if (!text.trim()) return '';
  const hist = history || buildHistory(state);
  const k = merchantKey(text);
  if (k && hist[`${type}|${k}`])
    return type === 'income' ? hist[`${type}|${k}`] :
                               normalizeCategory(hist[`${type}|${k}`], state);
  const rule = getRules(state, type === 'income' ? 'income' : 'expense')
                   .find((r) => r[2].test(text));
  return rule ? resolveCategory(rule, state) : '';
}

/* ------------------------------ App-owned categories
 * ------------------------------ */
// Loan payments, SIPs, card bills and transfers are tracked by their own
// features. They are labelled with the fixed categories below and are never
// added to the budget as spending categories.

const SYSTEM_CATS =
    ['EMI', 'SIP', 'Card Payment', 'Transfer', 'Balance Adjustment'];
const isSystemCategory = (name) => SYSTEM_CATS.some(
    (c) => c.toLowerCase() === String(name || '').trim().toLowerCase());
const LOAN_CAT =
    /^(?:(?:home|housing|personal|car|vehicle|auto|education|student|gold|business|credit card|cc|two wheeler)\s+)?(?:loans?|emis?|mortgage)(?:\s*(?:\/|&|-|and)?\s*(?:emis?|loans?|payments?))?$/i;
const SIP_CAT =
    /^(?:mutual funds?|sips?|investments?|mf|nps|ppf|elss|stocks?|equity|shares)(?:\s*(?:\/|&|-|and)\s*(?:sips?|mutual funds?|investments?|stocks?))*$/i;
const CARD_CAT =
    /^(?:credit card|card|cc)\s*(?:bill\s*)?(?:payments?|bills?|repayments?|dues)$/i;

// Common spellings in other apps' exports → the app's category names (used by
// the mapping window's "Suggest").
const SYNONYMS = [
  [/^(misc|miscellaneous|others?|general)$/i, 'Other', 'Misc, Miscellaneous, Other(s), General'],
  [/^(fund|funds|bank|own account|self|account)\s*transfers?$|^funds? from bank transfer$|^transfers?$/i, 'Transfer', 'Fund transfer, Funds transfer, Bank transfer, Own account transfer, Self transfer, Account transfer, Funds from bank transfer, Transfer(s)'],
  [/^interests?(\s+income)?$/i, 'Interest', 'Interest, Interests, Interest income'],
  [/^(reimbursements?|refunds?|cashback|tax returns?)$/i, 'Refund', 'Reimbursement(s), Refund(s), Cashback, Tax return(s)'],
  [/^(mobile|phone|internet|cable|broadband|wifi|water|gas|electricity|power|dth|bills? and utilities|bills & utilities)$/i, 'Utilities', 'Mobile, Phone, Internet, Cable, Broadband, WiFi, Water, Gas, Electricity, Power, DTH, Bills and utilities, Bills & utilities'],
  [/^(medicines?|medical|hospital.*|doctor|pharmacy|health care|healthcare)$/i, 'Health', 'Medicine(s), Medical, Hospital…, Doctor, Pharmacy, Health care'],
  [/^(fruits?|milk|vegetables?|grocery|groceries|kirana)$/i, 'Groceries', 'Fruit(s), Milk, Vegetable(s), Grocery, Groceries, Kirana'],
  [/^(food( and| &)? dining|dining|restaurants?|ice ?cream|drinks?|snacks?|cake|sweets?|cafe|eating out)$/i, 'Dining', 'Food and dining, Food & dining, Dining, Restaurant(s), Ice cream, Drink(s), Snacks, Cake, Sweets, Cafe, Eating out'],
  [/^(auto( and| &)? transport|transport|petrol.*|fuel|cab|taxi|commute)$/i, 'Travel', 'Auto and transport, Auto & transport, Transport, Petrol…, Fuel, Cab, Taxi, Commute'],
  [/^(home maintenance|household|house( )?hold( expenses)?|repairs?)$/i, 'Household Expenses', 'Home maintenance, Household, Household expenses, Repair(s)'],
  [/^(games?|movies?|ott|subscriptions?|fun)$/i, 'Entertainment', 'Game(s), Movie(s), OTT, Subscription(s), Fun'],
  [/^(atm|cash|withdraw(al)?s?)$/i, 'Cash Withdrawal', 'ATM, Cash, Withdraw, Withdrawal(s)'],
  [/^(investments?|mutual funds?)$/i, 'SIP', 'Investment(s), Mutual fund(s)']
];

/**
 * Map a category written in a file or guessed from history to the app's own
 * category when it is really a loan payment, an investment or a card bill
 * ("Home Loan" → "EMI", "Mutual Fund/SIP" → "SIP"); otherwise unchanged.
 */
function normalizeCategory(cat, state) {
  const c = String(cat == null ? '' : cat).trim();
  if (!c) return c;
  const canon = SYSTEM_CATS.find((s) => s.toLowerCase() === c.toLowerCase());
  if (canon) return canon;
  const low = c.toLowerCase();
  if (SIP_CAT.test(c) ||
      (state &&
       state.investments.some(
           (i) => i.type !== 'stock' && String(i.name).toLowerCase() === low)))
    return 'SIP';
  if (LOAN_CAT.test(c) ||
      (state && state.loans.some((l) => String(l.name).toLowerCase() === low)))
    return 'EMI';
  if (CARD_CAT.test(c)) return 'Card Payment';
  return c;
}

/* ------------------------------ Editable keyword rules ------------------------------ */
// The built-in EXPENSE_RULES / INCOME_RULES can be changed by the user. Edits live in
// settings.ruleEdits = { expense: [...], income: [...] } — an ordered list (first match wins) of
//   { category, builtin: 'Dining' | '', keywords?: ['swiggy', 'grocer*'], off?: true }
// A rule without `keywords` keeps the built-in pattern of the rule named in `builtin`; a rule with
// `keywords` (or a new one) uses those words (`*` = any letters). With no edits the built-ins apply as shipped.

const defaultsOf = (type) => (type === 'income' ? INCOME_RULES : EXPENSE_RULES);

/** Whole-word, case-insensitive matcher for a list of keywords ("*" is a wildcard). null when empty. */
function compileKeywords(kws) {
  const parts = (kws || [])
                    .map((k) => String(k).trim().toLowerCase())
                    .filter(Boolean)
                    .map((k) => k.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '\\w*'));
  return parts.length ? new RegExp('(?:^|[^a-z0-9])(?:' + parts.join('|') + ')(?![a-z0-9])', 'i') : null;
}

function compileEdits(edits, type) {
  const base = defaultsOf(type);
  return edits.filter((e) => e && e.category && !e.off).map((e) => {
    const b = base.find((r) => r[0] === e.builtin);
    if (Array.isArray(e.keywords)) {
      const re = compileKeywords(e.keywords);
      return re ? [e.category, e.aliases || (b ? b[1] : []), re, b ? !!b[3] : false] : null;
    }
    return b ? [e.category, b[1], b[2], b[3]] : null;
  }).filter(Boolean);
}

const ruleCache = new WeakMap();
/** The rules in force: the user's edited list when there is one, else the built-ins. */
function getRules(state, type) {
  const edits = state && state.settings && state.settings.ruleEdits && state.settings.ruleEdits[type];
  if (!Array.isArray(edits)) return defaultsOf(type);
  let c = ruleCache.get(edits);
  if (!c) { c = compileEdits(edits, type); ruleCache.set(edits, c); }
  return c;
}

/** Editable copies of the rules in force: [{ category, builtin, keywords, orig, edited, off, fixed }]. */
function editableRules(state, type) {
  const base = defaultsOf(type);
  const disp = (re) => ruleWords(re).map((w) => w.replace(/…/g, '*'));
  const edits = state && state.settings && state.settings.ruleEdits && state.settings.ruleEdits[type];
  if (!Array.isArray(edits)) {
    return base.map((r) => ({category: r[0], builtin: r[0], keywords: disp(r[2]), orig: disp(r[2]).join(', '), edited: false, off: false, fixed: !!r[3]}));
  }
  return edits.filter((e) => e && e.category).map((e) => {
    const b = base.find((r) => r[0] === e.builtin);
    const orig = b ? disp(b[2]) : [];
    return {category: e.category, builtin: e.builtin || '', keywords: Array.isArray(e.keywords) ? e.keywords.slice() : orig,
            orig: orig.join(', '), edited: Array.isArray(e.keywords), off: !!e.off, fixed: b ? !!b[3] : false};
  });
}

/** Turn an editable list back into what is stored; null when it is identical to the built-ins (so nothing is stored). */
function buildRuleEdits(list, type) {
  const base = defaultsOf(type);
  const out = list.filter((e) => String(e.category || '').trim()).map((e) => {
    const o = {category: String(e.category).trim(), builtin: e.builtin || ''};
    if (e.edited || !e.builtin) o.keywords = (e.keywords || []).map((s) => String(s).trim()).filter(Boolean);
    if (e.off) o.off = true;
    return o;
  });
  const same = out.length === base.length && out.every((o, i) => o.builtin === base[i][0] && o.category === base[i][0] && !o.keywords && !o.off);
  return same ? null : out;
}

/** Which category an editable list would give for a description (for the "try it" box). */
function testRules(list, type, text, state) {
  const low = String(text || '').toLowerCase();
  if (!low.trim()) return '';
  const edits = list.filter((e) => String(e.category || '').trim()).map((e) => {
    const o = {category: String(e.category).trim(), builtin: e.builtin || '', keywords: (e.edited || !e.builtin) ? e.keywords : undefined};
    if (e.off) o.off = true;
    return o;
  });
  const rule = compileEdits(edits, type).find((r) => r[2].test(low));
  return rule ? resolveCategory(rule, state) : '';
}

/**
 * Suggest the app category for a category name found in a file: your own budget
 * name (same spelling), then the loan/SIP/card rules, then common synonyms, then
 * keyword rules. '' = no suggestion (keep the name as it is).
 */
function suggestMapping(name, state) {
  const n = String(name || '').trim();
  if (!n) return '';
  const own = (t) => (state.budget.find(
                          (b) => b.name.toLowerCase() === String(t).toLowerCase()) ||
                      {name: t}).name;
  const mine = state.budget.find((b) => b.name.toLowerCase() === n.toLowerCase());
  if (mine) return mine.name;
  const norm = normalizeCategory(n, state);
  if (norm !== n) return norm;
  const syn = SYNONYMS.find(([re]) => re.test(n));
  if (syn) return own(syn[1]);
  return suggestCategory(n, 'expense', state) ||
      suggestCategory(n, 'income', state) || '';
}

// Readable keyword list from a rule's regular expression ("swiggy, zomato, …").
function ruleWords(re) {
  return String(re.source)
      .replace(/\\w\*/g, '…').replace(/\.\*/g, '…').replace(/\\b|\^|\$|\?:/g, '')
      .replace(/\\\./g, '.').replace(/\\s\*?/g, ' ').replace(/[()]/g, '')
      .replace(/s\?/g, '(s)').replace(/\?/g, '')
      .split('|').map((s) => s.trim()).filter(Boolean);
}

/** The built-in rules, for display in the category mapping window. */
function rules() {
  const view = (r) => ({category: r[0], aliases: r[1], fixed: !!r[3], keywords: ruleWords(r[2])});
  return {
    system: [
      {name: 'EMI', matches: 'Loan, Loans, EMI, Mortgage, optionally prefixed by Home, Housing, Personal, Car, Vehicle, Auto, Education, Student, Gold, Business, Credit card, CC or Two wheeler (e.g. "Home Loan", "Personal Loan", "Car EMI"); the names of your own loans; keywords nach, ecs, ach d in a description'},
      {name: 'SIP', matches: 'Mutual fund(s), SIP, Investment(s), MF, NPS, PPF, ELSS, Stock(s), Equity, Shares (e.g. "Mutual Fund/SIP"); the names of your own holdings; keywords zerodha, groww, upstox, kuvera in a description'},
      {name: 'Card Payment', matches: 'Credit card, Card or CC followed by Payment, Bill, Repayment or Dues (e.g. "CC bill payment")'},
      {name: 'Transfer', matches: 'Fund transfer, Bank transfer, Self transfer … (see the name synonyms below); linked rows between your own accounts'},
      {name: 'Balance Adjustment', matches: 'Created by Reconcile when a statement balance does not match'}
    ],
    expense: EXPENSE_RULES.map(view),
    income: INCOME_RULES.map(view),
    synonyms: SYNONYMS.map((s) => ({names: s[2], category: s[1]}))
  };
}

/**
 * What "Tidy categories" would change: entries recorded under loan/SIP-style
 * category names and empty budget lines with those names.
 */
function tidyPlan(state) {
  const entries = state.expenses.filter(
      (x) => x.type === 'expense' && !x.source &&
          normalizeCategory(x.category, state) !== x.category);
  const budget = state.budget.filter(
      (b) => b.type === 'expense' && !(b.amount > 0) &&
          normalizeCategory(b.name, state) !== b.name);
  const names = [...new Set(
      entries.map((x) => x.category).concat(budget.map((b) => b.name)))];
  return {entries, budget, names};
}
/**
 * Apply it (call inside Storage.commit). Budget lines with a budget amount are
 * kept; they are yours.
 */
function tidy(state) {
  const plan = tidyPlan(state);
  plan.entries.forEach((x) => {
    const t = state.expenses.find((i) => i.id === x.id);
    if (t) t.category = normalizeCategory(t.category, state);
  });
  const drop = new Set(plan.budget.map((b) => b.id));
  state.budget = state.budget.filter((b) => !drop.has(b.id));
  return {entries: plan.entries.length, budget: plan.budget.length};
}

/* ------------------------------ SMS parsing ------------------------------ */

const MONTHS = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12
};
const AMT = /(?:\b(?:rs\.?|inr)|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi;
const DEBIT_WORDS =
    /\b(debited|debit|spent|withdrawn|withdrawal|paid|purchase[d]?|sent|payment of)\b/i;
const CREDIT_WORDS =
    /\b(credited|credit|received|deposited|deposit|refund(?:ed)?)\b/i;

function smsDate(s) {
  let m = s.match(/\b(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})\b/);
  let d, mo, y;
  if (m) {
    d = +m[1];
    mo = +m[2];
    y = +m[3];
  } else {
    // "05Dec26", "05-Dec-2026", "5 Dec 2026": look at every candidate until one
    // has a real month name
    const re = /(\d{1,2})[-\s]?([A-Za-z]{3})[a-z]*[-\s,]*(\d{2,4})\b/g;
    while ((m = re.exec(s))) {
      if (MONTHS[m[2].toLowerCase()]) break;
    }
    if (!m) return '';
    d = +m[1];
    mo = MONTHS[m[2].toLowerCase()];
    y = +m[3];
  }
  if (y < 100) y += 2000;
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 ||
      d > new Date(y, mo, 0).getDate())
    return '';
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Parse one SMS block → transaction or null. */
function parseOne(raw, today) {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text || /\b(otp|one time password)\b/i.test(text)) return null;

  // Amount: first currency amount that is not a balance / limit figure
  let amount = NaN, m;
  AMT.lastIndex = 0;
  while ((m = AMT.exec(text))) {
    const before = text.slice(Math.max(0, m.index - 28), m.index);
    if (/(bal|balance|limit|avl|available|outstanding)[^.]{0,16}$/i.test(
            before))
      continue;
    amount = parseFloat(m[1].replace(/,/g, ''));
    break;
  }
  if (!(amount > 0)) return null;

  const cleaned = text.replace(/\b(debit|credit) card\b/gi, 'card');
  const d = cleaned.search(DEBIT_WORDS), c = cleaned.search(CREDIT_WORDS);
  if (d < 0 && c < 0) return null;
  const type = d >= 0 && (c < 0 || d < c) ? 'expense' : 'income';

  // Account / card last digits
  const acc = text.match(
      /(?:a\/?c|acct?|account|card)(?:\s*(?:no\.?|number|ending(?: in| with)?))?\s*[:\-]?\s*(?:[xX*•.]+\s*)?(\d{3,6})\b/i);
  const last4 = acc ? acc[1].slice(-4) : '';

  // Balance mentioned in the message
  const bal =
      text.match(
          /(?:avl\.?|available)\s*(?:bal(?:ance)?)?[:.\s-]*(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i) ||
      text.match(
          /\bbal(?:ance)?[:.\s-]*(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);
  const balance = bal ? parseFloat(bal[1].replace(/,/g, '')) : null;

  // Who / where
  const stop =
      '(?=\\s+(?:on|via|ref|upi|using|from|avl|bal|available|if|call)\\b|[.;,(]|$)';
  const vpa = text.match(/\bVPA\s+([^\s)]+)/i);
  const notWho = '(?!VPA\\b|a\\/c\\b|account\\b|rs\\b|inr\\b|₹)';
  const at = text.match(new RegExp(
      '\\b(?:at|towards|trf to|transfer to|to)\\s+' + notWho +
          '([A-Za-z0-9&*\\-\\. ]{3,34}?)' + stop,
      'i'));
  const from = type === 'income' ?
      text.match(new RegExp(
          '\\b(?:from|received from)\\s+' + notWho +
              '([A-Za-z0-9&*\\-\\. ]{3,34}?)' + stop,
          'i')) :
      null;
  const info = text.match(/\bInfo[-:\s]+([A-Za-z0-9\/\-@. ]{3,40})/i);
  let who = (vpa && vpa[1]) || (from && from[1]) || (at && at[1]) ||
      (info && info[1]) || '';
  who = who.trim().replace(/\s+/g, ' ');
  const ref =
      text.match(/\b(?:upi\s*)?ref(?:erence)?(?:\s*no\.?)?[:\s-]*([0-9]{6,})/i);
  const note = (who ? ((vpa && who === vpa[1]) ? 'UPI ' + who : who) :
                      'SMS: ' + text.slice(0, 40)) +
      (ref ? ` (Ref ${ref[1]})` : '');

  return {
    type,
    amount,
    date: smsDate(text) || today,
    note,
    last4,
    balance,
    raw: text
  };
}

/**
 * Parse pasted SMS text (messages separated by blank lines, or one per line).
 * Returns { items: [{ type, amount, date, note, last4, balance, raw }],
 * skipped: [text] }.
 */
function parseSms(text, today = localDate()) {
  let blocks =
      String(text || '').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  if (blocks.length === 1) {
    const lines = blocks[0].split(/\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 1 &&
        lines.filter((l) => DEBIT_WORDS.test(l) || CREDIT_WORDS.test(l))
                .length > 1)
      blocks = lines;
  }
  const items = [], skipped = [];
  blocks.forEach((b) => {
    const it = parseOne(b, today);
    if (it)
      items.push(it);
    else
      skipped.push(b.slice(0, 80));
  });
  return {items, skipped};
}

/**
 * Account or card whose last digits match (SMS often shows only 3–4 digits).
 */
function findByLast4(state, last4) {
  if (!last4) return '';
  const hit = state.accounts.concat(state.cards || [])
                  .find(
                      (a) => a.last4 &&
                          (a.last4 === last4 || last4.endsWith(a.last4) ||
                           a.last4.endsWith(last4)));
  return hit ? hit.id : '';
}

/* ------------------------------ Reconciliation ------------------------------
 */

/** Effect of one transaction on a bank account's balance. */
function effectOn(x, accId) {
  if (x.type === 'income') return x.accountId === accId ? x.amount : 0;
  if (x.type === 'transfer')
    return (x.accountId === accId ? -x.amount : 0) +
        (x.toId === accId ? x.amount : 0);
  return x.accountId === accId ? -x.amount : 0;
}

/**
 * Balance the app implies for an account at the end of `date`: today's balance
 * minus everything recorded after that date. Assumes each recorded transaction
 * was applied to the balance.
 */
function balanceAsOf(state, accId, date) {
  const acc = state.accounts.find((a) => a.id === accId);
  if (!acc) return NaN;
  return state.expenses.reduce(
      (b, x) => (x.date > date ? b - effectOn(x, accId) : b), acc.balance);
}

/** Compare a statement balance with the app's. diff = statement − recorded. */
function checkBalance(state, accId, date, statementBalance) {
  const recorded = balanceAsOf(state, accId, date);
  const diff = statementBalance - recorded;
  return {
    recorded,
    statement: statementBalance,
    diff,
    matched: Math.abs(diff) < 0.5
  };
}

function openReconcile(accId, pre = {}) {
  const S = FT.Storage, {fmt, esc, toast} = FT.ui;
  const dlg = document.getElementById('modal');
  if (!S.state.accounts.length)
    return toast('Add a bank account first.', 'error');
  const cfg = {
    acc: accId || S.state.accounts[0].id,
    date: pre.date || localDate(),
    balance: pre.balance != null ? String(pre.balance) : ''
  };

  const draw = () => {
    const acc =
        S.state.accounts.find((a) => a.id === cfg.acc) || S.state.accounts[0];
    const has = cfg.balance !== '' && Number.isFinite(Number(cfg.balance));
    const r = has ?
        checkBalance(S.state, acc.id, cfg.date, Number(cfg.balance)) :
        null;
    dlg.style.width = '';
    dlg.innerHTML = `<form method="dialog" novalidate><h3>Reconcile with statement</h3>
        <p class="muted small">Enter the closing balance from your bank statement (or app) for a date. The app works out what it expected the balance to be on that date and shows any gap.</p>
        <label class="field"><span>Account</span><select name="acc">${
        S.state.accounts
            .map(
                (a) => `<option value="${esc(a.id)}" ${
                    a.id === acc.id ? 'selected' : ''}>${esc(a.name)}</option>`)
            .join('')}</select></label>
        <label class="field"><span>Statement date</span><input type="date" name="date" value="${
        esc(cfg.date)}"></label>
        <label class="field"><span>Closing balance on that date (₹)</span><input type="number" name="balance" step="any" value="${
        esc(cfg.balance)}" autocomplete="off"></label>
        ${
        r ? `<div class="panel" style="margin:.4rem 0 .8rem"><div class="between"><span>The app expected</span><strong>${
                fmt(r.recorded)}</strong></div>
          <div class="between"><span>Statement says</span><strong>${
                fmt(r.statement)}</strong></div>
          <div class="between"><span>Difference</span><strong class="${
                r.matched ? 'pos' : 'neg'}">${
                r.matched ? '✓ Matches' :
                            (r.diff > 0 ? '+' : '−') +
                        fmt(Math.abs(r.diff))}</strong></div>
          ${
                r.matched ?
                    '<p class="muted small">Your recorded transactions explain the balance. Marking it reconciled just remembers the date.</p>' :
                    `<p class="muted small">${
                        r.diff > 0 ?
                            'The statement shows more money than your records: some income or deposits are probably missing (or an expense was recorded twice).' :
                            'The statement shows less money than your records: some spending is probably missing (or an income was recorded twice).'}
              Import the statement to find the missing rows, or record the gap as an adjustment. The check assumes every recorded transaction was applied to the balance (imports made with “also change the balance” switched off were not).</p>`}</div>` :
            ''}
        <div class="form-error" role="alert"></div>
        <div class="form-actions"><button type="button" class="btn" data-cancel>Cancel</button>
          ${
        r && !r.matched ?
            '<button type="button" class="btn" data-import>Import statement…</button>' :
            ''}
          <button type="submit" class="btn primary" ${r ? '' : 'disabled'}>${
        r && !r.matched ? `Record ${r.diff > 0 ? '+' : '−'}${
                              fmt(Math.abs(r.diff))} adjustment` :
                          'Mark reconciled'}</button></div></form>`;
    const form = dlg.querySelector('form');
    dlg.querySelector('[data-cancel]').onclick = () => dlg.close();
    const imp = dlg.querySelector('[data-import]');
    if (imp)
      imp.onclick = () => {
        dlg.close();
        FT.Importer.start();
      };
    form.addEventListener('change', () => {
      cfg.acc = form.elements.acc.value;
      cfg.date = form.elements.date.value || localDate();
      cfg.balance = form.elements.balance.value;
      draw();
    });
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!r) return;
      S.commit((s) => {
        const a = s.accounts.find((x) => x.id === acc.id);
        if (!r.matched) {
          a.balance += r.diff;
          s.expenses.push({
            id: S.uid('x'),
            type: r.diff > 0 ? 'income' : 'expense',
            date: cfg.date,
            category: 'Balance Adjustment',
            amount: Math.abs(r.diff),
            accountId: a.id,
            note: `Reconciled with statement balance of ${
                fmt(r.statement)} on ${cfg.date}`,
            source: '',
            refId: '',
            paymentId: '',
            recurId: '',
            toId: ''
          });
        }
        a.reconciledOn = cfg.date;
      });
      dlg.close();
      toast(
          r.matched ?
              'Reconciled — balances match' :
              `Adjusted by ${r.diff > 0 ? '+' : '−'}${fmt(Math.abs(r.diff))}`);
    };
  };
  draw();
  dlg.showModal();
}

/* ------------------------------ Paste SMS dialog
 * ------------------------------ */

/**
 * Multiset duplicate check: each existing transaction can cancel out only one
 * incoming row.
 */
function dedupe(state, rows, keyOf) {
  const have = new Map();
  // keyOf may return several keys for one recorded entry (a transfer is a debit
  // in one account and a credit in another)
  state.expenses.forEach((x) => {
    [].concat(keyOf(x)).forEach((k) => have.set(k, (have.get(k) || 0) + 1));
  });
  return rows.map((r) => {
    const k = keyOf(r);
    const n = have.get(k) || 0;
    if (n > 0) {
      have.set(k, n - 1);
      return true;
    }
    return false;
  });
}

function openSms() {
  const S = FT.Storage, {fmt, esc, toast} = FT.ui;
  const dlg = document.getElementById('modal');
  const state = {
    text: '',
    items: [],
    skipped: [],
    skipDup: true,
    adjust: true,
    guess: true,
    link: true,
    defAcc: S.state.accounts[0] ? S.state.accounts[0].id : ''
  };
  const accOpts =
      (sel) => [{value: '', label: '— Not tracked —'}]
                   .concat(S.state.accounts.concat(S.state.cards || [])
                               .map((a) => ({value: a.id, label: a.name})))
                   .map(
                       (o) => `<option value="${esc(o.value)}" ${
                           o.value === sel ? 'selected' :
                                             ''}>${esc(o.label)}</option>`)
                   .join('');

  const analyse = () => {
    const parsed = parseSms(state.text);
    const hist = buildHistory(S.state);
    state.skipped = parsed.skipped;
    state.items = parsed.items.map(
        (it) => ({
          include: true,
          date: it.date,
          type: it.type,
          amount: it.amount,
          note: it.note,
          balance: it.balance,
          last4: it.last4,
          category: state.guess ?
              (suggestCategory(it.note, it.type, S.state, hist) ||
               (it.type === 'income' ? 'Other Income' : 'Other')) :
              (it.type === 'income' ? 'Other Income' : 'Other'),
          accountId: findByLast4(S.state, it.last4) || state.defAcc
        }));
    const k = (date, type, amount, acc) =>
        `${date}|${type}|${Number(amount).toFixed(2)}|${acc}`;
    const dups = dedupe(
        S.state, state.items,
        (x) =>
            (x.type === 'transfer' ?
                 [
                   k(x.date, 'expense', x.amount, x.accountId),
                   k(x.date, 'income', x.amount, x.toId)
                 ] :
                 k(x.date, x.type, x.amount, x.accountId)));
    state.items.forEach((it, i) => {
      it.dup = dups[i];
      if (state.skipDup && it.dup) it.include = false;
    });

    // Links: loans, card bills, own-account transfers, SIPs, insurance / bills
    state.items.forEach((it) => {
      it.linkKey = '';
      it.suggest = null;
      it.paired = false;
      it.pairKey = '';
    });
    if (state.link && FT.Links) {
      FT.Links.pairBatch(state.items);
      state.items.forEach((it) => {
        const probe = {
          date: it.date,
          type: it.type,
          amount: it.amount,
          note: it.note,
          accountId: it.accountId
        };
        it.suggest = FT.Links.suggest(S.state, probe);
        if (it.pairKey) {
          it.linkKey = it.pairKey;
          return;
        }
        if (it.paired) {
          it.include = false;
          return;
        }  // the other leg of a transfer; imported once
        if (it.suggest && it.suggest.sure) {
          it.linkKey = it.suggest.key;
          if (it.suggest.exists && state.skipDup) {
            it.dup = true;
            it.include = false;
          }  // already recorded, e.g. with Pay EMI
        }
      });
    }
  };

  const tableHtml = () => {
    const n = state.items.filter((i) => i.include).length;
    const bal = state.items
                    .filter(
                        (i) => i.balance != null && i.accountId &&
                            S.state.accounts.some((a) => a.id === i.accountId))
                    .pop();
    return `${
        state.items.length ?
            `<div class="table-wrap"><table><thead><tr><th></th><th>Date</th><th>Type</th><th class="num">Amount</th><th>Description</th><th>Category</th><th>Account</th>${
                state.link ? '<th>Link to</th>' : ''}</tr></thead><tbody>
        ${
                state.items
                    .map(
                        (it, i) => `<tr data-i="${i}" class="${
                            it.dup ?
                                'row-auto' :
                                ''}"><td><input type="checkbox" data-f="include" ${
                            it.include ? 'checked' :
                                         ''} aria-label="Import this row"></td>
          <td><input type="date" data-f="date" value="${
                            esc(it.date)}" style="width:9.5rem"></td>
          <td><select data-f="type" style="width:auto"><option value="expense" ${
                            it.type === 'expense' ?
                                'selected' :
                                ''}>Expense</option><option value="income" ${
                            it.type === 'income' ?
                                'selected' :
                                ''}>Income</option></select></td>
          <td class="num ${it.type === 'income' ? 'pos' : 'neg'}">${
                            fmt(it.amount)}</td>
          <td><input type="text" data-f="note" value="${
                            esc(it.note)}" style="min-width:10rem">${
                            it.dup ?
                                '<div class="muted small">looks like a duplicate</div>' :
                                ''}</td>
          <td><input type="text" data-f="category" value="${
                            esc(it.category)}" style="width:8rem"></td>
          <td><select data-f="accountId" style="width:auto">${
                            accOpts(it.accountId)}</select></td>
          ${
                            state.link ?
                                `<td>${
                                    it.paired ?
                                        '<span class="muted small">other half of a transfer</span>' :
                                        `<select data-f="linkKey" style="width:auto;max-width:15rem"><option value="">— none —</option>${
                                            FT.Links.options(S.state, it)
                                                .map(
                                                    (o) => `<option value="${
                                                        esc(o.key)}" ${
                                                        o.key === it.linkKey ?
                                                            'selected' :
                                                            ''}>${
                                                        esc((it.suggest &&
                                                                     !it.suggest
                                                                          .sure &&
                                                                     o.key ===
                                                                         it.suggest
                                                                             .key &&
                                                                     !it.linkKey ?
                                                                 'Possible: ' :
                                                                 '') +
                                                            o.label)}</option>`)
                                                .join('')}</select>`}</td>` :
                                ''}</tr>`)
                    .join('')}</tbody></table></div>` :
            (state.text.trim() ?
                 '<p class="empty">No transactions recognised — paste the full message text, including the amount (Rs / INR) and the words debited / credited / spent.</p>' :
                 '')}
        ${
        state.skipped.length ?
            `<p class="muted small">${state.skipped.length} message${
                state.skipped.length === 1 ?
                    '' :
                    's'} ignored (no amount or debit/credit wording, or an OTP).</p>` :
            ''}
        ${
        bal ?
            `<p class="muted small">Latest balance mentioned: <strong>${
                fmt(bal.balance)}</strong> — you can check it against the account after importing.</p>` :
            ''}
        <div class="form-actions"><button type="button" class="btn" data-cancel>Cancel</button>
          ${
        bal ?
            '<label class="check" style="margin:0 auto 0 0"><input type="checkbox" data-opt="recon"> Check balance after import</label>' :
            ''}
          <button type="button" class="btn primary" data-go ${
        n ? '' : 'disabled'}>Import ${n || ''}</button></div>`;
  };

  const paint = () => {
    dlg.querySelector('#sms-out').innerHTML = tableHtml();
    wireOut();
  };
  const wireOut = () => {
    const out = dlg.querySelector('#sms-out');
    out.querySelector('[data-cancel]').onclick = () => dlg.close();
    out.onchange = (e) => {
      const tr = e.target.closest('tr[data-i]'), f = e.target.dataset.f;
      if (!tr || !f) return;
      const it = state.items[Number(tr.dataset.i)];
      it[f] = e.target.type === 'checkbox' ?
          e.target.checked :
          (f === 'amount' ? Number(e.target.value) : e.target.value);
      if (f === 'type' || f === 'accountId') {
        if (f === 'accountId' || f === 'type') it.linkKey = '';
        paint();
      } else {
        const go = out.querySelector('[data-go]');
        const n = state.items.filter((i) => i.include).length;
        go.disabled = !n;
        go.textContent = `Import ${n || ''}`;
      }
    };
    out.querySelector('[data-go]').onclick = () => {
      const chosen = state.items.filter(
          (i) =>
              i.include && i.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(i.date));
      if (!chosen.length) return;
      const recon = out.querySelector('[data-opt=recon]');
      const balRow =
          chosen
              .filter(
                  (i) => i.balance != null &&
                      S.state.accounts.some((a) => a.id === i.accountId))
              .pop();
      let linkedDone = 0;
      S.commit((s) => {
        chosen.forEach((r) => {
          if (state.link && r.linkKey && FT.Links) {
            const probe = {
              date: r.date,
              type: r.type,
              amount: r.amount,
              note: r.note.trim(),
              accountId: r.accountId
            };
            const link = FT.Links.resolve(s, probe, r.linkKey);
            let ok = false;
            try {
              ok = !!link && FT.Links.apply(s, probe, link, {
                accountId: r.accountId,
                adjust: state.adjust,
                applyLinks: true
              });
            } catch (err) {
              ok = false;
            }
            if (ok) {
              linkedDone++;
              return;
            }
          }
          const cat = (r.type === 'expense' ? normalizeCategory(r.category, s) :
                                              r.category.trim()) ||
              (r.type === 'income' ? 'Other Income' : 'Other');
          if (r.type === 'expense' && cat !== 'Other' &&
              !isSystemCategory(cat) &&
              !s.budget.some((b) => b.name.toLowerCase() === cat.toLowerCase()))
            s.budget.push({
              id: S.uid('b'),
              name: cat,
              amount: 0,
              type: 'expense',
              icon: ''
            });
          s.expenses.push({
            id: S.uid('x'),
            type: r.type,
            date: r.date,
            category: cat,
            amount: r.amount,
            accountId: r.accountId,
            note: r.note.trim(),
            source: '',
            refId: '',
            paymentId: '',
            recurId: '',
            toId: ''
          });
          if (state.adjust && r.accountId)
            FT.Accounts.adjust(
                s, r.accountId, r.type === 'income' ? r.amount : -r.amount);
        });
      });
      dlg.close();
      toast(`Imported ${chosen.length} transaction${
          chosen.length === 1 ?
              '' :
              's'} from SMS${linkedDone ? ` (${linkedDone} linked)` : ''}`);
      if (recon && recon.checked && balRow)
        setTimeout(
            () => openReconcile(
                balRow.accountId, {balance: balRow.balance, date: localDate()}),
            50);
    };
  };

  dlg.style.width = 'min(900px, 96vw)';
  dlg.innerHTML = `<form method="dialog" novalidate onsubmit="return false">
      <h3>Paste bank SMS alerts</h3>
      <p class="muted small">Copy your bank's debit / credit messages (several at once is fine — separate them with a blank line, or one per line) and paste them below. Messages are read on this device only.</p>
      <label class="field"><span>Messages</span><textarea id="sms-text" rows="6" style="font:inherit;padding:.5rem .6rem;border:1px solid var(--border);border-radius:8px;background:var(--bg);color:var(--text);width:100%" placeholder="Rs 1,250.00 debited from A/c XX1234 on 05-12-26 to VPA swiggy@icici (UPI Ref 123456789). Avl Bal Rs 20,000"></textarea></label>
      <label class="check"><input type="checkbox" id="sms-dup" checked> Untick rows that already exist (same date, amount, type and account)</label>
      <label class="check"><input type="checkbox" id="sms-adj" checked> Also change the account balances (these are recent transactions)</label>
      <label class="check"><input type="checkbox" id="sms-guess" checked> Guess categories from the description</label>
      <label class="check"><input type="checkbox" id="sms-link" checked> Link to my loans, cards, other accounts, SIPs, insurance and bills (EMIs update the loan, card bills pay the card down, moves between your accounts become one transfer)</label>
      <label class="field"><span>Account when the SMS does not say which</span><select id="sms-acc">${
      accOpts(state.defAcc)}</select></label>
      <div id="sms-out"></div><div class="form-error" role="alert"></div></form>`;
  const ta = dlg.querySelector('#sms-text');
  let t;
  const reparse = () => {
    state.text = ta.value;
    analyse();
    paint();
  };
  ta.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(reparse, 250);
  });
  dlg.querySelector('#sms-dup').onchange = (e) => {
    state.skipDup = e.target.checked;
    reparse();
  };
  dlg.querySelector('#sms-adj').onchange = (e) => {
    state.adjust = e.target.checked;
  };
  dlg.querySelector('#sms-guess').onchange = (e) => {
    state.guess = e.target.checked;
    reparse();
  };
  dlg.querySelector('#sms-link').onchange = (e) => {
    state.link = e.target.checked;
    reparse();
  };
  dlg.querySelector('#sms-acc').onchange = (e) => {
    state.defAcc = e.target.value;
    reparse();
  };
  paint();
  dlg.showModal();
  ta.focus();
}

FT.Statements = {
  rules,
  editableRules,
  buildRuleEdits,
  testRules,
  getRules,
  suggestMapping,
  normalizeCategory,
  isSystemCategory,
  tidyPlan,
  tidy,
  suggestCategory,
  buildHistory,
  merchantKey,
  parseSms,
  findByLast4,
  effectOn,
  balanceAsOf,
  checkBalance,
  dedupe,
  openReconcile,
  openSms
};
})();
