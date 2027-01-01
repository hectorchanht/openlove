// OpenLove: the daily loop (three acts a day, the run of days, the record on this device), the act carried from a lesson,
// and the weekly question whose answer sets the next week's act.
// Record: localStorage `openlove-log` = { "2026-12-31": ["say", "deed"] }. It never leaves the device or enters the URL.
// Carried act: localStorage `openlove-carry` = { "id": "ask-first", "done": "2026-12-31", "next": { "id": "told", "week": "2026-12-28", "text": "…" } }.
// A lesson hands its act over as ?carry=ask-first. It stays under its act until that act is ticked, and is gone the day after.
// `next` is the answer given in the week of that Monday. From the following Monday it is the carried act, with its words in `text`.
// The words are about another person: they never leave the device or enter the URL, and are erased with the act.
(function () {
  'use strict';

  var ACTS = ['say', 'deed', 'attend'];
  var KEY = 'openlove-log';
  var CARRY_KEY = 'openlove-carry';
  // The act each carried act belongs to, and is shown under.
  var CARRIED = { 'ask-first': 'deed', 'their-way': 'deed', 'hear-today': 'attend', 'good-news': 'say', 'easier-minute': 'deed', 'as-beloved': 'deed', 'wish-and-no': 'attend', told: 'deed', unsure: 'deed', room: 'deed', uneasy: 'deed' };
  var LESSON_ACTS = { 'ask-first': '/fish-test', 'their-way': '/family', 'hear-today': '/partner', 'good-news': '/friends', 'easier-minute': '/strangers', 'as-beloved': '/oneself', 'wish-and-no': '/enemies' }; // the only acts a link may hand over, and their lessons
  var WORDS = 200; // as maxlength in the page
  var UI = {
    en: { locale: 'en',
      today: ['Three small acts. Start with any one.', '1 of 3 today.', '2 of 3 today.', 'Complete for today. Love ran today, whatever the mood.'],
      day: function (name, n) { return name + ': ' + n + ' of 3'; },
      run: function (n) { return n + (n === 1 ? ' day' : ' days') + ' in a row'; },
      total: function (n) { return n + (n === 1 ? ' complete day' : ' complete days') + ' in all'; },
      unsaved: 'Your browser did not save this. Allow site storage to keep your record.',
      questions: ['What would make this week easier for you?', 'What have I done lately that really helped you?', 'What would you like me to do less of?', 'What are you looking forward to?', 'What do you wish I would ask you about?'],
      quote: function (s) { return '“' + s + '”'; },
      lessons: { '/fish-test': 'From the Fish Test', '/family': 'From the family lesson', '/partner': 'From the partner lesson', '/friends': 'From the friends lesson', '/strangers': 'From the strangers lesson', '/oneself': 'From the lesson on oneself', '/enemies': 'From the lesson on enemies' },
      acts: {
        'ask-first': 'Ask one person you love, “What would make today easier for you?” Then do one small thing from the answer.',
        'their-way': 'Before you help someone in your family today, ask, “Would you like help, or would you rather do it your own way?” Then keep to their answer.',
        'hear-today': 'Ask your partner, “What was today like for you?” Listen to the end, then say back what you heard. Give advice only if they ask for it.',
        'good-news': 'Ask a friend, “What has gone well for you lately?” Ask one more question about it, then tell them you are glad. Keep your own news for later.',
        'easier-minute': 'Notice one stranger today. Ask yourself, “What would make this minute easier for them?” Offer that one small thing, and take yes or no as their answer.',
        'as-beloved': 'Ask yourself once today, “Would I treat someone I love this way?” Then do one small thing for yourself that you would do for them.',
        'wish-and-no': 'Take one minute and think of someone you find hard to love. Silently wish them free of suffering. Then name one thing you still say no to. You do not need to contact them.',
        told: 'Do one small thing from what they told you.',
        unsure: 'Do not ask again yet. Notice what lightens their day, and do one small part of it.',
        room: 'Give them the room they want. Do one thing less, and do not ask why.',
        uneasy: 'Do not count that yes. Ask nothing of them today. Let them know that “no” is always fine, and keep to it.' } },
    zh: { locale: 'zh-HK',
      today: ['三件小事，由任何一件開始。', '今日完成 1/3。', '今日完成 2/3。', '今日圓滿。無論心情如何，愛今日已經運行。'],
      day: function (name, n) { return name + '：3 件完成 ' + n + ' 件'; },
      run: function (n) { return '連續 ' + n + ' 日'; },
      total: function (n) { return '累計圓滿 ' + n + ' 日'; },
      unsaved: '瀏覽器未能儲存。請允許網站儲存資料，以保留記錄。',
      questions: ['這個星期，怎樣可以令你輕鬆一點？', '我最近做過甚麼，真正幫到你？', '有甚麼事，你希望我少做一點？', '你近來期待甚麼？', '有甚麼事，你希望我會問起？'],
      quote: function (s) { return '「' + s + '」'; },
      lessons: { '/fish-test': '來自「魚之樂試金石」', '/family': '來自家人一課', '/partner': '來自伴侶一課', '/friends': '來自朋友一課', '/strangers': '來自陌生人一課', '/oneself': '來自自己一課', '/enemies': '來自敵人一課' },
      acts: {
        'ask-first': '問一位你所愛的人：「今日怎樣可以令你輕鬆一點？」然後從答案中選一件小事去做。',
        'their-way': '今日幫家人之前，先問一句：「你想我幫忙，還是想照自己的方法做？」然後依對方的答案去做。',
        'hear-today': '問伴侶：「你今日過得怎樣？」聽到最後，再用自己的話說一遍你聽到甚麼。對方沒有問，就不給意見。',
        'good-news': '問一位朋友：「最近有甚麼好事？」就那件事再多問一句，然後告訴對方，你為此高興。自己的事，留待之後再說。',
        'easier-minute': '今日留意一位陌生人，問自己：「怎樣可以令對方這一刻輕鬆一點？」提出那一件小事，對方說好或不好，都照對方的意思。',
        'as-beloved': '今日問自己一次：「對所愛的人，我是否也會這樣做？」然後為自己做一件你會為對方做的小事。',
        'wish-and-no': '用一分鐘，想起一位你難以去愛的人。在心裏願對方離苦，再想清楚一件你仍然會說「不」的事。你不必聯絡對方。',
        told: '從對方說過的話中，選一件小事去做。',
        unsure: '暫時不要再問。留意甚麼令對方輕鬆，做其中一小部分。',
        room: '給對方想要的空間。少做一件事，也不問原因。',
        uneasy: '那一句「好」不算數。今日不向對方要求甚麼。讓對方知道，說「不」永遠可以，並且說到做到。' } }
  };

  var $ = function (id) { return document.getElementById(id); };
  var boxes = document.querySelectorAll('[data-act]');
  var unsaved = null; // the record of this visit, used only while storage refuses writes
  var read = OpenLove.read, write = OpenLove.write;
  var kinds = document.querySelectorAll('[data-answer]');
  var lang, shownDay, shownAct, unsavedCarry, changing;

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

  // What is carried now: an answer from an earlier week has become the act, and an act done before today is gone.
  function readCarry() {
    var c = unsavedCarry, now = {};
    if (c === undefined) try { c = JSON.parse(read(CARRY_KEY)); } catch (e) { c = null; }
    if (!c || typeof c !== 'object') return null;
    var next = c.next;
    if (!next || !UI.en.acts.hasOwnProperty(next.id) || !/^\d{4}-\d\d-\d\d$/.test(next.week)) next = null;
    if (next && next.week < dayKey(monday())) { c = { id: next.id, text: next.text }; next = null; }
    if (CARRIED.hasOwnProperty(c.id) && (!c.done || c.done === dayKey(dateBack(0)))) {
      now.id = c.id;
      if (c.done) now.done = c.done;
      if (words(c)) now.text = words(c);
    }
    if (next) {
      now.next = { id: next.id, week: next.week };
      if (words(next)) now.next.text = words(next);
    }
    return now.id || now.next ? now : null;
  }
  function boxOf(id) { return document.querySelector('[data-act="' + CARRIED[id] + '"]'); }
  function words(act) { return act.id === 'told' && typeof act.text === 'string' ? act.text.replace(/\s+/g, ' ').trim().slice(0, WORDS) : ''; }
  function saveCarry(c) {
    if (c && !c.id && !c.next) c = null;
    unsavedCarry = write(CARRY_KEY, c && JSON.stringify(c)) ? undefined : c;
  }
  function saveNext(next) {
    var c = readCarry() || {};
    if (next) c.next = next; else delete c.next;
    saveCarry(c);
  }

  // Local calendar days. Noon keeps "one day back" right across a clock change.
  function dateBack(n) { var d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d; }
  function dayKey(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function monday() { return dateBack((new Date().getDay() + 6) % 7); }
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

    $('deedLink').href = 'https://opendo.dawnstudio.app/?deed=share&lang=' + lang + '#today';

    var carry = readCarry();
    // Write back what has changed by itself, so finished words do not stay on the device.
    var stored = read(CARRY_KEY);
    if (unsavedCarry === undefined && stored !== null && stored !== JSON.stringify(carry)) saveCarry(carry);
    shownAct = carry && carry.id ? carry.id + (carry.text || '') : '';
    $('carried').hidden = !shownAct;
    if (shownAct) {
      var lesson = LESSON_ACTS.hasOwnProperty(carry.id) ? LESSON_ACTS[carry.id] : '';
      var place = boxOf(carry.id).closest('li');
      if ($('carried').parentNode !== place) place.appendChild($('carried'));
      $('carriedAct').textContent = ui.acts[carry.id];
      $('fromLesson').hidden = !lesson;
      $('fromLesson').textContent = lesson && ui.lessons[lesson];
      if (lesson) $('fromLesson').href = lesson;
      showWords($('carriedWords'), carry.text);
    }
    renderAsk(ui, carry && carry.next);

    boxes.forEach(function (box) { box.checked = today.indexOf(box.dataset.act) >= 0; });
    var message = ui.today[today.length] + (unsaved || unsavedCarry ? ' ' + ui.unsaved : '');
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

  function showWords(el, text) { el.hidden = !text; el.textContent = text ? UI[lang].quote(text) : ''; }

  function renderAsk(ui, next) {
    var m = monday(), week = (Date.UTC(m.getFullYear(), m.getMonth(), m.getDate()) / 864e5 - 4) / 7; // day 4 of 1970 was a Monday
    $('question').textContent = ui.quote(ui.questions[week % ui.questions.length]);
    if (!next) changing = false;
    $('answer').hidden = !!next && !changing;
    $('answered').hidden = !next || changing;
    if (next) {
      $('nextAct').textContent = ui.acts[next.id];
      showWords($('nextWords'), next.text);
    }
    $('askUnsaved').textContent = unsavedCarry ? ui.unsaved : '';
    renderForm();
  }
  function picked() { return document.querySelector('[data-answer]:checked'); }
  function renderForm() {
    var kind = picked();
    $('told').hidden = !kind || kind.dataset.answer !== 'told';
    $('saveAnswer').disabled = !kind; // off in the HTML too, so a tap before this script arrives is not lost in silence
  }
  function fillForm(next) {
    kinds.forEach(function (k) { k.checked = !!next && k.dataset.answer === next.id; });
    $('words').value = next && next.text || '';
  }

  kinds.forEach(function (k) { k.addEventListener('change', renderForm); });
  $('saveAnswer').addEventListener('click', function () {
    var next = { id: picked().dataset.answer, week: dayKey(monday()), text: $('words').value };
    next.text = words(next); // only for an answer that has words
    saveNext(next);
    changing = false;
    fillForm(null);
    render();
    $('answered').focus();
  });
  $('changeAnswer').addEventListener('click', function () {
    var c = readCarry();
    changing = true;
    fillForm(c && c.next);
    render();
    (picked() || kinds[0]).focus();
  });
  $('dropAnswer').addEventListener('click', function () { saveNext(null); fillForm(null); render(); kinds[0].focus(); });

  boxes.forEach(function (box) {
    // Read again before writing: another tab may have ticked, or midnight may have passed since the last render.
    box.addEventListener('change', function () {
      var log = readLog(), day = dayKey(dateBack(0)), act = box.dataset.act, on = box.checked;
      var acts = ACTS.filter(function (a) { return a === act ? on : (log[day] || []).indexOf(a) >= 0; });
      if (acts.length) log[day] = acts; else delete log[day];
      unsaved = write(KEY, JSON.stringify(log)) ? null : log;
      var carry = readCarry();
      // An act that arrived at midnight and has not been on screen yet is not done by this tick.
      if (carry && CARRIED[carry.id] === act && carry.id + (carry.text || '') === shownAct) {
        if (on) carry.done = day; else delete carry.done;
        saveCarry(carry);
      }
      render();
    });
  });
  $('dropCarried').addEventListener('click', function () {
    var c = readCarry(), box = $('carried').closest('li').querySelector('[data-act]');
    saveCarry(c && c.next ? { next: c.next } : null);
    render();
    box.focus();
  });
  window.addEventListener('storage', render);
  document.addEventListener('visibilitychange', function () { if (!document.hidden && dayKey(dateBack(0)) !== shownDay) render(); });

  var here = new URL(location.href), handed = here.searchParams.get('carry');
  if (handed !== null) {
    if (LESSON_ACTS.hasOwnProperty(handed)) {
      var kept = readCarry();
      saveCarry(kept && kept.next ? { id: handed, next: kept.next } : { id: handed });
    }
    here.searchParams.delete('carry'); // once only: a reload must not bring back a finished or removed act
    history.replaceState(history.state, '', here);
  }
  var week = $('week');
  while (week.children.length < 7) week.appendChild(week.firstElementChild.cloneNode(true));
  OpenLove.language(function (l) { lang = l; render(); });
})();
