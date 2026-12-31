/*
 * importer.js — import income/expense transactions from any CSV file
 * (bank statements, other expense apps' exports, spreadsheets saved as CSV).
 * The user maps CSV columns to fields and sees a live preview before import.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const MAX_BYTES = 5 * 1024 * 1024;
  const MAX_ROWS = 20000;
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

  /* ------------------------------ Parsing ------------------------------ */

  /** Parse CSV text into an array of rows (handles quotes, BOM, , ; tab | delimiters). */
  function parseCSV(text) {
    text = text.replace(/^﻿/, '');
    // Pick the delimiter that splits the most of the first lines (bank statements often start with lines of free text).
    const sampleLines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 30);
    const delim = [',', ';', '\t', '|'].map((d) => [d, sampleLines.reduce((n, l) => n + l.split(d).length - 1, 0)]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = [];
    let row = [], field = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
        else field += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === delim) { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        rows.push(row); row = [];
        if (rows.length > MAX_ROWS + 1) throw new Error(`Too many rows (limit ${MAX_ROWS}).`);
      } else field += ch;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  }

  /** Parse a date string into YYYY-MM-DD, or null. fmt: 'dmy' | 'mdy' for ambiguous numeric dates. */
  function parseDate(s, fmt) {
    s = String(s || '').trim();
    if (!s) return null;
    let y, m, d, a;
    if ((a = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) { y = +a[1]; m = +a[2]; d = +a[3]; }
    else if ((a = s.match(/^(\d{1,2})[-\/. ]([A-Za-z]{3,})[-\/. ,]+(\d{2,4})/))) { d = +a[1]; m = MON[a[2].slice(0, 3).toLowerCase()]; y = +a[3]; }
    else if ((a = s.match(/^([A-Za-z]{3,})[-\/. ]+(\d{1,2})[,\-\/. ]+(\d{2,4})/))) { m = MON[a[1].slice(0, 3).toLowerCase()]; d = +a[2]; y = +a[3]; }
    else if ((a = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/))) {
      const p = +a[1], q = +a[2];
      let monthFirst = fmt === 'mdy';
      if (p > 12) monthFirst = false; else if (q > 12) monthFirst = true;
      m = monthFirst ? p : q; d = monthFirst ? q : p; y = +a[3];
    } else return null;
    if (!m) return null;
    if (y < 100) y += 2000;
    if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > new Date(y, m, 0).getDate()) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  /** Parse an amount like "1,234.50", "(500)", "-₹200", "₹ 1,00,000". NaN if unreadable. */
  function parseAmount(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return NaN;
    const neg = /^\(.*\)$/.test(s) || s.includes('-');
    const n = parseFloat(s.replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) ? (neg ? -n : n) : NaN;
  }

  const classify = (v) => {
    v = String(v || '');
    if (/(expense|debit|\bdr\b|withdraw|paid|spent|payment)/i.test(v)) return 'expense';
    if (/(income|credit|\bcr\b|deposit|received|salary)/i.test(v)) return 'income';
    return 'expense';
  };

  /* ------------------------------ Mapping logic ------------------------------ */

  /* ------------------------------ Bank statement layouts ------------------------------ */

  const norm = (h) => String(h == null ? '' : h).trim().toLowerCase().replace(/\s+/g, ' ');

  /**
   * Bank statements usually have account details above the table. Find the header row
   * (a row that mentions a date and an amount-like or description-like column) and drop what is above it.
   */
  function findTable(matrix) {
    for (let i = 0; i < Math.min(matrix.length - 1, 40); i++) {
      const cells = matrix[i].map(norm);
      const hasDate = cells.some((c) => /\bdate\b|\bdt\b/.test(c));
      const hasMoney = cells.some((c) => /debit|credit|withdraw|deposit|amount|amt|\bdr\b|\bcr\b/.test(c));
      const hasText = cells.some((c) => /narration|description|particular|remarks?|details|payee|memo/.test(c));
      if (hasDate && (hasMoney || hasText) && cells.filter(Boolean).length >= 3) return { matrix: matrix.slice(i), skipped: i };
    }
    return { matrix, skipped: 0 };
  }

  /** Recognise common Indian bank layouts from the header row (best effort; the column pickers always remain editable). */
  const PRESETS = [
    { id: 'kotak', label: 'Kotak Mahindra Bank', test: (h) => h.some((c) => /withdrawal.*\(dr\).*deposit.*\(cr\)|dr\)\s*\/\s*deposit/.test(c)) },
    { id: 'hdfc', label: 'HDFC Bank', test: (h) => h.includes('narration') && h.some((c) => /withdrawal amt|chq\.?\/ref\.?no/.test(c)) && h.some((c) => /closing balance/.test(c)) },
    { id: 'icici', label: 'ICICI Bank', test: (h) => h.some((c) => /transaction remarks/.test(c)) || h.some((c) => /withdrawal amount \(inr\)/.test(c)) },
    { id: 'axis', label: 'Axis Bank', test: (h) => h.includes('particulars') && (h.includes('chqno') || h.includes('tran date')) },
    { id: 'sbi', label: 'State Bank of India', test: (h) => h.includes('txn date') && h.includes('description') }
  ];
  const detectPreset = (headers) => { const h = headers.map(norm); const p = PRESETS.find((x) => x.test(h)); return p ? { id: p.id, label: p.label } : null; };

  /** Guess a sensible initial mapping from the header names. */
  function guess(matrix) {
    const headers = matrix[0].map(norm);
    const find = (re, not) => headers.findIndex((h) => re.test(h) && !(not && not.test(h)));
    let date = find(/(txn|tran|transaction|posting)\.? ?date/);        // prefer the transaction date over the value date
    if (date < 0) date = find(/date|\bdt\b|day|time/, /value/);
    if (date < 0) date = find(/date|\bdt\b|day|time/);
    const debit = find(/debit|withdraw|paid out|\bdr\b|^expenses?$|money out|^spent$/);
    const credit = find(/credit|deposit|paid in|\bcr\b|^income$|money in|^receipts?$/);
    const amount = find(/amount|amt|sum|\bvalue\b/, /debit|credit|withdraw|deposit|balance|\bbal\b|date|\bdt\b/);
    const typeCol = find(/^(type|txn type|transaction type|income\/expense|dr\/cr)$/);
    // Description: prefer the usual names, but fall back to Purpose/Title/Item when that column is mostly empty
    const sampleBody = matrix.slice(1, 200);
    const fill = (i) => (i < 0 ? 0 : sampleBody.filter((r) => String(r[i] == null ? '' : r[i]).trim()).length / Math.max(1, sampleBody.length));
    let noteCol = find(/narration|description|particular|remark|details?|payee|memo|note|desc|narrat/);
    if (noteCol < 0 || fill(noteCol) < 0.2) { const alt = find(/purpose|title|item|payee|name|memo|particular/); if (alt >= 0 && fill(alt) > fill(noteCol)) noteCol = alt; }
    const cfg = {
      hasHeader: true, date, dateFmt: 'dmy', amount, typeMode: 'expense', typeCol, debit, credit,
      category: find(/categor|head/),
      note: noteCol,
      balance: find(/balance|\bbal\b/),
      account: '', skipDup: true, dupLoose: false, createCats: true, guessCats: true, adjust: false, preset: detectPreset(matrix[0]),
      linkRows: true, applyLinks: true, applyTouched: false, linkOverrides: {}
    };
    if (debit >= 0 && credit >= 0 && debit !== credit) cfg.typeMode = 'split';
    else if (debit >= 0 && debit === credit) { cfg.typeMode = 'suffix'; cfg.amount = debit; }   // one column like "1,250.00(Dr)"
    else if (typeCol >= 0) cfg.typeMode = 'column';
    else if (amount >= 0 && matrix.slice(1, 200).some((r) => parseAmount(r[amount]) < 0)) cfg.typeMode = 'sign';
    return cfg;
  }

  /** Income/expense from a value such as "1,250.00(Dr)", "500 Cr" or "-200". */
  function fromSuffix(v) {
    const s = String(v || '').trim();
    if (/dr\.?\)?$/i.test(s)) return 'expense';
    if (/cr\.?\)?$/i.test(s)) return 'income';
    return parseAmount(s) < 0 ? 'expense' : 'income';
  }

  /**
   * Convert the matrix into transactions per the mapping. Also reports:
   *  dups        — rows already recorded (each recorded transaction cancels one row only)
   *  appOnly     — recorded for the chosen account in the statement's period but not on the statement
   *  closing     — closing balance and date from the balance column, when there is one
   */
  function buildRows(cfg, matrix, state) {
    const body = cfg.hasHeader ? matrix.slice(1) : matrix;
    const keyOf = (x, loose) => `${x.date}|${x.type}|${Number(x.amount).toFixed(2)}${loose ? '' : '|' + String(x.note || '').trim().toLowerCase()}`;
    const have = new Map();
    const addHave = (x, type) => { const k = keyOf({ date: x.date, type, amount: x.amount, note: x.note }, cfg.dupLoose); (have.get(k) || have.set(k, []).get(k)).push(x); };
    // A recorded transfer shows up on a statement as a debit (from-account) or a credit (to-account).
    state.expenses.forEach((x) => { if (x.type === 'transfer') { addHave(x, 'expense'); addHave(x, 'income'); } else addHave(x, x.type); });
    const matched = new Set();
    const L = cfg.linkRows !== false ? FT.Links : null;
    const overrides = cfg.linkOverrides || {};
    const budgetNames = {};
    state.budget.forEach((b) => { budgetNames[b.name.toLowerCase()] = b.name; });
    const S2 = FT.Statements;
    const history = cfg.guessCats && S2 ? S2.buildHistory(state) : null;
    const out = { rows: [], dups: 0, invalid: 0, appOnly: [], closing: null };
    const dated = [], allDates = [];

    body.forEach((r, src) => {
      const g = (i) => (i >= 0 ? String(r[i] == null ? '' : r[i]).trim() : '');
      const date = parseDate(g(cfg.date), cfg.dateFmt);
      let type = null, amount = NaN;
      if (cfg.typeMode === 'split') {
        const d = parseAmount(g(cfg.debit)), c = parseAmount(g(cfg.credit));
        if (d > 0 && !(c > 0)) { type = 'expense'; amount = d; }
        else if (c > 0 && !(d > 0)) { type = 'income'; amount = c; }
      } else {
        const a = parseAmount(g(cfg.amount));
        if (Number.isFinite(a) && a !== 0) {
          amount = Math.abs(a);
          type = cfg.typeMode === 'sign' ? (a < 0 ? 'expense' : 'income')
            : cfg.typeMode === 'suffix' ? fromSuffix(g(cfg.amount))
              : cfg.typeMode === 'column' ? classify(g(cfg.typeCol)) : cfg.typeMode;
        }
      }
      // Blank lines, totals and footers have no date and no amount: ignore them quietly.
      if (!date && !(amount > 0) && !(cfg.typeMode === 'split' && (parseAmount(g(cfg.debit)) > 0 || parseAmount(g(cfg.credit)) > 0))) return;
      if (!date || !type || !(amount > 0)) { out.invalid++; return; }
      allDates.push(date);
      if (cfg.balance >= 0) { const b = parseAmount(g(cfg.balance)); if (Number.isFinite(b)) dated.push({ date, balance: /dr\.?\)?\s*$/i.test(g(cfg.balance)) ? -Math.abs(b) : b }); }
      const note = g(cfg.note);
      let category = g(cfg.category);
      const fileCat = category;
      // The user's own mapping ("Hospital | Report" → Health …) wins over every automatic rule
      const mapped = fileCat && cfg.catMap ? cfg.catMap[fileCat.toLowerCase()] : '';
      if (mapped) category = mapped;
      if (!category && S2 && cfg.guessCats) category = S2.suggestCategory(note, type, state, history);
      category = category || (type === 'income' ? 'Other Income' : 'Other');
      if (type === 'expense' && S2) category = S2.normalizeCategory(category, state);   // "Home Loan" → EMI, "Mutual Fund/SIP" → SIP
      category = budgetNames[category.toLowerCase()] || category;
      const row = { date, type, category, amount, note, src, fileCat };
      const list = cfg.skipDup ? have.get(keyOf(row, cfg.dupLoose)) : null;
      const hit = list && list.find((x) => !matched.has(x.id));
      if (hit) { matched.add(hit.id); out.dups++; return; }

      // Link to a loan, card, other account, SIP, policy or bill (suggested automatically; the user can change it)
      if (L) {
        const probe = { date, type, amount, note, accountId: cfg.account };
        const sug = L.suggest(state, probe);
        const chosen = overrides[src] !== undefined ? overrides[src] : (sug && sug.sure ? sug.key : '');
        if (sug && chosen === sug.key && sug.exists && cfg.skipDup) {   // the matching payment is already recorded (e.g. via "Pay EMI")
          out.dups++; out.existingLinked = (out.existingLinked || 0) + 1; return;
        }
        row.suggest = sug;
        row.link = chosen ? L.resolve(state, probe, chosen) : null;
        if (row.link) row.category = row.link.kind === 'transfer' ? 'Transfer' : row.category;
      }
      out.rows.push(row);
    });

    if (dated.length) {
      const asc = dated[0].date <= dated[dated.length - 1].date;
      out.closing = asc ? dated[dated.length - 1] : dated[0];
    }
    if (cfg.skipDup && cfg.account && allDates.length) {
      const lo = allDates.reduce((a, b) => (a < b ? a : b)), hi = allDates.reduce((a, b) => (a > b ? a : b));
      out.appOnly =state.expenses.filter((x) => x.accountId === cfg.account && x.type !== 'transfer' && x.date >= lo && x.date <= hi && !matched.has(x.id));
    }
    return out;
  }

  /* ------------------------------ Dialog ------------------------------ */

  /**
   * The category mapping window (a pop-up on top of the import dialog or the Data tab).
   *   cats  — categories found in the file: [{ name, rows, exp, inc }] (empty when opened from the Data tab)
   *   map   — saved mappings { 'file category (lower case)': 'category to import as' }
   *   onApply(map, remember) — called with the edited mappings
   * Tabs: your file's categories · saved mappings · the built-in rules (read-only).
   */
  function openMapWindow({ cats = [], map = {}, remember = true, onApply }) {
    const { esc, fmt } = FT.ui;
    const S = FT.Storage, S2 = FT.Statements;
    const pop = document.createElement('dialog');
    pop.className = 'map-window';
    pop.style.width = 'min(900px, 96vw)';
    document.body.appendChild(pop);
    const work = Object.assign({}, map);
    const rules = S2 ? { expense: S2.editableRules(S.state, 'expense'), income: S2.editableRules(S.state, 'income') } : { expense: [], income: [] };
    let rulesDirty = false, testText = '';
    let tab = cats.length ? 'file' : 'saved', keep = remember, q = '';
    const budget = S.state.budget.filter((b) => b.type === 'expense').map((b) => b.name);
    const budgetLow = new Set(S.state.budget.map((b) => b.name.toLowerCase()));
    const targets = [...new Set(['EMI', 'SIP', 'Card Payment', 'Transfer', 'Other', 'Salary', 'Interest', 'Bonus', 'Refund', 'Dividend', 'Other Income'].concat(budget))];
    const auto = (name) => (S2 ? S2.normalizeCategory(name, S.state) : name);
    const finish = () => { try { pop.close(); } catch (e) { /* ignore */ } pop.remove(); };
    pop.addEventListener('close', () => pop.remove());

    const fileTab = () => `<p class="muted small">Pick or type what each category in your file should become. An empty box means “automatic” (shown inside the box). Your choices win over the built-in rules, which you can read on the <em>Built-in rules</em> tab.</p>
      <div class="table-wrap"><table><thead><tr><th>In your file</th><th class="num">Rows</th><th class="num">Expense</th><th class="num">Income</th><th>Import as</th></tr></thead><tbody>
      ${cats.map((c) => { const k = c.name.toLowerCase(), cur = work[k] || '', t = cur || auto(c.name), isNew = !cur && c.exp > 0 && !budgetLow.has(t.toLowerCase()) && !(S2 && S2.isSystemCategory(t)) && t !== 'Other';
        return `<tr data-text="${esc(k)}"><td>${esc(c.name)}</td><td class="num">${c.rows}</td><td class="num">${c.exp ? fmt(c.exp) : ''}</td><td class="num">${c.inc ? fmt(c.inc) : ''}</td>
          <td><input type="text" list="mw-targets" data-map="${esc(k)}" value="${esc(cur)}" placeholder="${esc('auto: ' + auto(c.name))}" style="min-width:11rem" autocomplete="off">${isNew ? ' <span class="muted small">new</span>' : ''}</td></tr>`; }).join('')}
      </tbody></table></div>
      <div class="btn-row" style="margin-top:.5rem"><button type="button" class="btn sm" data-act="suggest">✨ Suggest for empty rows</button><button type="button" class="btn sm" data-act="clear">Clear my mappings</button></div>`;

    const savedTab = () => {
      const keys = Object.keys(work).sort();
      return `<p class="muted small">Mappings you saved. They are applied automatically on every import.</p>
        ${keys.length ? `<div class="table-wrap"><table><thead><tr><th>Category in file</th><th>Becomes</th><th></th></tr></thead><tbody>
          ${keys.map((k) => `<tr data-text="${esc(k + ' ' + work[k])}"><td>${esc(k)}</td><td>${esc(work[k])}</td><td class="actions"><button type="button" class="btn sm danger" data-act="del" data-key="${esc(k)}">Remove</button></td></tr>`).join('')}</tbody></table></div>`
          : '<p class="muted">No saved mappings yet.</p>'}
        <div class="form-inline" style="margin-top:.6rem;align-items:flex-end"><label class="field"><span>Category name in the file</span><input type="text" id="mw-from" autocomplete="off"></label>
          <label class="field"><span>Import it as</span><input type="text" id="mw-to" list="mw-targets" autocomplete="off"></label>
          <button type="button" class="btn" data-act="add" style="margin-bottom:.8rem">+ Add</button></div>`;
    };

    const rulesTab = () => {
      const R = S2 ? S2.rules() : { system: [], synonyms: [] };
      const table = (type, title, note) => `<h4>${title}</h4><p class="muted small">${note}</p>
        <div class="table-wrap"><table><thead><tr><th></th><th>Category</th><th>Keywords (comma separated, <code>*</code> = any letters)</th><th>On</th><th></th></tr></thead><tbody>
        ${rules[type].map((e, i) => `<tr data-text="${esc((e.category + ' ' + e.keywords.join(' ')).toLowerCase())}" class="${e.off ? 'row-auto' : ''}">
          <td style="white-space:nowrap"><button type="button" class="btn sm" data-act="r-up" data-rt="${type}" data-ri="${i}" title="Move up (earlier rules win)" ${i === 0 ? 'disabled' : ''}>▲</button><button type="button" class="btn sm" data-act="r-down" data-rt="${type}" data-ri="${i}" title="Move down" ${i === rules[type].length - 1 ? 'disabled' : ''}>▼</button></td>
          <td><input type="text" data-rt="${type}" data-ri="${i}" data-rf="category" value="${esc(e.category)}" style="min-width:9rem" ${e.fixed ? 'disabled title="The app uses this name itself"' : ''} aria-label="Category">${e.fixed ? ' <span class="tag">fixed</span>' : ''}${e.edited ? ' <span class="tag" title="Changed from the built-in list">edited</span>' : (e.builtin ? '' : ' <span class="tag">yours</span>')}</td>
          <td><input type="text" data-rt="${type}" data-ri="${i}" data-rf="keywords" value="${esc(e.keywords.join(', '))}" style="width:100%;min-width:14rem" aria-label="Keywords"></td>
          <td><input type="checkbox" data-rt="${type}" data-ri="${i}" data-rf="on" ${e.off ? '' : 'checked'} aria-label="Rule on"></td>
          <td><button type="button" class="btn sm danger" data-act="r-del" data-rt="${type}" data-ri="${i}" title="Remove this rule">✕</button></td></tr>`).join('')}
        </tbody></table></div>
        <div class="form-inline" style="margin-top:.4rem;align-items:flex-end"><label class="field"><span>New category</span><input type="text" id="mw-new-cat-${type}" list="mw-targets" autocomplete="off"></label>
          <label class="field"><span>Keywords</span><input type="text" id="mw-new-kw-${type}" placeholder="e.g. gym*, cult fit" autocomplete="off"></label>
          <button type="button" class="btn" data-act="r-add" data-rt="${type}" style="margin-bottom:.8rem">+ Add rule</button>
          <button type="button" class="btn" data-act="r-reset" data-rt="${type}" style="margin-bottom:.8rem">Reset ${type} rules</button></div>`;
      const plain = (title, note, head, rows) => `<h4>${title}</h4><p class="muted small">${note}</p><div class="table-wrap"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
      return `<label class="field"><span>Search the rules</span><input type="search" id="mw-filter" placeholder="e.g. swiggy, utilities, salary…" value="${esc(q)}"></label>
        <div class="panel" style="margin:.2rem 0 .6rem"><div class="form-inline" style="align-items:flex-end"><label class="field"><span>Try a description</span><input type="text" id="mw-test" value="${esc(testText)}" placeholder="e.g. UPI-SWIGGY-swiggy@icici-123" autocomplete="off"></label></div>
          <div id="mw-test-out" class="muted small"></div></div>
        <p class="muted small">Rules read a transaction's <strong>description</strong> when your file has no category (or no mapping of yours for it). The <strong>first</strong> rule that matches wins, so order matters. Your own category mappings always win over these rules. Changes are saved when you press Save / Apply.</p>
        ${table('expense', 'Expense rules', 'For money going out.')}
        ${table('income', 'Income rules', 'For money coming in.')}
        ${plain('Categories the app owns', 'Never added to your budget as spending categories. Names that map to them automatically (read-only):', ['Category', 'Names and keywords that map to it'],
          R.system.map((s) => `<tr data-text="${esc((s.name + ' ' + s.matches).toLowerCase())}"><td><strong>${esc(s.name)}</strong></td><td>${esc(s.matches)}</td></tr>`).join(''))}
        ${plain('Name synonyms (used by “Suggest”, read-only)', 'When a category in your file has one of these names, “Suggest for empty rows” proposes the category on the left.', ['Becomes', 'Category names in a file'],
          R.synonyms.map((s) => `<tr data-text="${esc((s.category + ' ' + s.names).toLowerCase())}"><td><strong>${esc(s.category)}</strong></td><td>${esc(s.names)}</td></tr>`).join(''))}`;
    };

    const updateTest = () => {
      const out = pop.querySelector('#mw-test-out');
      if (!out || !S2) return;
      const e = S2.testRules(rules.expense, 'expense', testText, S.state), i = S2.testRules(rules.income, 'income', testText, S.state);
      out.innerHTML = testText.trim() ? `As an expense → <strong>${esc(e || '(no rule matches)')}</strong> · as income → <strong>${esc(i || '(no rule matches)')}</strong>` : 'Type a description to see which rule would pick it up.';
    };

    const filterRows = () => {
      const needle = q.trim().toLowerCase();
      pop.querySelectorAll('tbody tr[data-text]').forEach((tr) => { tr.hidden = !!needle && !tr.dataset.text.includes(needle); });
    };

    const draw = () => {
      const keepScroll = pop.querySelector('[data-scroll]');
      const scrollTop = keepScroll ? keepScroll.scrollTop : 0;
      const tabs = (cats.length ? [['file', `Your file (${cats.length})`]] : []).concat([['saved', `Saved mappings (${Object.keys(work).length})`], ['rules', 'Rules']]);
      pop.innerHTML = `<h3>Category mapping</h3>
        <div class="tabs sub" style="margin-bottom:.6rem">${tabs.map(([id, l]) => `<button type="button" class="${id === tab ? 'active' : ''}" data-tab="${id}">${l}</button>`).join('')}</div>
        <div data-scroll style="max-height:62vh;overflow:auto">${tab === 'file' ? fileTab() : tab === 'saved' ? savedTab() : rulesTab()}</div>
        <datalist id="mw-targets">${targets.map((t) => `<option value="${esc(t)}"></option>`).join('')}</datalist>
        <div class="form-actions" style="align-items:center">
          ${cats.length ? `<label class="check" style="margin:0 auto 0 0"><input type="checkbox" id="mw-keep" ${keep ? 'checked' : ''}> Remember these mappings</label>` : ''}
          <button type="button" class="btn" data-act="cancel">Cancel</button>
          <button type="button" class="btn primary" data-act="apply">${cats.length ? 'Apply to this import' : 'Save'}</button></div>`;
      if (tab === 'rules') { filterRows(); updateTest(); }
      const sc = pop.querySelector('[data-scroll]'); if (sc) sc.scrollTop = scrollTop;
    };

    pop.addEventListener('click', (e) => {
      const tb = e.target.closest('[data-tab]');
      if (tb) { tab = tb.dataset.tab; return draw(); }
      const b = e.target.closest('[data-act]');
      if (!b) return;
      switch (b.dataset.act) {
        case 'cancel': return finish();
        case 'apply': {
          const clean = {};
          Object.keys(work).forEach((k) => { const v = String(work[k] || '').trim(); if (v) clean[k] = v; });
          if (rulesDirty && S2) {
            S.commit((s) => {
              const cur = Object.assign({}, (s.settings || {}).ruleEdits);
              ['expense', 'income'].forEach((ty) => { const b = S2.buildRuleEdits(rules[ty], ty); if (b) cur[ty] = b; else delete cur[ty]; });
              const st = Object.assign({}, s.settings);
              if (Object.keys(cur).length) st.ruleEdits = cur; else delete st.ruleEdits;
              s.settings = st;
            }, { noUndo: true });
            FT.ui.toast('Rules saved');
          }
          finish();
          return onApply && onApply(clean, keep);
        }
        case 'r-up': case 'r-down': {
          const L = rules[b.dataset.rt], i = Number(b.dataset.ri), j = b.dataset.act === 'r-up' ? i - 1 : i + 1;
          if (j < 0 || j >= L.length) return;
          [L[i], L[j]] = [L[j], L[i]]; rulesDirty = true; return draw();
        }
        case 'r-del': rules[b.dataset.rt].splice(Number(b.dataset.ri), 1); rulesDirty = true; return draw();
        case 'r-add': {
          const ty = b.dataset.rt, cat = pop.querySelector('#mw-new-cat-' + ty).value.trim();
          const kws = pop.querySelector('#mw-new-kw-' + ty).value.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
          if (!cat || !kws.length) return FT.ui.toast('Enter a category and at least one keyword.', 'error');
          rules[ty].unshift({ category: cat, builtin: '', keywords: kws, orig: '', edited: true, off: false, fixed: false });   // new rules go first so they win
          rulesDirty = true; return draw();
        }
        case 'r-reset':
          if (S2) { rules[b.dataset.rt] = S2.editableRules({ settings: {} }, b.dataset.rt); rulesDirty = true; }
          return draw();
        case 'clear': cats.forEach((c) => { delete work[c.name.toLowerCase()]; }); return draw();
        case 'del': delete work[b.dataset.key]; return draw();
        case 'add': {
          const from = pop.querySelector('#mw-from').value.trim().toLowerCase(), to = pop.querySelector('#mw-to').value.trim();
          if (!from || !to) return FT.ui.toast('Enter both names.', 'error');
          work[from] = to; return draw();
        }
        case 'suggest':
          cats.forEach((c) => {
            const k = c.name.toLowerCase();
            if (work[k]) return;                                   // never overwrite what you typed
            const sug = S2 ? S2.suggestMapping(c.name, S.state) : '';
            if (sug && sug !== c.name) work[k] = sug;
          });
          return draw();
      }
    });
    pop.addEventListener('change', (e) => {
      const d = e.target.dataset;
      if (d && d.rf !== undefined) {                                      // an edited rule
        const r = rules[d.rt][Number(d.ri)];
        if (!r) return;
        if (d.rf === 'category') r.category = e.target.value.trim();
        else if (d.rf === 'keywords') { r.keywords = e.target.value.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean); r.edited = r.keywords.join(', ') !== r.orig; }
        else if (d.rf === 'on') r.off = !e.target.checked;
        rulesDirty = true; updateTest();
        if (d.rf !== 'keywords' && d.rf !== 'category') draw();
        return;
      }
      if (e.target.dataset && e.target.dataset.map !== undefined) {   // typing in a box does not redraw, so focus stays put
        const v = e.target.value.trim();
        if (v) work[e.target.dataset.map] = v; else delete work[e.target.dataset.map];
      } else if (e.target.id === 'mw-keep') keep = e.target.checked;
    });
    pop.addEventListener('input', (e) => {
      if (e.target.id === 'mw-filter') { q = e.target.value; filterRows(); }
      else if (e.target.id === 'mw-test') { testText = e.target.value; updateTest(); }
    });
    draw();
    pop.showModal();
  }

  function openMapper(fileName, rawMatrix) {
    const { esc, fmt } = FT.ui;
    const S = FT.Storage;
    const dlg = document.getElementById('modal');
    const table = findTable(rawMatrix);   // skip account details printed above the table
    const matrix = table.matrix;
    const S2 = FT.Statements;
    const cfg = guess(matrix);
    cfg.catMap = Object.assign({}, (S.state.settings || {}).categoryMap);   // saved "file category → app category" mappings
    cfg.rememberMap = true;

    /** The categories used in the file, with how many rows and how much money each has. */
    const fileCategories = () => {
      if (cfg.category < 0) return [];
      const raw = buildRows(Object.assign({}, cfg, { skipDup: false, linkRows: false, guessCats: false, catMap: {} }), matrix, S.state);
      const m = new Map();
      raw.rows.forEach((r) => {
        const name = (r.fileCat || '').trim(); if (!name) return;
        const e = m.get(name.toLowerCase()) || { name, rows: 0, exp: 0, inc: 0 };
        e.rows++; if (r.type === 'income') e.inc += r.amount; else e.exp += r.amount;
        m.set(name.toLowerCase(), e);
      });
      return [...m.values()].sort((a, b) => b.rows - a.rows);
    };

    const draw = () => {
      const headers = cfg.hasHeader ? matrix[0] : matrix[0].map((_, i) => `Column ${i + 1}`);
      const sample = (cfg.hasHeader ? matrix[1] : matrix[0]) || [];
      const colSelect = (name, label, required) => `<label class="field"><span>${label}${required ? ' *' : ''}</span>
        <select name="${name}"><option value="-1" ${cfg[name] < 0 ? 'selected' : ''}>— none —</option>
        ${headers.map((h, i) => `<option value="${i}" ${cfg[name] === i ? 'selected' : ''}>${esc(String(h).trim() || 'Column ' + (i + 1))}${sample[i] ? '  (e.g. ' + esc(String(sample[i]).slice(0, 22)) + ')' : ''}</option>`).join('')}
        </select></label>`;
      const res = buildRows(cfg, matrix, S.state);
      // Old history: loan, card and holding balances are probably already current, so default the link effects off.
      const cutoff = new Date(Date.now() - 60 * 86400000).toLocaleDateString('en-CA');
      const linked = res.rows.filter((r) => r.link);
      if (!cfg.applyTouched) cfg.applyLinks = !linked.some((r) => r.date < cutoff);
      // Category mapping: a summary here, the full window opens in a pop-up
      const mapHtml = (() => {
        if (cfg.category < 0) return '';
        const cats = fileCategories();
        if (!cats.length) return '';
        const budgetNames = new Set(S.state.budget.map((b) => b.name.toLowerCase()));
        const auto = (c) => (S2 ? S2.normalizeCategory(c.name, S.state) : c.name);
        const isNew = (c) => { const t = (cfg.catMap[c.name.toLowerCase()] || auto(c)); return c.exp > 0 && !budgetNames.has(t.toLowerCase()) && !(S2 && S2.isSystemCategory(t)) && t !== 'Other'; };
        const newCount = cats.filter(isNew).length, mappedCount = cats.filter((c) => cfg.catMap[c.name.toLowerCase()]).length;
        return `<div class="panel" style="margin:.4rem 0 .8rem"><div class="between" style="align-items:center;gap:.6rem;flex-wrap:wrap">
          <span><strong>${cats.length}</strong> categor${cats.length === 1 ? 'y' : 'ies'} in this file · ${mappedCount} mapped by you${newCount ? `, <span class="neg">${newCount} would be added to your budget as new</span>` : ', all match existing ones'}.</span>
          <button type="button" class="btn sm primary" data-mapact="open">Category mapping…</button></div></div>`;
      })();
      const linkHtml = (() => {
        const shown = res.rows.filter((r) => r.suggest || r.link).slice(0, 40);
        if (!cfg.linkRows || !shown.length) return '';
        const probe = (r) => ({ date: r.date, type: r.type, amount: r.amount, note: r.note, accountId: cfg.account });
        return `<div class="panel" style="margin:.4rem 0 .8rem"><h4 style="margin-top:0">Link to loans, cards, transfers, SIPs and insurance</h4>
          <p class="muted small">${linked.length} row${linked.length === 1 ? ' is' : 's are'} linked. Linked rows update the matching loan, card, holding or due date instead of being plain entries. Change or remove a link with the drop-down; “possible” matches are not applied until you pick them.</p>
          <div class="table-wrap"><table><thead><tr><th>Date</th><th>Description</th><th class="num">Amount</th><th>Link to</th></tr></thead><tbody>
          ${shown.map((r) => {
            const cur = r.link ? r.link.key : '';
            const opts = FT.Links.options(S.state, probe(r));
            const sug = r.suggest && !r.suggest.sure ? r.suggest : null;
            return `<tr><td>${esc(r.date)}</td><td>${esc(r.note)}</td><td class="num ${r.type === 'income' ? 'pos' : 'neg'}">${fmt(r.amount)}</td>
              <td><select data-src="${r.src}" style="width:auto;max-width:17rem"><option value="__none" ${cur ? '' : 'selected'}>— none (plain ${r.type}) —</option>
              ${opts.map((o) => `<option value="${esc(o.key)}" ${o.key === cur ? 'selected' : ''}>${esc((sug && o.key === sug.key && !cur ? 'Possible: ' : '') + o.label)}</option>`).join('')}</select></td></tr>`;
          }).join('')}</tbody></table></div>${res.rows.filter((r) => r.suggest || r.link).length > 40 ? '<p class="muted small">Showing the first 40 rows that have a match.</p>' : ''}
          ${res.existingLinked ? `<p class="muted small">${res.existingLinked} row${res.existingLinked === 1 ? '' : 's'} matched a payment you already recorded (for example with Pay EMI) and ${res.existingLinked === 1 ? 'was' : 'were'} skipped.</p>` : ''}</div>`;
      })();
      const accOpts =[{ value: '', label: '— Not tracked —' }].concat(S.state.accounts.concat(S.state.cards || []).map((a) => ({ value: a.id, label: a.name })));
      const tm = cfg.typeMode;

      // How the statement compares with your records (needs an account; the balance column adds a balance check)
      let reconHtml = '';
      const acc = S.state.accounts.find((a) => a.id === cfg.account);
      if (acc && S2 && cfg.skipDup) {
        const netNew = res.rows.reduce((s, r) => s + (r.type === 'income' ? r.amount : -r.amount), 0);
        const netApp = res.appOnly.reduce((s, x) => s + (x.type === 'income' ? x.amount : -x.amount), 0);
        let bal = '';
        if (res.closing) {
          const c = S2.checkBalance(S.state, acc.id, res.closing.date, res.closing.balance);
          // If the new rows are added to the balance, the gap that remains is the difference minus their net effect.
          const after = cfg.adjust ? c.diff - netNew : c.diff;
          bal = `<div class="between"><span>Statement closing balance (${esc(res.closing.date)})</span><strong>${fmt(res.closing.balance)}</strong></div>
            <div class="between"><span>Your records expected</span><strong>${fmt(c.recorded)}</strong></div>
            <div class="between"><span>Gap ${cfg.adjust ? 'after importing these rows' : 'now'}</span><strong class="${Math.abs(after) < 0.5 ? 'pos' : 'neg'}">${Math.abs(after) < 0.5 ? '✓ none' : (after > 0 ? '+' : '−') + fmt(Math.abs(after))}</strong></div>
            ${!cfg.adjust && Math.abs(netNew) > 0.5 ? `<p class="muted small">The ${res.rows.length} new rows net to ${netNew >= 0 ? '+' : '−'}${fmt(Math.abs(netNew))}; tick “also change the account balance” to count them.</p>` : ''}`;
        }
        reconHtml = `<div class="panel" style="margin:.4rem 0 .8rem"><h4 style="margin-top:0">Compared with “${esc(acc.name)}”</h4>
          <div class="between"><span>On the statement, not in your records</span><strong>${res.rows.length}</strong></div>
          <div class="between"><span>In your records for this period, not on the statement</span><strong class="${res.appOnly.length ? 'neg' : ''}">${res.appOnly.length}${res.appOnly.length ? ' (net ' + (netApp >= 0 ? '+' : '−') + fmt(Math.abs(netApp)) + ')' : ''}</strong></div>
          ${res.appOnly.length ? `<div class="muted small">e.g. ${res.appOnly.slice(0, 3).map((x) => `${esc(x.date)} ${esc(x.note || x.category)} ${fmt(x.amount)}`).join(' · ')}${res.appOnly.length > 3 ? ' …' : ''} — typed with a different description, or recorded twice?</div>` : ''}
          ${bal}
          ${res.closing ? `<label class="check"><input type="checkbox" name="recon" ${wantRecon ? 'checked' : ''}> After importing, open the reconcile dialog for this balance</label>` : ''}</div>`;
      }

      dlg.style.width = 'min(780px, 96vw)';
      dlg.innerHTML = `<form method="dialog" novalidate>
        <h3>Import transactions from CSV</h3>
        <p class="muted small">${esc(fileName)} — ${matrix.length - (cfg.hasHeader ? 1 : 0)} data rows. Choose which column holds each field.
          ${cfg.preset ? `<br>Looks like a <strong>${esc(cfg.preset.label)}</strong> statement — columns were picked for you; check them below.` : ''}
          ${table.skipped ? `<br>Ignored ${table.skipped} line${table.skipped === 1 ? '' : 's'} above the table (account details).` : ''}</p>
        <label class="check"><input type="checkbox" name="hasHeader" ${cfg.hasHeader ? 'checked' : ''}> First row contains column names</label>
        <div class="imp-grid">
          ${colSelect('date', 'Date column', true)}
          <label class="field"><span>Ambiguous dates (e.g. 03/04/2026)</span><select name="dateFmt">
            <option value="dmy" ${cfg.dateFmt === 'dmy' ? 'selected' : ''}>Day / Month / Year</option>
            <option value="mdy" ${cfg.dateFmt === 'mdy' ? 'selected' : ''}>Month / Day / Year</option></select></label>
          <label class="field"><span>Income or expense is determined by</span><select name="typeMode">
            ${[['expense', 'Treat every row as an expense'], ['income', 'Treat every row as income'], ['sign', 'Sign of amount (− = expense, + = income)'],
              ['column', 'A "type" column (Income/Expense, Debit/Credit…)'], ['split', 'Separate Debit and Credit columns'],
              ['suffix', 'Amount ends with Dr / Cr (e.g. 1,250.00(Dr))']]
              .map(([v, l]) => `<option value="${v}" ${tm === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          ${tm === 'split' ? colSelect('debit', 'Debit / Withdrawal column', true) + colSelect('credit', 'Credit / Deposit column', true) : colSelect('amount', 'Amount column', true)}
          ${tm === 'column' ? colSelect('typeCol', 'Type column', true) : ''}
          ${colSelect('category', 'Category column')}
          ${colSelect('note', 'Note / description column')}
          ${colSelect('balance', 'Balance column (optional — used to check against your records)')}
          <label class="field"><span>Account for imported rows</span><select name="account">
            ${accOpts.map((o) => `<option value="${esc(o.value)}" ${o.value === cfg.account ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>
        </div>
        ${mapHtml}
        <label class="check"><input type="checkbox" name="skipDup" ${cfg.skipDup ? 'checked' : ''}> Skip rows that already exist (same date, type, amount and note) — re-importing a statement will not double up</label>
        <label class="check"><input type="checkbox" name="dupLoose" ${cfg.dupLoose ? 'checked' : ''} ${cfg.skipDup ? '' : 'disabled'}> Match duplicates by date, type and amount only (ignore the description — useful for entries you typed by hand)</label>
        <label class="check"><input type="checkbox" name="guessCats" ${cfg.guessCats ? 'checked' : ''}> Guess the category from the description when the file has none (your earlier entries first, then keywords)</label>
        <label class="check"><input type="checkbox" name="createCats" ${cfg.createCats ? 'checked' : ''}> Add unknown expense categories to my budget (₹0 budget)</label>
        <label class="check"><input type="checkbox" name="adjust" ${cfg.adjust ? 'checked' : ''} ${cfg.account ? '' : 'disabled'}> Also change the account balance (leave off for old history — your balance is probably already current)</label>
        <label class="check"><input type="checkbox" name="linkRows" ${cfg.linkRows ? 'checked' : ''}> Link rows to my loans, credit cards, other accounts, SIPs, insurance and bills (EMIs update the loan, card bills pay the card down, moves between your accounts become transfers)</label>
        <label class="check"><input type="checkbox" name="applyLinks" ${cfg.applyLinks ? 'checked' : ''} ${cfg.linkRows ? '' : 'disabled'}> Update loan balances, card balances, holdings and due dates for linked rows (leave off for old history — they are probably already current)</label>
        <p><strong>${res.rows.length}</strong> ready to import${res.dups ?`, ${res.dups} duplicate${res.dups > 1 ? 's' : ''} skipped` : ''}${res.invalid ? `, <span class="neg">${res.invalid} row${res.invalid > 1 ? 's' : ''} unreadable</span> (bad date or amount)` : ''}.</p>
        ${reconHtml}
        ${linkHtml}
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Note</th><th class="num">Amount</th></tr></thead><tbody>
          ${res.rows.slice(0, 6).map((r) => `<tr><td>${r.date}</td><td>${r.type}</td><td>${esc(r.category)}</td><td>${esc(r.note)}</td>
            <td class="num ${r.type === 'income' ? 'pos' : 'neg'}">${fmt(r.amount)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Nothing to import yet — check the column choices above.</td></tr>'}
        </tbody></table></div>
        <div class="form-error" role="alert"></div>
        <div class="form-actions"><button type="button" class="btn" data-cancel>Cancel</button>
          <button type="submit" class="btn primary" ${res.rows.length ? '' : 'disabled'}>Import ${res.rows.length || ''}</button></div></form>`;

      const form = dlg.querySelector('form');
      dlg.querySelector('[data-cancel]').onclick = () => dlg.close();
      form.addEventListener('click', (ev) => {
        const b = ev.target.closest && ev.target.closest('[data-mapact]');
        if (!b || b.dataset.mapact !== 'open') return;
        openMapWindow({
          cats: fileCategories(), map: cfg.catMap, remember: cfg.rememberMap,
          onApply: (map, remember) => { cfg.catMap = map; cfg.rememberMap = remember; draw(); }
        });
      });
      form.addEventListener('change', (ev) => {
        if (ev.target.dataset && ev.target.dataset.src !== undefined) {   // a per-row link choice
          cfg.linkOverrides[ev.target.dataset.src] = ev.target.value === '__none' ? '' : ev.target.value;
          return draw();
        }
        const el = form.elements;
        if (ev.target.name === 'applyLinks') cfg.applyTouched = true;
        cfg.linkRows = el.linkRows.checked; cfg.applyLinks = el.applyLinks.checked;
        cfg.hasHeader = el.hasHeader.checked;
        cfg.dateFmt = el.dateFmt.value; cfg.typeMode = el.typeMode.value; cfg.account = el.account.value;
        cfg.skipDup = el.skipDup.checked; cfg.dupLoose = el.dupLoose.checked; cfg.guessCats = el.guessCats.checked;
        cfg.createCats = el.createCats.checked; cfg.adjust = el.adjust.checked && !!cfg.account;
        wantRecon = !!(el.recon && el.recon.checked);
        ['date', 'amount', 'typeCol', 'debit', 'credit', 'category', 'note', 'balance'].forEach((n) => { if (el[n]) cfg[n] = Number(el[n].value); });
        draw();
      });
      form.onsubmit = (e) => {
        e.preventDefault();
        const res = buildRows(cfg, matrix, S.state);   // rebuild: mapping boxes do not redraw while you type
        if (!res.rows.length) return;
        let linkedDone = 0;
        S.commit((s) => {
          s.settings = Object.assign({}, s.settings, { lastStatementImport: new Date().toLocaleDateString('en-CA') }); // silences the monthly import reminder
          if (cfg.rememberMap) s.settings.categoryMap = Object.assign({}, cfg.catMap);
          res.rows.forEach((r) => {
            if (r.link) {
              // Re-resolve against the live state, then apply; a link that no longer fits falls back to a plain entry.
              const link = FT.Links.resolve(s, { date: r.date, type: r.type, amount: r.amount, note: r.note, accountId: cfg.account }, r.link.key);
              let ok = false;
              try { ok = !!link && FT.Links.apply(s, { date: r.date, type: r.type, amount: r.amount, note: r.note, accountId: cfg.account }, link, { accountId: cfg.account, adjust: cfg.adjust && !!cfg.account, applyLinks: cfg.applyLinks }); } catch (err) { ok = false; }
              if (ok) { linkedDone++; return; }
            }
            if (cfg.createCats && r.type === 'expense' && r.category !== 'Other' && !(S2 && S2.isSystemCategory(r.category))
              && !s.budget.some((b) => b.name.toLowerCase() === r.category.toLowerCase())) {
              s.budget.push({ id: S.uid('b'), name: r.category, amount: 0, type: 'expense', icon: '' });
            }
            s.expenses.push({ id: S.uid('x'), type: r.type, date: r.date, category: r.category, amount: r.amount, accountId: cfg.account, note: r.note });
            if (cfg.adjust && cfg.account) {
              FT.Accounts.adjust(s, cfg.account, r.type === 'income' ? r.amount : -r.amount);
            }
          });
        });
        dlg.close();
        FT.ui.toast(`Imported ${res.rows.length} transaction${res.rows.length > 1 ? 's' : ''}${linkedDone ? ` (${linkedDone} linked)` : ''}`);
        if (wantRecon && res.closing && cfg.account && S2) setTimeout(() => S2.openReconcile(cfg.account, { date: res.closing.date, balance: res.closing.balance }), 50);
      };
    };

    let wantRecon = false;
    draw();
    dlg.showModal();
  }

  /* ------------------------------ Excel (.xlsx) reader ------------------------------ */
  // An .xlsx file is a zip of XML parts. We read it directly (no library), using the
  // browser's built-in DecompressionStream for the deflate-compressed parts.

  async function inflateRaw(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /** Minimal zip reader (central directory). Returns { read(name) → text | null }. */
  function openZip(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw new Error('This is not a valid .xlsx file.');
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const files = {};
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const nlen = dv.getUint16(off + 28, true), elen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true);
      files[new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nlen))] = {
        method: dv.getUint16(off + 10, true), csize: dv.getUint32(off + 20, true), lho: dv.getUint32(off + 42, true)
      };
      off += 46 + nlen + elen + clen;
    }
    return {
      async read(name) {
        const f = files[name];
        if (!f) return null;
        const start = f.lho + 30 + dv.getUint16(f.lho + 26, true) + dv.getUint16(f.lho + 28, true);
        const data = u8.subarray(start, start + f.csize);
        if (f.method === 0) return new TextDecoder().decode(data);
        if (f.method !== 8) throw new Error('Unsupported compression inside the Excel file.');
        if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open .xlsx files directly — save the sheet as CSV instead.');
        return new TextDecoder().decode(await inflateRaw(data));
      }
    };
  }

  const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/[^A-Z]/gi, '').toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

  /** Parse the first sheet of an .xlsx into a matrix of strings (dates become YYYY-MM-DD). */
  async function parseXLSX(buf, sheetIdx = 0) {
    const zip = openZip(buf);
    const xml = (t) => new DOMParser().parseFromString(t, 'application/xml');
    const wbText = await zip.read('xl/workbook.xml');
    if (!wbText) throw new Error('This is not a valid .xlsx file.');
    const sheets = [...xml(wbText).getElementsByTagName('sheet')];
    if (!sheets.length) throw new Error('The workbook has no sheets.');
    if (sheetIdx >= sheets.length) sheetIdx = 0;

    // Locate the chosen sheet's part (the first one unless asked otherwise)
    let path = `xl/worksheets/sheet${sheetIdx + 1}.xml`;
    const relsText = await zip.read('xl/_rels/workbook.xml.rels');
    if (relsText) {
      const rid = sheets[sheetIdx].getAttribute('r:id');
      const rel = [...xml(relsText).getElementsByTagName('Relationship')].find((r) => r.getAttribute('Id') === rid);
      if (rel) { const t = rel.getAttribute('Target'); path = t.startsWith('/') ? t.slice(1) : 'xl/' + t; }
    }
    const sheetText = await zip.read(path);
    if (!sheetText) throw new Error('Could not find the first sheet in the file.');

    // Shared strings
    const shared = [];
    const ssText = await zip.read('xl/sharedStrings.xml');
    if (ssText) [...xml(ssText).getElementsByTagName('si')].forEach((si) => { shared.push([...si.getElementsByTagName('t')].map((t) => t.textContent).join('')); });

    // Which cell styles are dates?
    const dateStyle = [];
    const stText = await zip.read('xl/styles.xml');
    if (stText) {
      const sx = xml(stText);
      const custom = {};
      [...sx.getElementsByTagName('numFmt')].forEach((n) => { custom[n.getAttribute('numFmtId')] = n.getAttribute('formatCode') || ''; });
      const xfs = sx.getElementsByTagName('cellXfs')[0];
      if (xfs) [...xfs.getElementsByTagName('xf')].forEach((xf) => {
        const id = Number(xf.getAttribute('numFmtId'));
        const code = (custom[id] || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
        dateStyle.push(BUILTIN_DATE_FMTS.has(id) || (custom[id] !== undefined && /[ymdhs]/i.test(code) && !/[#0]/.test(code)));
      });
    }
    const serialToISO = (n) => new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000).toISOString().slice(0, 10);

    const matrix = [];
    [...xml(sheetText).getElementsByTagName('row')].forEach((row) => {
      const out = [];
      [...row.getElementsByTagName('c')].forEach((c, i) => {
        const idx = c.getAttribute('r') ? colIndex(c.getAttribute('r')) : i;
        const t = c.getAttribute('t');
        const v = c.getElementsByTagName('v')[0];
        let val = '';
        if (t === 's' && v) val = shared[Number(v.textContent)] || '';
        else if (t === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
        else if (t === 'b' && v) val = v.textContent === '1' ? 'TRUE' : 'FALSE';
        else if (v) {
          val = v.textContent;
          if ((!t || t === 'n') && dateStyle[Number(c.getAttribute('s') || 0)] && isFinite(Number(val))) val = serialToISO(Number(val));
        }
        while (out.length < idx) out.push('');
        out[idx] = val;
      });
      if (out.some((x) => String(x).trim() !== '')) matrix.push(out);
    });
    const width = Math.max(0, ...matrix.map((r) => r.length));
    matrix.forEach((r) => { while (r.length < width) r.push(''); });
    return { matrix, sheetName: sheets[sheetIdx].getAttribute('name') || `Sheet${sheetIdx + 1}`, sheetCount: sheets.length };
  }

  /** Ask for a CSV / Excel file, parse it, and hand (fileName, matrix) to the callback. */
  function pickCSV(onMatrix) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    input.onchange = () => {
      const file = input.files[0];
      if (!file) return;
      if (file.size > MAX_BYTES) return FT.ui.toast('File is too large (limit 5 MB).', 'error');
      if (/\.xls$/i.test(file.name)) return FT.ui.toast('Old .xls files are not supported — save as .xlsx or CSV first.', 'error');
      if (/\.xlsx$/i.test(file.name)) {
        const r = new FileReader();
        r.onerror = () => FT.ui.toast('Could not read the file.', 'error');
        r.onload = () => {
          // Use the first sheet that actually has data (statements sometimes start with an empty "Summary" sheet).
          (async () => {
            let last = null;
            for (let i = 0; i < 6; i++) {
              const p = await parseXLSX(r.result, i);
              last = p;
              if (p.matrix.length >= 2) return p;
              if (i + 1 >= p.sheetCount) break;
            }
            throw new Error('No sheet in the workbook has data rows.' + (last ? '' : ''));
          })().then(({ matrix, sheetName, sheetCount }) => {
            onMatrix(`${file.name} — sheet "${sheetName}"${sheetCount > 1 ? ` (of ${sheetCount})` : ''}`, matrix);
          }).catch((e) => FT.ui.toast(e.message, 'error'));
        };
        r.readAsArrayBuffer(file);
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => FT.ui.toast('Could not read the file.', 'error');
      reader.onload = () => {
        try {
          const matrix = parseCSV(String(reader.result));
          if (matrix.length < 2) throw new Error('The file has no data rows.');
          onMatrix(file.name, matrix);
        } catch (e) { FT.ui.toast(e.message, 'error'); }
      };
      reader.readAsText(file);
    };
    input.click();
  }

  /** Import income/expense transactions. */
  function start() { pickCSV(openMapper); }

  /* ------------------------------ Stock price import ------------------------------ */

  /** Normalise a ticker so "NSE:TCS", "tcs.ns", "TCS-EQ" and "TCS" all match. */
  function normSymbol(s) {
    return String(s || '').trim().toUpperCase()
      .replace(/^(NSE|BSE|NSI|BOM)[:\s]+/, '')
      .replace(/\.(NS|BO|BSE|NSE)$/, '')
      .replace(/-(EQ|BE|SM|N1)$/, '')
      .replace(/\s+/g, '');
  }

  function openPriceMapper(fileName, matrix) {
    const { esc, fmt, pct } = FT.ui;
    const S = FT.Storage;
    const dlg = document.getElementById('modal');
    const head = matrix[0].map((h) => String(h).trim());
    const find = (re) => head.findIndex((h) => re.test(h));
    const cfg = {
      hasHeader: true,
      symbol: find(/symbol|ticker|scrip|instrument|code|stock|name/i),
      price: find(/ltp|last|close|price|cmp|current|rate|value/i)
    };
    if (cfg.symbol === cfg.price) cfg.price = -1;

    const analyse = () => {
      const body = cfg.hasHeader ? matrix.slice(1) : matrix;
      const stocks = S.state.investments.filter((i) => i.type === 'stock');
      const bySym = {};
      stocks.forEach((s) => { bySym[normSymbol(s.symbol)] = s; });
      const updates = new Map(); // stock id → { stock, price }
      const unmatched = new Set();
      let invalid = 0;
      body.forEach((r) => {
        const sym = normSymbol(cfg.symbol >= 0 ? r[cfg.symbol] : '');
        const price = parseAmount(cfg.price >= 0 ? r[cfg.price] : '');
        if (!sym || !(price > 0)) { invalid++; return; }
        const stock = bySym[sym];
        if (stock) updates.set(stock.id, { stock, price }); // last row for a symbol wins
        else unmatched.add(sym);
      });
      return { updates: [...updates.values()], unmatched: [...unmatched], invalid, stockCount: stocks.length };
    };

    const draw = () => {
      const headers = cfg.hasHeader ? matrix[0] : matrix[0].map((_, i) => `Column ${i + 1}`);
      const sample = (cfg.hasHeader ? matrix[1] : matrix[0]) || [];
      const colSelect = (name, label) => `<label class="field"><span>${label} *</span><select name="${name}">
        <option value="-1" ${cfg[name] < 0 ? 'selected' : ''}>— choose —</option>
        ${headers.map((h, i) => `<option value="${i}" ${cfg[name] === i ? 'selected' : ''}>${esc(String(h).trim() || 'Column ' + (i + 1))}${sample[i] ? '  (e.g. ' + esc(String(sample[i]).slice(0, 22)) + ')' : ''}</option>`).join('')}</select></label>`;
      const a = analyse();

      dlg.style.width = 'min(720px, 96vw)';
      dlg.innerHTML = `<form method="dialog" novalidate>
        <h3>Import stock prices from CSV</h3>
        <p class="muted small">${esc(fileName)} — updates the <strong>current price</strong> of stocks you already hold, matched by symbol
          (NSE:/BSE: prefixes and .NS/.BO suffixes are ignored).</p>
        <label class="check"><input type="checkbox" name="hasHeader" ${cfg.hasHeader ? 'checked' : ''}> First row contains column names</label>
        <div class="imp-grid">${colSelect('symbol', 'Symbol / ticker column')}${colSelect('price', 'Price column (LTP / close)')}</div>
        <p><strong>${a.updates.length}</strong> of ${a.stockCount} stock${a.stockCount === 1 ? '' : 's'} will be updated${a.invalid ? `, <span class="neg">${a.invalid} unreadable row${a.invalid > 1 ? 's' : ''}</span>` : ''}.
          ${a.unmatched.length ? `<span class="muted">Not in your portfolio (ignored): ${esc(a.unmatched.slice(0, 8).join(', '))}${a.unmatched.length > 8 ? '…' : ''}</span>` : ''}</p>
        <div class="table-wrap"><table><thead><tr><th>Symbol</th><th class="num">Current price</th><th class="num">New price</th><th class="num">Change</th></tr></thead><tbody>
          ${a.updates.map(({ stock, price }) => { const ch = stock.currentPrice > 0 ? ((price - stock.currentPrice) / stock.currentPrice) * 100 : 0;
            return `<tr><td>${esc(stock.symbol)}</td><td class="num">${fmt(stock.currentPrice)}</td><td class="num">${fmt(price)}</td>
            <td class="num ${ch >= 0 ? 'pos' : 'neg'}">${pct(ch, 2)}</td></tr>`; }).join('') || '<tr><td colspan="4" class="empty">No matching stocks yet — check the column choices above.</td></tr>'}
        </tbody></table></div>
        <div class="form-error" role="alert"></div>
        <div class="form-actions"><button type="button" class="btn" data-cancel>Cancel</button>
          <button type="submit" class="btn primary" ${a.updates.length ? '' : 'disabled'}>Update ${a.updates.length || ''} price${a.updates.length === 1 ? '' : 's'}</button></div></form>`;

      const form = dlg.querySelector('form');
      dlg.querySelector('[data-cancel]').onclick = () => dlg.close();
      form.addEventListener('change', () => {
        cfg.hasHeader = form.elements.hasHeader.checked;
        cfg.symbol = Number(form.elements.symbol.value);
        cfg.price = Number(form.elements.price.value);
        draw();
      });
      form.onsubmit = (e) => {
        e.preventDefault();
        if (!a.updates.length) return;
        const today = new Date().toISOString().slice(0, 10);
        S.commit(() => { a.updates.forEach(({ stock, price }) => { stock.currentPrice = price; stock.priceDate = today; }); });
        dlg.close();
        FT.ui.toast(`Updated ${a.updates.length} stock price${a.updates.length === 1 ? '' : 's'}`);
      };
    };

    draw();
    dlg.showModal();
  }

  /** Import current stock prices from a CSV file. */
  function startPrices() {
    if (!FT.Storage.state.investments.some((i) => i.type === 'stock')) return FT.ui.toast('Add your stocks first — prices are matched by symbol.', 'error');
    pickCSV(openPriceMapper);
  }

  FT.Importer = { start, startPrices, parseCSV, parseXLSX, parseDate, parseAmount, normSymbol, findTable, guess, buildRows, detectPreset, openMapper, openMapWindow };
})();
