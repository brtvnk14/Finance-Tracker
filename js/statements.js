(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const SYSTEM_CATS = ['EMI','SIP','Card Payment','Transfer','Balance Adjustment'];

  function canonical(name) {
    const key = String(name == null ? '' : name).trim().toLowerCase();
    for (let i = 0; i < SYSTEM_CATS.length; i++) if (SYSTEM_CATS[i].toLowerCase() === key) return SYSTEM_CATS[i];
    return '';
  }

  function isSystemCategory(name) { return !!canonical(name); }

  function normalizeCategory(cat, state) {
    state = state || {};
    const raw = String(cat == null ? '' : cat).trim();
    if (!raw) return '';
    const exact = canonical(raw); if (exact) return exact;
    const lower = raw.toLowerCase().replace(/\s+/g, ' ').replace(/[_.-]+/g, ' ').trim();

    const nonStock = (state.investments || []).filter(function (x) { return x && x.type !== 'stock'; }).map(function (x) { return String(x.name || '').trim().toLowerCase(); }).filter(Boolean);
    if (nonStock.indexOf(lower) >= 0) return 'SIP';

    const loanNames = (state.loans || []).map(function (x) { return String(x.name || '').trim().toLowerCase(); }).filter(Boolean);
    if (loanNames.indexOf(lower) >= 0) return 'EMI';

    if (/^(?:mutual fund|mutual funds|sip|mutual fund\/sip|investments?|mf|nps|ppf|elss|stocks?)$/.test(lower)) return 'SIP';
    if (/^(?:home loan|personal loan|credit card loan|loan|emi|mortgage|loan emi)$/.test(lower) ||
        /^(?:(?:home|personal|vehicle|car|bike|education|business|gold|property|housing|credit card|auto)\s+(?:loan|emi|mortgage))$/.test(lower)) return 'EMI';
    if (/^(?:credit card payment|credit card bill|credit card payment\/bill|cc bill payment|cc payment|card payment|card bill)$/.test(lower)) return 'Card Payment';
    return raw;
  }

  function tidyPlan(state) {
    state = state || {};
    const entries = [], budgetLines = [];
    (state.expenses || []).forEach(function (tx) {
      if (!tx || tx.type !== 'expense' || tx.source) return;
      const category = normalizeCategory(tx.category, state);
      if (isSystemCategory(category) && String(tx.category || '').trim() !== category) entries.push({ tx: tx, category: category });
    });
    (state.budget || []).forEach(function (line) {
      if (!line || line.type !== 'expense' || Number(line.amount) !== 0) return;
      const category = normalizeCategory(line.name, state);
      if (isSystemCategory(category) && String(line.name || '').trim() !== category) budgetLines.push({ line: line, category: category });
    });
    const plan = { entries: entries, budgetLines: budgetLines, expenses: entries, budget: budgetLines, count: entries.length + budgetLines.length };
    plan.length = plan.count;
    return plan;
  }

  function tidy(state) {
    state = state || {};
    const plan = tidyPlan(state);
    plan.entries.forEach(function (item) { if (item.tx && !item.tx.source) item.tx.category = item.category; });
    const removeIds = new Set(plan.budgetLines.map(function (item) { return item.line && item.line.id; }).filter(Boolean));
    state.budget = (state.budget || []).filter(function (line) {
      if (!line || line.type !== 'expense' || Number(line.amount) !== 0) return true;
      if (removeIds.has(line.id)) return false;
      const category = normalizeCategory(line.name, state);
      return !isSystemCategory(category) || String(line.name || '').trim() === category;
    });
  }

  function merchantKey(note) {
    const clean = String(note == null ? '' : note).toLowerCase().replace(/@[a-z0-9_.-]+/g, ' ');
    const stop = new Set(['upi','payment','neft','imps','pos','transfer','bank','paid','paidby','pay','from','to','via','using','the','txn','transaction','credit','debit','acct','account','inr','rs','ref','id','date','at']);
    const tokens = clean.match(/[a-z]+/g) || [];
    for (let i = 0; i < tokens.length; i++) if (tokens[i].length >= 3 && !stop.has(tokens[i])) return tokens[i];
    return '';
  }

  function buildHistory(state) {
    state = state || {};
    const counts = {}, result = {};
    (state.expenses || []).forEach(function (tx) {
      if (!tx || tx.type === 'transfer') return;
      const keyMerchant = merchantKey(tx.note);
      if (!keyMerchant) return;
      let category = String(tx.category || '').trim();
      if (tx.type === 'expense') category = normalizeCategory(category, state);
      if (!category || /^(other|other income|balance adjustment)$/i.test(category) || /transfer/i.test(category)) return;
      const key = tx.type + '|' + keyMerchant;
      const bucket = counts[key] = counts[key] || {};
      bucket[category] = (bucket[category] || 0) + 1;
    });
    Object.keys(counts).forEach(function (key) {
      let best = '', bestCount = -1;
      Object.keys(counts[key]).forEach(function (category) { if (counts[key][category] > bestCount) { best = category; bestCount = counts[key][category]; } });
      result[key] = best;
    });
    return result;
  }

  const EXPENSE_RULES = [
    {name:'Groceries',aliases:['Groceries','Grocery','Household','Household Expenses'],keywords:/\b(grocery|groceries|supermarket|bigbasket|bigbasket|dmart|vegetables?|fruits?|milk)\b/i},
    {name:'Dining',aliases:['Dining','Food','Restaurants','Restaurant'],keywords:/\b(swiggy|zomato|restaurant|cafe|coffee|pizza|dining|mcdonald|kfc|ice cream)\b/i},
    {name:'Travel',aliases:['Travel','Transport','Fuel','Transportation'],keywords:/\b(uber|ola|taxi|fuel|petrol|diesel|irctc|flight|railway|metro|bus|travel)\b/i},
    {name:'Utilities',aliases:['Utilities','Bills','Household Expenses','Home & utilities'],keywords:/\b(electricity|electric|water|broadband|mobile|recharge|internet|cable|gas|utility|utilities)\b/i},
    {name:'Entertainment',aliases:['Entertainment','Subscriptions'],keywords:/\b(netflix|spotify|prime|cinema|movie|game|subscription|hotstar)\b/i},
    {name:'Shopping',aliases:['Shopping','Personal'],keywords:/\b(amazon|flipkart|myntra|shopping|retail|mall)\b/i},
    {name:'Health',aliases:['Health','Medical','Healthcare'],keywords:/\b(medical|medicine|medicines|pharmacy|hospital|doctor|health)\b/i},
    {name:'Insurance',aliases:['Insurance'],keywords:/\b(insurance|premium|policy|lic)\b/i},
    {name:'Education',aliases:['Education','School','Fees'],keywords:/\b(school|college|tuition|course|education|university)\b/i},
    {name:'Rent',aliases:['Rent','Household Expenses','Home & utilities'],keywords:/\b(rent|landlord|lease)\b/i},
    {name:'Cash Withdrawal',aliases:['Cash Withdrawal','Cash'],keywords:/\b(atm|cash withdrawal|withdrawal)\b/i},
    {name:'Fees & Charges',aliases:['Fees & Charges','Fees','Charges','Banking'],keywords:/\b(processing fee|bank fee|bank charges|service charge|annual fee|loan fees?|charges?)\b/i},
    {name:'EMI',aliases:['EMI','Loan'],keywords:/\b(emi|loan payment|mortgage)\b/i},
    {name:'SIP',aliases:['SIP','Investments'],keywords:/\b(sip|mutual fund|mutual funds|investment|investments|nps|ppf|elss)\b/i}
  ];
  const INCOME_RULES = [
    {name:'Salary',aliases:['Salary','Income'],keywords:/\b(salary|payroll|wages|pay credit)\b/i},
    {name:'Interest',aliases:['Interest','Income'],keywords:/\b(interest|int credit|fd interest)\b/i},
    {name:'Refund',aliases:['Refund','Reimbursement'],keywords:/\b(refund|reimbursement|cashback|reversed)\b/i},
    {name:'Dividend',aliases:['Dividend','Income'],keywords:/\b(dividend|div payout)\b/i}
  ];

  const SYNONYMS = [
    {name:'Misc',to:'Other',matches:['misc','miscellaneous']},
    {name:'Fund/Bank transfer',to:'Transfer',matches:['fund transfer','bank transfer','fund/bank transfer']},
    {name:'Interest income',to:'Interest',matches:['interest income','interest']},
    {name:'Reimbursement / Refund',to:'Refund',matches:['reimbursement','refund']},
    {name:'Utilities',to:'Utilities',matches:['mobile','internet','cable','water','gas','electricity','bills','utilities','mobile recharge','broadband']},
    {name:'Health',to:'Health',matches:['medicine','medicines','hospital','pharmacy','medical','doctor','health']},
    {name:'Groceries',to:'Groceries',matches:['fruits','fruit','milk','vegetables','grocery','groceries','supermarket']},
    {name:'Dining',to:'Dining',matches:['food','dining','ice cream','icecream','drinks','drink','cake','restaurant','cafe']},
    {name:'Travel',to:'Travel',matches:['auto','transport','petrol','diesel','fuel','travel','uber','ola','taxi']},
    {name:'Household Expenses',to:'Household Expenses',matches:['home maintenance','house maintenance','maintenance']},
    {name:'Entertainment',to:'Entertainment',matches:['games','game','subscriptions','subscription','netflix','cinema','movie']},
    {name:'Cash Withdrawal',to:'Cash Withdrawal',matches:['atm','cash','cash withdrawal','withdrawal']},
    {name:'SIP',to:'SIP',matches:['investments','investment','mutual fund','mutual funds','mf','nps','ppf','elss','stocks']}
  ];

  function resolveRule(rule, state) {
    if (!rule) return '';
    if (rule.name === 'EMI' || rule.name === 'SIP') return rule.name;
    const budget = state.budget || [];
    for (let i = 0; i < rule.aliases.length; i++) {
      const alias = rule.aliases[i].toLowerCase();
      const found = budget.find(function (line) {
        const name = String(line.name || '').toLowerCase().replace(/\s+/g, ' ').trim();
        return name === alias || name.indexOf(alias) >= 0 || alias.indexOf(name) >= 0;
      });
      if (found) return found.name;
    }
    return rule.name;
  }

  function compileKeywords(words) {
    const list = Array.isArray(words) ? words : String(words || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    if (!list.length) return null;
    const source = list.map(function (word) {
      const phrase = String(word).trim().toLowerCase();
      let out = '';
      for (let i = 0; i < phrase.length; i++) {
        const ch = phrase[i];
        if (ch === '*') out += '[a-z]*';
        else if (ch === ' ') out += '\\s+';
        else out += /[a-z0-9]/.test(ch) ? ch : '\\' + ch;
      }
      return out;
    }).join('|');
    try { return new RegExp('(?:^|[^a-z])(?:' + source + ')(?:[^a-z]|$)', 'i'); } catch (_) { return null; }
  }

  function builtInRules(type) { return type === 'income' ? INCOME_RULES : EXPENSE_RULES; }

  function editableRules(state, type) {
    state = state || {};
    const builtin = builtInRules(type), edits = state.settings && state.settings.ruleEdits && Array.isArray(state.settings.ruleEdits[type]) ? state.settings.ruleEdits[type] : null;
    if (!edits) return builtin.map(function (rule) { return { category: rule.name, builtin: rule.name, keywords: null, orig: rule.name, edited: false, off: false, fixed: rule.name === 'EMI' || rule.name === 'SIP' }; });
    return edits.map(function (edit) {
      const name = edit.builtin || '';
      const base = builtin.find(function (rule) { return rule.name === name; });
      const category = String(edit.category || (base ? base.name : '')).trim();
      const keywords = Array.isArray(edit.keywords) ? edit.keywords.slice() : null;
      return { category: category, builtin: name, keywords: keywords, orig: base ? base.name : '', edited: !!(keywords || name && category !== name), off: !!edit.off, fixed: name === 'EMI' || name === 'SIP' };
    });
  }

  function buildRuleEdits(list, type) {
    list = Array.isArray(list) ? list : [];
    const builtin = builtInRules(type), defaults = builtin.map(function (rule) { return { category: rule.name, builtin: rule.name, keywords: null, orig: rule.name, edited: false, off: false, fixed: rule.name === 'EMI' || rule.name === 'SIP' }; });
    const isDefault = list.length === defaults.length && list.every(function (item, index) {
      const def = defaults[index];
      return item.category === def.category && item.builtin === def.builtin && !item.off && (!item.keywords || !item.keywords.length);
    });
    if (isDefault) return null;
    const output = list.map(function (item) {
      const edit = { category: String(item.category || ''), builtin: String(item.builtin || '') };
      if (Array.isArray(item.keywords) && item.keywords.length) edit.keywords = item.keywords.slice();
      if (item.off) edit.off = true;
      return edit;
    }).filter(function (item) { return item.category || item.builtin; });
    return {[type]: output};
  }

  function getRules(state, type) {
    state = state || {};
    const editable = editableRules(state, type), builtin = builtInRules(type), output = [];
    editable.forEach(function (item) {
      if (item.off) return;
      const base = builtin.find(function (rule) { return rule.name === item.builtin; });
      let matcher = base ? base.keywords : null;
      if (item.keywords && item.keywords.length) matcher = compileKeywords(item.keywords);
      if (!matcher) return;
      output.push({ name: item.category || (base ? base.name : ''), aliases: base ? base.aliases : [item.category], keywords: matcher, builtin: item.builtin });
    });
    return output;
  }

  function testRules(list, type, text, state) {
    state = state || {};
    const temp = { budget: state.budget || [] };
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || item.off) continue;
      const base = builtInRules(type).find(function (rule) { return rule.name === item.builtin; });
      let matcher = base ? base.keywords : null;
      if (item.keywords && item.keywords.length) matcher = compileKeywords(item.keywords);
      if (matcher && matcher.test(String(text || ''))) {
        const rule = { name: item.category || (base ? base.name : ''), aliases: base ? base.aliases : [item.category] };
        return type === 'expense' ? normalizeCategory(resolveRule(rule, temp), state) : resolveRule(rule, temp);
      }
    }
    return '';
  }

  function suggestMapping(name, state) {
    state = state || {};
    const raw = String(name == null ? '' : name).trim();
    if (!raw) return '';
    const lower = raw.toLowerCase().replace(/\s+/g,' ').trim();
    const budget = (state.budget || []).find(function (line) { return String(line.name || '').trim().toLowerCase() === lower; });
    if (budget) return budget.name;
    const normalized = normalizeCategory(raw, state);
    if (normalized !== raw) return normalized;
    for (let i = 0; i < SYNONYMS.length; i++) {
      if (SYNONYMS[i].matches.some(function (match) { return lower === match || lower.indexOf(match) >= 0; })) return SYNONYMS[i].to;
    }
    const result = testRules(editableRules(state,'expense'), 'expense', raw, state);
    if (result) return result;
    return testRules(editableRules(state,'income'), 'income', raw, state);
  }

  function rules() {
    return { appCategories: SYSTEM_CATS, expense: EXPENSE_RULES.map(function (rule) { return { category: rule.name, aliases: rule.aliases.slice(), keywords: rule.keywords.toString() }; }), income: INCOME_RULES.map(function (rule) { return { category: rule.name, aliases: rule.aliases.slice(), keywords: rule.keywords.toString() }; }), synonyms: SYNONYMS.map(function (item) { return { name: item.name, to: item.to, matches: item.matches.slice() }; }) };
  }

  function suggestCategory(note, type, state, history) {
    state = state || {};
    const merchant = merchantKey(note);
    history = history || buildHistory(state);
    const key = String(type || '') + '|' + merchant;
    if (merchant && history[key]) {
      const category = String(history[key]);
      return type === 'expense' ? normalizeCategory(category, state) : category;
    }
    const rules = getRules(state,type);
    for (let i = 0; i < rules.length; i++) if (rules[i].keywords.test(String(note || ''))) {
      return type === 'expense' ? normalizeCategory(resolveRule(rules[i], state), state) : resolveRule(rules[i], state);
    }
    return '';
  }

  function effectOn(tx, accountId) {
    if (!tx) return 0;
    const amount = Math.abs(Number(tx.amount) || 0);
    if (tx.type === 'transfer') {
      if (tx.accountId === accountId) return -amount;
      if (tx.toId === accountId) return amount;
      return 0;
    }
    if (tx.accountId !== accountId) return 0;
    if (tx.type === 'income') return amount;
    if (tx.type === 'expense') return -amount;
    return 0;
  }

  function balanceAsOf(state, accountId, date) {
    state = state || {};
    const target = FT.Accounts && FT.Accounts.findTarget ? FT.Accounts.findTarget(state, accountId) : null;
    if (!target) return 0;
    const current = target.kind === 'card' ? Number(target.obj.outstanding) || 0 : Number(target.obj.balance) || 0;
    const cutoff = String(date || '');
    let removedEffects = 0;
    (state.expenses || []).forEach(function (tx) {
      if (tx && tx.date && cutoff && String(tx.date) > cutoff) removedEffects += effectOn(tx, accountId);
    });
    return target.kind === 'card' ? current - removedEffects : current - removedEffects;
  }

  function checkBalance(state, accountId, date, statementBalance) {
    const recorded = Number(balanceAsOf(state, accountId, date)) || 0;
    const statement = Number(statementBalance) || 0;
    const diff = statement - recorded;
    return { recorded: recorded, statement: statement, diff: diff, matched: Math.abs(diff) <= 0.5 };
  }

  function recordAdjustment(state, accountId, date, diff) {
    const amount = Math.abs(Number(diff) || 0);
    if (!amount) return null;
    const type = Number(diff) > 0 ? 'income' : 'expense';
    const tx = {
      id: FT.Storage.uid('tx'), type: type, date: date,
      amount: amount, accountId: accountId, toId: '',
      category: 'Balance Adjustment', note: 'Balance reconciliation adjustment',
      tags: [], source: '', refId: '', paymentId: '', recurId: '', receipt: '', splitId: ''
    };
    state.expenses.push(tx);
    if (FT.Accounts && FT.Accounts.adjust) {
      if (type === 'income') FT.Accounts.adjust(state, accountId, amount);
      else FT.Accounts.adjust(state, accountId, -amount);
    } else {
      const account = (state.accounts || []).find(function (item) { return item.id === accountId; });
      if (account) account.balance += type === 'income' ? amount : -amount;
    }
    return tx;
  }

  function splitSms(text) {
    const input = String(text == null ? '' : text).replace(/\r/g, '').trim();
    if (!input) return [];
    const blankParts = input.split(/\n\s*\n+/).map(function (part) { return part.trim(); }).filter(Boolean);
    if (blankParts.length > 1) return blankParts.reduce(function (out, part) {
      return out.concat(part.split('\n').map(function (line) { return line.trim(); }).filter(Boolean));
    }, []);
    const lines = input.split('\n').map(function (line) { return line.trim(); }).filter(Boolean);
    const directionLines = lines.filter(function (line) { return /\b(debited|spent|withdrawn|paid|purchase|sent|credited|received|deposited|refund)\b/i.test(line) || /\b(?:dr|cr)\b/i.test(line); });
    return directionLines.length > 1 ? directionLines : (lines.length > 1 ? lines : [input]);
  }

  function validDate(year, month, day) {
    if (year < 100) year += 2000;
    if (month < 1 || month > 12 || day < 1 || day > 31) return '';
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
    return year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  }

  function parseSmsDate(text, today) {
    const fallback = /^\d{4}-\d{2}-\d{2}$/.test(String(today || '').trim()) ? String(today).trim() : new Date().toISOString().slice(0, 10);
    let match = /\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/.exec(text);
    if (match) {
      let y = +match[3], m = +match[2], d = +match[1];
      if (+match[2] > 12 && +match[1] <= 12) { d = +match[2]; m = +match[1]; }
      if (y < 100) y += 2000;
      const date = validDate(y, m, d); if (date) return date;
    }
    match = /\b(\d{1,2})[-\s]?([A-Za-z]{3})[-\s]?(\d{2,4})\b/.exec(text);
    if (match) {
      const names = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
      const month = names.indexOf(match[2].toLowerCase()) + 1;
      let y = +match[3]; if (y < 100) y += 2000;
      const date = validDate(y, month, +match[1]); if (date) return date;
    }
    match = /\b(\d{1,2})\s+([A-Za-z]{3,})[,\s]+(\d{2,4})\b/.exec(text);
    if (match) {
      const names = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
      const month = names.indexOf(match[2].toLowerCase().slice(0, 3)) + 1;
      let y = +match[3]; if (y < 100) y += 2000;
      const date = validDate(y, month, +match[1]); if (date) return date;
    }
    return fallback;
  }

  function parseSmsAmount(text) {
    const re = /(?:rs\.?|inr|₹)\s*(?:[,0-9]*\.\d+|[\d,]+)/ig;
    let match, candidates = [];
    while ((match = re.exec(text))) {
      const before = text.slice(Math.max(0, match.index - 25), match.index).toLowerCase();
      if (/\b(?:balance|limit|available|avail|limit)\b/.test(before)) continue;
      const raw = match[0].replace(/(?:rs\.?|inr|₹)/ig, '').replace(/,/g, '').trim();
      const amount = Number(raw);
      if (Number.isFinite(amount) && amount > 0) candidates.push(amount);
    }
    return candidates[0] || 0;
  }

  function parseSmsBalance(text) {
    const match = /\b(?:available|avl|current|bal(?:ance)?)[\s:=-]*(?:rs\.?|inr|₹)?\s*(?:[A-Za-z]*\s*)?([₹RsINR.\s]*[\d,]+(?:\.\d+)?) /i.exec(text);
    if (!match) {
      const simple = /(?:available balance|avl bal|balance|bal)\s*(?:is|:|=|-)?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d+)?)/i.exec(text);
      if (simple) return Number(simple[1].replace(/,/g,'')) || 0;
      return 0;
    }
    return Number(String(match[1]).replace(/[₹RsINR,\s]/ig,'').replace(/^\./,'')) || 0;
  }

  function parseSms(text, today) {
    const items = [], skipped = [];
    splitSms(text).forEach(function (message) {
      const raw = String(message).trim();
      if (!raw) return;
      if (/otp|one time password|never share|verification code/i.test(raw)) { skipped.push(raw); return; }
      if (!/(?:rs\.?|inr|₹)\s*(?:[\d,]+(?:\.\d+)?)/i.test(raw)) { skipped.push(raw); return; }
      const amount = parseSmsAmount(raw);
      if (!amount) { skipped.push(raw); return; }
      const debitRe = /\b(debited|spent|withdrawn|paid|purchase|sent)\b/i;
      const creditRe = /\b(credited|received|deposited|refund)\b/i;
      const debitMatch = debitRe.exec(raw), creditMatch = creditRe.exec(raw);
      let type = '';
      if (debitMatch && (!creditMatch || debitMatch.index < creditMatch.index)) type = 'expense';
      else if (creditMatch) type = 'income';
      else if (/\b(debit|dr)\b/i.test(raw)) type = 'expense';
      else if (/\b(credit|cr)\b/i.test(raw) && !/\b(?:debit|credit)\s+card\b/i.test(raw)) type = 'income';
      if (!type) { skipped.push(raw); return; }

      let last4 = '';
      let match = /(?:a\/c|acct|account|card)\s*(?:no\.?|number)?\s*(?:ending\s*)?(?:xx|x|\*)*[- ]*(\d{3,4})/i.exec(raw);
      if (!match) match = /(?:a\/c|acct|account|card)[^0-9]{0,20}(?:xx|x|\*)*[ -]*(\d{3,4})/i.exec(raw);
      if (match) last4 = match[1];

      let note = '';
      match = /\bvpa\s+([a-z0-9._-]+@[a-z0-9.-]+)/i.exec(raw);
      if (match) note = match[1];
      if (!note) match = /\b(?:trf to|transfer to|paid to|from|at)\s+([^.;,\n]+?)(?=\s+(?:on|for|ref|via|rs|inr|₹|avail|balance)|[.;,\n]|$)/i.exec(raw);
      if (match) note = match[1].trim().replace(/\b(?:rs|inr|₹)\b.*$/i,'').trim();
      if (!note) match = /\binfo[-:\s]+([^.;,\n]{1,40})/i.exec(raw);
      if (match) note = match[1].trim();
      if (!note) note = 'SMS: ' + raw.replace(/\s+/g,' ').slice(0,40);
      const ref = /\bref(?:erence)?(?:\s*no\.?)?\s*[:#-]?\s*(\w+)/i.exec(raw);
      if (ref) note += ' (Ref ' + ref[1] + ')';

      items.push({ type: type, amount: amount, date: parseSmsDate(raw, today), note: note, last4: last4, balance: parseSmsBalance(raw), raw: raw });
    });
    return { items: items, skipped: skipped };
  }

  function findByLast4(state, last4) {
    const digits = String(last4 == null ? '' : last4).replace(/\D/g,'');
    if (digits.length < 3) return null;
    const accounts = (state.accounts || []).concat((state.cards || []).map(function (card) { return Object.assign({}, card, { kind: 'card' }); }));
    for (let i = 0; i < accounts.length; i++) {
      const targetDigits = String(accounts[i].last4 || '').replace(/\D/g,'');
      if (targetDigits && (targetDigits.indexOf(digits) >= 0 || digits.indexOf(targetDigits) >= 0)) return { kind: accounts[i].kind || 'account', id: accounts[i].id, name: accounts[i].name };
    }
    return null;
  }

  function openSms() {
    const host = document.getElementById('dialog-host');
    if (!host) throw Error('Paste SMS dialog is unavailable.');
    host.innerHTML = '<dialog class="form-dialog sms-dialog"><form class="form-body"><h2>Paste bank SMS</h2>' +
      '<label>Bank alert messages<textarea id="sms-text" rows="8" placeholder="Paste one or more bank SMS messages"></textarea></label>' +
      '<div class="sms-options"><label>Default account<select id="sms-default-account">' +
      '<option value="">No account</option>' + FT.Accounts.options(FT.Storage.state,{none:false,cards:true}).map(function (item) { return '<option value="' + FT.ui.esc(item.value) + '">' + FT.ui.esc(item.label) + '</option>'; }).join('') +
      '</select></label><label><input type="checkbox" id="sms-adjust" checked> Also change account balances</label>' +
      '<label><input type="checkbox" id="sms-guess" checked> Guess categories</label>' +
      '<label><input type="checkbox" id="sms-duplicates" checked> Untick duplicate transactions</label>' +
      '<label><input type="checkbox" id="sms-reconcile"> Check balance after import</label>' +
      '<label><input type="checkbox" id="sms-link-rows" checked> Link to my loans, cards, other accounts, SIPs, insurance and bills</label></div>' +
      '<p id="sms-skipped" class="form-hint"></p><p id="sms-latest-balance"></p>' +
      '<div class="table-scroll"><table><thead><tr><th>Include</th><th>Date</th><th>Type</th><th>Description</th><th>Category</th><th>Amount</th><th>Account</th><th>Link to</th></tr></thead><tbody id="sms-preview"></tbody></table></div>' +
      '<p class="form-error" id="sms-error" role="alert"></p>' +
      '<div class="form-actions"><button type="button" class="button secondary" id="sms-cancel">Cancel</button><button type="submit" class="button primary">Import</button></div></form></dialog>';
    const dialog = host.querySelector('dialog'), form = dialog.querySelector('form');
    const accountOptions = [{value:'',label:'No account'}].concat(FT.Accounts.options(FT.Storage.state,{cards:true}));
    let parsed = {items:[],skipped:[]};
    function draw() {
      parsed = parseSms(dialog.querySelector('#sms-text').value, new Date().toISOString().slice(0,10));
      const defaultAccount = dialog.querySelector('#sms-default-account').value;
      let latest = 0;
      const counts = new Map();
      (FT.Storage.state.expenses || []).forEach(function (tx) {
        if (tx.type==='transfer') {
          if(tx.accountId){const key=['expense',tx.date,'expense',Number(tx.amount).toFixed(2),tx.accountId||''].join('|');counts.set(key,(counts.get(key)||0)+1);}
          if(tx.toId){const key=['income',tx.date,'income',Number(tx.amount).toFixed(2),tx.toId||''].join('|');counts.set(key,(counts.get(key)||0)+1);}
        } else {
          const key=[tx.type,tx.date,tx.type,Number(tx.amount).toFixed(2),tx.accountId||''].join('|');counts.set(key,(counts.get(key)||0)+1);
        }
      });
      parsed.items.forEach(function (item,index) {
        item.src=index;
        const match = item.last4 ? findByLast4(FT.Storage.state,item.last4) : null;
        item.accountId = match ? match.id : defaultAccount;
        item.category = '';
        if (dialog.querySelector('#sms-guess').checked) item.category = suggestCategory(item.note,item.type,FT.Storage.state);
        if (!item.category) item.category = item.type === 'income' ? 'Other Income' : 'Other';
        item.category = normalizeCategory(item.category,FT.Storage.state);
        if (FT.Links && dialog.querySelector('#sms-link-rows').checked) item.link=FT.Links.suggest(FT.Storage.state,item);
        if (item.balance) latest = item.balance;
      });
      if (FT.Links) FT.Links.pairBatch(parsed.items);
      dialog.querySelector('#sms-skipped').textContent = parsed.skipped.length ? parsed.skipped.length + ' ignored message(s): OTP, no amount, or unreadable alert.' : '';
      dialog.querySelector('#sms-latest-balance').textContent = latest ? 'Latest available balance mentioned: ' + FT.ui.fmt(latest) : '';
      dialog.querySelector('#sms-preview').innerHTML = parsed.items.map(function (item,index) {
        const key = [item.type,item.date,item.type,Number(item.amount).toFixed(2),item.accountId||''].join('|');
        const available = counts.get(key)||0;
        const isDuplicate = available > 0;
        if (isDuplicate) counts.set(key,available-1);
        const unchecked = (dialog.querySelector('#sms-duplicates').checked && isDuplicate) || item.paired;
        return '<tr><td><input type="checkbox" data-sms-include="'+index+'" '+(!unchecked?'checked':'')+'></td>' +
          '<td><input type="date" data-sms-date="'+index+'" value="'+FT.ui.esc(item.date)+'"></td>' +
          '<td><select data-sms-type="'+index+'"><option value="expense" '+(item.type==='expense'?'selected':'')+'>Expense</option><option value="income" '+(item.type==='income'?'selected':'')+'>Income</option></select></td>' +
          '<td><input type="text" data-sms-note="'+index+'" value="'+FT.ui.esc(item.note)+'"></td>' +
          '<td><input type="text" data-sms-category="'+index+'" value="'+FT.ui.esc(item.category)+'"></td>' +
          '<td><input type="number" min="0.01" step="0.01" data-sms-amount="'+index+'" value="'+item.amount+'"></td>' +
          '<td><select data-sms-account="'+index+'">'+accountOptions.map(function (option) { return '<option value="'+FT.ui.esc(option.value)+'" '+(option.value===item.accountId?'selected':'')+'>'+FT.ui.esc(option.label)+'</option>'; }).join('')+'</select></td>'+
          '<td><select data-sms-link="'+index+'"><option value="">— none —</option>'+((FT.Links&&dialog.querySelector('#sms-link-rows').checked)?FT.Links.options(FT.Storage.state,item).map(function(option){return '<option value="'+FT.ui.esc(option.value)+'" '+(item.link&&item.link.key===option.value?'selected':'')+'>'+FT.ui.esc((item.link&&item.link.sure?'Sure: ':'Possible: ')+option.label)+'</option>';}).join(''):'')+'</select></td></tr>';
      }).join('');
    }
    ['sms-text','sms-default-account','sms-duplicates','sms-guess','sms-link-rows'].forEach(function (id) {
      dialog.querySelector('#'+id).addEventListener(id === 'sms-text' ? 'input' : 'change',draw);
    });
    dialog.querySelector('#sms-cancel').addEventListener('click',function(){dialog.close();});
    form.addEventListener('submit',function(event){
      event.preventDefault();
      let count = 0, latestBalance = 0, reconcileAccount = '', reconcileDate = '';
      try {
        FT.Storage.commit(function(state){
          const categorySet = new Set((state.budget||[]).map(function(x){return String(x.name||'').toLowerCase();}));
          parsed.items.forEach(function(item,index){
            if (!dialog.querySelector('[data-sms-include="'+index+'"]').checked) return;
            if (item.paired && item.type==='income') return;
            const date = dialog.querySelector('[data-sms-date="'+index+'"]').value || item.date;
            const type = dialog.querySelector('[data-sms-type="'+index+'"]').value;
            const note = dialog.querySelector('[data-sms-note="'+index+'"]').value.trim();
            let category = dialog.querySelector('[data-sms-category="'+index+'"]').value.trim();
            const amount = Number(dialog.querySelector('[data-sms-amount="'+index+'"]').value);
            const accountId = dialog.querySelector('[data-sms-account="'+index+'"]').value;
            if (!Number.isFinite(amount) || amount <= 0) return;
            let linkHandled=false;
            if(dialog.querySelector('#sms-link-rows').checked&&FT.Links){
              let linkKey=dialog.querySelector('[data-sms-link="'+index+'"]')?dialog.querySelector('[data-sms-link="'+index+'"]').value:'';
              if(!linkKey&&item.pairKey)linkKey=item.pairKey;
              if(linkKey){
                const link=FT.Links.resolve(state,{date:date,type:type,amount:amount,note:note,accountId:accountId},linkKey);
                if(link)linkHandled=FT.Links.apply(state,{date:date,type:type,amount:amount,note:note,accountId:accountId},link,{accountId:accountId,adjust:dialog.querySelector('#sms-adjust').checked,applyLinks:true});
              }
            }
            if(linkHandled){count++;return;}
            category = type === 'expense' ? normalizeCategory(category,state) : category;
            if (!category) category = type === 'income' ? 'Other Income' : 'Other';
            if (type === 'expense' && isSystemCategory(category) === false &&
                !/^(?:other)$/i.test(category) &&
                !categorySet.has(category.toLowerCase())) {
              state.budget.push({id:FT.Storage.uid('budget'),name:category,type:'expense',amount:0,icon:'📱',rollover:false});categorySet.add(category.toLowerCase());
            }
            state.expenses.push({id:FT.Storage.uid('tx'),type:type,date:date,amount:amount,accountId:accountId,toId:'',category:category,note:note,tags:[],source:'',refId:'',paymentId:'',recurId:'',receipt:'',splitId:''});
            if (accountId && dialog.querySelector('#sms-adjust').checked && FT.Accounts && FT.Accounts.adjust) FT.Accounts.adjust(state,accountId,type==='income'?amount:-amount);
            count++;
            if (item.balance) latestBalance=item.balance;
            if (!reconcileAccount && accountId) reconcileAccount=accountId;
            if (!reconcileDate) reconcileDate=date;
          });
          state.settings.lastStatementImport = new Date().toISOString().slice(0,10);
        });
        dialog.close();
        if (FT.ui.toast) FT.ui.toast('Imported '+count+' SMS transaction(s).','ok');
        if (dialog.querySelector('#sms-reconcile').checked && reconcileAccount && latestBalance) openReconcile(reconcileAccount,{date:reconcileDate,balance:latestBalance});
      } catch (error) { dialog.querySelector('#sms-error').textContent=error.message||String(error); }
    });
    draw();
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open','');
    return dialog;
  }

  function openReconcile(accountId, options) {
    options = options || {};
    const state = FT.Storage.state;
    const accounts = (state.accounts || []).map(function (a) { return { value: a.id, label: a.name + ' · Bank' }; });
    const cards = (state.cards || []).map(function (c) { return { value: c.id, label: c.name + ' · Card' }; });
    const accountOptions = accounts.concat(cards);
    if (!accountId && accountOptions.length) accountId = accountOptions[0].value;
    const today = new Date().toISOString().slice(0, 10);
    const initialDate = options.date || today;
    const initialBalance = options.balance != null ? Number(options.balance) : '';
    const host = document.getElementById('dialog-host');
    if (!host) throw Error('Reconcile dialog is unavailable.');
    host.innerHTML = '<dialog class="form-dialog reconcile-dialog"><form class="form-body"><h2>Reconcile account</h2>' +
      '<label>Account<select id="reconcile-account">' + accountOptions.map(function (item) { return '<option value="' + FT.ui.esc(item.value) + '">' + FT.ui.esc(item.label) + '</option>'; }).join('') + '</select></label>' +
      '<label>Statement date<input id="reconcile-date" type="date" value="' + FT.ui.esc(initialDate) + '" required></label>' +
      '<label>Closing balance<input id="reconcile-balance" type="number" step="0.01" value="' + FT.ui.esc(initialBalance) + '" required></label>' +
      '<div id="reconcile-summary" aria-live="polite"></div><p id="reconcile-causes"></p>' +
      '<p class="form-error" id="reconcile-error" role="alert"></p>' +
      '<div class="form-actions"><button type="button" class="button secondary" id="reconcile-cancel">Cancel</button>' +
      '<button type="button" class="button secondary" id="reconcile-import">Import statement…</button>' +
      '<button type="button" class="button secondary" id="reconcile-mark">Mark reconciled</button>' +
      '<button type="button" class="button primary" id="reconcile-adjust">Record adjustment</button></div></form></dialog>';
    const dialog = host.querySelector('dialog'), form = dialog.querySelector('form');
    dialog.querySelector('#reconcile-account').value = accountId;
    function draw() {
      const id = dialog.querySelector('#reconcile-account').value, date = dialog.querySelector('#reconcile-date').value;
      const balance = Number(dialog.querySelector('#reconcile-balance').value);
      const result = checkBalance(FT.Storage.state, id, date, balance);
      dialog.querySelector('#reconcile-summary').innerHTML =
        '<p>App recorded: <strong id="reconcile-recorded">' + FT.ui.fmt(result.recorded) + '</strong></p>' +
        '<p>Statement says: <strong id="reconcile-statement">' + FT.ui.fmt(result.statement) + '</strong></p>' +
        '<p>Difference: <strong id="reconcile-diff">' + FT.ui.fmt(result.diff) + '</strong></p>';
      let causes = '';
      if (!result.matched) {
        causes = result.diff > 0
          ? 'Likely missing income/deposits, or imports made without applying the balance.'
          : 'Likely double-recorded spending or missing/extra withdrawals.';
      } else causes = 'The balances match.';
      dialog.querySelector('#reconcile-causes').textContent = causes;
      const mark = dialog.querySelector('#reconcile-mark'), adjust = dialog.querySelector('#reconcile-adjust');
      mark.hidden = !result.matched;
      adjust.hidden = result.matched;
      adjust.textContent = 'Record ' + (result.diff >= 0 ? '+₹' : '-₹') + FT.ui.fmt(Math.abs(result.diff)).replace(/^₹/, '') + ' adjustment';
    }
    dialog.querySelector('#reconcile-account').addEventListener('change', draw);
    dialog.querySelector('#reconcile-date').addEventListener('change', draw);
    dialog.querySelector('#reconcile-balance').addEventListener('input', draw);
    dialog.querySelector('#reconcile-cancel').addEventListener('click', function () { dialog.close(); });
    dialog.querySelector('#reconcile-import').addEventListener('click', function () {
      dialog.close();
      if (FT.Importer && typeof FT.Importer.start === 'function') FT.Importer.start();
    });
    dialog.querySelector('#reconcile-mark').addEventListener('click', function () {
      const id = dialog.querySelector('#reconcile-account').value, date = dialog.querySelector('#reconcile-date').value;
      const result = checkBalance(FT.Storage.state, id, date, Number(dialog.querySelector('#reconcile-balance').value));
      if (!result.matched) return;
      FT.Storage.commit(function (s) {
        const target = FT.Accounts && FT.Accounts.findTarget ? FT.Accounts.findTarget(s, id) : null;
        if (target) target.obj.reconciledOn = date;
      });
      dialog.close();
    });
    dialog.querySelector('#reconcile-adjust').addEventListener('click', function () {
      const id = dialog.querySelector('#reconcile-account').value, date = dialog.querySelector('#reconcile-date').value;
      const result = checkBalance(FT.Storage.state, id, date, Number(dialog.querySelector('#reconcile-balance').value));
      if (!date || result.matched) return;
      try {
        FT.Storage.commit(function (s) {
          recordAdjustment(s, id, date, result.diff);
          const target = FT.Accounts && FT.Accounts.findTarget ? FT.Accounts.findTarget(s, id) : null;
          if (target) target.obj.reconciledOn = date;
        });
        dialog.close();
      } catch (error) { dialog.querySelector('#reconcile-error').textContent = error.message || String(error); }
    });
    draw();
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    return dialog;
  }

  FT.Statements = {
    SYSTEM_CATS: SYSTEM_CATS,
    EXPENSE_RULES: EXPENSE_RULES,
    INCOME_RULES: INCOME_RULES,
    isSystemCategory: isSystemCategory,
    normalizeCategory: normalizeCategory,
    tidyPlan: tidyPlan,
    tidy: tidy,
    merchantKey: merchantKey,
    buildHistory: buildHistory,
    suggestCategory: suggestCategory,
    effectOn: effectOn,
    balanceAsOf: balanceAsOf,
    checkBalance: checkBalance,
    recordAdjustment: recordAdjustment,
    openReconcile: openReconcile,
    reconcile: openReconcile,
    splitSms: splitSms,
    parseSmsDate: parseSmsDate,
    parseSms: parseSms,
    findByLast4: findByLast4,
    openSms: openSms,
    compileKeywords: compileKeywords,
    editableRules: editableRules,
    buildRuleEdits: buildRuleEdits,
    getRules: getRules,
    testRules: testRules,
    suggestMapping: suggestMapping,
    rules: rules
  };
}());
