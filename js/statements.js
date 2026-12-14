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

  function suggestCategory(note, type, state, history) {
    state = state || {};
    const merchant = merchantKey(note);
    history = history || buildHistory(state);
    const key = String(type || '') + '|' + merchant;
    if (merchant && history[key]) {
      const category = String(history[key]);
      return type === 'expense' ? normalizeCategory(category, state) : category;
    }
    const rules = type === 'income' ? INCOME_RULES : EXPENSE_RULES;
    for (let i = 0; i < rules.length; i++) if (rules[i].keywords.test(String(note || ''))) {
      return type === 'expense' ? normalizeCategory(resolveRule(rules[i], state), state) : resolveRule(rules[i], state);
    }
    return '';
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
    suggestCategory: suggestCategory
  };
}());
