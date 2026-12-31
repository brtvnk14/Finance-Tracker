/*
 * lock.js — optional passcode lock.
 *
 * The passcode is stored only as a salted, iterated SHA-256 hash. The app asks for
 * it on start, after the idle timeout, and when you press "Lock".
 *
 * IMPORTANT: this is a privacy screen, not encryption. The data in the browser's
 * IndexedDB is NOT encrypted, and backups are plain JSON — someone with access to
 * your browser profile and developer tools could still read it.
 */
(function () {
  'use strict';
  const FT = (window.FT = window.FT || {});

  const KEY = 'financeTracker.lock';
  const ROUNDS = 20000;

  /* ------------------------------ SHA-256 (sync, pure JS) ------------------------------ */

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  const ror = (x, n) => (x >>> n) | (x << (32 - n));

  /** SHA-256 of a Uint8Array → Uint8Array(32). */
  function sha256(bytes) {
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const len = bytes.length;
    const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
    padded.set(bytes);
    padded[len] = 0x80;
    const dv = new DataView(padded.buffer);
    dv.setUint32(padded.length - 4, (len * 8) >>> 0);
    dv.setUint32(padded.length - 8, Math.floor((len * 8) / 4294967296));
    const w = new Uint32Array(64);
    for (let i = 0; i < padded.length; i += 64) {
      for (let t = 0; t < 16; t++) w[t] = dv.getUint32(i + t * 4);
      for (let t = 16; t < 64; t++) {
        const s0 = ror(w[t - 15], 7) ^ ror(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        const s1 = ror(w[t - 2], 17) ^ ror(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let t = 0; t < 64; t++) {
        const S1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
        const S0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      [a, b, c, d, e, f, g, h].forEach((v, k) => { H[k] = (H[k] + v) >>> 0; });
    }
    const out = new Uint8Array(32);
    const odv = new DataView(out.buffer);
    H.forEach((v, k) => odv.setUint32(k * 4, v));
    return out;
  }

  const utf8 = (s) => new TextEncoder().encode(s);
  const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');

  /** Salted, iterated hash of a passcode (hex). */
  function hashPass(pass, salt) {
    let h = sha256(utf8(`${salt}:${pass}`));
    const s = utf8(salt);
    for (let i = 0; i < ROUNDS; i++) { const buf = new Uint8Array(h.length + s.length); buf.set(h); buf.set(s, h.length); h = sha256(buf); }
    return hex(h);
  }

  /* ------------------------------ Config ------------------------------ */

  function cfg() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function saveCfg(c) { localStorage.setItem(KEY, JSON.stringify(c)); }
  const isEnabled = () => !!cfg();

  function setPasscode(pass) {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const old = cfg();
    saveCfg({ salt, hash: hashPass(pass, salt), idleMin: old ? old.idleMin : 10 });
    startIdle();
  }
  function verify(pass) { const c = cfg(); return !!c && hashPass(pass, c.salt) === c.hash; }
  function remove() { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } stopIdle(); updateButton(); }
  const idleMinutes = () => { const c = cfg(); return c ? c.idleMin : 10; };
  function setIdleMinutes(m) { const c = cfg(); if (c) { c.idleMin = m; saveCfg(c); startIdle(); } }

  /* ------------------------------ Lock screen ------------------------------ */

  let overlay = null;
  let failures = 0, blockedUntil = 0;

  /** Show the lock screen; resolves when the correct passcode is entered. */
  function lock() {
    if (overlay) return overlay.promise;
    const el = document.createElement('div');
    el.id = 'lock-screen';
    el.innerHTML = `<form class="lock-box" autocomplete="off">
      <div style="font-size:2.4rem">🔒</div><h2>Finance Tracker is locked</h2>
      <input type="password" id="lock-pass" placeholder="Passcode" autocomplete="current-password" aria-label="Passcode">
      <div class="form-error" id="lock-err" role="alert"></div>
      <button class="btn primary" type="submit" style="width:100%">Unlock</button>
      <button class="btn sm" type="button" id="lock-forgot" style="margin-top:.8rem">Forgot passcode?</button></form>`;
    document.body.appendChild(el);
    document.body.classList.add('is-locked');
    const input = el.querySelector('#lock-pass'), err = el.querySelector('#lock-err');
    input.focus();

    const promise = new Promise((resolve) => {
      el.querySelector('form').onsubmit = (e) => {
        e.preventDefault();
        const wait = blockedUntil - Date.now();
        if (wait > 0) { err.textContent = `Too many attempts — try again in ${Math.ceil(wait / 1000)}s.`; return; }
        if (verify(input.value)) {
          failures = 0; el.remove(); overlay = null; document.body.classList.remove('is-locked'); startIdle(); resolve();
        } else {
          failures++;
          if (failures >= 3) blockedUntil = Date.now() + Math.min(60000, 1000 * Math.pow(2, failures - 3));
          err.textContent = 'Wrong passcode.';
          input.value = ''; input.focus();
        }
      };
      el.querySelector('#lock-forgot').onclick = () => {
        if (confirm('The passcode cannot be recovered. You can erase ALL Finance Tracker data in this browser and start over. Erase everything?')) {
          FT.Storage.eraseEverything().then(() => location.reload());
        }
      };
    });
    overlay = { el, promise };
    return promise;
  }

  /** Called at start-up: resolves immediately if no passcode is set. */
  function gate() { return isEnabled() ? lock() : Promise.resolve(); }

  /* ------------------------------ Idle auto-lock + header button ------------------------------ */

  let idleTimer = null;
  const bump = () => {
    if (!isEnabled() || overlay) return;
    clearTimeout(idleTimer);
    const m = idleMinutes();
    if (m > 0) idleTimer = setTimeout(lock, m * 60000);
  };
  function startIdle() {
    ['mousemove', 'keydown', 'click', 'touchstart', 'scroll'].forEach((ev) => window.addEventListener(ev, bump, { passive: true }));
    bump(); updateButton();
  }
  function stopIdle() { clearTimeout(idleTimer); }
  function updateButton() {
    const b = document.getElementById('lock-btn');
    if (b) b.hidden = !isEnabled();
  }

  FT.Lock = { hashPass, gate, lock, isEnabled, setPasscode, verify, remove, idleMinutes, setIdleMinutes, startIdle, updateButton, sha256, hex, utf8 };
})();
