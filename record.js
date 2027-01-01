// OpenLove: the daily record. One owner at a time: this device while signed out, the visitor's account once signed in.
// Device: localStorage `openlove-log` = { "2026-12-31": ["say", "deed"] }. It never enters the URL.
// Account: localStorage `openlove-account` = { id, email, ticks: {"2026-12-31 say": 1}, unsent: {"2026-12-31 deed": 2} },
// a copy that works without a network and is erased at sign-out. The number counts the changes of one act on one day:
// odd = ticked, even = taken back. Copies merge by the larger number (see schema.sql), so an untick never comes back.
OpenLove.record = (function () {
  'use strict';

  var ACTS = ['say', 'deed', 'attend'];
  var LOG = 'openlove-log', ACCOUNT = 'openlove-account';
  var PART = 500; // as MAX_TICKS in functions/api/[[path]].js
  var read = OpenLove.read, write = OpenLove.write;
  var heldLog = null, heldAccount = null; // used only while storage refuses writes
  var ready = false, late = false, watchers = [];

  function parse(key) {
    try { var value = JSON.parse(read(key)); return value && typeof value === 'object' ? value : {}; } catch (e) { return {}; }
  }
  function changed() { watchers.forEach(function (f) { f(); }); }

  // Damaged entries are dropped, so one bad value never hides the good days.
  function deviceLog() {
    if (heldLog) return heldLog;
    var raw = parse(LOG), log = {};
    Object.keys(raw).forEach(function (day) {
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Array.isArray(raw[day])) return;
      var acts = ACTS.filter(function (a) { return raw[day].indexOf(a) >= 0; });
      if (acts.length) log[day] = acts;
    });
    return log;
  }
  function counts(raw) {
    var good = {};
    if (raw && typeof raw === 'object') Object.keys(raw).forEach(function (key) {
      if (/^\d{4}-\d\d-\d\d (say|deed|attend)$/.test(key) && Number.isInteger(raw[key]) && raw[key] > 0) good[key] = raw[key];
    });
    return good;
  }
  // `email` is empty after the server ended the session: then only the unsent changes are kept, for that account alone.
  function account() {
    if (heldAccount) return heldAccount;
    var raw = parse(ACCOUNT);
    return typeof raw.id === 'string' ? { id: raw.id, email: typeof raw.email === 'string' ? raw.email : '', ticks: counts(raw.ticks), unsent: counts(raw.unsent) } : null;
  }
  function keep(a) { heldAccount = write(ACCOUNT, a && JSON.stringify(a)) ? null : a; }
  function signedIn() { var a = account(); return a && a.email ? a : null; }
  function merged(a) {
    var all = Object.assign({}, a.ticks);
    Object.keys(a.unsent).forEach(function (key) { all[key] = Math.max(all[key] || 0, a.unsent[key]); });
    return all;
  }

  /** The record to show: { day: [acts] }. */
  function log() {
    var a = signedIn(), days = {};
    if (!a) return deviceLog();
    var all = merged(a);
    Object.keys(all).forEach(function (key) {
      if (all[key] % 2) (days[key.slice(0, 10)] = days[key.slice(0, 10)] || []).push(key.slice(11));
    });
    return days;
  }
  /** Ticks an act, or takes the tick back. Reads first: another tab may have written since. */
  function mark(day, act, on) {
    var a = signedIn(), key = day + ' ' + act;
    if (a) {
      var n = merged(a)[key] || 0;
      if ((n % 2 === 1) === on) return;
      a.unsent[key] = n + 1;
      keep(a);
      quietly(send);
      return;
    }
    var all = deviceLog();
    var acts = ACTS.filter(function (x) { return x === act ? on : (all[day] || []).indexOf(x) >= 0; });
    if (acts.length) all[day] = acts; else delete all[day];
    heldLog = write(LOG, JSON.stringify(all)) ? null : all;
  }

  function api(path, body) {
    var options = { signal: AbortSignal.timeout(15000) };
    if (body) { options.method = 'POST'; options.headers = { 'content-type': 'application/json' }; options.body = JSON.stringify(body); }
    return fetch('/api/' + path, options).then(function (res) {
      return res.json().then(function (data) { if (!res.ok) throw data.err; return data; });
    });
  }

  // What the account answered replaces the copy here. A change stays unsent until the account has it.
  function adopt(data) {
    ready = data.ready;
    if (!ready) return; // switched off for now: the copy stays as it is
    var a = account();
    if (!data.user) {
      if (a) keep(Object.keys(a.unsent).length ? { id: a.id, email: '', ticks: {}, unsent: a.unsent } : null);
      return;
    }
    a = { id: data.user.id, email: data.user.email, ticks: {}, unsent: a && a.id === data.user.id ? a.unsent : {} };
    data.ticks.forEach(function (t) { a.ticks[t[0] + ' ' + t[1]] = t[2]; });
    Object.keys(a.unsent).forEach(function (key) { if (a.ticks[key] >= a.unsent[key]) delete a.unsent[key]; });
    // The device record moves: it leaves its old place only once it is safe in the new one.
    var mine = deviceLog(), all = merged(a);
    Object.keys(mine).forEach(function (day) {
      mine[day].forEach(function (act) { if (!all[day + ' ' + act]) a.unsent[day + ' ' + act] = 1; });
    });
    keep(a);
    if (!heldAccount && write(LOG, null)) heldLog = null;
  }
  function send() {
    var a = signedIn(), waiting = a ? Object.keys(a.unsent) : [];
    if (!waiting.length) return;
    var part = waiting.slice(0, PART).map(function (key) { return [key.slice(0, 10), key.slice(11), a.unsent[key]]; });
    return api('record', { ticks: part }).then(function (data) {
      adopt(data);
      // What the account refused (a day too far ahead) stays here, and is not sent again in a loop.
      if (part.length === PART && Object.keys((account() || { unsent: {} }).unsent).length < waiting.length) return send();
    });
  }
  function pull() { return api('record').then(adopt).then(send); }

  // One account call at a time, in every tab: a slow answer never brings back a record that a sign-out just erased.
  var queue = Promise.resolve();
  function alone(step) { return navigator.locks ? navigator.locks.request(ACCOUNT, step) : step(); }
  function enqueue(step) {
    var done = queue.then(function () { return alone(step); });
    queue = done.then(function () { late = false; }, function () { late = true; }).then(changed);
    return queue.then(function () { return done; });
  }
  function quietly(step) { enqueue(step).catch(function () {}); }

  return {
    log: log, mark: mark, signedIn: signedIn,
    isReady: function () { return ready; },
    /** True while this browser refuses to save something that is nowhere else. */
    unsaved: function () { return !!heldLog || !!(heldAccount && Object.keys(heldAccount.unsent).length); },
    /** True when a change could not reach the account yet. */
    waiting: function () { var a = signedIn(); return !!a && late && Object.keys(a.unsent).length > 0; },
    watch: function (f) { watchers.push(f); },
    refresh: function () { return enqueue(pull); },
    askCode: function (email, lang) { return enqueue(function () { return api('auth/link', { email: email, lang: lang }); }); },
    signIn: function (email, code) { return enqueue(function () { return api('auth/code', { email: email, code: code }).then(pull); }); },
    useLink: function (token) { return enqueue(function () { return api('auth/verify', { token: token }).then(pull); }); },
    // Unsent changes go first. If they cannot, the visitor stays signed in and is told.
    signOut: function () { return enqueue(function () { return Promise.resolve(send()).then(function () { return api('auth/logout', {}); }).then(function () { keep(null); }); }); },
    erase: function () { return enqueue(function () { return api('account/delete', {}).then(function () { keep(null); }); }); }
  };
})();
