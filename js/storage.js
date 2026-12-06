(function () {
  'use strict';
  const FT = window.FT = window.FT || {};
  let state = {};
  const undoStack = [];
  const redoStack = [];
  const listeners = new Set();
  function readPreference(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
  function writePreference(key, value) { try { localStorage.setItem(key, value); } catch (_) {} }
  const storedTheme = readPreference('ft-theme');
  let theme = storedTheme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  function notify() { listeners.forEach(function (fn) { fn(state); }); }
  FT.Storage = {
    get state() { return state; },
    commit: function (mutator, options) {
      if (typeof mutator !== 'function') throw new TypeError('commit expects a mutator');
      const draft = JSON.parse(JSON.stringify(state));
      const result = mutator(draft);
      if (!(options && options.noUndo)) { undoStack.push(JSON.parse(JSON.stringify(state))); redoStack.length = 0; }
      if (result && typeof result === 'object') state = result;
      else state = draft;
      notify();
    },
    subscribe: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; },
    canUndo: function () { return undoStack.length > 0; },
    canRedo: function () { return redoStack.length > 0; },
    undo: function () { if (!undoStack.length) return; redoStack.push(JSON.parse(JSON.stringify(state))); state = undoStack.pop(); notify(); },
    redo: function () { if (!redoStack.length) return; undoStack.push(JSON.parse(JSON.stringify(state))); state = redoStack.pop(); notify(); },
    getTheme: function () { return theme; },
    setTheme: function (value) { theme = value === 'dark' ? 'dark' : 'light'; writePreference('ft-theme', theme); return theme; },
    normalize: function (data) { return data && typeof data === 'object' && !Array.isArray(data) ? data : {}; }
  };
}());
