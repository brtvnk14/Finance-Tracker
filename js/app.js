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
        input.id = id; input.name = field.name || id; input.required = !!field.required; label.appendChild(input);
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
  groups.forEach(function (group) { group[1].forEach(function (entry) { app.register({ id: entry[0], label: entry[1], render: function (root) { root.innerHTML = '<section class="panel placeholder"><p class="eyebrow">' + esc(entry[1]) + '</p><h1>' + esc(entry[1]) + '</h1><p>Coming in a later part</p></section>'; } }); }); });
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
  FT.Storage.subscribe(function () { updateHistoryButtons(); app.render(); });
  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', function (event) { event.preventDefault(); installPrompt = event; document.getElementById('install-button').hidden = false; });
  document.getElementById('install-button').addEventListener('click', async function () { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; this.hidden = true; });
  buildNavigation(); applyTheme(); initMenu(); updateHistoryButtons(); app.render();
}());
