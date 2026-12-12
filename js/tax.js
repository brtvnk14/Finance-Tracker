(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const RULES = {
    cess: 0.04,
    new: { standardDeduction: 75000, rebateLimit: 1200000, marginalRelief: true, slabs: [{ upto: 400000, rate: 0 }, { upto: 800000, rate: .05 }, { upto: 1200000, rate: .10 }, { upto: 1600000, rate: .15 }, { upto: 2000000, rate: .20 }, { upto: 2400000, rate: .25 }, { upto: Infinity, rate: .30 }] },
    old: { standardDeduction: 50000, rebateLimit: 500000, marginalRelief: false, slabs: [{ upto: 250000, rate: 0 }, { upto: 500000, rate: .05 }, { upto: 1000000, rate: .20 }, { upto: Infinity, rate: .30 }] },
    limits: { section80C: 150000, section80CCD1B: 50000, section80DSelf: 25000, section80DParents: 25000, section80DSenior: 50000, section24b: 200000 }
  };
  function slabTax(regime, taxable) {
    const key = String(regime || '').toLowerCase().indexOf('old') >= 0 ? 'old' : 'new', income = Math.max(0, Number(taxable) || 0), slabs = RULES[key].slabs;
    let prior = 0, total = 0;
    for (let i = 0; i < slabs.length && income > prior; i++) {
      const slab = slabs[i], amount = Math.min(income, slab.upto) - prior;
      if (amount > 0) total += amount * slab.rate;
      prior = slab.upto;
    }
    return total;
  }
  function taxFor(regime, taxable) {
    const key = String(regime || '').toLowerCase().indexOf('old') >= 0 ? 'old' : 'new', income = Math.max(0, Number(taxable) || 0);
    if (income <= RULES[key].rebateLimit) return 0;
    let beforeCess = slabTax(key, income);
    if (key === 'new' && RULES.new.marginalRelief) beforeCess = Math.min(beforeCess, income - RULES.new.rebateLimit);
    const taxWithCess = beforeCess * (1 + RULES.cess);
    return key === 'new' && RULES.new.marginalRelief ? Math.min(taxWithCess, income - RULES.new.rebateLimit) : taxWithCess;
  }
  function fyStartOf(date) {
    let year, month;
    if (date instanceof Date) { year = date.getFullYear(); month = date.getMonth() + 1; }
    else { const match = /^(\d{4})-(\d{2})/.exec(String(date || '')); if (!match) return NaN; year = Number(match[1]); month = Number(match[2]); }
    return month >= 4 ? year : year - 1;
  }
  function fyLabel(year) { year = Number(year); return Number.isFinite(year) ? String(year) + '-' + String((year + 1) % 100).padStart(2, '0') : ''; }
  function breakEvenDeductions(gross, newTax) {
    gross = Math.max(0, Number(gross) || 0); newTax = Math.max(0, Number(newTax) || 0);
    if (!gross) return 0;
    if (taxFor('old', gross) <= newTax) return 0;
    let low = 0, high = gross;
    for (let i = 0; i < 100; i++) {
      const mid = (low + high) / 2;
      if (taxFor('old', gross - mid) <= newTax) high = mid; else low = mid;
    }
    return high;
  }
  function monthInFy(date, year) { return !!date && date >= String(year) + '-04-01' && date <= String(Number(year) + 1) + '-03-31'; }
  function annualPremium(policy) {
    const counts = { once: 0, monthly: 12, quarterly: 4, halfyearly: 2, yearly: 1 };
    return (Number(policy.premium) || 0) * (Object.prototype.hasOwnProperty.call(counts, policy.freq) ? counts[policy.freq] : 0);
  }
  function isHomeLoan(loan) { return loan && (String(loan.type || '').toLowerCase() === 'home' || /home|housing|mortgage/i.test(String(loan.name || ''))); }
  function split(loan, entry) {
    const amount = Math.max(0, Number(entry && entry.amount) || 0), rate = Math.max(0, Number(loan && loan.rate) || 0), start = String(loan && loan.startDate || '').slice(0, 7), when = String(entry && entry.date || '').slice(0, 7);
    const startMatch = /^(\d{4})-(\d{2})$/.exec(start), whenMatch = /^(\d{4})-(\d{2})$/.exec(when);
    let balance = Number(loan && loan.balance) || 0;
    if (Number(loan && loan.original) > 0 && Number(loan.emi) > 0 && startMatch && whenMatch) {
      balance = Number(loan.original);
      const months = Math.max(0, (Number(whenMatch[1]) - Number(startMatch[1])) * 12 + Number(whenMatch[2]) - Number(startMatch[2]));
      for (let i = 0; i < months && balance > 0; i++) {
        const interest = balance * rate / 1200;
        balance = Math.max(0, balance - Math.max(0, Number(loan.emi) - interest));
      }
    }
    const interest = Math.min(amount, Math.max(0, balance * rate / 1200));
    return { interest: interest, principal: Math.max(0, amount - interest), balance: balance, amount: amount };
  }
  function classifyExpense(entry) {
    const text = (String(entry.category || '') + ' ' + String(entry.note || '') + ' ' + String(entry.description || '')).toLowerCase();
    if (/\bnps\b/.test(text)) return 'nps';
    if (/\b(ppf|epf|vpf|elss|tax\s*saver|sukanya)\b/.test(text)) return 'ppf';
    if (/\b(lic|life insurance|term plan|jeevan|endowment|ulip)\b/.test(text)) return 'life';
    if (/\b(health|mediclaim|star health)\b/.test(text) && /\b(insurance|premium|policy|mediclaim)\b/.test(text)) return /\b(parents|mother|father|mom|papa|dad)\b/.test(text) ? 'healthParents' : 'healthSelf';
    return '';
  }
  function homeEmiMatch(entry, loan) {
    const text = (String(entry.category || '') + ' ' + String(entry.note || '') + ' ' + String(entry.description || '')).toLowerCase(), loanName = String(loan.name || '').trim().toLowerCase();
    if (/\b(personal|car|vehicle|education|credit.?card|gold loan)\b/.test(text)) return false;
    const home = /\b(home|housing|mortgage|hl)\b/.test(text) || (loanName.length >= 4 && text.indexOf(loanName) >= 0);
    return home && /\b(emi|loan)\b/.test(text);
  }
  function compute(state, fyStart) {
    state = state || {};
    const tax = state.tax || {}, fyMatch = typeof fyStart === 'string' ? /^(\d{4})/.exec(fyStart) : null, requestedYear = fyStart == null ? NaN : (fyMatch ? Number(fyMatch[1]) : Number(fyStart)), startYear = Number.isFinite(requestedYear) ? requestedYear : fyStartOf(new Date()), start = String(startYear) + '-04-01', end = String(startYear + 1) + '-03-31';
    const gross = Math.max(0, Number(tax.grossAnnual) > 0 ? Number(tax.grossAnnual) : (Number(state.salary) || 0) * 12);
    const expenses = (state.expenses || []).filter(function (entry) { return entry.type === 'expense' && monthInFy(entry.date, startYear); });
    const tagged80cPolicies = (state.insurance || []).filter(function (policy) { return policy.active !== false && policy.taxSection === '80C'; });
    const tagged80dPolicies = (state.insurance || []).filter(function (policy) { return policy.active !== false && policy.taxSection === '80D'; });
    const policy80c = tagged80cPolicies.reduce(function (sum, policy) { return sum + annualPremium(policy); }, 0);
    let policy80dSelf = 0, policy80dParents = 0;
    tagged80dPolicies.forEach(function (policy) { if (policy.forWhom === 'parents') policy80dParents += annualPremium(policy); else policy80dSelf += annualPremium(policy); });
    const imported = { ppf: 0, life: 0, nps: 0, healthSelf: 0, healthParents: 0, counts: { ppf: 0, life: 0, nps: 0, healthSelf: 0, healthParents: 0 } };
    expenses.forEach(function (entry) {
      if (entry.source || entry.paymentId) return;
      const kind = classifyExpense(entry);
      if (!kind) return;
      if (kind === 'life' && tagged80cPolicies.length) return;
      if ((kind === 'healthSelf' || kind === 'healthParents') && tagged80dPolicies.length) return;
      imported[kind] += Number(entry.amount) || 0; imported.counts[kind]++;
    });
    const sip = { ppf: 0, nps: 0, counts: { ppf: 0, nps: 0 } };
    expenses.forEach(function (entry) {
      if (entry.source !== 'sip' || !entry.refId) return;
      const holding = (state.investments || []).find(function (item) { return item.id === entry.refId; });
      if (!holding) return;
      if (holding.type === 'ppf' || holding.type === 'epf') { sip.ppf += Number(entry.amount) || 0; sip.counts.ppf++; }
      else if (holding.type === 'nps') { sip.nps += Number(entry.amount) || 0; sip.counts.nps++; }
    });
    const homeLoans = (state.loans || []).filter(isHomeLoan);
    let principalExact = 0, interestExact = 0, exactCount = 0;
    homeLoans.forEach(function (loan) { (loan.payments || []).filter(function (payment) { return monthInFy(payment.date, startYear); }).forEach(function (payment) { principalExact += Number(payment.principal) || 0; interestExact += Number(payment.interest) || 0; exactCount++; }); });
    let principalImported = 0, interestImported = 0, importedEmiCount = 0;
    expenses.forEach(function (entry) {
      if (entry.source || entry.paymentId) return;
      const loan = homeLoans.find(function (item) { return homeEmiMatch(entry, item); });
      if (!loan) return;
      const duplicate = (loan.payments || []).some(function (payment) { return payment.date === entry.date && Math.abs(Number(payment.amount) - Number(entry.amount)) < .01; });
      if (duplicate) return;
      const amount = split(loan, entry); principalImported += amount.principal; interestImported += amount.interest; importedEmiCount++;
    });
    const other80c = Math.max(0, Number(tax.other80c == null ? tax.c80 : tax.other80c) || 0);
    const homePrincipal = principalExact + principalImported;
    const raw80c = other80c + policy80c + imported.ppf + sip.ppf + imported.life + homePrincipal;
    const used80c = Math.min(RULES.limits.section80C, raw80c);
    const rawNps = Math.max(0, Number(tax.extraNps == null ? tax.nps1b : tax.extraNps) || 0) + imported.nps + sip.nps;
    const usedNps = Math.min(RULES.limits.section80CCD1B, rawNps);
    const selfSenior = !!tax.selfSenior, parentsSenior = !!tax.parentsSenior;
    const selfLimit = selfSenior ? RULES.limits.section80DSenior : RULES.limits.section80DSelf;
    const parentsLimit = parentsSenior ? RULES.limits.section80DSenior : RULES.limits.section80DParents;
    const raw80dSelf = policy80dSelf + imported.healthSelf, raw80dParents = policy80dParents + imported.healthParents;
    const used80dSelf = Math.min(selfLimit, raw80dSelf), used80dParents = Math.min(parentsLimit, raw80dParents);
    const employerNps = Math.max(0, Number(tax.employerNps) || 0), hra = Math.max(0, Number(tax.hra) || 0), otherDeductions = Math.max(0, Number(tax.otherDeductions == null ? tax.other : tax.otherDeductions) || 0);
    const overrideOn = tax.homeInterestOverrideOn === true || (tax.homeInterestOverrideOn == null && Number(tax.homeInterestOverride == null ? tax.homeInterest : tax.homeInterestOverride) > 0);
    const estimatedInterest = interestExact + interestImported;
    const homeInterestUsed = overrideOn ? Math.max(0, Number(tax.homeInterestOverride == null ? tax.homeInterest : tax.homeInterestOverride) || 0) : estimatedInterest;
    const oldOther = used80c + usedNps + used80dSelf + used80dParents + employerNps + hra + Math.min(RULES.limits.section24b, homeInterestUsed) + otherDeductions;
    const standardOld = Math.min(gross, RULES.old.standardDeduction), standardNew = Math.min(gross, RULES.new.standardDeduction);
    const newOther = employerNps;
    const oldDeductions = Math.min(gross, standardOld + oldOther), newDeductions = Math.min(gross, standardNew + newOther);
    const taxableOld = Math.max(0, gross - oldDeductions), taxableNew = Math.max(0, gross - newDeductions);
    const oldTax = taxFor('old', taxableOld), newTax = taxFor('new', taxableNew);
    const breakEven = breakEvenDeductions(gross, newTax), better = oldTax < newTax ? 'Old regime' : 'New regime';
    const importedNotes = function (kinds) { return kinds.filter(function (kind) { return imported.counts[kind]; }).map(function (kind) { return imported.counts[kind] + ' recorded / imported entr' + (imported.counts[kind] === 1 ? 'y' : 'ies'); }).join(', '); };
    const notes80c = [];
    if (imported.counts.ppf) notes80c.push(imported.counts.ppf + ' imported PPF / EPF / tax-saver expense(s)');
    if (sip.counts.ppf) notes80c.push(sip.counts.ppf + ' PPF / EPF SIP(s)');
    if (imported.counts.life) notes80c.push(imported.counts.life + ' imported life-insurance expense(s)');
    if (homePrincipal > 0) notes80c.push((exactCount + importedEmiCount) + ' recorded / imported home-loan payment(s); imported principal is estimated');
    if (tagged80cPolicies.length) notes80c.push(tagged80cPolicies.length + ' tagged 80C policy/policies annualised; guessed life-insurance expenses skipped');
    const notesInterest = overrideOn ? 'User override takes precedence over recorded and estimated interest.' : (importedEmiCount ? importedEmiCount + ' recorded / imported entries; imported home-loan figures are estimated from the reducing-balance schedule.' : exactCount ? exactCount + ' recorded home-loan payment(s); exact payment split used.' : 'No home-loan interest recorded for this FY.');
    const rows = [
      { item: 'Standard deduction', section: 'Old regime', used: standardOld, limit: RULES.old.standardDeduction, counted: standardOld, roomLeft: RULES.old.standardDeduction - standardOld, notes: '' },
      { item: 'Standard deduction', section: 'New regime', used: standardNew, limit: RULES.new.standardDeduction, counted: standardNew, roomLeft: RULES.new.standardDeduction - standardNew, notes: '' },
      { item: 'Section 80C', section: 'Old regime', used: raw80c, limit: RULES.limits.section80C, counted: used80c, roomLeft: RULES.limits.section80C - used80c, notes: notes80c.join('; ') || 'No 80C entries or inputs recorded.' },
      { item: 'Section 80CCD(1B)', section: 'Old regime', used: rawNps, limit: RULES.limits.section80CCD1B, counted: usedNps, roomLeft: RULES.limits.section80CCD1B - usedNps, notes: [importedNotes(['nps']), sip.counts.nps ? sip.counts.nps + ' NPS SIP(s)' : ''].filter(Boolean).join(', ') },
      { item: 'Section 80D — self & family', section: 'Old regime', used: raw80dSelf, limit: selfLimit, counted: used80dSelf, roomLeft: selfLimit - used80dSelf, notes: tagged80dPolicies.length ? 'Tagged policy premiums replace guessed health premiums.' : importedNotes(['healthSelf']) },
      { item: 'Section 80D — parents', section: 'Old regime', used: raw80dParents, limit: parentsLimit, counted: used80dParents, roomLeft: parentsLimit - used80dParents, notes: tagged80dPolicies.length ? 'Tagged policy premiums replace guessed health premiums.' : importedNotes(['healthParents']) },
      { item: 'Employer NPS — 80CCD(2)', section: 'Both regimes', used: employerNps, limit: null, counted: employerNps, roomLeft: null, notes: 'Applied in old and new regime estimates.' },
      { item: 'HRA exemption', section: 'Old regime', used: hra, limit: null, counted: hra, roomLeft: null, notes: '' },
      { item: 'Home-loan interest — 24(b)', section: 'Old regime', used: homeInterestUsed, limit: RULES.limits.section24b, counted: Math.min(RULES.limits.section24b, homeInterestUsed), roomLeft: Math.max(0, RULES.limits.section24b - Math.min(RULES.limits.section24b, homeInterestUsed)), notes: notesInterest },
      { item: 'Other deductions', section: 'Old regime', used: otherDeductions, limit: null, counted: otherDeductions, roomLeft: null, notes: '' }
    ];
    return {
      fyStart: startYear, fy: fyLabel(startYear), fyRange: { start: start, end: end }, gross: gross, grossIncome: gross,
      rows: rows, oldDeductions: oldDeductions, newDeductions: newDeductions, deductions: { old: oldDeductions, new: newDeductions },
      taxableOld: taxableOld, taxableNew: taxableNew, taxable: { old: taxableOld, new: taxableNew }, oldTax: oldTax, newTax: newTax,
      taxes: { old: oldTax, new: newTax }, better: better, saving: Math.abs(oldTax - newTax), breakEven: breakEven,
      actualOldDeductions: oldDeductions, breakEvenShortfall: breakEven == null ? null : Math.max(0, breakEven - oldDeductions),
      unused80c: RULES.limits.section80C - used80c, unusedNps: RULES.limits.section80CCD1B - usedNps,
      imported: { ppf: imported.ppf, life: imported.life, nps: imported.nps, healthSelf: imported.healthSelf, healthParents: imported.healthParents, sipPpf: sip.ppf, sipNps: sip.nps, homePrincipal: principalExact + principalImported, homeInterest: homeInterestUsed, exactHomePayments: exactCount, importedHomeEmis: importedEmiCount }
    };
  }
  function fmt(value) { return FT.ui.fmt(value); }
  function render(root) {
    const currentStart = fyStartOf(new Date()), available = Array.from({ length: 6 }, function (_, index) { return currentStart - index; });
    const selected = available[0], state = FT.Storage.state;
    root.innerHTML = '<section class="panel"><h1>Tax Planning</h1><div class="tax-controls"><label for="tax-fy">Financial year</label><select id="tax-fy">' + available.map(function (year) { return '<option value="' + year + '">' + FT.ui.esc(fyLabel(year)) + '</option>'; }).join('') + '</select> <button type="button" class="button secondary" id="tax-edit">Edit income &amp; inputs</button></div><div id="tax-results"></div><p class="notice">FY 2026–27 resident-individual slabs. Surcharge, senior-citizen slabs, capital gains and perquisites are not modelled. Illustrative only; this is not tax advice. Tax rules are kept in RULES so they can be updated.</p></section>';
    const select = root.querySelector('#tax-fy'), output = root.querySelector('#tax-results'); select.value = String(selected);
    function draw(year) {
      const result = compute(FT.Storage.state, Number(year));
      const deductionRows = result.rows.map(function (row) { return '<tr><td>' + FT.ui.esc(row.item) + '</td><td>' + FT.ui.esc(row.section) + '</td><td>' + fmt(row.used) + '</td><td>' + (row.limit == null ? '—' : fmt(row.limit)) + '</td><td>' + fmt(row.counted) + '</td><td>' + (row.roomLeft == null ? '—' : fmt(row.roomLeft)) + '</td><td>' + FT.ui.esc(row.notes) + '</td></tr>'; }).join('');
      output.innerHTML = '<div class="card-grid"><article class="card">Gross income <strong>' + fmt(result.gross) + '</strong></article><article class="card">Old-regime tax <strong>' + fmt(result.oldTax) + '</strong></article><article class="card">New-regime tax <strong>' + fmt(result.newTax) + '</strong></article><article class="card">Better estimate <strong>' + FT.ui.esc(result.better) + '</strong></article><article class="card">Yearly saving <strong>' + fmt(result.saving) + '</strong></article></div>' +
        '<h2>Old vs new regime · FY ' + FT.ui.esc(result.fy) + '</h2><div class="table-scroll"><table><thead><tr><th>Regime</th><th>Gross</th><th>Deductions</th><th>Taxable income</th><th>Estimated tax incl. cess</th></tr></thead><tbody><tr><td>Old</td><td>' + fmt(result.gross) + '</td><td>' + fmt(result.oldDeductions) + '</td><td>' + fmt(result.taxableOld) + '</td><td>' + fmt(result.oldTax) + '</td></tr><tr><td>New</td><td>' + fmt(result.gross) + '</td><td>' + fmt(result.newDeductions) + '</td><td>' + fmt(result.taxableNew) + '</td><td>' + fmt(result.newTax) + '</td></tr></tbody></table></div>' +
        '<p>Break-even: total old-regime deductions of ' + fmt(result.breakEven) + ' are needed for the old regime to be no worse than the new estimate. You have ' + fmt(result.actualOldDeductions) + '; shortfall ' + fmt(result.breakEvenShortfall) + '.</p><p>Unused room: 80C ' + fmt(result.unused80c) + '; 80CCD(1B) ' + fmt(result.unusedNps) + '.</p>' +
        '<h2>Deductions and imported entries</h2><div class="table-scroll"><table><thead><tr><th>Item</th><th>Section</th><th>Used</th><th>Limit</th><th>Counted</th><th>Room left</th><th>Notes</th></tr></thead><tbody>' + deductionRows + '</tbody></table></div>';
    }
    draw(selected); select.addEventListener('change', function () { draw(select.value); });
    root.querySelector('#tax-edit').addEventListener('click', function () {
      const tax = FT.Storage.state.tax || {};
      FT.ui.openForm({ title: 'Income and tax inputs', fields: [
        { name: 'grossAnnual', label: 'Gross annual income (0 uses salary × 12)', type: 'number', min: 0, value: tax.grossAnnual || 0 },
        { name: 'other80c', label: 'Other 80C contributions', type: 'number', min: 0, value: tax.other80c || tax.c80 || 0 },
        { name: 'extraNps', label: 'Extra NPS contribution (80CCD(1B))', type: 'number', min: 0, value: tax.extraNps || tax.nps1b || 0 },
        { name: 'employerNps', label: 'Employer NPS (80CCD(2))', type: 'number', min: 0, value: tax.employerNps || 0 },
        { name: 'hra', label: 'HRA exemption', type: 'number', min: 0, value: tax.hra || 0 },
        { name: 'homeInterestOverrideOn', label: 'Override home-loan interest?', type: 'select', value: String(!!tax.homeInterestOverrideOn), options: [{ value: 'false', label: 'No; use recorded / estimated interest' }, { value: 'true', label: 'Yes; use my amount' }] },
        { name: 'homeInterestOverride', label: 'Home-loan interest override', type: 'number', min: 0, value: tax.homeInterestOverride == null ? '' : tax.homeInterestOverride },
        { name: 'otherDeductions', label: 'Other old-regime deductions', type: 'number', min: 0, value: tax.otherDeductions || tax.other || 0 },
        { name: 'selfSenior', label: 'Self is a senior citizen for 80D', type: 'select', value: String(!!tax.selfSenior), options: [{ value: 'false', label: 'No' }, { value: 'true', label: 'Yes' }] },
        { name: 'parentsSenior', label: 'Parents are senior citizens for 80D', type: 'select', value: String(!!tax.parentsSenior), options: [{ value: 'false', label: 'No' }, { value: 'true', label: 'Yes' }] }
      ], onSubmit: function (values) {
        FT.Storage.commit(function (draft) { draft.tax = Object.assign({}, draft.tax, values, { selfSenior: values.selfSenior === 'true', parentsSenior: values.parentsSenior === 'true', homeInterestOverrideOn: values.homeInterestOverrideOn === 'true' }); });
      } });
    });
  }
  FT.Tax = { RULES: RULES, slabTax: slabTax, taxFor: taxFor, fyStartOf: fyStartOf, fyLabel: fyLabel, breakEvenDeductions: breakEvenDeductions, split: split, classifyExpense: classifyExpense, compute: compute, render: render };
  FT.App.register({ id: 'tax-planning', label: 'Tax Planning', render: render });
}());
