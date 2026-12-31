/*
 * liveprices.js — OPTIONAL live mutual fund NAVs.
 *
 * Off by default. It is the only feature that talks to the internet: when you press
 * "Refresh NAVs" it requests https://api.mfapi.in/mf/<schemeCode>/latest (a free public
 * AMFI-based service) for each mutual fund holding that has a scheme code and a unit count,
 * and sets value = units × NAV. Only scheme codes are sent — never amounts or personal data.
 *
 * Stocks are not covered: there is no free, browser-accessible price service that is
 * reliable enough. Use "Import Prices (CSV / Excel)" on the Investments tab for stocks.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const BASE = 'https://api.mfapi.in/mf';
  const TIMEOUT_MS = 10000;

  const enabled = (state = FT.Storage.state) => !!(state.settings && state.settings.livePrices === true);

  /** Parse an mfapi.in "latest" response → { nav, date: 'YYYY-MM-DD' } or null. */
  function parseNav(json) {
    const row = json && Array.isArray(json.data) ? json.data[0] : null;
    if (!row) return null;
    const nav = Number(row.nav);
    const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(row.date || ''));
    if (!(nav > 0) || !m) return null;
    return { nav, date: `${m[3]}-${m[2]}-${m[1]}` };
  }

  async function getJson(url, fetchFn) {
    const f = fetchFn || (typeof fetch === 'function' ? fetch : null);
    if (!f) throw new Error('This browser cannot fetch prices.');
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
    try {
      const res = await f(url, ctl ? { signal: ctl.signal } : undefined);
      if (!res.ok) throw new Error(`Price service answered ${res.status}.`);
      return await res.json();
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('The price service did not answer in time.');
      if (e instanceof TypeError) throw new Error('Could not reach the price service (offline, or the browser blocked the request).');
      throw e;
    } finally { if (timer) clearTimeout(timer); }
  }

  /** Holdings that can be refreshed. */
  const trackable = (state) => state.investments.filter((i) => i.type === 'mutual-fund' && i.schemeCode && i.units > 0);

  /**
   * Fetch the latest NAV for every trackable fund and update value = units × NAV in one change.
   * Returns { updated, failed: [{name, error}] }.
   */
  async function refresh(fetchFn) {
    const S = FT.Storage;
    if (!enabled()) throw new Error('Turn on live prices first.');
    const list = trackable(S.state);
    if (!list.length) throw new Error('Add a scheme code and unit count to a mutual fund holding first.');
    const results = await Promise.all(list.map(async (i) => {
      try {
        const nav = parseNav(await getJson(`${BASE}/${encodeURIComponent(i.schemeCode)}/latest`, fetchFn));
        if (!nav) throw new Error('No NAV in the response — check the scheme code.');
        return { id: i.id, name: i.name, nav };
      } catch (e) { return { id: i.id, name: i.name, error: e.message }; }
    }));
    const ok = results.filter((r) => !r.error);
    if (ok.length) {
      S.commit((s) => {
        ok.forEach((r) => {
          const h = s.investments.find((x) => x.id === r.id);
          if (!h) return;
          h.value = Math.round(h.units * r.nav.nav * 100) / 100;
          h.navDate = r.nav.date;
        });
      });
    }
    return { updated: ok.length, failed: results.filter((r) => r.error).map((r) => ({ name: r.name, error: r.error })) };
  }

  /** Search funds by name → [{ schemeCode, schemeName }] (max 40). */
  async function search(query, fetchFn) {
    const q = String(query || '').trim();
    if (q.length < 3) throw new Error('Type at least 3 letters of the fund name.');
    const data = await getJson(`${BASE}/search?q=${encodeURIComponent(q)}`, fetchFn);
    return (Array.isArray(data) ? data : []).slice(0, 40).map((x) => ({ schemeCode: String(x.schemeCode), schemeName: String(x.schemeName) }));
  }

  /* ------------------------------ UI (used by the Investments tab) ------------------------------ */

  function panel(state) {
    const { esc } = FT.ui;
    const on = enabled(state), n = trackable(state).length;
    return `<div class="panel" id="live-prices"><h3>Live mutual fund prices <span class="muted small">(optional)</span></h3>
      ${on ? `<p>Live prices are <strong>on</strong>. ${n ? `${n} fund${n === 1 ? ' is' : 's are'} set up for NAV updates.` : 'No fund has a scheme code and unit count yet — edit a mutual fund and fill both in.'}</p>
        <div class="btn-row"><button class="btn primary" data-action="lp-refresh" ${n ? '' : 'disabled'}>↻ Refresh NAVs</button>
          <button class="btn" data-action="lp-find">Find a scheme code…</button><button class="btn" data-action="lp-off">Turn off</button></div>`
      : `<p>Off by default so the app never contacts the internet on its own. Turning it on lets you press a button to fetch the latest NAV for mutual funds you have entered a scheme code and units for.</p>
        <button class="btn" data-action="lp-on">Turn on…</button>`}
      <p class="muted small">When used, the app contacts <strong>${esc('api.mfapi.in')}</strong> (a free public service based on AMFI data) and sends only fund scheme codes — no amounts or personal data. NAVs are end-of-day and published by the fund houses; the value shown is units × NAV and may differ slightly from your statement.
        Stocks are not supported (use the CSV price import).</p></div>`;
  }

  function handle(action) {
    const S = FT.Storage, { toast } = FT.ui;
    if (action === 'lp-on') {
      if (confirm('Turn on live prices?\n\nWhen you press "Refresh NAVs", this app will contact api.mfapi.in with your funds\' scheme codes (no amounts or personal data). It never does this by itself.')) {
        S.commit((s) => { s.settings = Object.assign({}, s.settings, { livePrices: true }); }, { noUndo: true });
      }
    } else if (action === 'lp-off') {
      S.commit((s) => { s.settings = Object.assign({}, s.settings, { livePrices: false }); }, { noUndo: true });
    } else if (action === 'lp-refresh') {
      toast('Fetching NAVs…');
      refresh().then((r) => {
        toast(r.failed.length ? `Updated ${r.updated}, failed ${r.failed.length}: ${r.failed.map((f) => f.name + ' — ' + f.error).join('; ')}` : `Updated ${r.updated} fund${r.updated === 1 ? '' : 's'}`, r.failed.length ? 'error' : 'ok');
      }).catch((e) => toast(e.message, 'error'));
    } else if (action === 'lp-find') {
      FT.ui.openForm({
        title: 'Find a mutual fund', submitLabel: 'Search',
        fields: [{ name: 'q', label: 'Fund name (e.g. "axis bluechip direct growth")', type: 'text', required: true }],
        onSubmit(v) {
          search(v.q).then((list) => {
            if (!list.length) return toast('No funds found — try fewer words.', 'error');
            const funds = S.state.investments.filter((i) => i.type === 'mutual-fund');
            if (!funds.length) return toast('Add a mutual fund holding first, then link it to a scheme.', 'error');
            FT.ui.openForm({
              title: 'Link scheme to holding', submitLabel: 'Link',
              fields: [
                { name: 'code', label: 'Scheme', type: 'select', value: list[0].schemeCode, options: list.map((x) => ({ value: x.schemeCode, label: `${x.schemeName} (${x.schemeCode})` })) },
                { name: 'holding', label: 'Holding', type: 'select', value: funds[0].id, options: funds.map((f) => ({ value: f.id, label: f.name })) }
              ],
              onSubmit(w) { S.commit((s) => { const h = s.investments.find((x) => x.id === w.holding); if (h) h.schemeCode = String(w.code); }); toast('Linked — now set the units on that holding and refresh.'); }
            });
          }).catch((e) => toast(e.message, 'error'));
        }
      });
    }
  }

  FT.LivePrices = { enabled, parseNav, trackable, refresh, search, panel, handle };
})();
