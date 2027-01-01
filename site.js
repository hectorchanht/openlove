// Shared by every OpenLove page: storage that never throws, and the language switch.
window.OpenLove = (function () {
  'use strict';

  function read(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  // null removes the key, so a removed answer leaves nothing behind, even when storage is full.
  function write(key, value) {
    try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }

  // render('en' | 'zh') runs now and after each switch. The page shows its language in <html lang> and every [data-en] element.
  function language(render) {
    var button = document.getElementById('langBtn');
    var lang = /^zh/.test(new URLSearchParams(location.search).get('lang') || read('dawn-lang') || '') ? 'zh' : 'en';
    function show() {
      document.documentElement.lang = lang === 'zh' ? 'zh-Hant-HK' : 'en';
      document.querySelectorAll('[data-en]').forEach(function (el) { el.textContent = el.getAttribute('data-' + lang); });
      button.textContent = lang === 'zh' ? 'EN' : '繁中';
      render(lang);
    }
    button.addEventListener('click', function () {
      lang = lang === 'en' ? 'zh' : 'en';
      write('dawn-lang', lang);
      var url = new URL(location.href);
      url.searchParams.set('lang', lang);
      history.replaceState(history.state, '', url);
      show();
    });
    show();
  }

  return { read: read, write: write, language: language };
})();
