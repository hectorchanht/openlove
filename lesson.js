// Every lesson page: each explanation opens only after the reader has judged that case, and the act opens after all of them.
// No score is counted or shown. Nothing is stored: the act travels to the daily loop in its link (?carry=), read by daily.js.
(function () {
  'use strict';

  var LEFT = {
    en: function (n) { return n === 1 ? 'One more to judge, then one small act opens here.' : n + ' to judge. Then one small act opens here.'; },
    zh: function (n) { return '尚有 ' + n + ' 個未作答。全部作答後，這裏會展開一件小事。'; }
  };
  var cases = [].slice.call(document.querySelectorAll('[data-answer]'));
  var left = document.getElementById('left');
  var carry = document.getElementById('carry');
  var act = new URL(carry.href).searchParams.get('carry'); // each page names its own act in its link
  var lang;

  function render() {
    var open = cases.filter(function (c) { return !c.querySelector('[aria-pressed="true"]'); }).length;
    left.hidden = !open;
    left.textContent = open ? LEFT[lang](open) : '';
    document.getElementById('act').hidden = open > 0;
  }

  cases.forEach(function (c) {
    var buttons = c.querySelectorAll('[data-judge]');
    buttons.forEach(function (button) {
      button.disabled = false; // off in the HTML, so a tap before this script arrives is not lost in silence
      button.addEventListener('click', function () {
        if (button.getAttribute('aria-disabled')) return; // the first answer stands
        buttons.forEach(function (b) {
          b.setAttribute('aria-pressed', b === button);
          b.setAttribute('aria-disabled', 'true'); // not `disabled`: keyboard focus must stay here
        });
        c.querySelector('.why').hidden = false;
        render();
      });
    });
  });
  OpenLove.language(function (l) {
    lang = l;
    carry.href = '/?carry=' + act + '&lang=' + l + '#daily';
    render();
  });
})();
