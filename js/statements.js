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
    reconcile: openReconcile
  };
}());
