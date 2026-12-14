(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const MAX_BYTES = 5 * 1024 * 1024, MAX_ROWS = 20000;
  function todayKey() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function csvRows(text, delimiter) {
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
      else if (ch === '"' && cell === '') quoted = true;
      else if (ch === delimiter) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; if (rows.length > MAX_ROWS) throw Error('The file contains more than 20,000 rows.'); }
      else cell += ch;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    while (rows.length && rows[rows.length - 1].every(function (x) { return !String(x).trim(); })) rows.pop();
    if (rows.length > MAX_ROWS) throw Error('The file contains more than 20,000 rows.');
    return rows;
  }
  function chooseDelimiter(text) {
    const counts = { ',': 0, ';': 0, '\t': 0, '|': 0 }, lines = String(text).split(/\r?\n/).filter(function (x) { return x.trim(); }).slice(0, 30);
    lines.forEach(function (line) { let quoted = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (ch === '"' && line[i + 1] === '"' && quoted) i++; else if (ch === '"') quoted = !quoted; else if (!quoted && Object.prototype.hasOwnProperty.call(counts, ch)) counts[ch]++; } });
    return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
  }
  function parseCSV(text) {
    text = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    if (new Blob([text]).size > MAX_BYTES) throw Error('CSV files must be 5 MB or smaller.');
    return csvRows(text, chooseDelimiter(text));
  }
  function normHeader(value) { return String(value == null ? '' : value).toLowerCase().replace(/[\u00a0]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' '); }
  function parseDate(value, format) {
    if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0, 10);
    const s = String(value == null ? '' : value).trim().replace(/^['"]|['"]$/g, ''); if (!s) return '';
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s), y, mo, d;
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = /^(\d{1,2})[-\s]([A-Za-z]{3,})[-\s,]*(\d{2,4})$/.exec(s))) { d = +m[1]; mo = monthNumber(m[2]); y = +m[3]; }
    else if ((m = /^([A-Za-z]{3,})\s+(\d{1,2}),?\s+(\d{2,4})$/.exec(s))) { mo = monthNumber(m[1]); d = +m[2]; y = +m[3]; }
    else if ((m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(s))) { const a = +m[1], b = +m[2]; y = +m[3]; if (a > 12) { d = a; mo = b; } else if (b > 12) { mo = a; d = b; } else if (String(format || 'DMY').toUpperCase().indexOf('MDY') === 0) { mo = a; d = b; } else { d = a; mo = b; } }
    else return '';
    if (y < 100) y += 2000;
    if (!mo || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return '';
    return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  function monthNumber(word) { const names = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec']; const key = String(word).toLowerCase().slice(0, 3); return names.indexOf(key) + 1; }
  function parseAmount(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    let s = String(value == null ? '' : value).trim(); if (!s) return NaN;
    let negative = false; if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
    const suffix = /\s*\((dr|cr)\)\s*$/i.exec(s) || /\s+(dr|cr)\s*$/i.exec(s);
    if (suffix) { if (suffix[1].toLowerCase() === 'dr') negative = true; s = s.slice(0, suffix.index); }
    s = s.replace(/[₹$€£,\s]/g, '').replace(/^(?:INR|RS\.?)/i, '').replace(/[^0-9.+-]/g, '');
    if (!s || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
    const n = Number(s); if (!Number.isFinite(n)) return NaN;
    return negative ? -Math.abs(n) : n;
  }
  function findTable(matrix) {
    matrix = Array.isArray(matrix) ? matrix : [];
    const dateRe = /\b(date|txn|transaction|posting|value date)\b/i, moneyRe = /\b(amount|debit|credit|withdraw|deposit|balance|description|narration|particular|remarks|details|purpose|payee|expense|income)\b/i;
    for (let i = 0; i < Math.min(40, matrix.length); i++) {
      const cells = (matrix[i] || []).map(function (x) { return String(x == null ? '' : x).trim(); }), nonempty = cells.filter(Boolean).length, joined = cells.join(' ');
      if (nonempty >= 3 && dateRe.test(joined) && moneyRe.test(joined)) return { skipped: i, headers: cells, rows: matrix.slice(i + 1).filter(function (r) { return r.some(function (x) { return String(x == null ? '' : x).trim(); }); }), matrix: matrix.slice(i) };
    }
    throw Error('Could not find a statement header with a date and transaction columns in the first 40 rows.');
  }
  function detectPreset(headers) {
    const h = (headers || []).map(normHeader).join(' | ');
    if (/narration/.test(h) && /withdrawal amt|withdrawal.*chq|ref no/.test(h) && /closing balance/.test(h)) return 'HDFC';
    if (/transaction remarks/.test(h) && /withdrawal amount/.test(h) && /inr/.test(h)) return 'ICICI';
    if (/txn date/.test(h) && /description/.test(h)) return 'SBI';
    if (/particulars/.test(h) && (/chqno/.test(h) || /tran date/.test(h))) return 'Axis';
    if (/withdrawal dr deposit cr/.test(h) || /withdrawal.*deposit.*\(cr\)/.test(h)) return 'Kotak';
    return '';
  }
  function guess(matrix) {
    const headers = Array.isArray(matrix) && matrix.length && Array.isArray(matrix[0]) ? matrix[0] : (matrix || []), hs = headers.map(normHeader), find = function (re) { return hs.findIndex(function (x) { return re.test(x); }); };
    let dateCol = find(/\b(txn|transaction|posting|tran) date\b/); if (dateCol < 0) dateCol = find(/\bdate\b/);
    const debitCol = find(/\b(debit|withdrawal|withdraw|expense)\b/), creditCol = find(/\b(credit|deposit|income)\b/); let amountCol = find(/\b(amount|transaction amount|withdrawal \(dr\) deposit \(cr\))\b/); const typeCol = find(/\b(type|dr cr|debit credit|transaction type)\b/), balanceCol = find(/\b(closing balance|balance)\b/), categoryCol = find(/\b(category|expense category)\b/);
    let descriptionCol = find(/\b(narration|description|particulars|remarks|details|payee|transaction remarks)\b/); const purposeCol = find(/\bpurpose\b/); if (descriptionCol < 0) descriptionCol = purposeCol;
    let mode = 'expense';
    if (debitCol >= 0 && creditCol >= 0 && debitCol !== creditCol) mode = 'split';
    else if (debitCol >= 0 && debitCol === creditCol) { mode = 'suffix'; if (amountCol < 0) amountCol = debitCol; }
    else if (amountCol >= 0 && /withdrawal.*deposit|deposit.*withdrawal/.test(hs[amountCol])) mode = 'suffix';
    else if (typeCol >= 0) mode = 'column';
    else if (amountCol >= 0) { const data = Array.isArray(matrix) && Array.isArray(matrix[0]) ? matrix.slice(1) : []; if (data.some(function (r) { return parseAmount(r[amountCol]) < 0; })) mode = 'sign'; }
    return { headers: headers, dateCol: dateCol, debitCol: debitCol, creditCol: creditCol, amountCol: amountCol, typeCol: typeCol, descriptionCol: descriptionCol, purposeCol: purposeCol, balanceCol: balanceCol, categoryCol: categoryCol, mode: mode, dateFormat: 'DMY', preset: detectPreset(headers) };
  }
  function typeFromColumn(value) { const x = String(value || '').toLowerCase(); if (/\b(income|credit|cr|deposit|salary|received)\b/.test(x)) return 'income'; if (/\b(expense|debit|dr|withdraw|payment|paid)\b/.test(x)) return 'expense'; return ''; }
  function suggestedCategory(note, type, state) {
    const words = String(note || '').toLowerCase();
    const rules = [['salary|payroll|wages', 'Salary'], ['grocery|supermarket|vegetable|food', 'Food'], ['rent|landlord', 'Home & utilities'], ['electric|water bill|broadband|mobile recharge', 'Bills'], ['fuel|petrol|diesel|uber|ola|taxi', 'Transport'], ['medical|pharmacy|hospital|health', 'Health'], ['sip|mutual fund|investment', 'Investments'], ['emi|loan payment', 'EMI']];
    for (let i = 0; i < rules.length; i++) if (new RegExp(rules[i][0], 'i').test(words)) { const match = (state.budget || []).find(function (x) { return x.name.toLowerCase() === rules[i][1].toLowerCase(); }); return match ? match.name : rules[i][1]; }
    return type === 'income' ? 'Other Income' : 'Other';
  }
  function buildRows(cfg, matrix, state) {
    cfg = cfg || {}; state = state || {}; matrix = Array.isArray(matrix) ? matrix : []; const rows = [], invalid = [], dups = [], appOnly = [], dupMap = new Map(), statementMap = new Map();
    const headers = cfg.headers || (matrix[0] || []), data = cfg.rows || matrix, accountId = cfg.accountId || '', dateCol = Number(cfg.dateCol), noteCol = Number(cfg.descriptionCol), categoryCol = Number(cfg.categoryCol), amountCol = Number(cfg.amountCol), typeCol = Number(cfg.typeCol), debitCol = Number(cfg.debitCol), creditCol = Number(cfg.creditCol), balanceCol = Number(cfg.balanceCol);
    const firstIsHeader = data.length > 0 && headers.length > 0 && headers.every(function (h, i) { return String(data[0][i] == null ? '' : data[0][i]) === String(h == null ? '' : h); });
    const sourceRows = cfg.rows ? data : cfg.headerRow === false || !firstIsHeader ? data : data.slice(1);
    function keyFor(t, loose) { return [t.date, t.type, Number(t.amount).toFixed(2)].concat(loose ? [] : [t.note || '']).join('|'); }
    (state.expenses || []).forEach(function (tx) { if (!tx || tx.type === 'transfer' || tx.category === 'Transfer') return; const strict = keyFor(tx, false); dupMap.set(strict, (dupMap.get(strict) || 0) + 1); const loose = keyFor(tx, true); dupMap.set('L:' + loose, (dupMap.get('L:' + loose) || 0) + 1); });
    let closing = null, dated = [], encounteredDates = [];
    sourceRows.forEach(function (raw) {
      const row = Array.isArray(raw) ? raw : [], hasText = row.some(function (v) { return String(v == null ? '' : v).trim(); }); if (!hasText) return;
      const date = parseDate(row[dateCol], cfg.dateFormat || 'DMY'); let note = noteCol >= 0 ? String(row[noteCol] == null ? '' : row[noteCol]).trim() : ''; if (!note && cfg.purposeCol >= 0) note = String(row[Number(cfg.purposeCol)] == null ? '' : row[Number(cfg.purposeCol)]).trim();
      const
        typeText = typeCol >= 0 ? typeFromColumn(row[typeCol]) : '', catFile = categoryCol >= 0 ? String(row[categoryCol] || '').trim() : '',
        amounts = [];
      if (cfg.mode === 'split' && debitCol >= 0 && creditCol >= 0) {
        const debit = parseAmount(row[debitCol]), credit = parseAmount(row[creditCol]); if (Number.isFinite(debit) && debit !== 0) amounts.push({ amount: Math.abs(debit), type: 'expense' }); if (Number.isFinite(credit) && credit !== 0) amounts.push({ amount: Math.abs(credit), type: 'income' });
      } else {
        const rawAmount = row[amountCol >= 0 ? amountCol : debitCol >= 0 ? debitCol : creditCol], parsed = parseAmount(rawAmount); let type = 'expense', amount = parsed;
        if (cfg.mode === 'income') type = 'income';
        else if (cfg.mode === 'column') type = typeText;
        else if (cfg.mode === 'sign') { type = parsed < 0 ? 'expense' : 'income'; amount = Math.abs(parsed); }
        else if (cfg.mode === 'suffix') { type = parsed < 0 ? 'expense' : 'income'; amount = Math.abs(parsed); }
        if (Number.isFinite(parsed)) amounts.push({ amount: Math.abs(amount), type: type });
      }
      const balance = balanceCol >= 0 ? parseAmount(row[balanceCol]) : NaN;
      if (date && Number.isFinite(balance)) dated.push({ date: date, balance: balance });
      if (!date && amounts.length === 0) return;
      if (!date || !amounts.length || amounts.some(function (a) { return !Number.isFinite(a.amount) || !a.type; })) { invalid.push(row); return; }
      amounts.forEach(function (entry) {
        encounteredDates.push(date);
        let category = catFile;
        if (!category && cfg.guessCategories) {
          if (FT.Statements && typeof FT.Statements.suggestCategory === 'function') category = FT.Statements.suggestCategory(note, entry.type, state);
          if (!category) category = suggestedCategory(note, entry.type, state);
        }
        if (!category) category = entry.type === 'income' ? 'Other Income' : 'Other';
        if (entry.type === 'expense' && FT.Statements && typeof FT.Statements.normalizeCategory === 'function') category = FT.Statements.normalizeCategory(category, state);
        const existingCategory = (state.budget || []).find(function (x) { return x.name.toLowerCase() === category.toLowerCase(); }); if (existingCategory) category = existingCategory.name;
        const tx = { id: 'import-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2), date: date, type: entry.type, amount: entry.amount, category: category, accountId: accountId, note: note, tags: [], source: '', refId: '', paymentId: '', recurId: '', receipt: '', splitId: '' };
        const strict = keyFor(tx, false), loose = keyFor(tx, true), useLoose = !!cfg.looseMatch, key = useLoose ? 'L:' + loose : strict, allKey = useLoose ? 'L:' + loose : strict;
        statementMap.set(allKey, (statementMap.get(allKey) || 0) + 1);
        let available = dupMap.get(key) || 0;
        if (cfg.skipDuplicates !== false && available > 0) { dups.push(tx); dupMap.set(key, available - 1); }
        else { rows.push(tx); dupMap.set(key, available); }
      });
    });
    let minDate = '', maxDate = '';
    if (dated.length) { dated.sort(function (a, b) { return a.date.localeCompare(b.date); }); closing = { balance: dated[dated.length - 1].balance, date: dated[dated.length - 1].date }; }
    if (encounteredDates.length) { encounteredDates.sort(); minDate = encounteredDates[0]; maxDate = encounteredDates[encounteredDates.length - 1]; }
    if (cfg.skipDuplicates !== false && accountId && minDate) {
      const remaining = new Map(statementMap);
      (state.expenses || []).filter(function (tx) { return tx && tx.accountId === accountId && tx.type !== 'transfer' && tx.category !== 'Transfer' && tx.date >= minDate && tx.date <= maxDate; }).forEach(function (tx) { const key = cfg.looseMatch ? 'L:' + keyFor(tx, true) : keyFor(tx, false), n = remaining.get(key) || 0; if (n > 0) remaining.set(key, n - 1); else appOnly.push(tx); });
    }
    return { rows: rows, dups: dups, invalid: invalid, appOnly: appOnly, closing: closing };
  }
  function parseXML(text) { const xml = new DOMParser().parseFromString(text, 'application/xml'); if (xml.querySelector('parsererror')) throw Error('This Excel workbook is damaged or unsupported.'); return xml; }
  async function parseXLSX(buffer) {
    if (buffer.byteLength > MAX_BYTES) throw Error('Excel files must be 5 MB or smaller.');
    const bytes = new Uint8Array(buffer), view = new DataView(buffer), decoder = new TextDecoder('utf-8'); let eocd = -1;
    for (let i = Math.max(0, bytes.length - 65557); i <= bytes.length - 22; i++) if (view.getUint32(i, true) === 0x06054b50) eocd = i;
    if (eocd < 0) throw Error('This is not a supported .xlsx workbook.');
    const count = view.getUint16(eocd + 10, true), cdOffset = view.getUint32(eocd + 16, true), files = {};
    async function inflate(data, method) { if (method === 0) return data; if (method !== 8) throw Error('This Excel compression method is not supported.'); try { if (typeof DecompressionStream === 'undefined') throw Error('unavailable'); const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')); return new Uint8Array(await new Response(stream).arrayBuffer()); } catch (_) { throw Error('This browser cannot decompress this Excel workbook. Save the statement as CSV and try again.'); } }
    let pos = cdOffset;
    for (let i = 0; i < count; i++) { if (view.getUint32(pos, true) !== 0x02014b50) break; const method = view.getUint16(pos + 10, true), size = view.getUint32(pos + 20, true), nameLen = view.getUint16(pos + 28, true), extraLen = view.getUint16(pos + 30, true), commentLen = view.getUint16(pos + 32, true), offset = view.getUint32(pos + 42, true), name = decoder.decode(bytes.slice(pos + 46, pos + 46 + nameLen)); const localName = view.getUint16(offset + 26, true), localExtra = view.getUint16(offset + 28, true), dataAt = offset + 30 + localName + localExtra; files[name] = decoder.decode(await inflate(bytes.slice(dataAt, dataAt + size), method)); pos += 46 + nameLen + extraLen + commentLen; }
    if (!files['xl/workbook.xml']) throw Error('This workbook has no readable worksheets.');
    const wb = parseXML(files['xl/workbook.xml']), rels = parseXML(files['xl/_rels/workbook.xml.rels']), relMap = {};
    Array.from(rels.getElementsByTagName('Relationship')).forEach(function (r) { relMap[r.getAttribute('Id')] = r.getAttribute('Target'); });
    const sheets = Array.from(wb.getElementsByTagName('sheet')); if (!sheets.length) throw Error('This workbook has no worksheets.');
    let path = ''; for (let si = 0; si < sheets.length; si++) { let target = relMap[sheets[si].getAttribute('r:id')] || ('worksheets/sheet' + (si + 1) + '.xml'); target = target.replace(/^\//, '').replace(/^xl\//, ''); const candidate = 'xl/' + target; if (files[candidate]) { const candidateXml = parseXML(files[candidate]), candidateRows = Array.from(candidateXml.getElementsByTagName('row')).filter(function (r) { return r.getElementsByTagName('c').length > 0; }); if (candidateRows.length >= 2 || (!path && candidateRows.length)) path = candidate; if (candidateRows.length >= 2) break; } }
    const shared = files['xl/sharedStrings.xml'] ? Array.from(parseXML(files['xl/sharedStrings.xml']).getElementsByTagName('si')).map(function (si) { return Array.from(si.getElementsByTagName('t')).map(function (t) { return t.textContent; }).join(''); }) : [];
    const styleXml = files['xl/styles.xml'] ? parseXML(files['xl/styles.xml']) : null, customFormats = {}, dateFormatIds = new Set([14,15,16,17,18,19,20,21,22,45,46,47]), dateStyles = new Set();
    if (styleXml) { Array.from(styleXml.getElementsByTagName('numFmt')).forEach(function (n) { customFormats[n.getAttribute('numFmtId')] = n.getAttribute('formatCode'); }); const xfs = styleXml.getElementsByTagName('cellXfs')[0]; if (xfs) Array.from(xfs.children).forEach(function (xf, i) { const id = +xf.getAttribute('numFmtId'), format = (customFormats[id] || '').replace(/"[^"]*"/g, '').replace(/\\./g, ''); if (dateFormatIds.has(id) || /[ymd]/i.test(format)) dateStyles.add(i); }); }
    if (!files[path]) throw Error('The first worksheet could not be read.');
    const xml = parseXML(files[path]), output = [], cellRe = /([A-Z]+)(\d+)/;
    Array.from(xml.getElementsByTagName('row')).forEach(function (rowEl) { const row = []; Array.from(rowEl.getElementsByTagName('c')).forEach(function (cell) { const ref = cell.getAttribute('r'), match = cellRe.exec(ref || ''), col = match ? match[1].split('').reduce(function (n, ch) { return n * 26 + ch.charCodeAt(0) - 64; }, 0) - 1 : row.length, type = cell.getAttribute('t'), style = +cell.getAttribute('s'), vEl = cell.getElementsByTagName('v')[0], value = vEl ? vEl.textContent : ''; let result = value;
      if (type === 's') result = shared[+value] || ''; else if (type === 'inlineStr') result = Array.from(cell.getElementsByTagName('t')).map(function (t) { return t.textContent; }).join(''); else if (type === 'b') result = value === '1' ? 'TRUE' : 'FALSE'; else if (dateStyles.has(style) && value !== '') { const serial = Number(value), date = new Date(Date.UTC(1899, 11, 30) + serial * 86400000); result = date.toISOString().slice(0, 10); }
      row[col] = result;
    }); for (let j = 0; j < row.length; j++) if (row[j] == null) row[j] = ''; output.push(row); });
    return output;
  }
  function readFile(file) { if (/\.xls$/i.test(file.name) && !/\.xlsx$/i.test(file.name)) return Promise.reject(Error('Legacy .xls files are not supported. Save the statement as .xlsx or CSV.')); if (file.size > MAX_BYTES) return Promise.reject(Error('Files must be 5 MB or smaller.')); if (/\.xlsx$/i.test(file.name)) return file.arrayBuffer().then(parseXLSX); return file.text().then(parseCSV); }
  function columnOptions(headers, selected, sampleRows) { return '<option value="-1">— Not mapped —</option>' + headers.map(function (h, i) { const sample = (sampleRows || []).slice(0, 2).map(function (r) { return String(r[i] == null ? '' : r[i]).slice(0, 24); }).filter(Boolean).join(' / '); return '<option value="' + i + '" ' + (i === selected ? 'selected' : '') + '>' + FT.ui.esc((h || ('Column ' + (i + 1))) + (sample ? ' — ' + sample : '')) + '</option>'; }).join(''); }
  function showDialog(dialog) { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
  function closeDialog(dialog) { if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open'); }
  function openMapper(matrix, options) {
    options = options || {}; const table = options.table || findTable(matrix), headers = table.headers, rows = table.rows, guessed = guess(table.matrix || matrix), host = document.getElementById('dialog-host'); if (!host) throw Error('Import dialog is unavailable.');
    const accounts = FT.Accounts && FT.Accounts.options ? FT.Accounts.options(FT.Storage.state, { none: 'No account', cards: true }) : [], names = ['dateCol','descriptionCol','debitCol','creditCol','amountCol','typeCol','categoryCol','balanceCol'];
    const labels = { dateCol:'Transaction date',descriptionCol:'Description / note',debitCol:'Debit / withdrawal',creditCol:'Credit / deposit',amountCol:'Amount',typeCol:'Type',categoryCol:'Category',balanceCol:'Balance' };
    const fields = names.map(function (key) { return '<label>' + labels[key] + '<select data-map="' + key + '">' + columnOptions(headers, guessed[key], rows) + '</select></label>'; }).join('');
    host.innerHTML = '<dialog class="form-dialog importer-dialog"><form class="form-body"><h2>Import bank statement</h2><p>' + (guessed.preset ? 'Detected ' + FT.ui.esc(guessed.preset) + ' statement. ' : '') + (table.skipped ? table.skipped + ' preamble line(s) skipped. ' : '') + 'Review every column before importing.</p><label><input type="checkbox" id="import-first-row" checked> First row has column names</label><div class="importer-mapping">' + fields + '</div><label>Date format <select id="import-date-format"><option value="DMY">Day / month / year</option><option value="MDY">Month / day / year</option></select></label><label>Transaction type <select id="import-mode"><option value="expense">Expense for all rows</option><option value="income">Income for all rows</option><option value="sign">Use amount sign</option><option value="column">Use type column</option><option value="split">Separate debit and credit columns</option><option value="suffix">Dr / Cr suffix</option></select></label><label>Account <select id="import-account"><option value="">No account</option>' + accounts.map(function (a) { return '<option value="' + FT.ui.esc(a.value) + '">' + FT.ui.esc(a.label) + '</option>'; }).join('') + '</select></label><div class="importer-checks"><label><input type="checkbox" id="import-skip" checked> Skip existing rows</label><label><input type="checkbox" id="import-loose"> Match by date, type and amount only</label><label><input type="checkbox" id="import-guess" checked> Guess categories</label><label><input type="checkbox" id="import-create-cats"> Add unknown expense categories to budget (₹0)</label><label><input type="checkbox" id="import-adjust"> Also change the account balance</label></div><div id="import-summary" aria-live="polite"></div><div id="import-compared"></div><h3>Preview</h3><div class="table-scroll" id="import-preview"></div><p class="form-error" id="import-error" role="alert"></p><div class="form-actions"><button type="button" class="button secondary" data-cancel>Cancel</button><button type="submit" class="button primary">Import</button></div></form></dialog>';
    const dialog = host.querySelector('dialog'), form = dialog.querySelector('form');
    names.forEach(function (key) { const select = dialog.querySelector('[data-map="' + key + '"]'); select.value = String(guessed[key] == null ? -1 : guessed[key]); });
    dialog.querySelector('#import-mode').value = guessed.mode; dialog.querySelector('[data-cancel]').onclick = function () { closeDialog(dialog); };
    function currentCfg() { const firstRow = dialog.querySelector('#import-first-row').checked, cfg = { headers: headers, rows: firstRow ? rows : [headers].concat(rows), dataIncludesHeader: !firstRow, dateFormat: dialog.querySelector('#import-date-format').value, mode: dialog.querySelector('#import-mode').value, accountId: dialog.querySelector('#import-account').value, skipDuplicates: dialog.querySelector('#import-skip').checked, looseMatch: dialog.querySelector('#import-loose').checked, guessCategories: dialog.querySelector('#import-guess').checked, purposeCol: guessed.purposeCol }; names.forEach(function (key) { cfg[key] = +dialog.querySelector('[data-map="' + key + '"]').value; }); return cfg; }
    function update() {
      const result = buildRows(currentCfg(), rows, FT.Storage.state), summary = dialog.querySelector('#import-summary'), preview = dialog.querySelector('#import-preview'), compared = dialog.querySelector('#import-compared');
      summary.textContent = result.rows.length + ' rows ready · ' + result.dups.length + ' duplicates skipped · ' + result.invalid.length + ' unreadable rows';
      preview.innerHTML = '<table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Amount</th><th>Description</th></tr></thead><tbody>' + result.rows.slice(0, 6).map(function (x) { return '<tr><td>' + FT.ui.esc(x.date) + '</td><td>' + FT.ui.esc(x.type) + '</td><td>' + FT.ui.esc(x.category) + '</td><td>' + FT.ui.fmt(x.amount) + '</td><td>' + FT.ui.esc(x.note) + '</td></tr>'; }).join('') + '</tbody></table>';
      if (!currentCfg().accountId) { compared.textContent = ''; return; }
      const account = FT.Accounts && FT.Accounts.findTarget ? FT.Accounts.findTarget(FT.Storage.state, currentCfg().accountId) : null, card = account && account.kind === 'card', gapAmount = result.rows.reduce(function (s, x) { return s + (x.type === 'income' ? x.amount : -x.amount) * (card ? -1 : 1); }, 0), currentBalance = account ? Number(card ? account.obj.outstanding : account.obj.balance) || 0 : 0;
      compared.innerHTML = '<h3>Compared with ' + FT.ui.esc(account ? account.name : 'selected account') + '</h3><p>' + result.rows.length + ' statement row(s) not yet recorded; ' + result.appOnly.length + ' recorded transaction(s) not on the statement (' + FT.ui.fmt(result.appOnly.reduce(function (s, x) { return s + (x.type === 'income' ? x.amount : -x.amount); }, 0)) + ').</p>' + (result.appOnly.length ? '<ul>' + result.appOnly.slice(0, 3).map(function (x) { return '<li>' + FT.ui.esc(x.date + ' · ' + x.type + ' · ' + (x.note || x.category)) + ' · ' + FT.ui.fmt(x.amount) + '</li>'; }).join('') + '</ul>' : '') + (result.closing ? '<p>Statement closing balance: ' + FT.ui.fmt(result.closing.balance) + ' (' + FT.ui.esc(result.closing.date) + '). Current recorded balance: ' + FT.ui.fmt(currentBalance) + '. Expected after importing new rows: ' + FT.ui.fmt(currentBalance + gapAmount) + '. Remaining gap: ' + FT.ui.fmt(result.closing.balance - (currentBalance + gapAmount)) + '.</p>' : '') + (FT.Statements ? '<label><input type="checkbox" id="import-reconcile"> Open reconcile dialog after import</label>' : '');
    }
    dialog.addEventListener('input', update); dialog.addEventListener('change', update); update();
    form.onsubmit = function (event) { event.preventDefault(); const cfg = currentCfg(), result = buildRows(cfg, rows, FT.Storage.state); try { FT.Storage.commit(function (state) {
      const categorySet = new Set((state.budget || []).map(function (x) { return x.name.toLowerCase(); }));
      if (dialog.querySelector('#import-create-cats').checked) result.rows.forEach(function (tx) {
        if (tx.type === 'expense') {
          if (FT.Statements && typeof FT.Statements.normalizeCategory === 'function') tx.category = FT.Statements.normalizeCategory(tx.category, state);
          if (FT.Statements && typeof FT.Statements.isSystemCategory === 'function' && FT.Statements.isSystemCategory(tx.category)) return;
        }
        if (tx.type === 'expense' && !categorySet.has(tx.category.toLowerCase())) { state.budget.push({ id: FT.Storage.uid('budget'), name: tx.category, type: 'expense', amount: 0, icon: '📄', rollover: false }); categorySet.add(tx.category.toLowerCase()); }
      });
      result.rows.forEach(function (tx) { state.expenses.push(tx); });
      if (cfg.accountId && dialog.querySelector('#import-adjust').checked && FT.Accounts && FT.Accounts.adjust) result.rows.forEach(function (tx) { FT.Accounts.adjust(state, cfg.accountId, tx.type === 'income' ? tx.amount : -tx.amount); });
      state.settings.lastStatementImport = new Date().toISOString().slice(0, 10);
    }); closeDialog(dialog); if (FT.ui.toast) FT.ui.toast('Imported ' + result.rows.length + ' transaction(s).', 'ok'); if (dialog.querySelector('#import-reconcile') && dialog.querySelector('#import-reconcile').checked && FT.Statements && FT.Statements.reconcile) FT.Statements.reconcile(cfg.accountId, result.closing); } catch (error) { dialog.querySelector('#import-error').textContent = error.message || String(error); } };
    showDialog(dialog); return dialog;
  }
  function start() {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.csv,.xlsx,.xls'; input.setAttribute('aria-label', 'Choose bank statement'); input.onchange = function () { const file = input.files && input.files[0]; if (!file) return; readFile(file).then(function (matrix) { const table = findTable(matrix); openMapper(matrix, { table: table }); }).catch(function (error) { if (FT.ui.toast) FT.ui.toast(error.message, 'error'); }); }; input.click();
  }
  function normSymbol(value) { return String(value || '').trim().toUpperCase().replace(/^(NSE|BSE)\s*:/, '').replace(/\.(NS|BO)$/, '').replace(/-(EQ|BE)$/, '').replace(/\s+/g, ''); }
  function startPrices() {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.csv,.xlsx,.xls'; input.setAttribute('aria-label', 'Choose stock price file'); input.onchange = function () { const file = input.files && input.files[0]; if (!file) return; readFile(file).then(function (matrix) { const table = findPriceTable(matrix), headers = table.headers, rows = table.rows; openPriceMapper(headers, rows, headers.map(normHeader).findIndex(function (x) { return /symbol|ticker/.test(x); }), headers.map(normHeader).findIndex(function (x) { return /price|close|ltp|current/.test(x); })); }).catch(function (error) { if (FT.ui.toast) FT.ui.toast(error.message, 'error'); }); }; input.click();
  }
  function findPriceTable(matrix) { for (let i = 0; i < Math.min(40, matrix.length); i++) { const headers = matrix[i] || [], hs = headers.map(normHeader); if (hs.some(function (x) { return /symbol|ticker/.test(x); }) && hs.some(function (x) { return /price|close|ltp|current/.test(x); })) return { headers: headers, rows: matrix.slice(i + 1).filter(function (r) { return r.some(function (x) { return String(x == null ? '' : x).trim(); }); }) }; } throw Error('Could not find symbol and price columns in the stock price file.'); }
  function openPriceMapper(headers, rows, symbolCol, priceCol) {
    const host = document.getElementById('dialog-host'); host.innerHTML = '<dialog class="form-dialog importer-dialog"><form class="form-body"><h2>Import stock prices</h2><label>Symbol column<select id="price-symbol">' + columnOptions(headers, symbolCol, rows) + '</select></label><label>Price column<select id="price-value">' + columnOptions(headers, priceCol, rows) + '</select></label><div id="price-preview"></div><p class="form-error" role="alert"></p><div class="form-actions"><button type="button" class="button secondary" data-cancel>Cancel</button><button class="button primary" type="submit">Update prices</button></div></form></dialog>';
    const dialog = host.querySelector('dialog'), form = dialog.querySelector('form');
    function draw() { const si = +dialog.querySelector('#price-symbol').value, pi = +dialog.querySelector('#price-value').value, holdings = (FT.Storage.state.investments || []).filter(function (x) { return x.type === 'stock'; }); dialog.querySelector('#price-preview').innerHTML = '<table><thead><tr><th>Symbol in file</th><th>Holding</th><th>Current</th><th>New</th><th>Change</th></tr></thead><tbody>' + rows.slice(0, 100).map(function (r) { const sym = normSymbol(r[si]), h = holdings.find(function (x) { return normSymbol(x.symbol) === sym; }), price = parseAmount(r[pi]); return '<tr><td>' + FT.ui.esc(sym) + '</td><td>' + FT.ui.esc(h ? h.name : 'Unmatched') + '</td><td>' + FT.ui.fmt(h && h.currentPrice) + '</td><td>' + FT.ui.fmt(price) + '</td><td>' + (h && h.currentPrice ? FT.ui.pct((price / h.currentPrice - 1) * 100, 1) : '—') + '</td></tr>'; }).join('') + '</tbody></table>'; }
    dialog.querySelector('#price-symbol').value = String(symbolCol); dialog.querySelector('#price-value').value = String(priceCol); dialog.addEventListener('change', draw); draw(); dialog.querySelector('[data-cancel]').onclick = function () { closeDialog(dialog); }; form.onsubmit = function (e) { e.preventDefault(); const si = +dialog.querySelector('#price-symbol').value, pi = +dialog.querySelector('#price-value').value, date = todayKey(); FT.Storage.commit(function (s) { rows.forEach(function (r) { const symbol = normSymbol(r[si]), price = parseAmount(r[pi]), holding = s.investments.find(function (x) { return x.type === 'stock' && normSymbol(x.symbol) === symbol; }); if (holding && Number.isFinite(price) && price > 0) { holding.currentPrice = price; holding.priceDate = date; } }); }); closeDialog(dialog); };
    showDialog(dialog); return dialog;
  }
  FT.Importer = { start: start, startPrices: startPrices, parseCSV: parseCSV, parseXLSX: parseXLSX, parseDate: parseDate, parseAmount: parseAmount, normSymbol: normSymbol, findTable: findTable, guess: guess, buildRows: buildRows, detectPreset: detectPreset, openMapper: openMapper };
}());
