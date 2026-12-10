(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  const API = 'https://api.mfapi.in/mf/';

  function trackable(state) {
    return (state && Array.isArray(state.investments) ? state.investments : []).filter(function (item) {
      return item.type === 'mutual-fund' && /^\d+$/.test(String(item.schemeCode || '')) && Number(item.units) > 0;
    });
  }

  function parseNav(json) {
    if (!json || !Array.isArray(json.data) || !json.data.length || !json.data[0]) return null;
    const item = json.data[0], nav = Number(item.nav), match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(item.date || ''));
    if (!Number.isFinite(nav) || nav <= 0 || !match) return null;
    const day = Number(match[1]), month = Number(match[2]), year = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return { nav: nav, date: year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0') };
  }

  function networkMessage(error) {
    if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) return 'The request timed out. Check your connection and try again.';
    return 'The request failed; you may be offline, or the browser blocked the request.';
  }

  async function request(url, fetchFn) {
    const fetcher = fetchFn || window.fetch;
    if (typeof fetcher !== 'function') throw new Error('Fetch is unavailable in this browser.');
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer;
    try {
      const timeout = new Promise(function (_, reject) {
        timer = setTimeout(function () {
          if (controller) controller.abort();
          const error = new Error('Request timed out'); error.name = 'AbortError'; reject(error);
        }, 10000);
      });
      const response = await Promise.race([fetcher(url, controller ? { signal: controller.signal } : {}), timeout]);
      if (!response || response.ok === false) throw new Error('HTTP request failed');
      return await response.json();
    } finally { clearTimeout(timer); }
  }

  async function search(query, fetchFn) {
    const text = String(query || '').trim();
    if (text.replace(/[^a-z]/gi, '').length < 3) throw new Error('Enter at least 3 letters to search for a scheme.');
    try {
      const json = await request(API + 'search?q=' + encodeURIComponent(text), fetchFn);
      return (Array.isArray(json) ? json : []).slice(0, 40).map(function (item) {
        return { schemeCode: String(item && item.schemeCode || '').replace(/\D/g, ''), schemeName: String(item && item.schemeName || '') };
      }).filter(function (item) { return item.schemeCode && item.schemeName; });
    } catch (error) { throw new Error(networkMessage(error)); }
  }

  async function refresh(fetchFn) {
    const state = FT.Storage.state;
    if (!state.settings || state.settings.livePrices !== true) return { updated: 0, failures: [], refused: true, message: 'Turn on live NAVs before refreshing.' };
    const funds = trackable(state);
    if (!funds.length) return { updated: 0, failures: [], refused: true, message: 'Add a mutual fund with a scheme code and units first.' };
    const results = await Promise.all(funds.map(async function (fund) {
      try {
        const nav = parseNav(await request(API + encodeURIComponent(fund.schemeCode) + '/latest', fetchFn));
        if (!nav) throw new Error('The NAV response had no valid value or date.');
        return { id: fund.id, nav: nav };
      } catch (error) {
        return { id: fund.id, name: fund.name || 'Unnamed fund', error: error.message === 'The NAV response had no valid value or date.' ? error.message : networkMessage(error) };
      }
    }));
    const successes = results.filter(function (result) { return !!result.nav; });
    if (successes.length) FT.Storage.commit(function (draft) {
      successes.forEach(function (result) {
        const fund = draft.investments.find(function (item) { return item.id === result.id; });
        if (!fund) return;
        fund.value = Math.round((Number(fund.units) * result.nav.nav + Number.EPSILON) * 100) / 100;
        fund.navDate = result.nav.date;
      });
    });
    const failures = results.filter(function (result) { return !!result.error; });
    return { updated: successes.length, failures: failures, refused: false, message: failures.length ? failures.map(function (item) { return item.name + ': ' + item.error; }).join(' ') : '' };
  }

  function render(root) {
    const enabled = !!(FT.Storage.state.settings && FT.Storage.state.settings.livePrices === true);
    root.innerHTML = '<section class="panel" aria-labelledby="live-nav-heading"><h2 id="live-nav-heading">Mutual fund NAVs</h2>' +
      '<p>Live NAVs are optional and off by default. Refresh sends only the linked mutual fund scheme codes to MFAPI; searching sends your search text when you choose Find a scheme code. No prices are fetched in the background. Stocks are not covered here; use the CSV price import instead.</p>' +
      '<p>Current setting: <strong>' + (enabled ? 'On' : 'Off') + '</strong></p><div class="button-row">' +
      (enabled ? '<button type="button" class="button secondary" id="nav-off">Turn off</button>' : '<button type="button" class="button secondary" id="nav-on">Turn on</button>') +
      '<button type="button" class="button primary" id="nav-refresh">Refresh NAVs</button><button type="button" class="button secondary" id="nav-search">Find a scheme code</button></div>' +
      '<p id="nav-status" role="status" aria-live="polite"></p></section>';
    const status = root.querySelector('#nav-status');
    const refreshButton = root.querySelector('#nav-refresh');
    if (!enabled) refreshButton.disabled = true;
    const on = root.querySelector('#nav-on'), off = root.querySelector('#nav-off');
    if (on) on.addEventListener('click', function () {
      if (!window.confirm('Turn on optional mutual fund NAV refresh? When you press Refresh NAVs, only linked scheme codes are sent to MFAPI.')) return;
      FT.Storage.commit(function (draft) { draft.settings.livePrices = true; }); render(root);
    });
    if (off) off.addEventListener('click', function () { FT.Storage.commit(function (draft) { draft.settings.livePrices = false; }); render(root); });
    refreshButton.addEventListener('click', async function () {
      status.textContent = 'Refreshing NAVs...'; refreshButton.disabled = true;
      try {
        const result = await refresh();
        status.textContent = result.refused ? result.message : result.updated + ' fund(s) updated.' + (result.message ? ' ' + result.message : '');
      } catch (error) { status.textContent = error.message || 'Could not refresh NAVs. Try again.'; }
      finally { refreshButton.disabled = false; }
    });
    root.querySelector('#nav-search').addEventListener('click', startSearch);
  }

  function startSearch() {
    const funds = (FT.Storage.state.investments || []).filter(function (item) { return item.type === 'mutual-fund'; });
    if (!funds.length) { FT.ui.toast('Add a mutual fund holding before linking a scheme.', 'error'); return; }
    FT.ui.openForm({ title: 'Find a mutual fund scheme', fields: [
      { name: 'holdingId', label: 'Holding', type: 'select', required: true, options: funds.map(function (fund) { return { value: fund.id, label: fund.name || 'Unnamed mutual fund' }; }) },
      { name: 'query', label: 'Scheme name or fund house', type: 'text', required: true, hint: 'Enter at least 3 letters. This text is sent to MFAPI for this search.' }
    ], onSubmit: async function (values) {
      try {
        const matches = await search(values.query);
        if (!matches.length) { FT.ui.toast('No matching schemes were found.', 'error'); return; }
        FT.ui.openForm({ title: 'Choose the matching scheme', fields: [
          { name: 'schemeCode', label: 'Scheme', type: 'select', required: true, options: matches.map(function (item) { return { value: item.schemeCode, label: item.schemeName + ' (' + item.schemeCode + ')' }; }) }
        ], onSubmit: function (choice) {
          FT.Storage.commit(function (draft) {
            const holding = draft.investments.find(function (item) { return item.id === values.holdingId && item.type === 'mutual-fund'; });
            if (holding) holding.schemeCode = choice.schemeCode;
          });
        } });
      } catch (error) { FT.ui.toast(error.message, 'error'); }
    } });
  }

  FT.LivePrices = { trackable: trackable, parseNav: parseNav, search: search, refresh: refresh, render: render };
}());
