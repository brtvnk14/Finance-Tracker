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
    const debitCol = find(/\b(debit|withdrawal|withdraw|expense|expenses|money out|spent)\b/), creditCol = find(/\b(credit|deposit|income|money in|receipts)\b/); let amountCol = find(/\b(amount|transaction amount|withdrawal \(dr\) deposit \(cr\))\b/); const typeCol = find(/\b(type|dr cr|debit credit|transaction type)\b/), balanceCol = find(/\b(closing balance|balance)\b/), categoryCol = find(/\b(category|expense category)\b/);
    let descriptionCol = find(/\b(narration|description|particulars|remarks|details|transaction remarks)\b/);
    const purposeCol = find(/\b(purpose|title|item|payee|name|memo)\b/);
    if (descriptionCol < 0) descriptionCol = purposeCol;
    else if (Array.isArray(matrix) && matrix.length > 1) {
      const samples = matrix.slice(1, 21), col = descriptionCol, filled = col >= 0 ? samples.filter(function (row) { return row && String(row[col] || '').trim(); }).length : 0;
      if (samples.length && filled / samples.length < 0.2 && purposeCol >= 0) descriptionCol = purposeCol;
    }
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
    cfg = cfg || {}; state = state || {}; matrix = Array.isArray(matrix) ? matrix : [];     const rows = [], invalid = [], dups = [], appOnly = [], existingLinked = [], dupMap = new Map(), statementMap = new Map();
    const headers = cfg.headers || (matrix[0] || []), data = cfg.rows || matrix, accountId = cfg.accountId || '', dateCol = Number(cfg.dateCol), noteCol = Number(cfg.descriptionCol), categoryCol = Number(cfg.categoryCol), amountCol = Number(cfg.amountCol), typeCol = Number(cfg.typeCol), debitCol = Number(cfg.debitCol), creditCol = Number(cfg.creditCol), balanceCol = Number(cfg.balanceCol);
    const firstIsHeader = data.length > 0 && headers.length > 0 && headers.every(function (h, i) { return String(data[0][i] == null ? '' : data[0][i]) === String(h == null ? '' : h); });
    const sourceRows = cfg.rows ? data : cfg.headerRow === false || !firstIsHeader ? data : data.slice(1);
    function keyFor(t, loose) { return [t.date, t.type, Number(t.amount).toFixed(2)].concat(loose ? [] : [t.note || '']).join('|'); }
    (state.expenses || []).forEach(function (tx) {
      if (!tx) return;
      const strict = keyFor(tx, false), loose = keyFor(tx, true);
      if (tx.type === 'transfer') {
        if (tx.accountId) dupMap.set(keyFor(Object.assign({},tx,{type:'expense',note:''}),false),(dupMap.get(keyFor(Object.assign({},tx,{type:'expense',note:''}),false))||0)+1);
        if (tx.toId) dupMap.set(keyFor(Object.assign({},tx,{type:'income',note:''}),false),(dupMap.get(keyFor(Object.assign({},tx,{type:'income',note:''}),false))||0)+1);
        dupMap.set('L:'+keyFor(Object.assign({},tx,{type:'expense',note:''}),true),(dupMap.get('L:'+keyFor(Object.assign({},tx,{type:'expense',note:''}),true))||0)+1);
        dupMap.set('L:'+keyFor(Object.assign({},tx,{type:'income',note:''}),true),(dupMap.get('L:'+keyFor(Object.assign({},tx,{type:'income',note:''}),true))||0)+1);
        return;
      }
      dupMap.set(strict,(dupMap.get(strict)||0)+1); dupMap.set('L:'+loose,(dupMap.get('L:'+loose)||0)+1);
    });
    let closing = null, dated = [], encounteredDates = [];
    sourceRows.forEach(function (raw, src) {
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
        const fileCat = catFile;
        const lowerFileCat = fileCat.toLowerCase();
        const savedMap = (state.settings && state.settings.categoryMap) || {};
        const catMap = cfg.catMap || savedMap;
        if (catMap && Object.prototype.hasOwnProperty.call(catMap, lowerFileCat)) {
          const mapped = String(catMap[lowerFileCat] || '').trim();
          if (mapped) category = mapped;
        }
        if (!category && cfg.guessCategories) {
          if (FT.Statements && typeof FT.Statements.suggestCategory === 'function') category = FT.Statements.suggestCategory(note, entry.type, state);
          if (!category) category = suggestedCategory(note, entry.type, state);
        }
        if (!category) category = entry.type === 'income' ? 'Other Income' : 'Other';
        if (entry.type === 'expense' && FT.Statements && typeof FT.Statements.normalizeCategory === 'function') category = FT.Statements.normalizeCategory(category, state);
        const existingCategory = (state.budget || []).find(function (x) { return x.name.toLowerCase() === category.toLowerCase(); }); if (existingCategory) category = existingCategory.name;
        const tx = { id: 'import-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2), date: date, type: entry.type, amount: entry.amount, category: category, fileCat: fileCat, accountId: accountId, note: note, tags: [], source: '', refId: '', paymentId: '', recurId: '', receipt: '', splitId: '', src: src };
        if (FT.Links && cfg.linkRows !== false) {
          const suggested = FT.Links.suggest(state,tx);
          if (suggested) tx.suggest=suggested;
          const override = cfg.linkOverrides && Object.prototype.hasOwnProperty.call(cfg.linkOverrides,String(src)) ? cfg.linkOverrides[String(src)] : null;
          tx.link = override === '' ? null : (override ? FT.Links.resolve(state,tx,override) : (suggested&&suggested.sure?suggested:null));
        }
        const strict = keyFor(tx, false), loose = keyFor(tx, true), useLoose = !!cfg.looseMatch, key = useLoose ? 'L:' + loose : strict, allKey = useLoose ? 'L:' + loose : strict;
        statementMap.set(allKey, (statementMap.get(allKey) || 0) + 1);
        const transferDuplicate=(state.expenses||[]).some(function(existing){
          if(existing.type!=='transfer'||Math.abs((Number(existing.amount)||0)-Number(tx.amount||0))>1)return false;
          if(existing.date!==tx.date)return false;
          if(tx.type==='expense')return existing.accountId===tx.accountId;
          if(tx.type==='income')return existing.toId===tx.accountId;
          return false;
        });
        if(transferDuplicate){dups.push(tx);return;}
        if (tx.link && tx.link.exists) { existingLinked.push(tx); return; }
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
    return { rows: rows, dups: dups, invalid: invalid, appOnly: appOnly, existingLinked: existingLinked, closing: closing };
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
  function openMapWindow(options) {
    options = options || {};
    const host = document.getElementById('dialog-host');
    if (!host) throw Error('Category mapping window is unavailable.');
    const map = Object.assign({}, options.map || {});
    const cats = (options.cats || []).filter(Boolean);
    const state = FT.Storage.state;
    let expenseRules = FT.Statements.editableRules(state,'expense').map(function (r) { return Object.assign({},r,{keywords:r.keywords?r.keywords.slice():null}); });
    let incomeRules = FT.Statements.editableRules(state,'income').map(function (r) { return Object.assign({},r,{keywords:r.keywords?r.keywords.slice():null}); });
    let remember = !!options.remember;
    host.insertAdjacentHTML('beforeend','<dialog class="form-dialog map-window"><form class="form-body"><h2>Category mapping</h2>' +
      '<div class="map-tabs" role="tablist"><button type="button" class="button secondary" data-map-tab="file">Your file</button><button type="button" class="button secondary" data-map-tab="saved">Saved mappings</button><button type="button" class="button secondary" data-map-tab="rules">Rules</button></div>' +
      '<div data-map-pane="file"><div class="button-row"><button type="button" class="button secondary" id="map-suggest">Suggest</button><button type="button" class="button secondary" id="map-clear-file">Clear my mappings</button></div><div class="table-scroll"><table><thead><tr><th>File category</th><th>Import as</th></tr></thead><tbody id="map-file-rows"></tbody></table></div></div>' +
      '<div data-map-pane="saved" hidden><div class="button-row"><button type="button" class="button secondary" id="map-add-row">+ Add mapping</button></div><div class="table-scroll"><table><thead><tr><th>From</th><th>To</th><th></th></tr></thead><tbody id="map-saved-rows"></tbody></table></div></div>' +
      '<div data-map-pane="rules" hidden><label>Search rules<input type="search" id="map-rule-search"></label><div id="map-rules-expense"></div><div id="map-rules-income"></div><div class="button-row"><button type="button" class="button secondary" id="map-reset-expense">Reset expense rules</button><button type="button" class="button secondary" id="map-reset-income">Reset income rules</button></div><label>Try a description<input type="text" id="map-rule-test"></label><p id="map-rule-result"></p></div>' +
      '<label><input type="checkbox" id="map-remember" '+(remember?'checked':'')+'> Remember these mappings</label>' +
      '<p class="form-error" role="alert"></p><div class="form-actions"><button type="button" class="button secondary" id="map-cancel">Cancel</button><button type="submit" class="button primary" id="map-apply">Apply to this import / Save</button></div></form></dialog>');
    const dialogs = host.querySelectorAll('dialog.map-window'), dialog = dialogs[dialogs.length-1], form = dialog.querySelector('form');
    dialog.querySelector('#map-remember').checked = remember;

    function fileRows() {
      dialog.querySelector('#map-file-rows').innerHTML = cats.map(function (cat) {
        const key = cat.toLowerCase();
        return '<tr><td>'+FT.ui.esc(cat)+'</td><td><input type="text" data-map-file="'+FT.ui.esc(key)+'" value="'+FT.ui.esc(map[key]||'')+'"></td></tr>';
      }).join('');
    }
    function savedRows() {
      dialog.querySelector('#map-saved-rows').innerHTML = Object.keys(map).map(function (key) {
        return '<tr><td><input type="text" data-map-from="'+FT.ui.esc(key)+'" value="'+FT.ui.esc(key)+'"></td><td><input type="text" data-map-to="'+FT.ui.esc(key)+'" value="'+FT.ui.esc(map[key]||'')+'"></td><td><button type="button" class="button secondary" data-map-remove="'+FT.ui.esc(key)+'">Remove</button></td></tr>';
      }).join('');
    }
    function rulesRows() {
      function renderRules(type, list) {
        return '<h3>'+ (type==='expense'?'Expense rules':'Income rules') +'</h3>' +
          list.map(function (rule,index) {
            const fixed = rule.fixed ? ' <span>fixed</span>' : '';
            const tags = (rule.edited?' <span>edited</span>':'')+(rule.builtin?'':' <span>yours</span>');
            return '<div class="map-rule" data-rule-type="'+type+'" data-rule-index="'+index+'"><button type="button" data-rule-up="'+index+'">▲</button><button type="button" data-rule-down="'+index+'">▼</button>'+
              '<input type="text" data-rule-category="'+index+'" value="'+FT.ui.esc(rule.category||'')+'" '+(rule.fixed?'disabled':'')+fixed+tags+'>'+
              '<input type="text" data-rule-keywords="'+index+'" value="'+FT.ui.esc((rule.keywords||[]).join(', '))+'" placeholder="Comma-separated keywords">'+
              '<label><input type="checkbox" data-rule-on="'+index+'" '+(!rule.off?'checked':'')+'> On</label><button type="button" data-rule-delete="'+index+'">✕</button></div>';
          }).join('') +
          '<div class="map-rule map-new-rule"><input type="text" data-new-category="'+type+'" placeholder="New category"><input type="text" data-new-keywords="'+type+'" placeholder="gym*, cult fit"><button type="button" data-add-rule="'+type+'">Add</button></div>';
      }
      dialog.querySelector('#map-rules-expense').innerHTML=renderRules('expense',expenseRules);
      dialog.querySelector('#map-rules-income').innerHTML=renderRules('income',incomeRules);
    }
    function syncRulesFromDom(type) {
      const list = type==='expense'?expenseRules:incomeRules;
      dialog.querySelectorAll('[data-rule-type="'+type+'"] [data-rule-category]').forEach(function (input) {
        const index=+input.dataset.ruleCategory; if (!list[index]) return; if (!list[index].fixed) list[index].category=input.value.trim();
      });
      dialog.querySelectorAll('[data-rule-type="'+type+'"] [data-rule-keywords]').forEach(function (input) {
        const index=+input.dataset.ruleKeywords; if (!list[index]) return;
        const words=input.value.split(',').map(function(x){return x.trim();}).filter(Boolean); list[index].keywords=words.length?words:null; list[index].edited=true;
      });
      dialog.querySelectorAll('[data-rule-type="'+type+'"] [data-rule-on]').forEach(function (input) { const index=+input.dataset.ruleOn;if(list[index])list[index].off=!input.checked; });
    }
    function testResult() {
      syncRulesFromDom('expense');syncRulesFromDom('income');
      const text=dialog.querySelector('#map-rule-test').value;
      dialog.querySelector('#map-rule-result').textContent='Expense: '+(FT.Statements.testRules(expenseRules,'expense',text,FT.Storage.state)||'')+' · Income: '+(FT.Statements.testRules(incomeRules,'income',text,FT.Storage.state)||'');
    }
    dialog.querySelectorAll('[data-map-tab]').forEach(function(button){button.addEventListener('click',function(){
      dialog.querySelectorAll('[data-map-pane]').forEach(function(pane){pane.hidden=pane.dataset.mapPane!==button.dataset.mapTab;});
    });});
    fileRows(); savedRows(); rulesRows();
    dialog.querySelector('#map-suggest').addEventListener('click',function(){dialog.querySelectorAll('[data-map-file]').forEach(function(input){const cat=decodeURIComponent(input.dataset.mapFile);if(!input.value){input.value=FT.Statements.suggestMapping(cat,FT.Storage.state)||'';} });});
    dialog.querySelector('#map-clear-file').addEventListener('click',function(){dialog.querySelectorAll('[data-map-file]').forEach(function(input){input.value='';});});
    dialog.querySelector('#map-saved-rows').addEventListener('click',function(event){const button=event.target.closest('[data-map-remove]');if(!button)return;const key=button.dataset.mapRemove;delete map[key];savedRows();});
    dialog.querySelector('#map-add-row').addEventListener('click',function(){const key='new '+Object.keys(map).length;map[key]='';savedRows();});
    dialog.querySelector('#map-cancel').addEventListener('click',function(){dialog.close();});
    dialog.querySelector('#map-rule-test').addEventListener('input',testResult);
    dialog.querySelector('#map-rule-search').addEventListener('input',function(){const q=this.value.toLowerCase();dialog.querySelectorAll('.map-rule').forEach(function(row){row.hidden=!!q&&!row.textContent.toLowerCase().includes(q)&&!((row.querySelector('input')||{}).value||'').toLowerCase().includes(q);});});
    function addRule(type) {
      const list=type==='expense'?expenseRules:incomeRules,category=dialog.querySelector('[data-new-category="'+type+'"]').value.trim(),keywords=dialog.querySelector('[data-new-keywords="'+type+'"]').value.split(',').map(function(x){return x.trim();}).filter(Boolean);
      if(category&&keywords.length)list.unshift({category:category,builtin:'',keywords:keywords,orig:'',edited:true,off:false,fixed:false});
      rulesRows();
    }
    dialog.querySelector('#map-rules-expense').addEventListener('click',function(event){const button=event.target.closest('[data-add-rule]');if(button)addRule('expense');});
    dialog.querySelector('#map-rules-income').addEventListener('click',function(event){const button=event.target.closest('[data-add-rule]');if(button)addRule('income');});
    dialog.querySelector('#map-rules-expense').addEventListener('click',function(event){
      const up=event.target.closest('[data-rule-up]'),down=event.target.closest('[data-rule-down]'),del=event.target.closest('[data-rule-delete]');
      if(!up&&!down&&!del)return;const button=up||down||del,index=+(button.dataset.ruleUp||button.dataset.ruleDown||button.dataset.ruleDelete);
      syncRulesFromDom('expense');
      if(del){expenseRules.splice(index,1);}else if(up&&index>0){const x=expenseRules.splice(index,1)[0];expenseRules.splice(index-1,0,x);}else if(down&&index<expenseRules.length-1){const x=expenseRules.splice(index,1)[0];expenseRules.splice(index+1,0,x);}
      rulesRows();
    });
    dialog.querySelector('#map-rules-income').addEventListener('click',function(event){
      const up=event.target.closest('[data-rule-up]'),down=event.target.closest('[data-rule-down]'),del=event.target.closest('[data-rule-delete]');
      if(!up&&!down&&!del)return;const button=up||down||del,index=+(button.dataset.ruleUp||button.dataset.ruleDown||button.dataset.ruleDelete);
      syncRulesFromDom('income');
      if(del){incomeRules.splice(index,1);}else if(up&&index>0){const x=incomeRules.splice(index,1)[0];incomeRules.splice(index-1,0,x);}else if(down&&index<incomeRules.length-1){const x=incomeRules.splice(index,1)[0];incomeRules.splice(index+1,0,x);}
      rulesRows();
    });
    dialog.querySelector('#map-reset-expense').addEventListener('click',function(){expenseRules=FT.Statements.editableRules({budget:state.budget,settings:{}},'expense').map(function(r){return Object.assign({},r,{keywords:null});});rulesRows();});
    dialog.querySelector('#map-reset-income').addEventListener('click',function(){incomeRules=FT.Statements.editableRules({budget:state.budget,settings:{}},'income').map(function(r){return Object.assign({},r,{keywords:null});});rulesRows();});
    dialog.querySelector('.map-tabs').addEventListener('change',function(){});
    form.addEventListener('submit',function(event){
      event.preventDefault();
      dialog.querySelectorAll('[data-map-file]').forEach(function(input){const key=input.dataset.mapFile, value=input.value.trim();if(value)map[key]=value;else delete map[key];});
      dialog.querySelectorAll('[data-map-from]').forEach(function(input){const old=input.dataset.mapFrom,to=dialog.querySelector('[data-map-to="'+old+'"]').value.trim();delete map[old];if(input.value.trim()&&to)map[input.value.trim().toLowerCase()]=to;});
      syncRulesFromDom('expense');syncRulesFromDom('income');
      remember=dialog.querySelector('#map-remember').checked;
      const expenseEdits=FT.Statements.buildRuleEdits(expenseRules,'expense'),incomeEdits=FT.Statements.buildRuleEdits(incomeRules,'income');
      const ruleEdits={};
      if(expenseEdits)ruleEdits.expense=expenseEdits.expense;if(incomeEdits)ruleEdits.income=incomeEdits.income;
      if(typeof options.onApply==='function')options.onApply(map,remember,ruleEdits);
      dialog.close();
    });
    if (typeof dialog.showModal==='function') dialog.showModal(); else dialog.setAttribute('open','');
    return dialog;
  }
  function showDialog(dialog) { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
  function closeDialog(dialog) { if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open'); }
  function openMapper(matrix, options) {
    options = options || {}; const table = options.table || findTable(matrix), headers = table.headers, rows = table.rows, guessed = guess(table.matrix || matrix), host = document.getElementById('dialog-host'); if (!host) throw Error('Import dialog is unavailable.');
    const accounts = FT.Accounts && FT.Accounts.options ? FT.Accounts.options(FT.Storage.state, { none: 'No account', cards: true }) : [], names = ['dateCol','descriptionCol','debitCol','creditCol','amountCol','typeCol','categoryCol','balanceCol'];
    let currentMap = Object.assign({}, (FT.Storage.state.settings && FT.Storage.state.settings.categoryMap) || {});
    const labels = { dateCol:'Transaction date',descriptionCol:'Description / note',debitCol:'Debit / withdrawal',creditCol:'Credit / deposit',amountCol:'Amount',typeCol:'Type',categoryCol:'Category',balanceCol:'Balance' };
    const fields = names.map(function (key) { return '<label>' + labels[key] + '<select data-map="' + key + '">' + columnOptions(headers, guessed[key], rows) + '</select></label>'; }).join('');
    host.innerHTML = '<dialog class="form-dialog importer-dialog"><form class="form-body"><h2>Import bank statement</h2><p>' + (guessed.preset ? 'Detected ' + FT.ui.esc(guessed.preset) + ' statement. ' : '') + (table.skipped ? table.skipped + ' preamble line(s) skipped. ' : '') + 'Review every column before importing.</p><label><input type="checkbox" id="import-first-row" checked> First row has column names</label><div class="importer-mapping">' + fields + '</div><label>Date format <select id="import-date-format"><option value="DMY">Day / month / year</option><option value="MDY">Month / day / year</option></select></label><label>Transaction type <select id="import-mode"><option value="expense">Expense for all rows</option><option value="income">Income for all rows</option><option value="sign">Use amount sign</option><option value="column">Use type column</option><option value="split">Separate debit and credit columns</option><option value="suffix">Dr / Cr suffix</option></select></label><label>Account <select id="import-account"><option value="">No account</option>' + accounts.map(function (a) { return '<option value="' + FT.ui.esc(a.value) + '">' + FT.ui.esc(a.label) + '</option>'; }).join('') + '</select></label><div class="importer-checks"><label><input type="checkbox" id="import-skip" checked> Skip existing rows</label><label><input type="checkbox" id="import-loose"> Match by date, type and amount only</label><label><input type="checkbox" id="import-guess" checked> Guess categories</label><label><input type="checkbox" id="import-create-cats"> Add unknown expense categories to budget (₹0)</label><label><input type="checkbox" id="import-adjust"> Also change the account balance</label></div><label><input type="checkbox" id="import-link-rows" checked> Link to loans, cards, transfers, SIPs and insurance</label><label><input type="checkbox" id="import-apply-links" checked> Apply linked changes</label><div id="import-link-panel"></div><div id="import-category-map"><span id="import-map-summary"></span> <button type="button" class="button secondary" id="import-map-button">Category mapping…</button></div><div id="import-summary" aria-live="polite"></div><div id="import-compared"></div><h3>Preview</h3><div class="table-scroll" id="import-preview"></div><p class="form-error" id="import-error" role="alert"></p><div class="form-actions"><button type="button" class="button secondary" data-cancel>Cancel</button><button type="submit" class="button primary">Import</button></div></form></dialog>';
    const dialog = host.querySelector('dialog'), form = dialog.querySelector('form');
    names.forEach(function (key) { const select = dialog.querySelector('[data-map="' + key + '"]'); select.value = String(guessed[key] == null ? -1 : guessed[key]); });
    dialog.querySelector('#import-mode').value = guessed.mode; dialog.querySelector('[data-cancel]').onclick = function () { closeDialog(dialog); };
    function currentCfg() { const firstRow = dialog.querySelector('#import-first-row').checked, cfg = { headers: headers, rows: firstRow ? rows : [headers].concat(rows), dataIncludesHeader: !firstRow, dateFormat: dialog.querySelector('#import-date-format').value, mode: dialog.querySelector('#import-mode').value, accountId: dialog.querySelector('#import-account').value, skipDuplicates: dialog.querySelector('#import-skip').checked, looseMatch: dialog.querySelector('#import-loose').checked, guessCategories: dialog.querySelector('#import-guess').checked, purposeCol: guessed.purposeCol, catMap: currentMap, linkRows: dialog.querySelector('#import-link-rows').checked, applyLinks: dialog.querySelector('#import-apply-links').checked, linkOverrides: {} }; names.forEach(function (key) { cfg[key] = +dialog.querySelector('[data-map="' + key + '"]').value; }); dialog.querySelectorAll('[data-link-src]').forEach(function(select){cfg.linkOverrides[select.dataset.linkSrc]=select.value;}); return cfg; }
    function update() {
      const result = buildRows(currentCfg(), rows, FT.Storage.state), summary = dialog.querySelector('#import-summary'), preview = dialog.querySelector('#import-preview'), compared = dialog.querySelector('#import-compared');
      summary.textContent = result.rows.length + ' rows ready · ' + result.dups.length + ' duplicates skipped · ' + result.invalid.length + ' unreadable rows';
      const categoryCol = +dialog.querySelector('[data-map="categoryCol"]').value;
      const cats = categoryCol >= 0 ? Array.from(new Set(rows.map(function(row){return String(row[categoryCol]||'').trim();}).filter(Boolean))) : [];
      const mappedCount = cats.filter(function(cat){return !!currentMap[cat.toLowerCase()] ;}).length;
      const newCount = cats.filter(function(cat){
        const to = currentMap[cat.toLowerCase()] || (FT.Statements.suggestMapping?FT.Statements.suggestMapping(cat,FT.Storage.state):'');
        return !to || (!(FT.Storage.state.budget||[]).some(function(line){return String(line.name||'').toLowerCase()===String(to).toLowerCase();}) && ['EMI','SIP','Card Payment','Transfer','Balance Adjustment','Other'].indexOf(to)<0);
      }).length;
      dialog.querySelector('#import-map-summary').textContent = cats.length+' categories · '+mappedCount+' mapped · '+newCount+' would be new';
      preview.innerHTML = '<table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Amount</th><th>Description</th></tr></thead><tbody>' + result.rows.slice(0, 6).map(function (x) { return '<tr><td>' + FT.ui.esc(x.date) + '</td><td>' + FT.ui.esc(x.type) + '</td><td>' + FT.ui.esc(x.category) + '</td><td>' + FT.ui.fmt(x.amount) + '</td><td>' + FT.ui.esc(x.note) + '</td></tr>'; }).join('') + '</tbody></table>';
      if (FT.Links) {
        const linkPanel=dialog.querySelector('#import-link-panel');
        linkPanel.innerHTML='<p>Rows skipped because a payment already exists: <strong>'+result.existingLinked.length+'</strong></p>'+
          '<div class="table-scroll"><table><thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Link</th></tr></thead><tbody>'+result.rows.slice(0,40).map(function(tx){
            const row={date:tx.date,type:tx.type,amount:tx.amount,note:tx.note,accountId:tx.accountId||currentCfg().accountId};
            const options=FT.Links.options(FT.Storage.state,row);
            const current=tx.link?tx.link.key:'';
            return '<tr><td>'+FT.ui.esc(tx.date)+'</td><td>'+FT.ui.esc(tx.note)+'</td><td>'+FT.ui.fmt(tx.amount)+'</td><td><select data-link-src="'+tx.src+'" aria-label="Link row"><option value="">— none —</option>'+options.map(function(option){
              const suggested=tx.suggest&&tx.suggest.key===option.value?'Possible: '+option.label:option.label;
              return '<option value="'+FT.ui.esc(option.value)+'" '+(current===option.value?'selected':'')+'>'+FT.ui.esc(suggested)+'</option>';
            }).join('')+'</select></td></tr>';
          }).join('')+'</tbody></table></div>';
      }
      if (!currentCfg().accountId) { compared.textContent = ''; return; }
      const account = FT.Accounts && FT.Accounts.findTarget ? FT.Accounts.findTarget(FT.Storage.state, currentCfg().accountId) : null, card = account && account.kind === 'card', gapAmount = result.rows.reduce(function (s, x) { return s + (x.type === 'income' ? x.amount : -x.amount) * (card ? -1 : 1); }, 0), currentBalance = account ? Number(card ? account.obj.outstanding : account.obj.balance) || 0 : 0;
      compared.innerHTML = '<h3>Compared with ' + FT.ui.esc(account ? account.name : 'selected account') + '</h3><p>' + result.rows.length + ' statement row(s) not yet recorded; ' + result.appOnly.length + ' recorded transaction(s) not on the statement (' + FT.ui.fmt(result.appOnly.reduce(function (s, x) { return s + (x.type === 'income' ? x.amount : -x.amount); }, 0)) + ').</p>' + (result.appOnly.length ? '<ul>' + result.appOnly.slice(0, 3).map(function (x) { return '<li>' + FT.ui.esc(x.date + ' · ' + x.type + ' · ' + (x.note || x.category)) + ' · ' + FT.ui.fmt(x.amount) + '</li>'; }).join('') + '</ul>' : '') + (result.closing ? '<p>Statement closing balance: ' + FT.ui.fmt(result.closing.balance) + ' (' + FT.ui.esc(result.closing.date) + '). Current recorded balance: ' + FT.ui.fmt(currentBalance) + '. Expected after importing new rows: ' + FT.ui.fmt(currentBalance + gapAmount) + '. Remaining gap: ' + FT.ui.fmt(result.closing.balance - (currentBalance + gapAmount)) + '.</p>' : '') + (FT.Statements ? '<label><input type="checkbox" id="import-reconcile"> Open reconcile dialog after import</label>' : '');
    }
    dialog.querySelector('#import-map-button').addEventListener('click',function(){
      const categoryCol=+dialog.querySelector('[data-map="categoryCol"]').value;
      const cats=categoryCol>=0?Array.from(new Set(rows.map(function(row){return String(row[categoryCol]||'').trim();}).filter(Boolean))):[];
      openMapWindow({cats:cats,map:currentMap,remember:!!(FT.Storage.state.settings&&FT.Storage.state.settings.categoryMap),onApply:function(map,remember,ruleEdits){
        currentMap=map;
        FT.Storage.commit(function(state){
          if(remember)state.settings.categoryMap=Object.assign({},map);else delete state.settings.categoryMap;
          if(ruleEdits&&Object.keys(ruleEdits).length)state.settings.ruleEdits=Object.assign({},ruleEdits);else delete state.settings.ruleEdits;
        },{noUndo:true});
        update();
      }});
    });
    dialog.addEventListener('input', update); dialog.addEventListener('change', update); update();
    form.onsubmit = function (event) { event.preventDefault(); const cfg = currentCfg(), result = buildRows(cfg, rows, FT.Storage.state); let linkedCount=0; try { FT.Storage.commit(function (state) {
      const categorySet = new Set((state.budget || []).map(function (x) { return x.name.toLowerCase(); }));
      result.rows.forEach(function (tx) {
        if (!cfg.linkRows || !tx.link || tx.link.exists) return;
        const age=Math.abs(Date.now()-Date.parse(tx.date+'T00:00:00'))/86400000;
        const applyLinks=cfg.applyLinks && (age<=60 || Object.prototype.hasOwnProperty.call(cfg.linkOverrides||{},String(tx.src)));
        const link=FT.Links.resolve(state,{date:tx.date,type:tx.type,amount:tx.amount,note:tx.note,accountId:tx.accountId||cfg.accountId},tx.link.key);
        if(link){
          const handled=FT.Links.apply(state,{date:tx.date,type:tx.type,amount:tx.amount,note:tx.note,accountId:tx.accountId||cfg.accountId},link,{accountId:tx.accountId||cfg.accountId,adjust:cfg.accountId&&dialog.querySelector('#import-adjust').checked,applyLinks:applyLinks});
          if(handled){linkedCount++;tx.linkHandled=true;}
        }
      });
      if (dialog.querySelector('#import-create-cats').checked) result.rows.forEach(function (tx) {
        if (tx.linkHandled) return;
        if (tx.type === 'expense') {
          if (FT.Statements && typeof FT.Statements.normalizeCategory === 'function') tx.category = FT.Statements.normalizeCategory(tx.category, state);
          if (FT.Statements && typeof FT.Statements.isSystemCategory === 'function' && FT.Statements.isSystemCategory(tx.category)) return;
        }
        if (tx.type === 'expense' && !categorySet.has(tx.category.toLowerCase())) { state.budget.push({ id: FT.Storage.uid('budget'), name: tx.category, type: 'expense', amount: 0, icon: '📄', rollover: false }); categorySet.add(tx.category.toLowerCase()); }
      });
      result.rows.forEach(function (tx) { if (!tx.linkHandled) state.expenses.push(tx); });
      if (cfg.accountId && dialog.querySelector('#import-adjust').checked && FT.Accounts && FT.Accounts.adjust) result.rows.forEach(function (tx) { if (!tx.linkHandled) FT.Accounts.adjust(state, cfg.accountId, tx.type === 'income' ? tx.amount : -tx.amount); });
      state.settings.lastStatementImport = new Date().toISOString().slice(0, 10);
    }); closeDialog(dialog); if (FT.ui.toast) FT.ui.toast('Imported ' + result.rows.length + ' transaction(s)' + (linkedCount ? ' (' + linkedCount + ' linked)' : '') + '.', 'ok'); if (dialog.querySelector('#import-reconcile') && dialog.querySelector('#import-reconcile').checked && FT.Statements && FT.Statements.reconcile) FT.Statements.reconcile(cfg.accountId, result.closing); } catch (error) { dialog.querySelector('#import-error').textContent = error.message || String(error); } };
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
  FT.Importer = { start: start, startPrices: startPrices, parseCSV: parseCSV, parseXLSX: parseXLSX, parseDate: parseDate, parseAmount: parseAmount, normSymbol: normSymbol, findTable: findTable, guess: guess, buildRows: buildRows, detectPreset: detectPreset, openMapper: openMapper, openMapWindow: openMapWindow, suggestMapping: function (name, state) { return FT.Statements && typeof FT.Statements.suggestMapping === 'function' ? FT.Statements.suggestMapping(name, state || FT.Storage.state) : ''; } };
}());
