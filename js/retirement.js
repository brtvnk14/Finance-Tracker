/*
 * retirement.js — Retirement planner.
 *
 *  1. Monthly expenses today → inflated to your retirement age.
 *  2. Corpus needed = present value of those (inflating) withdrawals over your
 *     retirement years, discounted at the post-retirement return.
 *  3. Projected corpus = your current investments + SIPs (with yearly step-up)
 *     compounded until retirement.
 *  4. Shows the gap, the SIP you would need, how long the corpus lasts, and
 *     how different retirement ages compare.
 *
 * Planning estimates only — returns and inflation are assumptions, not promises.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  /**
   * Compute the plan. `o` can override the saved assumptions (used for the age table).
   * Returns everything the view needs.
   */
  function compute(state, o = {}) {
    const R = Object.assign({}, state.retirement, o);
    const inv = FT.Investments;
    const age = R.age;
    const retire = Math.max(R.retireAge, age + 1);
    const life = Math.max(R.lifeExpectancy, retire + 1);
    const years = retire - age;            // years of saving
    const T = life - retire;               // years in retirement
    const monthlyToday = R.expenses > 0 ? R.expenses : FT.Budget.summary(state).manualExpenses;
    const infl = R.inflation / 100, post = R.postReturn / 100;

    const annualAtRetire = monthlyToday * 12 * Math.pow(1 + infl, years);
    // PV (at retirement) of withdrawals W, W(1+g), … for T years, discounted at the post-retirement return
    const q = (1 + infl) / (1 + post);
    const needed = Math.abs(q - 1) < 1e-9 ? annualAtRetire * T : (annualAtRetire * (1 - Math.pow(q, T))) / (1 - q);

    const existing = R.useInvestments ? inv.portfolio(state).current : R.corpus;
    const sip = R.sip > 0 ? R.sip : inv.monthlySip(state);
    const proj = inv.sipProjection(sip, R.preReturn, years, R.step, existing);
    const projected = proj[proj.length - 1].value;
    const requiredSip = inv.sipRequired(needed, R.preReturn, years, R.step, existing);

    // Drawdown: withdraw at the start of each year, rest keeps earning
    let bal = projected, lastsUntil = null;
    const draw = [{ age: retire, balance: bal }];
    for (let k = 0; k < T; k++) {
      const w = annualAtRetire * Math.pow(1 + infl, k);
      if (lastsUntil === null && bal < w) { lastsUntil = retire + k + (w > 0 ? bal / w : 0); bal = 0; }
      else if (lastsUntil === null) bal = (bal - w) * (1 + post);
      draw.push({ age: retire + k + 1, balance: Math.max(0, bal) });
    }

    return {
      R, age, retire, life, years, T, monthlyToday, annualAtRetire, needed, existing, sip, proj, projected,
      gap: needed - projected, requiredSip, draw, lastsUntil,
      coverage: needed > 0 ? Math.min(150, (projected / needed) * 100) : 100,
      onTrack: projected >= needed
    };
  }

  /* ------------------------------ View ------------------------------ */

  function render(root) {
    const { fmt, pct, esc } = FT.ui;
    const S = FT.Storage, st = S.state;
    const p = compute(st);
    const R = p.R;

    const ages = [...new Set([50, 55, 58, 60, 62, 65, 70, p.retire])].filter((a) => a > p.age && a < p.life).sort((a, b) => a - b);
    const ageRows = ages.map((a) => {
      const c = compute(st, { retireAge: a });
      return `<tr class="${a === p.retire ? 'row-selected' : ''}"><td>Retire at <strong>${a}</strong></td><td class="num">${fmt(c.needed)}</td><td class="num">${fmt(c.projected)}</td>
        <td class="num ${c.onTrack ? 'pos' : 'neg'}">${c.onTrack ? '+' : '−'}${fmt(Math.abs(c.projected - c.needed))}</td>
        <td>${c.onTrack ? '<span class="pos">✔ on track</span>' : `<span class="neg">needs ${c.requiredSip === null ? 'more than possible' : fmt(c.requiredSip) + '/mo'}</span>`}</td></tr>`;
    }).join('');

    const lastsTxt = p.lastsUntil === null ? `🎉 The corpus lasts beyond age ${p.life}.` : `⚠ The corpus runs out around age <strong>${Math.floor(p.lastsUntil)}</strong> — ${Math.round(p.life - p.lastsUntil)} years short of age ${p.life}.`;
    const field = (id, label, val, min, max, step, hint) => `<label class="field"><span>${label}</span><input type="number" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}">${hint ? `<small>${hint}</small>` : ''}</label>`;

    root.innerHTML = `
      <div class="view-head"><h2>Retirement Planner</h2></div>
      <div class="panel"><h3>Your assumptions</h3>
        <div class="form-inline">
          ${field('rt-age', 'Your age now', R.age, 18, 80, 1)}
          ${field('rt-retire', 'Retire at age', R.retireAge, 30, 80, 1)}
          ${field('rt-life', 'Plan until age', R.lifeExpectancy, 50, 110, 1)}
        </div>
        <div class="form-inline">
          ${field('rt-exp', 'Monthly expenses today (₹)', R.expenses || '', 0, 100000000, 1000, `Leave empty to use your budget's expenses (${fmt(FT.Budget.summary(st).manualExpenses)}). Assumes EMIs end before you retire.`)}
          ${field('rt-infl', 'Inflation (% / year)', R.inflation, 0, 20, 0.5)}
          ${field('rt-pre', 'Return before retirement (%)', R.preReturn, 0, 30, 0.5)}
          ${field('rt-post', 'Return after retirement (%)', R.postReturn, 0, 20, 0.5)}
        </div>
        <div class="form-inline">
          ${field('rt-sip', 'Monthly SIP toward retirement (₹)', R.sip || '', 0, 100000000, 500, `Leave empty to use your current SIPs (${fmt(FT.Investments.monthlySip(st))}).`)}
          ${field('rt-step', 'Increase SIP every year by (%)', R.step, 0, 30, 1)}
        </div>
        <label class="check"><input type="checkbox" id="rt-useinv" ${R.useInvestments ? 'checked' : ''}> Count my current investments as my starting corpus (${fmt(FT.Investments.portfolio(st).current)})</label>
        ${R.useInvestments ? '' : `<div class="form-inline">${field('rt-corpus', 'Starting corpus (₹)', R.corpus, 0, 1000000000000, 10000)}</div>`}
      </div>

      <div class="cards small-cards">
        <div class="card"><div class="label">Years to retirement</div><div class="value">${p.years}</div><div class="muted small">then ${p.T} years of retirement</div></div>
        <div class="card"><div class="label">Monthly spending at ${p.retire}</div><div class="value">${fmt(p.annualAtRetire / 12)}</div><div class="muted small">${fmt(p.monthlyToday)} today, inflated</div></div>
        <div class="card"><div class="label">Corpus needed</div><div class="value">${fmt(p.needed)}</div></div>
        <div class="card"><div class="label">Projected corpus</div><div class="value ${p.onTrack ? 'pos' : 'neg'}">${fmt(p.projected)}</div><div class="muted small">from ${fmt(p.existing)} + ${fmt(p.sip)}/mo SIP</div></div>
      </div>

      <div class="panel">
        <div class="between"><strong>${p.onTrack ? '✅ You are on track' : '⚠ You are behind'}</strong><strong>${pct(Math.min(100, p.coverage), 0)} of target</strong></div>
        <div class="bar big"><span style="width:${Math.min(100, p.coverage).toFixed(1)}%;${p.onTrack ? 'background:var(--pos)' : ''}"></span></div>
        <p>${p.onTrack
          ? `Your projected corpus beats the target by <strong>${fmt(p.projected - p.needed)}</strong>.`
          : `Shortfall: <strong>${fmt(p.gap)}</strong>. ${p.requiredSip === null ? 'Even large SIPs cannot close this at these assumptions — consider a later retirement age or lower expenses.'
            : `You would need a SIP of about <strong>${fmt(p.requiredSip)}</strong> a month (you plan ${fmt(p.sip)}), i.e. <strong>${fmt(Math.max(0, p.requiredSip - p.sip))}</strong> more.`}`}</p>
        <p>${lastsTxt}</p></div>

      <div class="grid-2">
        <div class="panel"><h3>Saving phase</h3><div class="chart-box"><canvas id="c-rt-grow" data-height="260"></canvas></div></div>
        <div class="panel"><h3>Corpus during retirement</h3><div class="chart-box"><canvas id="c-rt-draw" data-height="260"></canvas></div></div>
      </div>

      <div class="panel" style="margin-top:1.2rem"><h3>What if I retire at a different age?</h3><div class="table-wrap"><table>
        <thead><tr><th>Option</th><th class="num">Needed</th><th class="num">Projected</th><th class="num">Difference</th><th>Result</th></tr></thead>
        <tbody>${ageRows}</tbody></table></div>
        <p class="muted small">A planning estimate, not financial advice. Real returns and inflation vary; revisit these numbers yearly. Excludes pensions, taxes and one-off expenses.</p></div>`;

    FT.Charts.multiLine(root.querySelector('#c-rt-grow'), p.proj.map((x) => 'Age ' + (p.age + x.year)), [
      { name: 'Amount invested', values: p.proj.map((x) => x.invested), color: '#64748b' },
      { name: 'Projected value', values: p.proj.map((x) => x.value), color: '#22c55e' }]);
    FT.Charts.line(root.querySelector('#c-rt-draw'), p.draw.map((x) => String(x.age)), p.draw.map((x) => x.balance), '#f59e0b');

    const map = { 'rt-age': 'age', 'rt-retire': 'retireAge', 'rt-life': 'lifeExpectancy', 'rt-exp': 'expenses', 'rt-infl': 'inflation',
      'rt-pre': 'preReturn', 'rt-post': 'postReturn', 'rt-sip': 'sip', 'rt-step': 'step', 'rt-corpus': 'corpus' };
    root.onclick = null;
    root.onchange = (e) => {
      const id = e.target.id;
      if (id === 'rt-useinv') return S.commit((s) => { s.retirement.useInvestments = e.target.checked; });
      const key = map[id];
      if (!key) return;
      let v = e.target.value === '' ? 0 : Number(e.target.value);
      if (!Number.isFinite(v) || v < 0) { FT.ui.toast('Enter a valid number.', 'error'); return FT.App.render(); }
      if (key === 'age' || key === 'retireAge' || key === 'lifeExpectancy') v = Math.round(v);
      S.commit((s) => {
        s.retirement[key] = v;
        const r = s.retirement; // keep the three ages in order
        r.age = Math.min(Math.max(18, r.age), 79);
        r.retireAge = Math.min(80, Math.max(r.retireAge, r.age + 1));
        r.lifeExpectancy = Math.max(r.lifeExpectancy, r.retireAge + 1);
      });
    };
  }

  FT.Retirement = { compute, render };
})();
