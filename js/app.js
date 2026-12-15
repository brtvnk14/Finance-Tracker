(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  FT.Charts = FT.Charts || { render: function () {}, create: function () {}, update: function () {}, destroy: function () {} };
  const groups = [
    ['Overview', [['dashboard','Dashboard'],['trends','Trends'],['net-worth','Net Worth'],['advisor','Advisor'],['reports','Reports']]],
    ['Money', [['bank-accounts','Bank Accounts'],['income-expenses','Income & Expenses'],['budget','Budget'],['recurring','Recurring'],['bills','Bills & Due Dates']]],
    ['Debt', [['loans','Loans'],['credit-cards','Credit Cards'],['payoff-simulator','Payoff Simulator'],['loan-optimizer','Loan Optimizer']]],
    ['Wealth', [['investments','Investments'],['savings-goals','Savings Goals'],['retirement','Retirement']]],
    ['Protection & Tax', [['insurance','Insurance'],['tax-planning','Tax Planning']]],
    ['Settings', [['data','Data']]]
  ];
  const views = new Map();
  function readPreference(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
  function writePreference(key, value) { try { localStorage.setItem(key, value); } catch (_) {} }
  const quick = ['dashboard','bank-accounts','income-expenses','loans','budget'];
  const overdueSnoozeKey='ft-backup-snooze-until';
  function esc(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) { return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]); }); }
  const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0, minimumFractionDigits: 0 });
  FT.ui = {
    fmt: function (n) { return currency.format(Number.isFinite(Number(n)) ? Number(n) : 0); },
    pct: function (n, digits) { const value = Number(n); return (Number.isFinite(value) ? value : 0).toFixed(Number.isInteger(digits) && digits >= 0 ? digits : 0) + '%'; },
    esc: esc,
    toast: function (msg, type) {
      const host = document.getElementById('toasts'); if (!host) return;
      const item = document.createElement('div'); item.className = 'toast ' + (type === 'error' ? 'toast-error' : 'toast-ok'); item.textContent = String(msg);
      host.appendChild(item); window.setTimeout(function () { item.remove(); }, 3500);
    },
    openForm: function (config) {
      const host = document.getElementById('dialog-host');
      host.innerHTML = '<dialog class="form-dialog"><form class="form-body"><h2>' + esc(config.title || 'Form') + '</h2><div class="form-fields"></div><p class="form-error" role="alert"></p><div class="form-actions"><button class="button secondary" type="button" data-cancel>Cancel</button><button class="button primary" type="submit">' + esc(config.submitLabel || 'Save') + '</button></div></form></dialog>';
      const dialog = host.querySelector('dialog'), form = dialog.querySelector('form'), fields = dialog.querySelector('.form-fields');
      (config.fields || []).forEach(function (field, index) {
        const id = 'form-field-' + index, label = document.createElement('label'); label.className = 'form-field'; label.htmlFor = id; label.appendChild(document.createTextNode(field.label || field.name));
        let input;
        if (field.type === 'select') { input = document.createElement('select'); (field.options || []).forEach(function (option) { const item = document.createElement('option'); item.value = option.value; item.textContent = option.label; input.appendChild(item); }); }
        else { input = document.createElement('input'); input.type = ['text','number','date','month','password'].includes(field.type) ? field.type : 'text'; ['min','max','step'].forEach(function (key) { if (field[key] != null) input.setAttribute(key, field[key]); }); }
        input.id = id; input.name = field.name || id; input.required = !!field.required; if (field.value != null) input.value = field.value; label.appendChild(input);
        if (field.hint) { const hint = document.createElement('small'); hint.textContent = field.hint; label.appendChild(hint); }
        fields.appendChild(label);
      });
      dialog.querySelector('[data-cancel]').addEventListener('click', function () { dialog.close(); });
      dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); });
      form.addEventListener('submit', function (event) {
        event.preventDefault(); if (!form.reportValidity()) return;
        const values = {}; (config.fields || []).forEach(function (field, index) { const input = form.elements[field.name || 'form-field-' + index]; values[field.name || 'form-field-' + index] = input.type === 'number' ? Number(input.value) : input.value; });
        try { config.onSubmit(values); dialog.close(); } catch (error) { dialog.querySelector('.form-error').textContent = error.message || String(error); }
      });
      dialog.addEventListener('close', function () { dialog.remove(); });
      dialog.showModal(); const first = dialog.querySelector('input,select'); if (first) first.focus();
      return dialog;
    }
  };
  const app = FT.App = {
    get views() { return Array.from(views.values()); },
    register: function (view) { views.set(view.id, view); },
    navigate: function (id) { const target = views.has(id) ? id : 'dashboard'; app._navigation = true; if (location.hash !== '#' + target) location.hash = target; app.render(); window.scrollTo(0,0); },
    render: function () {
      const id = (location.hash || '#dashboard').slice(1), view = views.get(id) || views.get('dashboard');
      if (!views.has(id)) history.replaceState(null, '', '#dashboard');
      const root = document.getElementById('view-root'), y = window.scrollY;
      if (FT.Charts && typeof FT.Charts.destroyAll === 'function') FT.Charts.destroyAll();
      try { view.render(root); } catch (error) { root.innerHTML = '<section class="panel error-panel"><h1>Unable to display this view</h1><p>' + esc(error.message || error) + '</p></section>'; }
      document.querySelectorAll('[data-view-link]').forEach(function (link) { if (link.dataset.viewLink === view.id) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current'); });
      document.title = view.label + ' · Finance Tracker';
      if (window.matchMedia('(max-width: 900px)').matches) closeMenu();
      if (app._navigation) window.scrollTo(0,0); else window.scrollTo(0,y);
      app._navigation = false;
    }
  };
  function renderData(root) {
    const storage=FT.Storage, profiles=storage.profiles(), active=storage.profileId;
    const age=storage.backupAgeDays(), ageLabel=age==null?'No backup recorded':age+' day'+(age===1?'':'s')+' ago';
    const auto=FT.AutoBackup, lock=FT.Lock;
    const engine=readPreference('ft-chart-engine')||(FT.Charts&&FT.Charts.getEngine?FT.Charts.getEngine():'canvas');
    const pwaStatus=window.FT&&window.FT.PWA?window.FT.PWA.status:'Not supported';
    const offlineLabel=pwaStatus==='active'?'Active — the app works offline':pwaStatus==='registering'?'Registering… reload once':'Not supported';
    const tidyPlan=FT.Statements&&typeof FT.Statements.tidyPlan==='function'?FT.Statements.tidyPlan(storage.state):{count:0};
    const tidyPanel=tidyPlan.count?'<section class="panel"><h2>Tidy categories</h2><p>Clean old loan, investment and card-payment categories.</p><button class="button secondary" id="tidy-categories">Tidy categories</button></section>':'';
    const reminder=(storage.state.settings&&storage.state.settings.statementReminder)||{enabled:false,day:1};
    const lastImport=storage.state.settings&&storage.state.settings.lastStatementImport?storage.state.settings.lastStatementImport:'';
    const categoryMap=(storage.state.settings&&storage.state.settings.categoryMap)||{};
    const categoryMapPanel='<section class="panel"><h2>Category mapping (statement import)</h2><div class="table-scroll"><table><thead><tr><th>From</th><th>To</th><th></th></tr></thead><tbody id="data-category-map">'+Object.keys(categoryMap).sort().map(function(key){return '<tr><td>'+esc(key)+'</td><td>'+esc(categoryMap[key])+'</td><td><button type="button" class="button secondary" data-category-map-remove="'+esc(key)+'">Remove</button></td></tr>';}).join('')+'</tbody></table></div><div class="button-row"><button type="button" class="button secondary" id="category-map-add">+ Add mapping</button><button type="button" class="button secondary" id="category-map-clear">Clear all</button><button type="button" class="button secondary" id="category-map-open">Open mapping window…</button></div></section>';
    root.innerHTML='<div class="data-grid">'+
      '<section class="panel"><h1>Profiles</h1><ul id="data-profiles">'+profiles.map(function(p){return '<li><strong>'+esc(p.name)+'</strong> <span>'+esc(p.id)+'</span> <button class="button secondary" data-profile-switch="'+esc(p.id)+'" '+(p.id===active?'disabled':'')+'>Switch</button> <button class="button secondary" data-profile-rename="'+esc(p.id)+'">Rename</button> <button class="button secondary" data-profile-delete="'+esc(p.id)+'" '+(profiles.length<=1?'disabled':'')+'>Delete</button></li>';}).join('')+'</ul><button class="button primary" id="profile-new">+ New profile</button></section>'+
      '<section class="panel"><h2>Backup and restore</h2><p>Last backup: <strong>'+esc(ageLabel)+'</strong></p><div class="button-row"><button class="button primary" id="backup-json">Download JSON backup</button><button class="button secondary" id="backup-encrypted">Download encrypted backup</button></div><form id="restore-form"><label>Backup file <input id="restore-file" type="file" accept="application/json,.json" required></label><label>Password (encrypted files) <input id="restore-password" type="password" autocomplete="current-password"></label><label>Restore mode <select id="restore-mode"><option value="replace">Replace current profile</option><option value="merge">Merge into current profile</option></select></label><button class="button secondary" type="submit">Restore backup</button><p id="restore-error" role="alert"></p></form></section>'+
      '<section class="panel"><h2>Automatic backup</h2><p>Status: <strong id="auto-status">'+esc(auto?auto.status:'Unavailable')+'</strong></p><div class="button-row"><button class="button secondary" id="auto-choose">Choose backup folder</button><button class="button secondary" id="auto-allow">Allow access</button><button class="button secondary" id="auto-run">Back up now</button><button class="button secondary" id="auto-disable">Turn off</button></div></section>'+
      '<section class="panel"><h2>Statement reminder</h2><label><input type="checkbox" id="statement-reminder-enabled" '+(reminder.enabled?'checked':'')+'> Remind me every month to import my bank statement</label><label>Day of month <select id="statement-reminder-day">'+Array.from({length:28},function(_,i){const day=i+1;return'<option value="'+day+'" '+(+reminder.day===day?'selected':'')+'>'+day+'</option>';}).join('')+'</select></label><p>Last import: <strong id="statement-last-import">'+esc(lastImport||'Never')+'</strong></p></section>'+categoryMapPanel+tidyPanel+
      '<section class="panel"><h2>Passcode lock</h2><p>A passcode is a privacy screen, not encryption.</p><div class="button-row"><button class="button secondary" id="passcode-set">'+(lock&&lock.hasPasscode()?'Change passcode':'Set passcode')+'</button><button class="button secondary" id="passcode-remove" '+(!lock||!lock.hasPasscode()?'disabled':'')+'>Remove passcode</button><label>Idle timeout <select id="data-lock-timeout"><option value="0">Never</option><option value="1">1 minute</option><option value="5">5 minutes</option><option value="10">10 minutes</option><option value="30">30 minutes</option></select></label></div></section>'+
      '<section class="panel"><h2>Storage</h2><p>Backend: <strong>'+esc(storage.backend)+'</strong></p><p>Persistent storage: <strong>'+(storage.persistent?'Available':'Unavailable; changes last for this session')+'</strong></p></section>'+
      '<section class="panel"><h2>Charts</h2><label>Chart engine <select id="chart-engine"><option value="canvas">Built-in canvas</option><option value="chartjs">Chart.js</option></select></label><p>Chart.js is optional and must be installed locally.</p></section>'+
      '<section class="panel"><h2>Offline mode</h2><p id="offline-status">'+esc(offlineLabel)+'</p></section>'+
      '<section class="panel"><h2>Reset</h2><div class="button-row"><button class="button secondary" id="reset-sample">Load sample data</button><button class="button secondary" id="reset-profile">Erase this profile\'s data</button><button class="button secondary" id="erase-everything">Erase everything</button></div></section></div>';
    const engineSelect=root.querySelector('#chart-engine');engineSelect.value=engine;engineSelect.addEventListener('change',function(){try{FT.Charts.setEngine(engineSelect.value);writePreference('ft-chart-engine',engineSelect.value);}catch(error){FT.ui.toast(error.message,'error');engineSelect.value=engine;}});
    const timeout=root.querySelector('#data-lock-timeout');timeout.value=String(lock?lock.getIdleTimeout():5);timeout.addEventListener('change',function(){if(lock)lock.setIdleTimeout(timeout.value);});
    const reminderEnabled=root.querySelector('#statement-reminder-enabled'),reminderDay=root.querySelector('#statement-reminder-day');
    function saveReminder(){storage.commit(function(state){state.settings=state.settings||{};state.settings.statementReminder={enabled:reminderEnabled.checked,day:Math.max(1,Math.min(28,+reminderDay.value||1))};},{noUndo:true});}
    reminderEnabled.addEventListener('change',saveReminder);reminderDay.addEventListener('change',saveReminder);
    root.querySelector('#data-category-map').addEventListener('click',function(event){const button=event.target.closest('[data-category-map-remove]');if(!button)return;storage.commit(function(state){const map=state.settings.categoryMap||{};delete map[button.dataset.categoryMapRemove];state.settings.categoryMap=map;},{noUndo:true});app.render();});
    root.querySelector('#category-map-clear').addEventListener('click',function(){storage.commit(function(state){state.settings.categoryMap={};},{noUndo:true});app.render();});
    root.querySelector('#category-map-add').addEventListener('click',function(){FT.ui.openForm({title:'Add category mapping',fields:[{name:'from',label:'File category',type:'text',required:true},{name:'to',label:'Import as',type:'text',required:true}],onSubmit:function(v){storage.commit(function(state){state.settings.categoryMap=state.settings.categoryMap||{};state.settings.categoryMap[String(v.from).trim().toLowerCase()]=v.to.trim();},{noUndo:true});app.render();}});});
    root.querySelector('#category-map-open').addEventListener('click',function(){if(FT.Importer&&typeof FT.Importer.openMapWindow==='function')FT.Importer.openMapWindow({cats:Object.keys(categoryMap),map:categoryMap,remember:true,onApply:function(map,remember,ruleEdits){storage.commit(function(state){if(remember)state.settings.categoryMap=Object.assign({},map);else delete state.settings.categoryMap;if(ruleEdits&&Object.keys(ruleEdits).length)state.settings.ruleEdits=Object.assign({},ruleEdits);else delete state.settings.ruleEdits;},{noUndo:true});app.render();}});});
    root.querySelector('#profile-new').addEventListener('click',function(){FT.ui.openForm({title:'New profile',fields:[{name:'name',label:'Profile name',type:'text',required:true}],onSubmit:function(v){storage.createProfile(v.name);app.render();}});});
    root.querySelectorAll('[data-profile-switch]').forEach(function(b){b.addEventListener('click',async function(){await storage.switchProfile(b.dataset.profileSwitch);updateProfileSelect();app.render();});});
    root.querySelectorAll('[data-profile-rename]').forEach(function(b){b.addEventListener('click',function(){const p=profiles.find(function(x){return x.id===b.dataset.profileRename;});FT.ui.openForm({title:'Rename profile',fields:[{name:'name',label:'Profile name',type:'text',required:true}],onSubmit:function(v){storage.renameProfile(p.id,v.name);app.render();}});});});
    root.querySelectorAll('[data-profile-delete]').forEach(function(b){b.addEventListener('click',async function(){if(window.confirm('Delete this profile and its data?')){await storage.deleteProfile(b.dataset.profileDelete);updateProfileSelect();app.render();}});});
    root.querySelector('#backup-json').addEventListener('click',function(){const file=storage.backupFileName('.json','backup');storage.download(file,storage.backupData());storage.markBackup();app.render();});
    root.querySelector('#backup-encrypted').addEventListener('click',function(){FT.ui.openForm({title:'Encrypted backup',fields:[{name:'password',label:'Backup password',type:'password',required:true}],onSubmit:async function(v){try{const data=await storage.backupEncrypted(v.password);storage.download(storage.backupFileName('.json','encrypted'),data);storage.markBackup();app.render();}catch(error){FT.ui.toast(error.message,'error');}}});});
    root.querySelector('#restore-form').addEventListener('submit',async function(event){event.preventDefault();const file=root.querySelector('#restore-file').files[0],pass=root.querySelector('#restore-password').value,err=root.querySelector('#restore-error');try{await storage.restoreData(file,pass,{mode:root.querySelector('#restore-mode').value});err.textContent='';app.render();}catch(error){err.textContent=error.code==='ENCRYPTED'?'Enter the password for this encrypted backup.':error.message;}});
    [['auto-choose','choose'],['auto-allow','allowAccess'],['auto-run','runNow'],['auto-disable','disable']].forEach(function(pair){root.querySelector('#'+pair[0]).addEventListener('click',async function(){try{await auto[pair[1]]();app.render();}catch(error){FT.ui.toast(error.message,'error');}});});
    root.querySelector('#passcode-set').addEventListener('click',function(){lock.configure();});root.querySelector('#passcode-remove').addEventListener('click',function(){lock.configure('remove');});
    const tidyButton=root.querySelector('#tidy-categories');if(tidyButton)tidyButton.addEventListener('click',function(){storage.commit(function(state){if(FT.Statements&&typeof FT.Statements.tidy==='function')FT.Statements.tidy(state);});app.render();});
    root.querySelector('#reset-sample').addEventListener('click',function(){if(window.confirm('Replace this profile with sample data?'))storage.resetToSample();});root.querySelector('#reset-profile').addEventListener('click',function(){if(window.confirm('Erase all data in this profile?'))storage.clearAll();});root.querySelector('#erase-everything').addEventListener('click',async function(){if(window.confirm('Erase all Finance Tracker data? This cannot be undone.')){await storage.eraseEverything();window.location.reload();}});
  }
  app.register({id:'data',label:'Data',render:renderData});
  function updateProfileSelect(){const select=document.getElementById('profile-select');if(!select)return;const profiles=FT.Storage.profiles();select.innerHTML=profiles.map(function(p){return '<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>';}).join('');select.value=FT.Storage.profileId;select.hidden=profiles.length<2;}
  function checkBackupReminder(){const host=document.getElementById('banner-area');if(!host)return;let age=FT.Storage.backupAgeDays();if(age==null){const seen=Date.parse(FT.Storage.firstSeen());age=Number.isFinite(seen)?Math.floor(Math.max(0,Date.now()-seen)/86400000):0;}const until=Number(readPreference(overdueSnoozeKey)||0);if(age<30||Date.now()<until){host.innerHTML='';return;}host.innerHTML='<section class="panel backup-reminder" role="status"><strong>It has been '+age+' days since your last backup.</strong> <button class="button primary" id="reminder-backup">Back up</button> <button class="button secondary" id="reminder-snooze">Remind me later</button></section>';host.querySelector('#reminder-backup').addEventListener('click',function(){FT.Storage.download(FT.Storage.backupFileName('.json','backup'),FT.Storage.backupData());FT.Storage.markBackup();checkBackupReminder();});host.querySelector('#reminder-snooze').addEventListener('click',function(){writePreference(overdueSnoozeKey,String(Date.now()+7*86400000));host.innerHTML='';});}
  function renderDashboard(root) {
    const state = FT.Storage.state || {}, month = new Date().toISOString().slice(0, 7), budget = FT.Budget && FT.Budget.summary ? FT.Budget.summary(state, month) : { salary: Number(state.salary) || 0, spent: 0, planned: 0, surplus: 0, sip: 0 },
      net = FT.NetWorth && FT.NetWorth.compute ? FT.NetWorth.compute(state) : { assets: 0, liabilities: 0, netWorth: 0, byType: {} },
      loans = state.loans || [], cards = state.cards || [], accounts = state.accounts || [], goals = state.goals || [],
      totalDebt = loans.reduce(function (sum, item) { return sum + (Number(item.balance) || 0); }, 0) + cards.reduce(function (sum, item) { return sum + (Number(item.outstanding) || 0); }, 0),
      loanTotals = FT.Loans && FT.Loans.totals ? FT.Loans.totals(loans) : { emis: loans.reduce(function (sum, item) { return sum + (Number(item.emi) || 0); }, 0), debtFreePct: 0 },
      bankTotal = accounts.reduce(function (sum, item) { return sum + (Number(item.balance) || 0); }, 0),
      score = FT.Advisor && FT.Advisor.score ? FT.Advisor.score(state) : { overall: null, label: 'Not enough data' },
      alerts = FT.Budget && FT.Budget.alerts ? FT.Budget.alerts(state, month) : [],
      today = new Date().toISOString().slice(0, 10), dueEnd = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
      due = FT.Bills && FT.Bills.upcoming ? FT.Bills.upcoming(state, 14).filter(function (item) { return item.kind !== 'auto' && !item.overdue && item.date >= today && item.date <= dueEnd; }).slice(0, 5) : [],
      spendPct = budget.planned > 0 ? Math.max(0, Math.min(100, budget.spent / budget.planned * 100)) : 0;
    function fmt(value) { return FT.ui.fmt(value); }
    function metric(title, value, extra) { return '<article class="card dashboard-metric"><span>' + esc(title) + '</span><strong>' + value + '</strong>' + (extra || '') + '</article>'; }
    const goalHtml = goals.slice(0, 4).map(function (goal) { const progress = FT.Goals && FT.Goals.progress ? FT.Goals.progress(goal) : { percentage: goal.target ? Math.min(100, goal.saved / goal.target * 100) : 0 }; const width = Math.max(0, Math.min(100, Number(progress.percentage) || 0)); return '<li><span>' + esc((goal.icon || '🎯') + ' ' + (goal.name || 'Savings goal')) + '</span><strong>' + fmt(goal.saved) + ' / ' + fmt(goal.target) + '</strong><div class="progress" role="progressbar" aria-label="' + esc((goal.name || 'Savings goal') + ' progress') + '" aria-valuenow="' + Math.round(width) + '" aria-valuemin="0" aria-valuemax="100"><span style="width:' + width + '%"></span></div></li>'; }).join('');
    const alertHtml = alerts.map(function (item, index) { const dest = item.type === 'bill' ? 'bills' : item.type === 'card' ? 'credit-cards' : 'budget'; return '<li class="alert-row"><span>' + esc(item.message || 'Review your finances') + '</span><button type="button" class="button secondary" data-dashboard-go="' + esc(dest) + '" aria-label="View alert ' + (index + 1) + '">View</button></li>'; }).join('');
    const dueHtml = due.map(function (item) { return '<li><span>' + esc((item.icon || '📅') + ' ' + item.name) + '</span><time datetime="' + esc(item.date) + '">' + esc(item.date) + '</time><strong>' + fmt(item.amount) + '</strong></li>'; }).join('');
    const recent = (state.expenses || []).slice().sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); }).slice(0, 8);
    const recentHtml = recent.map(function (item) { const transfer = item.type === 'transfer' || item.category === 'Transfer'; const from = FT.Accounts && FT.Accounts.targetName ? FT.Accounts.targetName(state, item.accountId) : ''; const to = transfer && FT.Accounts && FT.Accounts.targetName ? FT.Accounts.targetName(state, item.toId) : ''; const title = transfer ? 'Transfer: ' + (from || 'Account') + ' → ' + (to || 'Account') : (item.category || item.type || 'Transaction') + (item.note ? ' · ' + item.note : ''); return '<li><span><strong>' + esc(title) + '</strong>' + (transfer ? '' : '<small class="dashboard-account">' + esc(from || 'No account') + '</small>') + '<time datetime="' + esc(item.date || '') + '">' + esc(item.date || '') + '</time></span><span>' + fmt(item.amount) + '</span></li>'; }).join('');
    root.innerHTML = '<section class="dashboard-view"><header class="dashboard-heading"><h1>Dashboard</h1><p>Your current money overview</p></header>' +
      '<div class="card-grid dashboard-cards">' +
      metric('Spent this month', fmt(budget.spent), '<small>of ' + fmt(budget.planned) + ' planned</small><div class="progress" role="progressbar" aria-label="Monthly budget used" aria-valuenow="' + Math.round(spendPct) + '" aria-valuemin="0" aria-valuemax="100"><span style="width:' + spendPct + '%"></span></div>') +
      metric('Financial health', score.overall == null ? esc(score.label) : Math.round(score.overall) + ' · ' + esc(score.label), '<a href="#advisor" data-view-link="advisor">View Advisor</a>') +
      metric('Monthly salary', fmt(budget.salary)) + metric('Bank balance', fmt(bankTotal)) +
      metric('Total debt', fmt(totalDebt), '<small>Monthly EMIs: ' + fmt(loanTotals.emis) + '</small>') + metric('Net worth', fmt(net.netWorth)) +
      metric('Total assets', fmt(net.assets)) + metric('Total liabilities', fmt(net.liabilities)) + metric('Monthly surplus', fmt(budget.surplus)) + metric('Monthly SIP', fmt(budget.sip)) +
      metric('Debt-free progress', FT.ui.pct(loanTotals.debtFreePct, 1), '<div class="progress" role="progressbar" aria-label="Debt repaid" aria-valuenow="' + Math.round(loanTotals.debtFreePct) + '" aria-valuemin="0" aria-valuemax="100"><span style="width:' + Math.max(0, Math.min(100, loanTotals.debtFreePct)) + '%"></span></div>') + '</div>' +
      '<div class="dashboard-columns"><section class="panel"><h2>Alerts</h2><ul class="dashboard-list" id="dashboard-alerts">' + (alertHtml || '<li>No alerts right now.</li>') + '</ul></section>' +
      '<section class="panel"><h2>Savings goals</h2><ul class="dashboard-list dashboard-goals" id="dashboard-goals">' + (goalHtml || '<li>No savings goals yet.</li>') + '</ul><a href="#savings-goals" data-view-link="savings-goals">All goals</a></section>' +
      '<section class="panel"><h2>Coming up · next 14 days</h2><ul class="dashboard-list" id="dashboard-due">' + (dueHtml || '<li>Nothing due in the next 14 days.</li>') + '</ul><a href="#bills" data-view-link="bills">All bills and due dates</a></section>' +
      '<section class="panel"><h2>Recent transactions</h2><ul class="dashboard-list dashboard-transactions" id="dashboard-recent">' + (recentHtml || '<li>No transactions recorded yet.</li>') + '</ul><a href="#income-expenses" data-view-link="income-expenses">All transactions</a></section></div>' +
      '<div class="dashboard-chart-grid"><section class="panel"><h2>Debt Breakdown</h2><canvas id="dashboard-debt-chart" data-height="240" aria-label="Debt breakdown chart"></canvas></section><section class="panel"><h2>Asset Allocation</h2><canvas id="dashboard-assets-chart" data-height="240" aria-label="Asset allocation chart"></canvas></section><section class="panel"><h2>Monthly Cash Flow</h2><canvas id="dashboard-cashflow-chart" data-height="260" aria-label="Monthly cash flow chart"></canvas></section><section class="panel"><h2>Net Worth Growth</h2><canvas id="dashboard-networth-chart" data-height="260" aria-label="Net worth growth chart"></canvas></section><section class="panel dashboard-payoff"><h2>Loan Payoff Timeline</h2><canvas id="dashboard-payoff-chart" data-height="260" aria-label="Loan payoff timeline"></canvas></section></div></section>';
    root.querySelectorAll('[data-dashboard-go]').forEach(function (button) { button.addEventListener('click', function () { app.navigate(button.dataset.dashboardGo); }); });
    const chart = FT.Charts || {};
    if (chart.debtBreakdown) { const rows = loans.map(function (x) { return { name: x.name || 'Loan', amount: Number(x.balance) || 0 }; }).concat(cards.map(function (x) { return { name: x.name || 'Card', amount: Number(x.outstanding) || 0 }; })); chart.debtBreakdown(root.querySelector('#dashboard-debt-chart'), rows.map(function (x) { return x.name; }), rows.map(function (x) { return x.amount; })); }
    if (chart.assetAllocation) { const allocation = net.byType || {}; const labels = Object.keys(allocation); chart.assetAllocation(root.querySelector('#dashboard-assets-chart'), labels, labels.map(function (x) { return allocation[x]; })); }
    if (chart.cashFlow) { const labels = [], income = [], spending = []; const cursor = new Date(); cursor.setDate(1); cursor.setMonth(cursor.getMonth() - 5); for (let i = 0; i < 6; i++) { const key = cursor.getFullYear() + '-' + String(cursor.getMonth() + 1).padStart(2, '0'); labels.push(cursor.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })); const tx = (state.expenses || []).filter(function (x) { return (x.date || '').slice(0, 7) === key; }); income.push(tx.filter(function (x) { return x.type === 'income'; }).reduce(function (sum, x) { return sum + (Number(x.amount) || 0); }, 0) || (tx.some(function (x) { return x.type === 'income'; }) ? 0 : Number(state.salary) || 0)); spending.push(tx.filter(function (x) { return x.type === 'expense' && x.source !== 'emi' && x.source !== 'sip' && x.category !== 'Credit card payment'; }).reduce(function (sum, x) { return sum + (Number(x.amount) || 0); }, 0)); cursor.setMonth(cursor.getMonth() + 1); } chart.cashFlow(root.querySelector('#dashboard-cashflow-chart'), labels, [{ name: 'Income', values: income }, { name: 'Spending', values: spending }]); }
    if (chart.netWorthGrowth) { const snapshots = (state.snapshots || []).slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); }).slice(-12); chart.netWorthGrowth(root.querySelector('#dashboard-networth-chart'), snapshots.map(function (x) { return FT.NetWorth && FT.NetWorth.monthName ? FT.NetWorth.monthName(x.date) : x.date; }), snapshots.map(function (x) { return Number(x.netWorth) || 0; })); }
    if (chart.payoffTimeline) { const simulation = FT.Loans && FT.Loans.simulate ? FT.Loans.simulate(loans) : { loans: [] }; chart.payoffTimeline(root.querySelector('#dashboard-payoff-chart'), (simulation.loans || []).map(function (item, index) { return { name: loans[index] && loans[index].name || item.label || 'Loan', start: 0, end: Number(item.paidMonth) || Number(item.months) || simulation.months || 0 }; })); }
  }
  groups.forEach(function (group) { group[1].forEach(function (entry) { if (!views.has(entry[0])) app.register({ id: entry[0], label: entry[1], render: function (root) { root.innerHTML = '<section class="panel placeholder"><p class="eyebrow">' + esc(entry[1]) + '</p><h1>' + esc(entry[1]) + '</h1><p>Coming in a later part</p></section>'; } }); }); });
  app.register({ id: 'dashboard', label: 'Dashboard', render: renderDashboard });
  function link(id, label) { return '<a href="#' + esc(id) + '" data-view-link="' + esc(id) + '">' + esc(label) + '</a>'; }
  function buildNavigation() {
    const known = new Set();
    document.getElementById('side-menu').innerHTML = groups.map(function (group) { group[1].forEach(function (entry) { known.add(entry[0]); }); return '<section class="menu-group"><h2>' + esc(group[0]) + '</h2>' + group[1].map(function (entry) { return link(entry[0], entry[1]); }).join(''); }).join('');
    const more = Array.from(views.values()).filter(function (view) { return !known.has(view.id); });
    if (more.length) document.getElementById('side-menu').insertAdjacentHTML('beforeend','<section class="menu-group"><h2>More</h2>' + more.map(function (view) { return link(view.id, view.label); }).join('') + '</section>');
    document.getElementById('quick-tabs').innerHTML = quick.map(function (id) { const view = views.get(id); return '<a href="#' + id + '" data-view-link="' + id + '">' + esc(view.label) + '</a>'; }).join('');
  }
  const menu = document.getElementById('side-menu'), body = document.body;
  function isMobile() { return window.matchMedia('(max-width: 900px)').matches; }
  function setMenu(open) { body.classList.toggle('menu-open', open); body.classList.toggle('menu-collapsed', !open && !isMobile()); document.getElementById('menu-toggle').setAttribute('aria-expanded', String(open)); document.getElementById('menu-toggle').setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); }
  function closeMenu() { setMenu(false); }
  function initMenu() { const collapsed = readPreference('ft-menu-collapsed') === 'true'; setMenu(!isMobile() && !collapsed); }
  document.getElementById('menu-toggle').addEventListener('click', function () { const open = isMobile() ? body.classList.contains('menu-open') : !body.classList.contains('menu-collapsed'); setMenu(!open); if (!isMobile()) writePreference('ft-menu-collapsed', String(open)); });
  document.getElementById('menu-backdrop').addEventListener('click', closeMenu);
  menu.addEventListener('click', function (event) { if (event.target.closest('a')) closeMenu(); });
  document.addEventListener('keydown', function (event) { if (event.key === 'Escape') closeMenu(); });
  document.getElementById('theme-toggle').addEventListener('click', function () { const next = FT.Storage.getTheme() === 'dark' ? 'light' : 'dark'; FT.Storage.setTheme(next); applyTheme(); app.render(); });
  document.getElementById('profile-select').addEventListener('change',async function(event){try{await FT.Storage.switchProfile(event.target.value);app.render();}catch(error){FT.ui.toast(error.message,'error');updateProfileSelect();}});
  function applyTheme() { const theme = FT.Storage.getTheme(); document.documentElement.dataset.theme = theme; document.getElementById('theme-toggle').setAttribute('aria-label', 'Switch to ' + (theme === 'dark' ? 'light' : 'dark') + ' theme'); }
  function updateHistoryButtons() { document.getElementById('undo-button').disabled = !FT.Storage.canUndo(); document.getElementById('redo-button').disabled = !FT.Storage.canRedo(); }
  document.getElementById('undo-button').addEventListener('click', function () { FT.Storage.undo(); });
  document.getElementById('redo-button').addEventListener('click', function () { FT.Storage.redo(); });
  document.addEventListener('keydown', function (event) {
    const target = event.target, typing = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    if (typing || document.querySelector('dialog[open]')) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) FT.Storage.redo(); else FT.Storage.undo(); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') { event.preventDefault(); FT.Storage.redo(); }
  });
  let resizeTimer; window.addEventListener('resize', function () { clearTimeout(resizeTimer); resizeTimer = setTimeout(function () { initMenu(); app.render(); }, 120); });
  window.addEventListener('hashchange', function () { app._navigation = true; app.render(); });
  FT.Storage.subscribe(function () { updateHistoryButtons(); updateProfileSelect(); checkBackupReminder(); app.render(); });
  let installPrompt = null;
  function setPwaStatus(value) { window.FT.PWA.status=value; const status=document.getElementById('offline-status'); if(status)status.textContent=value==='active'?'Active — the app works offline':value==='registering'?'Registering… reload once':'Not supported'; }
  window.FT.PWA={status:'Not supported',ready:null};
  window.addEventListener('beforeinstallprompt', function (event) { event.preventDefault(); installPrompt = event; document.getElementById('install-button').hidden = false; });
  document.getElementById('install-button').addEventListener('click', async function () { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; this.hidden = true; });
  window.addEventListener('appinstalled', function () { installPrompt=null; document.getElementById('install-button').hidden=true; FT.ui.toast('Finance Tracker installed.','ok'); });
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    setPwaStatus('registering');
    window.FT.PWA.ready=navigator.serviceWorker.register('./sw.js').then(function (registration) {
      if (navigator.serviceWorker.controller) setPwaStatus('active');
      navigator.serviceWorker.ready.then(function () { setPwaStatus('active'); });
      return registration;
    }).catch(function () { setPwaStatus('not-supported'); });
  } else setPwaStatus('not-supported');
  buildNavigation(); applyTheme(); initMenu(); updateHistoryButtons(); updateProfileSelect(); checkBackupReminder(); app.render();
}());
