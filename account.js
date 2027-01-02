// OpenLove: the sign-in box. The record itself, and every call to the account, is in record.js.
// The box shows itself once the API says that sign-in is switched on.
OpenLove.account = (function () {
  'use strict';

  var UI = {
    en: {
      sentTo: function (email) { return 'We sent a 6-digit code to ' + email + '. It works for 15 minutes. You can also open the link in that email.'; },
      signedInAs: function (email) { return 'Signed in as ' + email + '.'; },
      signedIn: 'You are signed in. The days ticked on this device are on your account now.',
      signedOut: 'You are signed out. Your ticks are on your account, no copy is left on this device, and it has no reminder.',
      erased: 'Your account is deleted, with every tick and reminder on it.',
      late: 'Some ticks have not reached your account yet. They are kept on this device and sent next time.',
      errors: {
        'invalid-email': 'That email address does not look right. Check it and try again.',
        'rate-limited': 'Too many tries. Wait a while, then try again.',
        'send-failed': 'We could not send the email. Try again soon.',
        'invalid-code': 'That code did not work. Check it, or ask for a new one.',
        'too-many-attempts': 'Too many wrong codes. Ask for a new one.',
        'invalid-token': 'This sign-in link has expired or was used already. Ask for a new one.',
        'signed-out': 'Your sign-in has ended. Sign in again first.',
        other: 'We could not reach your account. Nothing was lost. Try again soon.' } },
    zh: {
      sentTo: function (email) { return '6 位數字驗證碼已寄往 ' + email + '，15 分鐘內有效。你也可以開啟電郵內的連結。'; },
      signedInAs: function (email) { return '已登入：' + email; },
      signedIn: '已登入。此裝置的記錄已移至你的帳戶。',
      signedOut: '已登出。記錄存於你的帳戶，此裝置不留副本，亦不再收到提醒。',
      erased: '帳戶已刪除，其中的記錄與提醒亦已全部刪除。',
      late: '部分記錄尚未送達帳戶。現存於此裝置，下次會自動送出。',
      errors: {
        'invalid-email': '電郵地址似乎有誤，請檢查後再試。',
        'rate-limited': '嘗試次數過多，請稍後再試。',
        'send-failed': '未能寄出電郵，請稍後再試。',
        'invalid-code': '驗證碼不正確。請檢查，或重新索取。',
        'too-many-attempts': '輸入錯誤次數過多，請重新索取驗證碼。',
        'invalid-token': '此登入連結已過期或已使用，請重新索取。',
        'signed-out': '登入已失效，請先重新登入。',
        other: '暫時未能連接帳戶。記錄沒有遺失，請稍後再試。' } }
  };

  var $ = function (id) { return document.getElementById(id); };
  var record = OpenLove.record;
  var lang = 'en', mailedTo = '', note = '', asking = false;
  var token = ''; // from an opened sign-in link, until the visitor decides

  function render(to) {
    lang = to || lang;
    var ui = UI[lang], me = record.signedIn();
    if (me) mailedTo = ''; else asking = false;
    $('account').hidden = !me && !record.isReady() && !note && !token;
    $('linkOpened').hidden = !!me || !token;
    $('linkForm').hidden = !!me || !!mailedTo || !!token;
    $('codeForm').hidden = !!me || !mailedTo || !!token;
    $('signedIn').hidden = !me;
    $('accountActions').hidden = asking;
    $('eraseAsk').hidden = !asking;
    $('deviceOnly').hidden = !!me;
    $('onAccount').hidden = !me;
    $('sentTo').textContent = mailedTo && ui.sentTo(mailedTo);
    $('signedInAs').textContent = me ? ui.signedInAs(me.email) : '';
    var says = note ? ui[note] || ui.errors[note] || ui.errors.other : record.waiting() ? ui.late : '';
    if ($('accountNote').textContent !== says) $('accountNote').textContent = says;
  }

  function tell(call, ok) {
    return call.then(function () { note = ok || ''; }, function (err) {
      note = typeof err === 'string' ? err : 'other';
      if (note === 'signed-out') quietly(); // the page must not go on saying that you are signed in
    }).then(function () { render(); });
  }
  // A button that waits is off, with a spinner in it, until the answer is back.
  function busy(button, call) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    return call.then(function () {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    });
  }
  function submit(button, call, ok) {
    note = '';
    render();
    busy(button, tell(call, ok)).then(function () {
      if (!$('codeForm').hidden) $('code').focus(); else $('account').focus({ preventScroll: true });
    });
  }

  $('linkForm').addEventListener('submit', function (event) {
    event.preventDefault();
    var email = $('email').value.trim();
    submit($('linkBtn'), record.askCode(email, document.documentElement.lang).then(function () { mailedTo = email; $('code').value = ''; }));
  });
  $('codeForm').addEventListener('submit', function (event) {
    event.preventDefault();
    submit($('codeBtn'), record.signIn(mailedTo, $('code').value.trim()), 'signedIn');
  });
  $('linkOpened').addEventListener('submit', function (event) {
    event.preventDefault();
    // A link the account refused is spent. Without an answer it is kept for another try.
    submit($('linkBtn2'), record.useLink(token).then(function () { token = ''; }, function (err) { if (typeof err === 'string') token = ''; throw err; }), 'signedIn');
  });
  $('linkNo').addEventListener('click', function () { token = note = ''; render(); $('account').focus({ preventScroll: true }); });
  $('otherEmail').addEventListener('click', function () { mailedTo = note = ''; render(); $('email').focus(); });
  $('signOut').addEventListener('click', function () { token = ''; submit(this, record.signOut().then(OpenLove.reminder.leave), 'signedOut'); });
  $('eraseBtn').addEventListener('click', function () { asking = true; note = ''; render(); $('eraseNo').focus(); });
  $('eraseNo').addEventListener('click', function () { asking = false; render(); $('eraseBtn').focus(); });
  $('eraseYes').addEventListener('click', function () { token = ''; submit(this, record.erase().then(OpenLove.reminder.leave), 'erased'); });

  function quietly() { record.refresh().catch(function () {}); } // no answer: the page works from this device
  document.addEventListener('visibilitychange', function () { if (!document.hidden && record.signedIn()) quietly(); });

  // The emailed link opens this page with a one-time token: out of the address bar first. It is used only after a press,
  // because anyone can send their own link to someone else, and signing in moves this device's record to that account.
  var here = new URL(location.href);
  token = here.searchParams.get('token') || '';
  if (here.searchParams.has('token')) {
    here.searchParams.delete('token');
    history.replaceState(history.state, '', here);
  }
  quietly();
  if (token) window.addEventListener('load', function () {
    $('account').scrollIntoView();
    $('account').focus({ preventScroll: true });
  });
  return { render: render, busy: busy };
})();
