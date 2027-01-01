/*
 * app.js — bootstrap, routing, shared UI helpers (formatting, modal forms,
 * toasts), dark mode, dashboard and data-management views.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  /* ------------------------------------------------------------------ */
  /* Shared UI helpers                                                   */
  /* ------------------------------------------------------------------ */

  const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function toast(msg, type = 'ok') {
    const host = document.getElementById('toasts');
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  /**
   * Open a modal form.
   * cfg: { title, fields:[{name,label,type,value,required,min,max,step,options,hint}], onSubmit(values) }
   * onSubmit may throw Error(message) to show an inline error and keep the dialog open.
   */
  function openForm(cfg) {
    const dlg = document.getElementById('modal');
    dlg.style.width = ''; // the CSV importer widens the dialog; reset it
    const fieldHtml = cfg.fields.map((f) => {
      const id = 'f-' + f.name;
      const val = f.value === undefined || f.value === null ? '' : f.value;
      let input;
      if (f.type === 'select') {
        input = `<select id="${id}" name="${f.name}">${f.options.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(val) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
      } else {
        input = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${esc(val)}"
          ${f.required ? 'required' : ''} ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''}
          ${f.step !== undefined ? `step="${f.step}"` : ''} autocomplete="off">`;
      }
      return `<label class="field"><span>${esc(f.label)}${f.required ? ' *' : ''}</span>${input}${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</label>`;
    }).join('');

    dlg.innerHTML = `<form method="dialog" novalidate>
      <h3>${esc(cfg.title)}</h3>${fieldHtml}
      <div class="form-error" role="alert"></div>
      <div class="form-actions"><button type="button" class="btn" data-cancel>Cancel</button>
      <button type="submit" class="btn primary">${esc(cfg.submitLabel || 'Save')}</button></div></form>`;

    const form = dlg.querySelector('form');
    const errBox = dlg.querySelector('.form-error');
    dlg.querySelector('[data-cancel]').onclick = () => dlg.close();
    form.onsubmit = (e) => {
      e.preventDefault();
      errBox.textContent = '';
      const values = {};
      try {
        for (const f of cfg.fields) {
          const el = form.elements[f.name];
          let v = el.value.trim();
          if (f.required && v === '') throw new Error(`${f.label} is required.`);
          if (f.type === 'number') {
            v = v === '' ? 0 : Number(v);
            if (!Number.isFinite(v)) throw new Error(`${f.label} must be a valid number.`);
            if (f.min !== undefined && v < f.min) throw new Error(`${f.label} must be at least ${f.min}.`);
            if (f.max !== undefined && v > f.max) throw new Error(`${f.label} must be at most ${f.max}.`);
          }
          values[f.name] = v;
        }
        cfg.onSubmit(values);
        dlg.close();
      } catch (err) {
        errBox.textContent = err.message;
      }
    };
    dlg.showModal();
    const first = form.querySelector('input,select');
    if (first) first.focus();
  }

  FT.ui = {
    fmt: (n) => inr.format(Number.isFinite(n) ? n : 0),
    pct: (n, d = 1) => (Number.isFinite(n) ? n.toFixed(d) + '%' : '—'),
    esc, toast, openForm
  };

  /* ------------------------------------------------------------------ */
  /* Dashboard                                                           */
  /* ------------------------------------------------------------------ */

  function renderDashboard(root) {
    const { fmt, pct, esc } = FT.ui;
    const st = FT.Storage.state;
    const t = FT.Loans.totals(st.loans);
    const nw = FT.NetWorth.compute(st);
    const b = FT.Budget.summary(st);
    const sim = FT.Loans.simulate(st.loans);

    // This month's spending vs budget, alerts, recent transactions
    const now = new Date();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const ms = FT.Expenses.summary(st, monthKey);
    const alerts = FT.Budget.alerts(st);
    const health = FT.Advisor.score(st);
    const coming = FT.Bills.upcoming(st, 14).filter((i) => i.kind !== 'auto').slice(0, 5);
    const recent = st.expenses.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
    const accName = (id) => FT.Accounts.targetName(st, id);

    const card = (label, value, cls = '', sub = '') =>
      `<div class="card"><div class="label">${label}</div><div class="value ${cls}">${value}</div>${sub ? `<div class="muted small">${sub}</div>` : ''}</div>`;

    const alertsHtml = alerts.length ? `<div class="panel alerts" style="margin-bottom:1rem">
        <h3>⚠ Alerts (${alerts.length})</h3>
        ${alerts.map((a) => `<div class="alert-row ${a.level}"><span>${esc(a.text)}</span>
          <button class="btn sm" data-view-link="${a.view}">View</button></div>`).join('')}</div>` : '';

    const recentRows = recent.map((x) => {
      const tr = x.type === 'transfer';
      return `<tr><td>${esc(x.date)}</td>
        <td>${tr ? '⇄ Transfer' : `${esc(FT.Expenses.iconFor(st, x.category))} ${esc(x.category)}`}<div class="muted small">${esc(x.note)}</div></td>
        <td class="muted small">${esc(accName(x.accountId))}${tr ? ' → ' + esc(accName(x.toId)) : ''}</td>
        <td class="num ${tr ? 'muted' : x.type === 'income' ? 'pos' : 'neg'}">${tr ? '' : x.type === 'income' ? '+' : '−'}${fmt(x.amount)}</td></tr>`;
    }).join('');

    const goalsHtml = st.goals.length ? `<div class="panel" style="margin-bottom:1rem">
        <div class="view-head"><h3>Savings Goals</h3><button class="btn sm" data-view-link="goals">View all</button></div>
        ${st.goals.slice(0, 4).map((g) => { const p = FT.Goals.progress(g);
          return `<div style="margin-bottom:.7rem"><div class="between"><span>${esc(g.icon)} ${esc(g.name)}</span><span class="muted small">${fmt(g.saved)} of ${fmt(g.target)} · ${pct(p.pct, 0)}</span></div>
          <div class="bar mini"><span style="width:${p.pct.toFixed(1)}%"></span></div></div>`; }).join('')}</div>` : '';

    root.innerHTML = `
      <div class="view-head"><h2>Dashboard</h2></div>
      ${alertsHtml}
      <div class="cards">
        ${card('Spent This Month', fmt(ms.spent), ms.spent > ms.budget && ms.budget > 0 ? 'neg' : '',
          `of ${fmt(ms.budget)} budget · ${pct(ms.usedPct, 0)}<div class="bar mini"><span style="width:${Math.min(100, ms.usedPct).toFixed(1)}%;${ms.usedPct > 100 ? 'background:var(--neg)' : ''}"></span></div>`)}
        ${card('Financial Health', health.overall === null ? '—' : health.overall + ' / 100', health.overall === null ? '' : health.overall >= 80 ? 'pos' : health.overall >= 60 ? '' : 'neg', `${esc(health.label)} · <a href="#advisor">see advice</a>`)}
        ${card('Monthly Salary', fmt(st.salary))}
        ${card('Total Balance', fmt(FT.Accounts.total(st)), '', `${st.accounts.length} bank account${st.accounts.length === 1 ? '' : 's'}`)}
        ${card('Total Debt',fmt(t.debt), 'neg', `EMIs ${fmt(t.emi)}/mo`)}
        ${card('Net Worth', fmt(nw.netWorth), nw.netWorth >= 0 ? 'pos' : 'neg')}
        ${card('Total Assets', fmt(nw.totalAssets), 'pos')}
        ${card('Total Liabilities', fmt(nw.totalLiabilities), 'neg')}
        ${card('Monthly Surplus', fmt(b.surplus), b.surplus >= 0 ? 'pos' : 'neg')}
        ${card('Monthly SIP Investment', fmt(b.sip))}
        ${card('Debt Free %', pct(t.debtFreePct), '', `<div class="bar mini"><span style="width:${t.debtFreePct.toFixed(1)}%"></span></div>`)}
      </div>
      <div class="panel" style="margin-bottom:1rem">
        <div class="view-head"><h3>Recent Transactions</h3><button class="btn sm" data-view-link="expenses">View all</button></div>
        <div class="table-wrap"><table><tbody>${recentRows || '<tr><td class="empty">No transactions yet — add one in Income & Expenses.</td></tr>'}</tbody></table></div></div>
      ${coming.length ? `<div class="panel" style="margin-bottom:1rem"><div class="view-head"><h3>Coming up</h3><button class="btn sm" data-view-link="bills">All bills</button></div>
        <div class="table-wrap"><table><tbody>${coming.map((i) => `<tr><td style="width:5.5rem">${esc(i.date.slice(8))}/${esc(i.date.slice(5, 7))}<div class="muted small">${i.days < 0 ? `${-i.days}d overdue` : i.days === 0 ? 'today' : `in ${i.days}d`}</div></td>
          <td>${i.icon} ${esc(i.title)}</td><td class="num ${i.days < 0 ? 'neg' : ''}">${i.amount ? fmt(i.amount) : ''}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
      ${goalsHtml}
      <div class="grid-2">
        <div class="panel"><h3>Debt Breakdown</h3><div class="chart-box"><canvas id="c-debt" data-height="260"></canvas></div></div>
        <div class="panel"><h3>Asset Allocation</h3><div class="chart-box"><canvas id="c-assets" data-height="260"></canvas></div></div>
        <div class="panel"><h3>Monthly Cash Flow</h3><div class="chart-box"><canvas id="c-cash" data-height="260"></canvas></div></div>
        <div class="panel"><h3>Net Worth Growth</h3><div class="chart-box"><canvas id="c-nw" data-height="260"></canvas></div></div>
        <div class="panel"><h3>Loan Payoff Timeline</h3><div class="chart-box"><canvas id="c-gantt" data-height="200"></canvas></div></div>
      </div>`;

    const q = (id) => root.querySelector(id);
    FT.Charts.debtBreakdown(q('#c-debt'), st.loans);
    FT.Charts.assetAllocation(q('#c-assets'), nw.assets);
    FT.Charts.cashFlow(q('#c-cash'), b);
    FT.Charts.netWorthGrowth(q('#c-nw'), st.snapshots);
    FT.Charts.payoffTimeline(q('#c-gantt'), sim.loans);
    root.onclick = (e) => { const l = e.target.closest('[data-view-link]'); if (l) navigate(l.dataset.viewLink); };
    root.onchange = null;
  }

  /* ------------------------------------------------------------------ */
  /* Data management                                                     */
  /* ------------------------------------------------------------------ */

  /** Refresh everything that depends on the active profile. */
  function afterProfileChange() {
    if (FT.Recurring) FT.Recurring.syncSips(FT.Storage.state);
    FT.NetWorth.upsertSnapshot(FT.Storage.state);
    FT.Storage.saveData();
    FT.Budget.runHikes();
    FT.Recurring.run();
    render();
  }

  function renderProfileSelect() {
    const sel = document.getElementById('profile-select');
    if (!sel) return;
    const p = FT.Storage.profiles();
    sel.hidden = false;
    sel.innerHTML = p.list.map((x) => `<option value="${esc(x.id)}" ${x.id === p.active ? 'selected' : ''}>👤 ${esc(x.name)}</option>`).join('')
      + '<option value="__new">＋ New profile…</option>';
  }

  function newProfileForm() {
    openForm({
      title: 'New profile', submitLabel: 'Create',
      fields: [{ name: 'name', label: 'Profile name (e.g. Work, Business)', type: 'text', required: true }],
      onSubmit(v) {
        if (!v.name.trim()) throw new Error('Name is required.');
        FT.Storage.createProfile(v.name).then(() => { afterProfileChange(); toast('Profile created — it starts empty'); }).catch((e) => toast(e.message, 'error'));
      }
    });
  }

  /** Backup reminder banner (30+ days since the last backup). */
  function renderBanner() {
    const el = document.getElementById('banner');
    if (!el) return;
    const S = FT.Storage;
    const days = S.backupAgeDays();
    let snooze = 0;
    try { snooze = Number(localStorage.getItem('financeTracker.backupSnooze') || 0); } catch (e) { /* ignore */ }
    if (days >= 30 && Date.now() > snooze) {
      el.innerHTML = `<div class="banner"><span>💾 ${S.lastBackup() ? `It has been ${days} days since your last backup.` : `You have not backed up yet (in use for ${days} days).`}
        Your data is stored only in this browser — a backup protects you if it is cleared.</span>
        <span class="btn-row"><button class="btn sm primary" data-bn="backup">Back up now</button><button class="btn sm" data-bn="snooze">Remind me in 7 days</button></span></div>`;
    } else el.innerHTML = '';
  }

  /** Restore flow: read the file, ask for a password if it is encrypted, then choose replace or merge. */
  async function startRestore(file) {
    const S = FT.Storage;
    let text;
    try { text = await S.readFileText(file); } catch (err) { return toast(err.message, 'error'); }

    const chooseMode = (obj) => openForm({
      title: 'Restore backup', submitLabel: 'Restore',
      fields: [{ name: 'mode', label: 'How should it be restored?', type: 'select', value: 'merge', options: [
        { value: 'merge', label: 'Merge — add what is missing, keep what I already have' },
        { value: 'replace', label: 'Replace everything in this profile with the backup' }] }],
      onSubmit(v) {
        const added = S.applyBackup(obj, v.mode);
        if (!added) return toast('Backup restored — you can undo this with ↶ Undo');
        const parts = Object.entries(added).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`);
        toast(parts.length ? 'Merged: ' + parts.join(', ') : 'Nothing new to merge — you already have everything in that backup.');
      }
    });
    const askPassword = () => openForm({
      title: 'Encrypted backup', submitLabel: 'Unlock',
      fields: [{ name: 'pw', label: 'Backup password', type: 'password', required: true }],
      onSubmit(v) { S.parseBackupText(text, v.pw).then(chooseMode).catch((err) => toast(err.message, 'error')); }
    });
    try { chooseMode(await S.parseBackupText(text)); }
    catch (err) { if (err.code === 'ENCRYPTED') askPassword(); else toast(err.message, 'error'); }
  }

  function renderData(root) {
    const S = FT.Storage, L = FT.Lock;
    const engine = FT.Charts.engine;
    const swState = location.protocol === 'file:'
      ? 'Not available when opened from a file. Serve the folder over http://localhost (or host it) to enable offline mode and installation.'
      : !('serviceWorker' in navigator) ? 'Not supported by this browser.'
      : navigator.serviceWorker.controller ? '✅ Active — the app works offline.' : 'Registering… reload the page once to finish.';
    const prof = S.profiles();
    const lastB = S.lastBackup();
    const locked = L.isEnabled();
    const catMap = (S.state.settings || {}).categoryMap || {};
    const catMapKeys = Object.keys(catMap).sort();
    const tidy = FT.Statements ? FT.Statements.tidyPlan(S.state) : { entries: [], budget: [], names: [] };
    const stmtRemRaw =(S.state.settings || {}).statementReminder || {};
    const stmtRem = { enabled: !!stmtRemRaw.enabled, day: Math.min(28, Math.max(1, Math.round(Number(stmtRemRaw.day)) || 1)) };

    root.innerHTML = `
      <div class="view-head"><h2>Data & Settings</h2></div>
      <div class="panel"><h3>Profiles</h3>
        <div class="table-wrap"><table><tbody>
          ${prof.list.map((x) => `<tr><td>👤 <strong>${esc(x.name)}</strong> ${x.id === prof.active ? '<span class="tag saving">active</span>' : ''}</td>
            <td class="actions">${x.id === prof.active ? '' : `<button class="btn sm" data-action="switch-profile" data-id="${esc(x.id)}">Switch</button>`}
            <button class="btn sm" data-action="rename-profile" data-id="${esc(x.id)}">Rename</button>
            ${prof.list.length > 1 ? `<button class="btn sm danger" data-action="delete-profile" data-id="${esc(x.id)}">Delete</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>
        <button class="btn" data-action="new-profile" style="margin-top:.6rem">+ New profile</button>
        <p class="muted small">Each profile has completely separate accounts, loans, expenses and settings (for example personal and work). You can also switch from the drop-down at the top.</p></div>

      <div class="panel"><h3>Backup</h3>
        <p>${lastB ? `Last backup: <strong>${esc(lastB.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }))}</strong> (${S.backupAgeDays()} day${S.backupAgeDays() === 1 ? '' : 's'} ago).` : 'You have not made a backup yet.'}
          A backup covers the <strong>active profile</strong> only. You get a reminder after 30 days.
          An <strong>encrypted backup</strong> (AES-256, protected by a password you choose) is safe to keep in cloud storage; ${S.hasCrypto() ? 'if you lose the password it cannot be opened.' : '<span class="neg">it needs this page to be served over https:// or http://localhost.</span>'}
          When restoring you can <strong>replace</strong> everything or <strong>merge</strong> a backup into what you have; a restore can be undone with ↶ Undo.</p>
        <div class="btn-row">
          <button class="btn primary" data-action="backup">⬇ Backup (JSON)</button>
          <button class="btn" data-action="backup-enc" ${S.hasCrypto() ? '' : 'disabled title="Needs https:// or http://localhost"'}>🔐 Encrypted backup</button>
          <button class="btn" data-action="restore">⬆ Restore…</button>
          <input type="file" id="restore-file" accept="application/json,.json" hidden>
        </div></div>

      ${tidy.names.length ? `<div class="panel"><h3>Tidy categories</h3>
        <p>Found ${tidy.entries.length} transaction${tidy.entries.length === 1 ? '' : 's'}${tidy.budget.length ? ` and ${tidy.budget.length} empty budget line${tidy.budget.length === 1 ? '' : 's'}` : ''} filed under loan / investment names (${tidy.names.slice(0, 6).map((n) => `“${esc(n)}”`).join(', ')}${tidy.names.length > 6 ? '…' : ''}).
          Loan payments and SIPs are tracked by their own features, so they belong under the <strong>EMI</strong> and <strong>SIP</strong> categories, not in the budget.</p>
        <button class="btn" data-action="tidy-cats">Move them to EMI / SIP and remove the empty budget lines</button>
        <p class="muted small">Budget lines that have an amount are kept. You can undo this with ↶ Undo.</p></div>` : ''}
      <div class="panel"><h3>Statement reminder</h3>
        <label class="check"><input type="checkbox" id="stmt-rem" ${stmtRem.enabled ? 'checked' : ''}> Remind me every month to import my bank statement</label>
        <label class="field" style="max-width:260px"><span>Remind me on day of the month</span>
          <select id="stmt-day" ${stmtRem.enabled ? '' : 'disabled'}>${Array.from({ length: 28 }, (_, i) => i + 1).map((d) => `<option value="${d}" ${d === stmtRem.day ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
        <p class="muted small">Nothing syncs with your bank automatically, so this adds a monthly item to Bills &amp; Due Dates (and the dashboard) until you import a statement. ${(S.state.settings || {}).lastStatementImport ? `Last statement imported: <strong>${esc(S.state.settings.lastStatementImport)}</strong>.` : ''}</p></div>

      <div class="panel"><div class="view-head"><h3>Category mapping (statement import)</h3>
          <div class="btn-row"><button class="btn sm primary" data-action="map-open" title="Edit your mappings and read the built-in rules">Open mapping window…</button>
            ${catMapKeys.length ? '<button class="btn sm danger" data-action="map-clear">Clear all</button>' : ''}</div></div>
        <p class="muted small">When you import a statement, a category in your file (for example “Hospital | Report”) can become one of your own categories (for example “Health”). Mappings you save while importing, or add in the mapping window, are applied automatically next time and win over the automatic rules. The window also lists the built-in rules. Loan and SIP names are converted to EMI and SIP on their own.</p>
        ${catMapKeys.length ? `<div class="table-wrap"><table><thead><tr><th>Category in file</th><th>Becomes</th><th></th></tr></thead><tbody>
          ${catMapKeys.map((k) => `<tr><td>${esc(k)}</td><td>${esc(catMap[k])}</td><td class="actions"><button class="btn sm danger" data-action="map-del" data-key="${esc(k)}">Remove</button></td></tr>`).join('')}</tbody></table></div>`
          : '<p class="muted">No saved mappings yet.</p>'}</div>

      <div class="panel" id="auto-backup-panel"><h3>Automatic backup</h3><p class="muted">Checking…</p></div>
      <div class="panel" id="sheets-panel"></div>
      <div class="panel"><h3>Passcode lock</h3>
        ${locked ? `<p>🔒 A passcode is set. The app locks when opened and after
            <select id="lock-idle" style="width:auto;display:inline-block">${[[0, 'never'], [1, '1 minute'], [5, '5 minutes'], [10, '10 minutes'], [30, '30 minutes']]
              .map(([m, l]) => `<option value="${m}" ${L.idleMinutes() === m ? 'selected' : ''}>${l}</option>`).join('')}</select> without activity.</p>
          <div class="btn-row"><button class="btn" data-action="lock-now">🔒 Lock now</button>
            <button class="btn" data-action="change-pass">Change passcode</button><button class="btn danger" data-action="remove-pass">Remove passcode</button></div>`
        : `<p>Ask for a passcode when the app opens.</p><button class="btn primary" data-action="set-pass">Set a passcode</button>`}
        <p class="muted small">This is a privacy screen, <strong>not encryption</strong>: your data stays readable to anyone who can open this browser's developer tools, and backup files are plain JSON.
          A forgotten passcode cannot be recovered — the only way back in is erasing all data.</p></div>

      <div class="panel"><h3>Storage</h3>
        <p>Your data is saved in this browser using <strong>${esc(S.backend)}</strong>${S.backend === 'IndexedDB'
          ? (S.persistent === true ? ' (protected from automatic cleanup).' : S.persistent === false ? ' (the browser may clear it under storage pressure — keep backups).' : '.') : '.'}
          Nothing is sent anywhere.</p></div>
      <div class="panel"><h3>Charts</h3>
        <label class="field" style="max-width:320px"><span>Chart engine</span>
          <select id="chart-engine">
            <option value="canvas" ${engine === 'canvas' ? 'selected' : ''}>Built-in canvas (default)</option>
            <option value="chartjs" ${engine === 'chartjs' ? 'selected' : ''} ${window.Chart ? '' : 'disabled'}>Chart.js ${window.Chart ? '(' + esc(window.Chart.version || '4.x') + ')' : '(library file missing)'}</option>
          </select></label></div>
      <div class="panel"><h3>Offline mode</h3><p>${swState}</p></div>
      <div class="panel"><h3>Reset (active profile)</h3>
        <div class="btn-row">
          <button class="btn" data-action="sample">Load sample data</button>
          <button class="btn danger" data-action="clear">Erase this profile's data</button>
        </div></div>`;
    
    if (FT.Sheets) FT.Sheets.paint(root.querySelector('#sheets-panel'));

    // Automatic backup panel (status is asynchronous)
    const paintAutoBackup = () => {
      const AB = FT.AutoBackup, box = root.querySelector('#auto-backup-panel');
      if (!AB || !box) return;
      AB.status().then((s) => {
        if (!root.contains(box)) return; // view changed meanwhile
        const when = s.last ? s.last.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never';
        let body;
        if (!s.supported) {
          body = `<p class="muted">Your browser cannot save to a folder automatically (works in Chrome and Edge, on https:// or http://localhost). Manual backups above still work.</p>`;
        } else if (!s.enabled) {
          body = `<p>Save a backup to a folder you choose (for example a synced OneDrive/Dropbox folder) a few minutes after you make changes. One file per day, the newest ${AB.KEEP} are kept. Files are plain JSON, so choose a private folder.</p>
            <button class="btn primary" data-action="ab-choose">Choose backup folder…</button>`;
        } else {
          body = `<p>Backing up to <strong>${esc(s.folder)}</strong>. Last automatic backup: <strong>${esc(when)}</strong>.</p>
            ${s.permission !== 'granted' ? '<p class="alert">⚠ The browser needs you to allow folder access again after a restart. Automatic backups are paused until you do.</p>' : ''}
            ${s.error ? `<p class="neg small">${esc(s.error)}</p>` : ''}
            <div class="btn-row">${s.permission !== 'granted' ? '<button class="btn primary" data-action="ab-grant">Allow access</button>' : '<button class="btn" data-action="ab-now">Back up now</button>'}
              <button class="btn" data-action="ab-choose">Change folder…</button><button class="btn danger" data-action="ab-off">Turn off</button></div>`;
        }
        box.innerHTML = `<h3>Automatic backup</h3>${body}`;
      }).catch(() => {});
    };
    paintAutoBackup();
    const abDo = (p, okMsg) => p.then((r) => { if (r !== false && okMsg) toast(okMsg); }).catch((err) => toast(err.message, 'error')).then(paintAutoBackup);

    const passFields = (cur, confirmNew) => [].concat(
      cur ? [{ name: 'cur', label: 'Current passcode', type: 'password', required: true }] : [],
      confirmNew ? [{ name: 'pass', label: 'New passcode (at least 4 characters)', type: 'password', required: true },
        { name: 'again', label: 'Repeat new passcode', type: 'password', required: true }] : []);
    const checkNew = (v) => {
      if (v.pass.length < 4) throw new Error('Use at least 4 characters.');
      if (v.pass !== v.again) throw new Error('The two passcodes do not match.');
    };
    const checkCur = (v) => { if (!L.verify(v.cur)) throw new Error('Current passcode is wrong.'); };

    root.onclick = (e) => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      const id = b.dataset.id;
      switch (b.dataset.action) {
        case 'backup': S.backupData(); toast('Backup downloaded'); return render();
        case 'backup-enc':
          return openForm({
            title: 'Encrypted backup', submitLabel: 'Create backup',
            fields: [{ name: 'pw', label: 'Password', type: 'password', required: true, hint: 'At least 6 characters. There is no way to recover a forgotten password.' },
              { name: 'again', label: 'Repeat password', type: 'password', required: true }],
            onSubmit(v) {
              if (v.pw.length < 6) throw new Error('Use at least 6 characters.');
              if (v.pw !== v.again) throw new Error('The two passwords do not match.');
              S.backupEncrypted(v.pw).then(() => { toast('Encrypted backup downloaded'); render(); }).catch((err) => toast(err.message, 'error'));
            }
          });
        case 'restore': return root.querySelector('#restore-file').click();
        case 'map-open':
          return FT.Importer.openMapWindow({
            cats: [], map: (S.state.settings || {}).categoryMap || {},
            onApply: (map) => { S.commit((s) => { s.settings = Object.assign({}, s.settings, { categoryMap: map }); }, { noUndo: true }); toast('Category mappings saved'); }
          });
        case 'map-add':
          return openForm({
            title: 'Add category mapping', submitLabel: 'Save',
            fields: [{ name: 'from', label: 'Category name in the file', type: 'text', required: true },
              { name: 'to', label: 'Import it as', type: 'text', required: true, hint: 'One of your categories, or EMI, SIP, Card Payment, Transfer, Other, Salary, Interest, Refund…' }],
            onSubmit(v) {
              const from = v.from.trim().toLowerCase(), to = v.to.trim();
              if (!from || !to) throw new Error('Both names are required.');
              S.commit((s) => { s.settings = Object.assign({}, s.settings, { categoryMap: Object.assign({}, (s.settings || {}).categoryMap, { [from]: to }) }); }, { noUndo: true });
            }
          });
        case 'map-del':
          return S.commit((s) => { const m = Object.assign({}, (s.settings || {}).categoryMap); delete m[b.dataset.key]; s.settings = Object.assign({}, s.settings, { categoryMap: m }); }, { noUndo: true });
        case 'map-clear':
          if (confirm('Remove every saved category mapping?')) S.commit((s) => { s.settings = Object.assign({}, s.settings, { categoryMap: {} }); }, { noUndo: true });
          return;
        case 'tidy-cats': {
          let r = null;
          S.commit((s) => { r = FT.Statements.tidy(s); });
          return toast(`Moved ${r.entries} transaction${r.entries === 1 ? '' : 's'} and removed ${r.budget} empty budget line${r.budget === 1 ? '' : 's'}`);
        }
        case 'ab-choose': return abDo(FT.AutoBackup.choose(), 'Automatic backup is on');
        case 'ab-grant': return abDo(FT.AutoBackup.allowAccess(), 'Access allowed — backup saved');
        case 'ab-now': return abDo(FT.AutoBackup.runNow().then((n) => { if (!n) throw new Error('Backup could not be written — see the message in this panel.'); return n; }), 'Backup saved');
        case 'ab-off': return abDo(FT.AutoBackup.disable(), 'Automatic backup turned off');
        case 'sample':
          if (confirm('Replace all data in this profile with the sample data?')) { S.resetToSample(); toast('Sample data loaded'); }
          return;
        case 'clear':
          if (confirm("Erase ALL data in this profile? Consider taking a backup first.")) { S.clearAll(); toast('Data erased'); }
          return;
        case 'new-profile': return newProfileForm();
        case 'switch-profile': return S.switchProfile(id).then(afterProfileChange).catch((err) => toast(err.message, 'error'));
        case 'rename-profile': {
          const cur = prof.list.find((x) => x.id === id);
          return openForm({ title: 'Rename profile', fields: [{ name: 'name', label: 'Name', type: 'text', required: true, value: cur.name }],
            onSubmit(v) { S.renameProfile(id, v.name); } });
        }
        case 'delete-profile': {
          const cur = prof.list.find((x) => x.id === id);
          if (confirm(`Delete the profile "${cur.name}" and ALL its data? This cannot be undone.`)) {
            S.deleteProfile(id).then(afterProfileChange).catch((err) => toast(err.message, 'error'));
          }
          return;
        }
        case 'set-pass':
          return openForm({ title: 'Set passcode', fields: passFields(false, true), submitLabel: 'Set passcode',
            onSubmit(v) { checkNew(v); L.setPasscode(v.pass); toast('Passcode set'); render(); } });
        case 'change-pass':
          return openForm({ title: 'Change passcode', fields: passFields(true, true), submitLabel: 'Change',
            onSubmit(v) { checkCur(v); checkNew(v); L.setPasscode(v.pass); toast('Passcode changed'); render(); } });
        case 'remove-pass':
          return openForm({ title: 'Remove passcode', fields: passFields(true, false), submitLabel: 'Remove',
            onSubmit(v) { checkCur(v); L.remove(); toast('Passcode removed'); render(); } });
        case 'lock-now': return L.lock();
      }
    };
    root.onchange = (e) => {
      if (e.target.id === 'stmt-rem' || e.target.id === 'stmt-day') {
        const on = root.querySelector('#stmt-rem').checked, day = Number(root.querySelector('#stmt-day').value) || 1;
        return S.commit((s) => { s.settings = Object.assign({}, s.settings, { statementReminder: { enabled: on, day } }); }, { noUndo: true });
      }
      if (e.target.id === 'chart-engine') { FT.Charts.setEngine(e.target.value); return render(); }
      if (e.target.id === 'lock-idle') { L.setIdleMinutes(Number(e.target.value)); return toast('Auto-lock updated'); }
      if (e.target.id !== 'restore-file') return;
      const file = e.target.files[0];
      e.target.value = '';
      if (file) startRestore(file);
    };
  }

  /* ------------------------------------------------------------------ */
  /* Router / boot                                                       */
  /* ------------------------------------------------------------------ */

  const VIEWS = [
    { id: 'dashboard', label: 'Dashboard', render: renderDashboard },
    { id: 'accounts', label: 'Bank Accounts', render: (r) => FT.Accounts.render(r) },
    { id: 'cards', label: 'Credit Cards', render: (r) => FT.Cards.render(r) },
    { id: 'loans', label: 'Loans', render: (r) => FT.Loans.render(r) },
    { id: 'simulator', label: 'Payoff Simulator', render: (r) => FT.Simulator.render(r) },
    { id: 'optimizer', label: 'Loan Optimizer', render: (r) => FT.Optimizer.render(r) },
    { id: 'budget', label: 'Budget', render: (r) => FT.Budget.render(r) },
    { id: 'expenses', label: 'Income & Expenses', render: (r) => FT.Expenses.render(r) },
    { id: 'bills', label: 'Bills & Due Dates', render: (r) => FT.Bills.render(r) },
    { id: 'insurance', label: 'Insurance', render: (r) => FT.Insurance.render(r) },
    { id: 'recurring', label: 'Recurring', render: (r) => FT.Recurring.render(r) },
    { id: 'goals', label: 'Savings Goals', render: (r) => FT.Goals.render(r) },
    { id: 'investments', label: 'Investments', render: (r) => FT.Investments.render(r) },
    { id: 'retirement', label: 'Retirement', render: (r) => FT.Retirement.render(r) },
    { id: 'networth', label: 'Net Worth', render: (r) => FT.NetWorth.render(r) },
    { id: 'trends', label: 'Trends', render: (r) => FT.Trends.render(r) },
    { id: 'tax', label: 'Tax Planning', render: (r) => FT.Tax.render(r) },
    { id: 'advisor', label: 'Advisor', render: (r) => FT.Advisor.render(r) },
    { id: 'reports', label: 'Reports', render: (r) => FT.Reports.render(r) },
    { id: 'data', label: 'Data', render: renderData }
  ];

  // Side menu: every view, grouped by category. Any view missing here is added under "More".
  const MENU = [
    { title: 'Overview', ids: ['dashboard', 'trends', 'networth', 'advisor', 'reports'] },
    { title: 'Money', ids: ['accounts', 'expenses', 'budget', 'recurring', 'bills'] },
    { title: 'Debt', ids: ['loans', 'cards', 'simulator', 'optimizer'] },
    { title: 'Wealth', ids: ['investments', 'goals', 'retirement'] },
    { title: 'Protection & Tax', ids: ['insurance', 'tax'] },
    { title: 'Settings', ids: ['data'] }
  ];
  // Quick tabs along the top: just the screens used most.
  const TOP_TABS = ['dashboard', 'accounts', 'expenses', 'loans', 'budget'];
  const MENU_KEY = 'financeTracker.menuClosed';
  const isNarrow = () => window.matchMedia && window.matchMedia('(max-width: 900px)').matches;

  function buildNav() {
    const byId = (id) => VIEWS.find((v) => v.id === id);
    const btn = (v) => `<button type="button" data-view="${v.id}">${esc(v.label)}</button>`;
    document.getElementById('nav').innerHTML = TOP_TABS.map(byId).filter(Boolean).map(btn).join('');
    const listed = new Set(MENU.flatMap((g) => g.ids));
    const groups = MENU.concat([{ title: 'More', ids: VIEWS.filter((v) => !listed.has(v.id)).map((v) => v.id) }]);
    document.getElementById('sidebar').innerHTML = groups.map((g) => {
      const items = g.ids.map(byId).filter(Boolean);
      return items.length ? `<h4>${esc(g.title)}</h4>${items.map(btn).join('')}` : '';
    }).join('');
  }

  function setMenu(open) {
    document.body.classList.toggle('menu-closed', !open);
    document.getElementById('menu-btn').setAttribute('aria-expanded', String(open));
    document.getElementById('sidebar-backdrop').hidden = !open || !isNarrow();
    if (!isNarrow()) { try { localStorage.setItem(MENU_KEY, open ? '0' : '1'); } catch (e) { /* ignore */ } }
  }

  let currentView = 'dashboard';

  function render() {
    const view = VIEWS.find((v) => v.id === currentView) || VIEWS[0];
    const root = document.getElementById('view');
    document.querySelectorAll('#nav button, #sidebar button').forEach((b) => {
      const on = b.dataset.view === view.id;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    const scroll = window.scrollY;
    FT.Charts.destroyAll(); // release Chart.js instances bound to the old canvases
    root.oninput = null;
    try {
      view.render(root);
    } catch (err) {
      console.error(err);
      root.innerHTML = `<div class="panel"><p class="alert">Something went wrong rendering this page: ${esc(err.message)}</p></div>`;
    }
    window.scrollTo(0, scroll);
    renderProfileSelect();
    renderBanner();
    const u = document.getElementById('undo-btn'), r = document.getElementById('redo-btn');
    if (u) u.disabled = !FT.Storage.canUndo();
    if (r) r.disabled = !FT.Storage.canRedo();
  }

  function navigate(id) {
    if (!VIEWS.some((v) => v.id === id)) id = 'dashboard';
    currentView = id;
    if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
    render();
    window.scrollTo(0, 0);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.textContent = theme === 'dark' ? '☀️ Light' : '🌙 Dark';
  }

  /** Offline support: register the service worker (http/https only) and wire the install button. */
  function setupPWA() {
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker registration failed:', e));
    }
    const btn = document.getElementById('install-btn');
    let deferred = null;
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; btn.hidden = false; });
    btn.addEventListener('click', async () => {
      if (!deferred) return;
      deferred.prompt();
      await deferred.userChoice;
      deferred = null; btn.hidden = true;
    });
    window.addEventListener('appinstalled', () => { btn.hidden = true; toast('App installed'); });
  }

  async function init() {
    // Theme: stored preference, else OS preference.
    const saved = FT.Storage.getTheme();
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(saved || (prefersDark ? 'dark' : 'light'));
    document.getElementById('theme-toggle').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      FT.Storage.setTheme(next);
      applyTheme(next);
      render(); // charts read theme colours
    });

    setupPWA();
    FT.Lock.updateButton();
    await FT.Lock.gate();         // passcode prompt (resolves at once when no passcode is set)
    await FT.Storage.loadData(); // IndexedDB is asynchronous
    if (FT.Recurring) FT.Recurring.syncSips(FT.Storage.state);
    FT.NetWorth.upsertSnapshot(FT.Storage.state);
    FT.Storage.saveData();
    FT.Storage.subscribe(render);

    buildNav();
    const onNav = (e) => {
      const b = e.target.closest('button[data-view]');
      if (!b) return;
      navigate(b.dataset.view);
      if (isNarrow()) setMenu(false); // the overlay menu closes after choosing
    };
    document.getElementById('nav').addEventListener('click', onNav);
    document.getElementById('sidebar').addEventListener('click', onNav);
    document.getElementById('sidebar-backdrop').addEventListener('click', () => setMenu(false));
    document.getElementById('menu-btn').addEventListener('click', () => setMenu(document.body.classList.contains('menu-closed')));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isNarrow() && !document.body.classList.contains('menu-closed') && !document.getElementById('modal').open) setMenu(false); });
    // Desktop remembers whether you collapsed the menu; phones start with it closed.
    let closedPref = false; try { closedPref = localStorage.getItem(MENU_KEY) === '1'; } catch (e) { /* ignore */ }
    setMenu(!isNarrow() && !closedPref);
    window.addEventListener('hashchange', () => navigate(location.hash.slice(1)));

    let timer;
    window.addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(render, 150); });

    // Header: lock button, profile switcher; backup banner actions
    document.getElementById('lock-btn').addEventListener('click', () => FT.Lock.lock());
    const doUndo = () => { if (FT.Storage.undo()) toast('Undid the last change'); };
    const doRedo = () => { if (FT.Storage.redo()) toast('Redid the change'); };
    document.getElementById('undo-btn').addEventListener('click', doUndo);
    document.getElementById('redo-btn').addEventListener('click', doRedo);
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if (typing || document.getElementById('modal').open || document.body.classList.contains('is-locked')) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); doRedo(); }
    });
    document.getElementById('profile-select').addEventListener('change', (e) => {
      const v = e.target.value;
      if (v === '__new') { renderProfileSelect(); newProfileForm(); return; }
      FT.Storage.switchProfile(v).then(afterProfileChange).catch((err) => toast(err.message, 'error'));
    });
    document.getElementById('banner').addEventListener('click', (e) => {
      const b = e.target.closest('[data-bn]');
      if (!b) return;
      if (b.dataset.bn === 'backup') { FT.Storage.backupData(); toast('Backup downloaded'); }
      else { try { localStorage.setItem('financeTracker.backupSnooze', String(Date.now() + 7 * 86400000)); } catch (err) { /* ignore */ } }
      renderBanner();
    });

    const runDue = () => { FT.Budget.runHikes(); FT.Loans.runRateChanges(); FT.Recurring.run(); FT.Bills.maybeNotify(FT.Storage.state); }; // planned salary / rate changes, recurring postings, notifications
    runDue();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) runDue(); });

    navigate(location.hash.slice(1) || 'dashboard');
  }

  FT.App = { render, navigate };
  document.addEventListener('DOMContentLoaded', init);
})();
