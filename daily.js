// OpenLove: the daily loop (three acts a day, the run of days, the record on this device) and the language switch.
// Record: localStorage `openlove-log` = { "2026-12-31": ["say", "deed"] }. It never leaves the device or enters the URL.
(function () {
  'use strict';

  var ACTS = ['say', 'deed', 'attend'];
  var KEY = 'openlove-log';
  var UI = {
    en: { toggle: '繁中', locale: 'en',
      today: ['Three small acts. Start with any one.', '1 of 3 today.', '2 of 3 today.', 'Complete for today. Love ran today, whatever the mood.'],
      day: function (name, n) { return name + ': ' + n + ' of 3'; },
      run: function (n) { return n + (n === 1 ? ' day' : ' days') + ' in a row'; },
      total: function (n) { return n + (n === 1 ? ' complete day' : ' complete days') + ' in all'; },
      unsaved: 'Your browser did not save this. Allow site storage to keep your record.' },
    zh: { toggle: 'EN', locale: 'zh-HK',
      today: ['三件小事，由任何一件開始。', '今日完成 1/3。', '今日完成 2/3。', '今日圓滿。無論心情如何，愛今日已經運行。'],
      day: function (name, n) { return name + '：3 件完成 ' + n + ' 件'; },
      run: function (n) { return '連續 ' + n + ' 日'; },
      total: function (n) { return '累計圓滿 ' + n + ' 日'; },
      unsaved: '瀏覽器未能儲存。請允許網站儲存資料，以保留記錄。' }
  };

  var $ = function (id) { return document.getElementById(id); };
  var boxes = document.querySelectorAll('[data-act]');
  var unsaved = null; // the record of this visit, used only while storage refuses writes
  var lang, shownDay;

  function read(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function write(key, value) { try { localStorage.setItem(key, value); return true; } catch (e) { return false; } }

  // Damaged entries are dropped, so one bad value never hides the good days.
  function readLog() {
    if (unsaved) return unsaved;
    var raw, log = {};
    try { raw = JSON.parse(read(KEY)); } catch (e) { raw = null; }
    if (raw && typeof raw === 'object') Object.keys(raw).forEach(function (day) {
      if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Array.isArray(raw[day])) return;
      var acts = ACTS.filter(function (a) { return raw[day].indexOf(a) >= 0; });
      if (acts.length) log[day] = acts;
    });
    return log;
  }

  // Local calendar days. Noon keeps "one day back" right across a clock change.
  function dateBack(n) { var d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d; }
  function dayKey(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function done(log, day) { return (log[day] || []).length; }

  // Today only adds to the run; until it is complete the run still stands on yesterday.
  function runOfDays(log) {
    var n = 0, back = done(log, dayKey(dateBack(0))) === 3 ? 0 : 1;
    while (done(log, dayKey(dateBack(back + n))) === 3) n++;
    return n;
  }

  function render() {
    var ui = UI[lang], log = readLog();
    shownDay = dayKey(dateBack(0));
    var today = log[shownDay] || [];

    document.documentElement.lang = lang === 'zh' ? 'zh-Hant-HK' : 'en';
    document.querySelectorAll('[data-en]').forEach(function (el) { el.textContent = el.getAttribute('data-' + lang); });
    $('langBtn').textContent = ui.toggle;
    $('deedLink').href = 'https://opendo.dawnstudio.app/?deed=share&lang=' + lang + '#today';

    boxes.forEach(function (box) { box.checked = today.indexOf(box.dataset.act) >= 0; });
    var message = ui.today[today.length] + (unsaved ? ' ' + ui.unsaved : '');
    if ($('dailyNow').textContent !== message) $('dailyNow').textContent = message;

    var short = new Intl.DateTimeFormat(ui.locale, { weekday: 'narrow' });
    var full = new Intl.DateTimeFormat(ui.locale, { weekday: 'long', month: 'short', day: 'numeric' });
    [].forEach.call($('week').children, function (cell, i) {
      var date = dateBack(6 - i), acts = log[dayKey(date)] || [];
      cell.querySelectorAll('i').forEach(function (bar, k) { bar.className = acts.indexOf(ACTS[k]) >= 0 ? 'on' : ''; });
      cell.querySelector('b').textContent = short.format(date);
      cell.querySelector('span').textContent = ui.day(full.format(date), acts.length);
    });
    var run = runOfDays(log), total = Object.keys(log).filter(function (d) { return done(log, d) === 3; }).length;
    $('runDays').textContent = run ? ui.run(run) : ''; // a zero is never shown: it only discourages
    $('allDays').textContent = total ? ui.total(total) : '';
  }

  boxes.forEach(function (box) {
    // Read again before writing: another tab may have ticked, or midnight may have passed since the last render.
    box.addEventListener('change', function () {
      var log = readLog(), day = dayKey(dateBack(0)), act = box.dataset.act, on = box.checked;
      var acts = ACTS.filter(function (a) { return a === act ? on : (log[day] || []).indexOf(a) >= 0; });
      if (acts.length) log[day] = acts; else delete log[day];
      unsaved = write(KEY, JSON.stringify(log)) ? null : log;
      render();
    });
  });
  $('langBtn').addEventListener('click', function () {
    lang = lang === 'en' ? 'zh' : 'en';
    write('dawn-lang', lang);
    var url = new URL(location.href);
    url.searchParams.set('lang', lang);
    history.replaceState(history.state, '', url);
    render();
  });
  window.addEventListener('storage', render);
  document.addEventListener('visibilitychange', function () { if (!document.hidden && dayKey(dateBack(0)) !== shownDay) render(); });

  lang = /^zh/.test(new URLSearchParams(location.search).get('lang') || read('dawn-lang') || '') ? 'zh' : 'en';
  var week = $('week');
  while (week.children.length < 7) week.appendChild(week.firstElementChild.cloneNode(true));
  render();
})();
