/*
 * autobackup.js — automatic backups to a folder you choose (File System Access API).
 *
 * Supported in Chromium browsers (Chrome, Edge) on https:// or http://localhost; elsewhere the
 * feature reports "not supported" and manual backups keep working.
 *
 * After a change, a backup of the ACTIVE profile is written (at most every few minutes) to
 * finance-tracker-<profile>-auto-YYYY-MM-DD.json — one file per day, overwritten during the day;
 * the newest KEEP files are kept. Files are plain JSON, so pick a private folder.
 * Browsers make you re-confirm folder access after a restart: use "Allow access" on the Data tab.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const DB_NAME = 'financeTracker.autobackup';   // removed by Storage.eraseEverything()
  const STORE = 'kv', DIR_KEY = 'dir';
  const LAST_KEY = 'financeTracker.autoBackup.last';
  const DELAY_MS = 30 * 1000;          // wait for edits to settle
  const MIN_GAP_MS = 5 * 60 * 1000;    // never write more often than this
  const KEEP = 7;                      // dated files kept per profile

  let timer = null, running = false, lastError = '';

  const supported = () => typeof window.showDirectoryPicker === 'function' && !!window.indexedDB;

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function kv(mode, fn) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const r = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(r && r.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  const getHandle = () => kv('readonly', (s) => s.get(DIR_KEY));
  const setHandle = (h) => kv('readwrite', (s) => s.put(h, DIR_KEY));
  const clearHandle = () => kv('readwrite', (s) => s.delete(DIR_KEY));

  const lastRun = () => { try { const v = localStorage.getItem(LAST_KEY); return v ? new Date(v) : null; } catch (e) { return null; } };

  async function permission(handle, ask) {
    const opts = { mode: 'readwrite' };
    if ((await handle.queryPermission(opts)) === 'granted') return 'granted';
    return ask ? handle.requestPermission(opts) : 'prompt';
  }

  /** { supported, enabled, folder, permission: 'granted'|'prompt'|'denied', last, error } */
  async function status() {
    const out = { supported: supported(), enabled: false, folder: '', permission: 'prompt', last: lastRun(), error: lastError };
    if (!out.supported) return out;
    try {
      const h = await getHandle();
      if (h) { out.enabled = true; out.folder = h.name; out.permission = await permission(h, false); }
    } catch (e) { out.error = e.message; }
    return out;
  }

  /** Ask the user for a folder (must be called from a click). */
  async function choose() {
    if (!supported()) throw new Error('Your browser cannot write to folders. Use Chrome or Edge, or keep using manual backups.');
    let h;
    try { h = await window.showDirectoryPicker({ id: 'finance-tracker-backups', mode: 'readwrite' }); }
    catch (e) { if (e && e.name === 'AbortError') return false; throw e; }
    await setHandle(h);
    lastError = '';
    await runNow();
    return true;
  }

  /** Re-confirm access to the saved folder (must be called from a click). */
  async function allowAccess() {
    const h = await getHandle();
    if (!h) throw new Error('No backup folder chosen yet.');
    const p = await permission(h, true);
    if (p !== 'granted') throw new Error('Access to the folder was not granted.');
    lastError = '';
    await runNow();
  }

  async function disable() { clearTimeout(timer); timer = null; try { await clearHandle(); } catch (e) { /* ignore */ } try { localStorage.removeItem(LAST_KEY); } catch (e) { /* ignore */ } }

  /** Write a backup now. Resolves to the file name, or null when it could not run. */
  async function runNow() {
    if (running || !supported() || !FT.Storage || !FT.Storage.state) return null;
    running = true;
    try {
      const h = await getHandle();
      if (!h) return null;
      if ((await permission(h, false)) !== 'granted') { lastError = 'Folder access needs to be allowed again.'; return null; }
      const name = FT.Storage.backupFileName('.json', 'auto'); // finance-tracker-<profile>-auto-YYYY-MM-DD.json
      const file = await h.getFileHandle(name, { create: true });
      const w = await file.createWritable();
      await w.write(JSON.stringify(FT.Storage.state, null, 2));
      await w.close();
      try { localStorage.setItem(LAST_KEY, new Date().toISOString()); } catch (e) { /* ignore */ }
      FT.Storage.markBackup();
      lastError = '';
      await prune(h, name);
      return name;
    } catch (e) {
      lastError = e && e.message ? e.message : String(e);
      console.warn('Auto-backup failed', e);
      return null;
    } finally { running = false; }
  }

  /** Keep only the newest KEEP dated files for this profile. */
  async function prune(dir, justWritten) {
    const prefix = justWritten.replace(/-auto-\d{4}-\d{2}-\d{2}\.json$/, '-auto-');
    const names = [];
    for await (const [n, entry] of dir.entries()) {
      if (entry.kind === 'file' && n.startsWith(prefix) && /-auto-\d{4}-\d{2}-\d{2}\.json$/.test(n)) names.push(n);
    }
    names.sort(); // dates sort lexicographically
    for (const n of names.slice(0, Math.max(0, names.length - KEEP))) { try { await dir.removeEntry(n); } catch (e) { /* ignore */ } }
  }

  function schedule() {
    if (!supported()) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const last = lastRun();
      if (last && Date.now() - last.getTime() < MIN_GAP_MS) { schedule(); return; } // try again later
      await runNow();
    }, DELAY_MS);
  }

  FT.AutoBackup = { supported, status, choose, allowAccess, disable, runNow, schedule, KEEP };
  if (FT.Storage && FT.Storage.subscribe) {
    // Only start scheduling once a folder exists, so users who never enable this pay nothing.
    FT.Storage.subscribe(() => { if (supported()) getHandle().then((h) => { if (h) schedule(); }).catch(() => { }); });
  }
})();
