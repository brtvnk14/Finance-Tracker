/*
 * tax.js — tax planning for Indian salaried individuals: deductions you have
 * used (80C, 80D, NPS, home-loan interest) with the room left, and an
 * old-vs-new regime comparison.
 *
 * Rates are the resident-individual slabs for FY 2026-27 (unchanged from FY
 * 2025-26). They are plain data in RULES so they are easy to update. Not
 * modelled: surcharge (income above ₹50 lakh), senior-citizen slabs,
 * capital-gains/special-rate income, perquisites and set-off of losses.
 * Illustrative only — confirm with a tax professional.
 */
(function() {
'use strict';
const FT = (window.FT = window.FT || {});

const RULES = {
  cess: 0.04,
  new: {
    label: 'New regime',
    standardDeduction: 75000,
    // [upper limit of the band, rate]
    slabs: [
      [400000, 0], [800000, 0.05], [1200000, 0.10], [1600000, 0.15],
      [2000000, 0.20], [2400000, 0.25], [Infinity, 0.30]
    ],
    rebateLimit: 1200000  // no tax up to this taxable income, with marginal
                          // relief just above it
  },
  old: {
    label: 'Old regime',
    standardDeduction: 50000,
    slabs: [[250000, 0], [500000, 0.05], [1000000, 0.20], [Infinity, 0.30]],
    rebateLimit: 500000
  },
  limits: {
    c80: 150000,
    nps1b: 50000,
    d80Self: 25000,
    d80SelfSenior: 50000,
    d80Parents: 25000,
    d80ParentsSenior: 50000,
    homeInterest: 200000
  }
};

/** Slab tax before rebate and cess. */
function slabTax(taxable, slabs) {
  let tax = 0, lower = 0;
  for (const [upper, rate] of slabs) {
    if (taxable > lower) tax += (Math.min(taxable, upper) - lower) * rate;
    lower = upper;
    if (taxable <= upper) break;
  }
  return tax;
}

/**
 * Tax payable (incl. cess) for a regime on a taxable income, after the 87A
 * rebate and marginal relief.
 */
function taxFor(regime, taxable) {
  const r = RULES[regime];
  let tax = slabTax(taxable, r.slabs);
  if (taxable <= r.rebateLimit)
    tax = 0;
  else if (regime === 'new')
    tax = Math.min(tax, taxable - r.rebateLimit);  // marginal relief
  return tax * (1 + RULES.cess);
}

/**
 * Financial year (April–March) containing a date → start year, e.g. 2026 for
 * FY 2026-27.
 */
const fyStartOf = (d = new Date()) =>
    (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);
const fyLabel = (y) => `${y}-${String((y + 1) % 100).padStart(2, '0')}`;

/**
 * Smallest total old-regime deduction at which the old regime is no worse than
 * the new regime (null = never).
 */
function breakEvenDeductions(gross, newTax) {
  if (taxFor('old', Math.max(0, gross)) <= newTax) return 0;
  let lo = 0, hi = gross;
  if (taxFor('old', 0) > newTax) return null;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (taxFor('old', Math.max(0, gross - mid)) <= newTax)
      hi = mid;
    else
      lo = mid;
  }
  return hi;
}

/**
 * Everything for one financial year, from recorded transactions, insurance
 * policies and the user's inputs.
 */
function compute(state, fyStart = fyStartOf()) {
  const inp = state.tax || {};
  const from = `${fyStart}-04-01`, to = `${fyStart + 1}-03-31`;
  const inFy = (d) => d >= from && d <= to;
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const typeOf = (id) =>
      (state.investments.find((i) => i.id === id) || {}).type;

  const exp = state.expenses.filter(
      (x) => inFy(x.date) && x.type !== 'income' && x.type !== 'transfer');
  const sips = exp.filter((x) => x.source === 'sip');
  const policies = (state.insurance || []).filter((p) => p.active);
  const annual = (p) => (FT.Insurance ? FT.Insurance.annualPremium(p) : 0);
  const pol80C = sum(policies.filter((p) => p.taxSection === '80C'), annual);
  const pol80DSelf = sum(
      policies.filter((p) => p.taxSection === '80D' && p.forWhom !== 'parents'),
      annual);
  const pol80DParents = sum(
      policies.filter((p) => p.taxSection === '80D' && p.forWhom === 'parents'),
      annual);

  // Entries that came from a statement or SMS import (or were typed by hand) carry no link to a loan or
  // holding, so they are recognised from their category and description. Linked entries (source emi / sip)
  // are counted through the loan payments and SIP lists above, never twice.
  const plain = exp.filter((x) => !x.source && !x.paymentId);
  const text = (x) => `${x.category || ''} ${x.note || ''}`.toLowerCase();
  const LIFE = /\b(lic|life insurance|term (plan|insurance)|jeevan|endowment|ulip)\b/;
  const HEALTH = /\b(health|mediclaim|medical insurance|star health|care health|niva)\b/;
  const HEALTH_WORD = /insur|premium|mediclaim|policy/;
  const PARENTS = /\b(parents?|mother|father|mom|papa|dad|mummy)\b/;
  const PPF = /\b(ppf|epf|vpf|elss|tax saver|sukanya)\b/;
  const NPS = /\bnps\b/;
  const kind = (x) => {
    const t = text(x);
    if (NPS.test(t)) return 'nps';
    if (PPF.test(t)) return 'ppf';
    if (LIFE.test(t)) return 'life';
    if (HEALTH.test(t) && HEALTH_WORD.test(t)) return PARENTS.test(t) ? 'healthParents' : 'healthSelf';
    return '';
  };
  const byKind = {life: [], ppf: [], nps: [], healthSelf: [], healthParents: []};
  plain.forEach((x) => { const k = kind(x); if (k) byKind[k].push(x); });

  // Premiums recorded as expenses count only when no policy is tagged for that section, so nothing is counted twice.
  const has80D = policies.some((p) => p.taxSection === '80D');
  const lic = pol80C > 0 ? 0 : sum(byKind.life, (x) => x.amount);
  const health80DSelf = has80D ? 0 : sum(byKind.healthSelf, (x) => x.amount);
  const health80DParents = has80D ? 0 : sum(byKind.healthParents, (x) => x.amount);
  const ppfEpf = sum(sips.filter((x) => ['ppf', 'epf'].includes(typeOf(x.refId))), (x) => x.amount) + sum(byKind.ppf, (x) => x.amount);
  const npsAuto = sum(sips.filter((x) => typeOf(x.refId) === 'nps'), (x) => x.amount) + sum(byKind.nps, (x) => x.amount);

  // Home loan: recorded EMI payments (exact split), plus imported EMI entries whose split is estimated from the loan.
  const homeLoans = state.loans.filter((l) => l.type === 'home');
  const homePay = homeLoans.flatMap((l) => (l.payments || []).filter((p) => inFy(p.date)));
  const OTHER_LOAN = /\b(personal|car|vehicle|auto|education|student|gold|business|credit card|cc|two wheeler)\b/;
  const HOME_WORD = /\b(home|housing|mortgage|hl)\b/;
  const EMI_WORD = /\b(emi|loan|mortgage|instal\w*)\b/;
  const homeLoan = homeLoans.slice().sort((a, b) => b.balance - a.balance)[0];
  const homeEntries = !homeLoan ? [] : plain.filter((x) => {
    const t = text(x);
    if (kind(x)) return false;
    const named = homeLoans.some((l) => l.name && t.includes(String(l.name).toLowerCase()));
    return (named || HOME_WORD.test(t)) && (EMI_WORD.test(t) || named) && !OTHER_LOAN.test(t.replace(/home loan/g, ''));
  });
  const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));
  /** Interest/principal of an EMI paid on `date`, estimated from the loan's own terms (standard reducing balance). */
  const split = (loan, x) => {
    const r = loan.rate / 1200;
    let bal = NaN;
    if (loan.original > 0 && loan.startDate && r > 0 && loan.emi > 0) {
      const n = monthsBetween(loan.startDate, x.date);
      if (n >= 0) bal = loan.original * Math.pow(1 + r, n) - loan.emi * (Math.pow(1 + r, n) - 1) / r;
    }
    if (!(bal > 0)) bal = loan.balance;
    bal = Math.min(Math.max(bal, 0), loan.original > 0 ? loan.original : bal);
    const interest = Math.min(x.amount, bal * r);
    return {interest, principal: Math.max(0, x.amount - interest)};
  };
  const est = homeEntries.map((x) => split(homeLoan, x));
  const homePrincipal = sum(homePay, (p) => Math.max(0, p.principal)) + sum(est, (e) => e.principal);
  const homeInterestAuto = sum(homePay, (p) => p.interest) + sum(est, (e) => e.interest);
  const homeInterest = inp.homeInterest > 0 ? inp.homeInterest : homeInterestAuto;
  const nEntries = (k) => byKind[k].length;
  const entryNote = (n) => (n ? `${n} recorded / imported entr${n === 1 ? 'y' : 'ies'}` : '');

  const L = RULES.limits;
  const gross = inp.grossAnnual > 0 ? inp.grossAnnual : state.salary * 12;
  const c80Raw = lic + pol80C + ppfEpf + homePrincipal + inp.c80;
  const pol80DSelfAll = pol80DSelf + health80DSelf, pol80DParentsAll = pol80DParents + health80DParents;
  const c80 = Math.min(c80Raw, L.c80);
  const npsRaw = npsAuto + inp.nps1b;
  const nps = Math.min(npsRaw, L.nps1b);
  const d80SelfCap = inp.selfSenior ? L.d80SelfSenior : L.d80Self,
        d80ParCap = inp.parentsSenior ? L.d80ParentsSenior : L.d80Parents;
  const d80 =
      Math.min(pol80DSelfAll, d80SelfCap) + Math.min(pol80DParentsAll, d80ParCap);
  const d24b = Math.min(homeInterest, L.homeInterest);

  const rows = [
    {
      item: 'Life insurance / LIC premiums',
      section: '80C',
      used: lic + pol80C,
      limit: null,
      counted: null,
      note: pol80C > 0 ? 'from your insurance policies' :
          entryNote(nEntries('life')) ? `from ${entryNote(nEntries('life'))} (LIC / life / term insurance)` : 'from entries mentioning LIC / life / term insurance'
    },
    {
      item: 'PPF / EPF / ELSS contributions',
      section: '80C',
      used: ppfEpf,
      limit: null,
      counted: null,
      note: nEntries('ppf') ? `includes ${entryNote(nEntries('ppf'))} mentioning PPF / EPF / ELSS` : 'recorded SIPs into PPF / EPF holdings, and entries mentioning PPF / EPF / ELSS'
    },
    {
      item: 'Home loan principal repaid',
      section: '80C',
      used: homePrincipal,
      limit: null,
      counted: null,
      note: homeEntries.length ? `from recorded EMI payments and ${entryNote(homeEntries.length)} for “${homeLoan.name}” (split estimated from its rate)` : 'from recorded EMI payments'
    },
    {
      item: 'Other 80C (ELSS, tuition, payroll EPF…) — your input',
      section: '80C',
      used: inp.c80,
      limit: null,
      counted: null,
      note: ''
    },
    {
      item: 'Section 80C total',
      section: '80C',
      used: c80Raw,
      limit: L.c80,
      counted: c80,
      total: true
    },
    {
      item: 'NPS — extra 80CCD(1B)',
      section: '80CCD(1B)',
      used: npsRaw,
      limit: L.nps1b,
      counted: nps,
      total: true,
      note: nEntries('nps') ? `includes ${entryNote(nEntries('nps'))} mentioning NPS` : ''
    },
    {
      item: 'Health insurance — self & family',
      section: '80D',
      used: pol80DSelfAll,
      limit: d80SelfCap,
      counted: Math.min(pol80DSelfAll, d80SelfCap),
      total: true,
      note: health80DSelf ? `includes ${entryNote(nEntries('healthSelf'))} (health insurance premiums)` : ''
    },
    {
      item: 'Health insurance — parents',
      section: '80D',
      used: pol80DParentsAll,
      limit: d80ParCap,
      counted: Math.min(pol80DParentsAll, d80ParCap),
      total: true,
      note: health80DParents ? `includes ${entryNote(nEntries('healthParents'))} mentioning parents` : ''
    },
    {
      item: 'Home loan interest',
      section: '24(b)',
      used: homeInterest,
      limit: L.homeInterest,
      counted: d24b,
      total: true,
      note: inp.homeInterest > 0 ? 'your override' : (homeEntries.length ? 'estimated for imported EMI entries; exact for payments recorded with Pay EMI' : '')
    }
  ];
  rows.forEach((r) => {
    r.room = r.limit === null ? null : Math.max(0, r.limit - r.used);
  });

  const employerNps = inp.employerNps;
  const oldDeductions = RULES.old.standardDeduction + inp.hra + c80 + nps +
      d80 + d24b + inp.other + employerNps;
  const newDeductions = RULES.new.standardDeduction + employerNps;
  const oldTaxable = Math.max(0, gross - oldDeductions),
        newTaxable = Math.max(0, gross - newDeductions);
  const oldTax = taxFor('old', oldTaxable), newTax = taxFor('new', newTaxable);
  return {
    fyStart,
    fy: fyLabel(fyStart),
    gross,
    rows,
    hra: inp.hra,
    other: inp.other,
    employerNps,
    oldDeductions,
    newDeductions,
    oldTaxable,
    newTaxable,
    oldTax,
    newTax,
    better: oldTax < newTax ? 'old' : 'new',
    saving: Math.abs(oldTax - newTax),
    breakEven: breakEvenDeductions(gross, newTax),
    // the tax saved by each extra ₹1,00,000 of 80C room used, at the old
    // regime's marginal rate
    c80Room: Math.max(0, L.c80 - c80Raw),
    npsRoom: Math.max(0, L.nps1b - npsRaw)
  };
}

/* ------------------------------ View ------------------------------ */

let fyStart = fyStartOf();

function render(root) {
  const {fmt, esc} = FT.ui;
  const S = FT.Storage, st = S.state;
  const t = compute(st, fyStart);
  const inp = st.tax;
  const rowHtml =
      t.rows
          .map(
              (r) => `<tr class="${r.total ? 'row-total' : ''}"><td>${
                  esc(r.item)}${
                  r.note ? `<div class="muted small">${esc(r.note)}</div>` :
                           ''}</td>
      <td>${esc(r.section)}</td><td class="num">${
                  fmt(r.used)}</td><td class="num">${
                  r.limit === null ? '' : fmt(r.limit)}</td>
      <td class="num">${
                  r.counted === null ? '' :
                                       fmt(r.counted)}</td><td class="num ${
                  r.room > 0 ?
                      'pos' :
                      ''}">${r.room === null ? '' : fmt(r.room)}</td></tr>`)
          .join('');
  const oldWins = t.better === 'old';

  root.innerHTML = `
      <div class="view-head"><h2>Tax Planning</h2>
        <div class="btn-row"><button class="btn sm" data-action="fy-prev">◀</button><strong>FY ${
      esc(t.fy)}</strong><button class="btn sm" data-action="fy-next">▶</button>
          <button class="btn primary" data-action="inputs">Edit income &amp; inputs</button></div></div>
      ${
      t.gross > 0 ?
          '' :
          '<div class="panel"><p class="alert">Set your salary on the Budget tab, or enter gross annual income under “Edit income & inputs”.</p></div>'}
      <div class="cards small-cards">
        <div class="card"><div class="label">Gross income (yearly)</div><div class="value">${
      fmt(t.gross)}</div></div>
        <div class="card"><div class="label">Tax — Old regime</div><div class="value ${
      oldWins ? 'pos' :
                ''}">${fmt(t.oldTax)}</div><div class="muted small">taxable ${
      fmt(t.oldTaxable)}</div></div>
        <div class="card"><div class="label">Tax — New regime</div><div class="value ${
      oldWins ?
          '' :
          'pos'}">${fmt(t.newTax)}</div><div class="muted small">taxable ${
      fmt(t.newTaxable)}</div></div>
        <div class="card"><div class="label">Better for you</div><div class="value pos">${
      t.gross > 0 ? (oldWins ? 'Old regime' : 'New regime') : '—'}</div>
          <div class="muted small">${
      t.gross > 0 ? (t.saving < 1 ? 'no difference' :
                                    'saves ' + fmt(t.saving) + ' a year') :
                    ''}</div></div>
      </div>
      ${
      t.gross > 0 ?
          `<div class="panel"><h3>Old vs new regime</h3>
        <div class="table-wrap"><table><thead><tr><th></th><th class="num">Old regime</th><th class="num">New regime</th></tr></thead><tbody>
          <tr><td>Gross income</td><td class="num">${
              fmt(t.gross)}</td><td class="num">${fmt(t.gross)}</td></tr>
          <tr><td>Standard deduction</td><td class="num">${
              fmt(RULES.old.standardDeduction)}</td><td class="num">${
              fmt(RULES.new.standardDeduction)}</td></tr>
          <tr><td>Chapter VI-A &amp; other deductions (80C, 80D, NPS, 24(b), HRA, other)</td><td class="num">${
              fmt(t.oldDeductions - RULES.old.standardDeduction -
                  t.employerNps)}</td><td class="num">${fmt(0)}</td></tr>
          <tr><td>Employer NPS 80CCD(2) (both regimes)</td><td class="num">${
              fmt(t.employerNps)}</td><td class="num">${
              fmt(t.employerNps)}</td></tr>
          <tr class="row-total"><td>Taxable income</td><td class="num">${
              fmt(t.oldTaxable)}</td><td class="num">${
              fmt(t.newTaxable)}</td></tr>
          <tr class="row-total"><td>Tax incl. 4% cess (after rebate)</td><td class="num">${
              fmt(t.oldTax)}</td><td class="num">${fmt(t.newTax)}</td></tr>
        </tbody></table></div>
        <p>${
              t.breakEven === null ?
                  'The old regime cannot beat the new regime at this income.' :
                  t.breakEven === 0 ?
                  'The old regime is cheaper even without deductions.' :
                  `The old regime only wins if your <strong>total old-regime deductions exceed ${
                      fmt(t.breakEven)}</strong> (including the ${
                      fmt(RULES.old
                              .standardDeduction)} standard deduction). You have ${
                      fmt(t.oldDeductions)}${
                      t.oldDeductions >= t.breakEven ?
                          ' — enough.' :
                          ` — ${
                              fmt(t.breakEven -
                                  t.oldDeductions)} short.`}`}</p></div>` :
          ''}
      <div class="panel"><h3>Deductions used this year (old regime)</h3>
        <div class="table-wrap"><table><thead><tr><th>Item</th><th>Section</th><th class="num">Used</th><th class="num">Limit</th><th class="num">Counted</th><th class="num">Room left</th></tr></thead>
        <tbody>${rowHtml}</tbody></table></div>
        <p class="muted small">Used amounts come from this financial year's recorded expenses, SIPs and EMI payments, your insurance policies tagged for 80C / 80D, and the inputs you enter. Employer EPF and payroll deductions are not tracked — add them under "Other 80C".
          ${
      t.c80Room > 0 || t.npsRoom > 0 ?
          `Unused room: ${fmt(t.c80Room)} in 80C and ${
              fmt(t.npsRoom)} in NPS 80CCD(1B).` :
          ''}</p></div>
      <p class="muted small">Illustrative estimate using FY 2026-27 resident-individual slabs, the 87A rebate with marginal relief, and 4% cess. Surcharge (income above ₹50 lakh), senior-citizen slabs, capital gains and perquisites are not modelled. Rules change — confirm with a tax professional before filing. Not tax advice.</p>`;

  root.onclick = (e) => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    switch (b.dataset.action) {
      case 'fy-prev':
        fyStart -= 1;
        return FT.App.render();
      case 'fy-next':
        fyStart += 1;
        return FT.App.render();
      case 'inputs':
        return FT.ui.openForm({
          title: 'Tax inputs',
          submitLabel: 'Save',
          fields: [
            {
              name: 'grossAnnual',
              label: 'Gross annual income (₹)',
              type: 'number',
              min: 0,
              step: 'any',
              value: inp.grossAnnual,
              hint: `0 = use salary × 12 (${
                  fmt(st.salary *
                      12)}). Use your gross CTC / taxable salary, not take-home.`
            },
            {
              name: 'c80',
              label: 'Other 80C investments (₹/yr)',
              type: 'number',
              min: 0,
              step: 'any',
              value: inp.c80,
              hint: 'ELSS, tuition fees, payroll EPF, tax-saver FD, etc.'
            },
            {
              name: 'nps1b',
              label: 'Extra NPS 80CCD(1B) not recorded here (₹/yr)',
              type: 'number',
              min: 0,
              step: 'any',
              value: inp.nps1b
            },
            {
              name: 'employerNps',
              label: 'Employer NPS contribution 80CCD(2) (₹/yr)',
              type: 'number',
              min: 0,
              step: 'any',
              value: inp.employerNps,
              hint:
                  'Deductible in both regimes (limits depend on basic salary — check yours).'
            },
            {
              name: 'hra',
              label: 'HRA exemption (₹/yr, old regime)',
              type: 'number',
              min: 0,
              step: 'any',
              value: inp.hra
            },
            {
              name: 'homeInterest',
              label: 'Home loan interest override (₹/yr)',
              type: 'number',
              min: 0,
              step: 'any',
              value: inp.homeInterest,
              hint: '0 = use interest from recorded home-loan EMI payments.'
            },
            {
              name: 'other',
              label: 'Other old-regime deductions (₹/yr)',
              type: 'number',
              min: 0,
              step: 'any',
              value: inp.other,
              hint: 'e.g. 80E education-loan interest, 80G donations.'
            },
            {
              name: 'selfSenior',
              label: '80D: self/family includes a senior citizen?',
              type: 'select',
              value: inp.selfSenior ? 'yes' : 'no',
              options: [
                {value: 'no', label: 'No (limit ₹25,000)'},
                {value: 'yes', label: 'Yes (limit ₹50,000)'}
              ]
            },
            {
              name: 'parentsSenior',
              label: '80D: parents are senior citizens?',
              type: 'select',
              value: inp.parentsSenior ? 'yes' : 'no',
              options: [
                {value: 'no', label: 'No (limit ₹25,000)'},
                {value: 'yes', label: 'Yes (limit ₹50,000)'}
              ]
            }
          ],
          onSubmit(v) {
            S.commit((s) => {
              s.tax = Object.assign({}, v, {
                selfSenior: v.selfSenior === 'yes',
                parentsSenior: v.parentsSenior === 'yes'
              });
            });
          }
        });
    }
  };
  root.onchange = null;
}

FT.Tax = {
  RULES,
  slabTax,
  taxFor,
  fyStartOf,
  fyLabel,
  breakEvenDeductions,
  compute,
  render
};
})();
