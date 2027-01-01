/*
 * sheets.js — optional sync to YOUR Google Sheet through your own Apps Script web app
 * (see apps-script/Code.gs).
 *
 * - Off until you set it up on the Data tab. The only network address ever contacted is the
 *   script.google.com URL you enter.
 * - Everything is encrypted in the browser (AES-256, your password) before it is sent, so the
 *   sheet only holds ciphertext. This needs https:// or http://localhost.
 * - The web-app URL + token are the only protection of the stored blob: keep them private.
 *   They are saved in this browser's LocalStorage (not in your backups).
 * - Sync is manual (buttons), not on every change.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const CFG_PREFIX = 'financeTracker.sheets.';   // per profile; removed by Storage.eraseEverything()
  const DEVICE_KEY = 'financeTracker.deviceId';
  const URL_RE = /^https:\/\/script\.google\.com\/(?:macros\/s\/|a\/[^/]+\/(?:macros\/s\/|s\/))[^/?#]+\/exec\/?(?:\?.*)?$/;
  const TIMEOUT_MS = 60000;

  let sessionPw = '';   // kept in memory only, until the page is closed or reloaded

  const S = () => FT.Storage;
  const profileId = () => S().profiles().active;
  const profileName = () => (S().profiles().list.find((p) => p.id === profileId()) || {}).name || 'profile';

  function deviceId() {
    try {
      let d = localStorage.getItem(DEVICE_KEY);
      if (!d) { d = 'dev-' + Math.random().toString(36).slice(2, 8); localStorage.setItem(DEVICE_KEY, d); }
      return d;
    } catch (e) { return 'dev-unknown'; }
  }

  /* ------------------------------ settings ------------------------------ */

  function getCfg() {
    try { const c = JSON.parse(localStorage.getItem(CFG_PREFIX + profileId()) || 'null'); return c && c.url ? c : null; } catch (e) { return null; }
  }
  function setCfg(c) { localStorage.setItem(CFG_PREFIX + profileId(), JSON.stringify(c)); }
  function clearCfg() { try { localStorage.removeItem(CFG_PREFIX + profileId()); } catch (e) { /* ignore */ } sessionPw = ''; }

  const validUrl = (u) => URL_RE.test(String(u || '').trim().replace(/\/$/, ''));
  const defaultName = () => profileName().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'finance-tracker';
  const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');

  /** Validate and save the connection settings. Throws Error with a friendly message. */
  function save({ url, token, name }) {
    url = String(url || '').trim().replace(/\/+$/, ''); token = String(token || '').trim(); name = String(name || '').trim();
    if (!validUrl(url)) throw new Error('The web app URL must start with https://script.google.com/ and end with /exec.');
    if (token.length < 12) throw new Error('The token must be at least 12 characters (use "Generate" for a strong one).');
    if (!name) throw new Error('Choose a sync name.');
    const old = getCfg();
    // A different sheet / name means the remembered version no longer applies.
    const same = old && old.url === url && old.name === name;
    setCfg({ url, token, name, version: same ? old.version || 0 : 0, lastSync: same ? old.lastSync || '' : '' });
  }

  /* ------------------------------ network ------------------------------ */

  /** Send one request to the Apps Script web app. Returns the parsed reply (including { conflict: true }). */
  async function call(cfg, payload) {
    const body = JSON.stringify(Object.assign({ token: cfg.token, profile: cfg.name, device: deviceId() }, payload));
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
    let res, text;
    try {
      // text/plain avoids a CORS preflight, which Apps Script cannot answer.
      res = await window.fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, redirect: 'follow', signal: ctl ? ctl.signal : undefined });
      text = await res.text();
    } catch (e) {
      throw new Error(e && e.name === 'AbortError' ? 'Google did not answer in time. Try again.' : 'Could not reach Google (offline, blocked by an extension, or a wrong URL).');
    } finally { if (timer) clearTimeout(timer); }
    if (res && typeof res.status === 'number' && res.status >= 400) {
      throw new Error('Google rejected the request (HTTP ' + res.status + '). Check deployment access and the web app URL.');
    }
    let json;
    try { json = JSON.parse(text); } catch (e) {
      throw new Error('Google did not return sync data. Check that the web app is deployed with “Who has access: Anyone” and that the URL ends in /exec.');
    }
    if (!json.ok && !json.conflict) {
      const message = String(json.error || 'Sync failed.');
      if (/set a token/i.test(message)) {
        throw new Error('Google rejected the request because TOKEN is not configured in Apps Script. Open Apps Script → Project Settings → Script properties, add TOKEN with at least 12 characters (or replace the TOKEN constant), then create a new deployment and try Test connection again.');
      }
      throw new Error(message);
    }
    return json;
  }

  const needCfg = () => { const c = getCfg(); if (!c) throw new Error('Set up Google Sheets sync first.'); return c; };
  const needCrypto = () => { if (!S().hasCrypto()) throw new Error('Sync encrypts your data, which needs https:// or http://localhost — not a plain file.'); };
  const touch = (cfg, version) => { cfg.version = version; cfg.lastSync = new Date().toISOString(); setCfg(cfg); };

  /** Ask the sheet about the stored copy (also tests the URL and token). */
  async function test() { return call(needCfg(), { action: 'info' }); }

  /** Upload the active profile (encrypted). Returns { ok, version } or { conflict: true, remote }. */
  async function push(password, { force = false, iterations } = {}) {
    needCrypto();
    const cfg = needCfg();
    const data = await S().encryptBackup(password, S().state, iterations);
    const r = await call(cfg, { action: 'push', data, baseVersion: cfg.version || 0, force });
    if (r.conflict) return { conflict: true, remote: { version: r.version, updatedAt: r.updatedAt, device: r.device } };
    touch(cfg, r.version);
    return { ok: true, version: r.version };
  }

  /** Download and apply the stored copy. mode: 'merge' or 'replace'. Returns { added, version }. */
  async function pull(password, mode = 'merge') {
    needCrypto();
    const cfg = needCfg();
    const r = await call(cfg, { action: 'pull' });
    if (!r.version || !r.data) throw new Error(`The sheet has no data for “${cfg.name}” yet.`);
    const obj = await S().parseBackupText(r.data, password);       // throws "Wrong password" before anything changes
    const added = S().applyBackup(obj, mode);
    touch(cfg, r.version);
    return { added, version: r.version, updatedAt: r.updatedAt, device: r.device };
  }

  /**
   * "Sync now": if the sheet holds changes we have not seen, merge them in first; then upload the result.
   * Returns { pulled: added|null, pushed: true } or { conflict: true, remote }.
   */
  async function sync(password, opts = {}) {
    const cfg = needCfg();
    const info = await call(cfg, { action: 'info' });
    let pulled = null;
    if (info.version > 0 && info.version !== (cfg.version || 0)) pulled = (await pull(password, 'merge')).added || {};
    const r = await push(password, opts);
    if (r.conflict) return r;
    return { pulled, pushed: true, version: r.version };
  }

  /** Remove this sync name's data from the sheet. */
  async function remove() { const cfg = needCfg(); await call(cfg, { action: 'delete' }); touch(cfg, 0); cfg.lastSync = ''; setCfg(cfg); }

  /* ------------------------------ Data tab panel ------------------------------ */

  const fmtTime = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };

  /** Run `fn(password)` with the password from memory or a prompt. */
  function withPassword(title, firstTime, fn, extraFields = []) {
    const go = (pw, v) => {
      FT.ui.toast('Working…');
      Promise.resolve(fn(pw, v)).catch((e) => FT.ui.toast(e.message, 'error')).then(() => FT.App.render());
    };
    if (sessionPw && !extraFields.length) return go(sessionPw, {});
    FT.ui.openForm({
      title, submitLabel: 'Continue',
      fields: [
        { name: 'pw', label: 'Encryption password', type: 'password', required: true,
          hint: firstTime ? 'Choose a password and use the SAME one on every device. It cannot be recovered.' : 'The password you used when uploading.' },
        ...(firstTime ? [{ name: 'again', label: 'Repeat password', type: 'password', required: true }] : []),
        ...extraFields,
        { name: 'remember', label: 'Remember it until I close the app?', type: 'select', value: 'no', options: [{ value: 'no', label: 'No — ask every time' }, { value: 'yes', label: 'Yes (kept in memory only)' }] }
      ],
      onSubmit(v) {
        if (v.pw.length < 6) throw new Error('Use at least 6 characters.');
        if (firstTime && v.pw !== v.again) throw new Error('The two passwords do not match.');
        if (v.remember === 'yes') sessionPw = v.pw;
        go(v.pw, v);
      }
    });
  }

  function resultText(r) {
    const parts = r.pulled ? Object.entries(r.pulled).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`) : [];
    return (r.pulled ? (parts.length ? `Merged ${parts.join(', ')} from the sheet. ` : 'Sheet had nothing new. ') : '') + 'Uploaded.';
  }

  function resolveConflict(remote, pw) {
    FT.ui.openForm({
      title: 'The sheet changed since your last sync', submitLabel: 'Continue',
      fields: [{ name: 'choice', label: `Newer data in the sheet${remote.device ? ' from ' + remote.device : ''}${remote.updatedAt ? ' (' + fmtTime(remote.updatedAt) + ')' : ''}. What now?`, type: 'select', value: 'merge',
        options: [{ value: 'merge', label: 'Merge it into this device, then upload the result (recommended)' },
          { value: 'overwrite', label: 'Overwrite the sheet with this device\'s data' }] }],
      onSubmit(v) {
        FT.ui.toast('Working…');
        const run = v.choice === 'overwrite' ? push(pw, { force: true }).then(() => 'Sheet overwritten.') : sync(pw).then((r) => (r.conflict ? 'The sheet changed again — try once more.' : resultText(r)));
        run.then((m) => FT.ui.toast(m)).catch((e) => FT.ui.toast(e.message, 'error')).then(() => FT.App.render());
      }
    });
  }

  function settingsForm(cfg) {
    FT.ui.openForm({
      title: cfg ? 'Sync settings' : 'Connect Google Sheets',
      fields: [
        { name: 'url', label: 'Web app URL (ends in /exec)', type: 'text', required: true, value: cfg ? cfg.url : '' },
        { name: 'token', label: 'Token (same as TOKEN in the script)', type: 'password', required: true, value: cfg ? cfg.token : '',
          hint: 'Stored in this browser only. Anyone with the URL and token can read or overwrite the encrypted data.' },
        { name: 'name', label: 'Sync name', type: 'text', required: true, value: cfg ? cfg.name : defaultName(),
          hint: 'Use the same name on every device that should share this data (a profile’s id differs between devices).' }
      ],
      onSubmit(v) { save(v); FT.ui.toast('Saved'); FT.App.render(); }
    });
  }

  function paint(box) {
    if (!box) return;
    const { esc } = FT.ui;
    const cfg = getCfg();
    const cryptoOk = S().hasCrypto();

    if (!cfg) {
      box.innerHTML = `<h3>Google Sheets sync <span class="tag">optional</span></h3>
        <p>Keep an <strong>encrypted</strong> copy of this profile in a Google Sheet in <em>your own</em> Google account, and share it between devices. Off by default; nothing is sent until you connect.</p>
        <ol class="small">
          <li>Create a new Google Sheet, then open <strong>Extensions → Apps Script</strong>.</li>
          <li>Replace the code with the contents of <a href="apps-script/Code.gs.js" target="_blank" rel="noopener">apps-script/Code.gs.js</a> (in this project). Set <code>TOKEN</code> to a long random string, or in <strong>Project Settings → Script properties</strong> add a property named <code>TOKEN</code> with at least 12 characters.
            <button class="btn sm" data-sheets="token">Generate a token</button> <span id="sheets-token" class="muted"></span></li>
          <li><strong>Deploy → New deployment → Web app</strong>: Execute as <em>Me</em>, Who has access <em>Anyone</em>. Authorize, then copy the <em>Web app URL</em>.</li>
          <li>Click <strong>Connect</strong> below and paste the URL and the same token.</li>
        </ol>
        ${cryptoOk ? '' : '<p class="neg small">Sync needs this page to be served over https:// or http://localhost (it encrypts your data first).</p>'}
        <button class="btn primary" data-sheets="connect">Connect…</button>
        <p class="muted small">Privacy: only encrypted text leaves your browser, and only to the script.google.com address you enter. Google can see that the sheet exists and its size, not your data.</p>`;
    } else {
      box.innerHTML = `<h3>Google Sheets sync <span class="tag saving">connected</span></h3>
        <p>Sync name <strong>${esc(cfg.name)}</strong> · ${cfg.lastSync ? `last synced <strong>${esc(fmtTime(cfg.lastSync))}</strong> (version ${cfg.version})` : 'not synced yet'}.</p>
        <div class="btn-row">
          <button class="btn primary" data-sheets="sync" ${cryptoOk ? '' : 'disabled'} title="Merge newer changes from the sheet, then upload">⇅ Sync now</button>
          <button class="btn" data-sheets="upload" ${cryptoOk ? '' : 'disabled'} title="Replace the sheet's copy with this device's data">⬆ Upload (overwrite sheet)</button>
          <button class="btn" data-sheets="download" ${cryptoOk ? '' : 'disabled'}>⬇ Download…</button>
          <button class="btn" data-sheets="test">Test connection</button>
          <button class="btn" data-sheets="settings">Settings</button>
          <button class="btn danger" data-sheets="disconnect">Disconnect</button>
        </div>
        ${cryptoOk ? '' : '<p class="neg small">Syncing needs https:// or http://localhost.</p>'}
        <p class="muted small"><strong>Sync now</strong> adds what is missing in either direction and keeps your current version of anything that clashes. Merging cannot carry <em>deletions</em> between devices: to make a deletion stick, use <strong>Upload</strong> on the device where you deleted, then <strong>Download → Replace</strong> on the others.
          Sync is manual, and a restore or merge can be undone with ↶ Undo. <a href="#" data-sheets="wipe">Remove this data from the sheet</a>.</p>`;
    }

    box.onclick = (e) => {
      const b = e.target.closest('[data-sheets]');
      if (!b || b.disabled) return;
      e.preventDefault();
      const act = b.dataset.sheets;
      const c = getCfg();
      switch (act) {
        case 'token': box.querySelector('#sheets-token').textContent = randomToken() + '  ← copy this into the script and into the Connect form'; return;
        case 'connect': case 'settings': return settingsForm(c);
        case 'disconnect':
          if (confirm('Disconnect from the sheet? The data already in the sheet stays there.')) { clearCfg(); FT.ui.toast('Disconnected'); FT.App.render(); }
          return;
        case 'test':
          FT.ui.toast('Testing…');
          return test().then((r) => FT.ui.toast(r.version ? `Connected. The sheet has version ${r.version}${r.updatedAt ? ' from ' + fmtTime(r.updatedAt) : ''}${r.device ? ' (' + r.device + ')' : ''}.` : 'Connected. The sheet has no data for this sync name yet.'))
            .catch((err) => FT.ui.toast(err.message, 'error'));
        case 'sync':
          return withPassword('Sync now', !c.version, async (pw) => {
            const r = await sync(pw);
            if (r.conflict) return resolveConflict(r.remote, pw);
            FT.ui.toast(resultText(r));
          });
        case 'upload':
          return withPassword('Upload (overwrite sheet)', !c.version, async (pw) => {
            if (!confirm('Replace the copy in the sheet with this device\'s data? Changes made on other devices that were not synced here will be lost.')) return;
            await push(pw, { force: true }); FT.ui.toast('Uploaded.');
          });
        case 'download':
          return withPassword('Download from sheet', false, async (pw, v) => {
            const r = await pull(pw, (v && v.mode) || 'merge');
            const parts = r.added ? Object.entries(r.added).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`) : [];
            FT.ui.toast(r.added ? (parts.length ? 'Merged ' + parts.join(', ') : 'Nothing new to merge') : 'Replaced this profile with the sheet\'s copy (↶ Undo to revert)');
          }, [{ name: 'mode', label: 'How?', type: 'select', value: 'merge', options: [{ value: 'merge', label: 'Merge — add what is missing, keep what I have' }, { value: 'replace', label: 'Replace everything in this profile' }] }]);
        case 'wipe':
          if (confirm('Delete this sync name\'s data from the sheet? Your data on this device is not affected.')) remove().then(() => { FT.ui.toast('Removed from the sheet'); FT.App.render(); }).catch((err) => FT.ui.toast(err.message, 'error'));
      }
    };
  }

  FT.Sheets = { getCfg, save, clearCfg, validUrl, call, test, push, pull, sync, remove, paint, forgetPassword: () => { sessionPw = ''; } };
})();
