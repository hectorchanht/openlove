// OpenLove: the daily reminder on this device. The server owns the setting (one row per device, functions/_lib/reminders.js);
// this page asks for it and never keeps a copy. The box shows itself once the API can send reminders.
OpenLove.reminder = (function () {
  'use strict';

  var UI = {
    en: {
      on: function (time) { return 'On. Every day at ' + time + ', on this device.'; },
      started: 'The reminder is on.', saved: 'The new time is saved.', stopped: 'The reminder is off. Nothing more will be sent.',
      errors: {
        denied: 'Notifications are blocked for this site. Allow them in your browser’s settings, then try again.',
        dismissed: 'Your browser did not get permission to show notifications, so the reminder is still off.',
        'signed-out': 'Your sign-in has ended. Sign in again first.',
        'invalid-time': 'That time does not look right. Choose it again.',
        'invalid-device': 'This browser’s notification service is not supported. Try another browser.',
        'too-many-devices': 'Ten devices already have a reminder on this account. Turn one off first.',
        other: 'We could not change the reminder. Try again soon.' } },
    zh: {
      on: function (time) { return '已開啟。每日 ' + time + '，送到此裝置。'; },
      started: '提醒已開啟。', saved: '已儲存新時間。', stopped: '提醒已關閉，不會再發送。',
      errors: {
        denied: '此網站的通知已被封鎖。請在瀏覽器設定中允許，然後再試。',
        dismissed: '瀏覽器未獲准顯示通知，提醒仍然關閉。',
        'signed-out': '登入已失效，請先重新登入。',
        'invalid-time': '時間似乎有誤，請重新選擇。',
        'invalid-device': '暫不支援此瀏覽器的通知服務，請改用其他瀏覽器。',
        'too-many-devices': '此帳戶已有十部裝置開啟提醒，請先關閉其中一部。',
        other: '未能更改提醒，請稍後再試。' } }
  };
  var SCOPE = '/reminder/'; // the worker needs a place of its own beside sw.js; no page lives there

  var $ = function (id) { return document.getElementById(id); };
  var record = OpenLove.record;
  var able = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  var lang = 'en', key = '', on = null, note = '';

  function render(to) {
    lang = to || lang;
    var ui = UI[lang], me = !!record.signedIn(), form = able && me && (!!key || !!on);
    $('reminder').hidden = !key && !on && !note;
    $('remHow').hidden = able;
    $('remSignIn').hidden = !able || me || !!on;
    $('remForm').hidden = !form;
    $('remStart').hidden = !!on;
    $('remSave').hidden = $('remStop').hidden = $('remOn').hidden = !on;
    $('remOn').textContent = on ? ui.on(on.at) : '';
    var says = note ? ui[note] || ui.errors[note] || ui.errors.other : '';
    if ($('remNote').textContent !== says) $('remNote').textContent = says;
    if (me && on && (on.lang !== lang || on.zone !== zone())) follow();
  }

  function zone() { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
  function api(path, body) {
    var options = { signal: AbortSignal.timeout(15000), cache: 'no-store' };
    if (body) { options.method = 'POST'; options.headers = { 'content-type': 'application/json' }; options.body = JSON.stringify(body); }
    return fetch('/api/reminder' + path, options).then(function (res) {
      return res.json().then(function (data) { if (!res.ok) throw data.err; return data; });
    });
  }
  function subscription() {
    if (!able) return Promise.resolve(null);
    return navigator.serviceWorker.getRegistration(SCOPE).then(function (reg) {
      return reg && new URL(reg.scope).pathname === SCOPE ? reg.pushManager.getSubscription() : null;
    });
  }
  function active(reg) {
    var worker = reg.installing || reg.waiting;
    if (reg.active || !worker) return Promise.resolve(reg);
    return new Promise(function (ok, fail) {
      worker.addEventListener('statechange', function () {
        if (worker.state === 'activated') ok(reg); else if (worker.state === 'redundant') fail('other');
      });
    });
  }
  function bytes(text) {
    return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), function (c) { return c.charCodeAt(0); });
  }
  function set(sub, at) {
    var want = { at: at, zone: zone(), lang: lang };
    return api('/on', { endpoint: sub.endpoint, keys: sub.toJSON().keys, at: want.at, zone: want.zone, lang: want.lang }).then(function () { on = want; });
  }

  // The permission question comes first: Safari shows it only directly after a press.
  function start(at) {
    return Notification.requestPermission().then(function (answer) {
      if (answer !== 'granted') throw answer === 'denied' ? 'denied' : 'dismissed';
      return navigator.serviceWorker.register('/reminder-sw.js', { scope: SCOPE });
    }).then(active).then(function (reg) {
      // An address left from before may belong to an old key, so a fresh one is made.
      return reg.pushManager.getSubscription().then(function (sub) { return sub && sub.unsubscribe(); }).then(function () {
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
      });
    }).then(function (sub) { return set(sub, at); });
  }
  function save(at) { return subscription().then(function (sub) { if (!sub) { on = null; throw 'other'; } return set(sub, at); }); }
  // This device first: after that nothing can arrive, even if the server cannot be told now. It then finds the address
  // gone at the next reminder, and forgets it.
  function stop() {
    return subscription().then(function (sub) {
      if (!sub) return;
      return sub.unsubscribe().then(function () { return api('/off', { endpoint: sub.endpoint }).catch(function () {}); });
    }).then(function () { on = null; });
  }

  // The visitor moved to another time zone or language: the reminder follows, at the same local time.
  var following = '';
  function follow() {
    var want = lang + ' ' + zone();
    if (following === want) return; // once per change: a refusal is not asked again in a loop
    following = want;
    save(on.at).then(function () { render(); }, function () {});
  }

  function act(button, call, ok) {
    note = '';
    render();
    OpenLove.account.busy(button, call.then(function () { note = ok; }, function (err) { note = typeof err === 'string' ? err : 'other'; })).then(function () {
      render();
      $('reminder').focus({ preventScroll: true });
    });
  }
  $('remForm').addEventListener('submit', function (event) {
    event.preventDefault();
    var at = $('remTime').value.slice(0, 5);
    if (on) act($('remSave'), save(at), 'saved'); else act($('remStart'), start(at), 'started');
  });
  $('remStop').addEventListener('click', function () { act(this, stop(), 'stopped'); });

  function refresh() {
    return Promise.all([api(''), subscription()]).then(function (r) {
      key = r[0].ready ? r[0].key : '';
      return r[1] ? api('/check', { endpoint: r[1].endpoint }) : { on: null };
    }).then(function (data) {
      if (data.on && (!on || on.at !== data.on.at)) $('remTime').value = data.on.at;
      on = data.on;
      render();
    }).catch(function () {}); // no answer: the page works without the box
  }
  record.watch(function () { render(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  refresh();

  return {
    render: render,
    /** After sign-out or deletion: this device must not ring for an account it has left. */
    leave: function () { note = ''; return stop().catch(function () {}).then(function () { render(); }); }
  };
})();
