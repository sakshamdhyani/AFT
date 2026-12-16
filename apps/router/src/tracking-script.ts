/**
 * GET /js/aft.js — the "JS script" tracking method (docs/build/04 §11). Put on a page:
 *
 *   <script src="https://track.example.com/js/aft.js" data-campaign="alias" async></script>
 *
 * It asks /click_api/v3 where this visitor goes (sending the page's referrer, title and query
 * string; the campaign's code settings decide which are used) and then:
 *   - redirect actions: sends the visitor there, or with data-mode="links" only points the page's
 *     `a[data-aft]` links (all links when there are none marked) at the URL;
 *   - page actions (meta/JS redirects, local landings): replaces the document;
 *   - nothing (404, blank, bots sent to the "stay" flow): the visitor stays on the page.
 * The answer is also left in window.AFT and announced with an `aft:click` event.
 */
export const TRACKING_SCRIPT = `/* AFT tracking script */
(function () {
  var s = document.currentScript || document.querySelector('script[data-campaign][src*="/js/aft.js"]');
  if (!s || window.__aftDone) return;
  window.__aftDone = true;
  var base = s.src.replace(/\\/js\\/aft\\.js.*$/, '');
  var mode = s.getAttribute('data-mode') || 'redirect';
  var q = [
    'alias=' + encodeURIComponent(s.getAttribute('data-campaign') || ''),
    'referrer=' + encodeURIComponent(document.referrer || ''),
    'title=' + encodeURIComponent(document.title || ''),
    'query=' + encodeURIComponent(location.search.replace(/^\\?/, '')),
    'page=' + encodeURIComponent(location.href)
  ];
  var vc = null;
  try { vc = localStorage.getItem('_aftv'); } catch (e) {}
  if (vc) q.push('visitor_code=' + encodeURIComponent(vc));
  fetch(base + '/click_api/v3?' + q.join('&'), { credentials: 'omit' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (!d) return;
      try { if (d.visitor_code) localStorage.setItem('_aftv', d.visitor_code); } catch (e) {}
      window.AFT = d;
      try { document.dispatchEvent(new CustomEvent('aft:click', { detail: d })); } catch (e) {}
      var a = d.action || {};
      if (a.type === 'redirect' && a.url) {
        if (mode === 'links') {
          var links = document.querySelectorAll('a[data-aft]');
          if (!links.length) links = document.querySelectorAll('a[href]');
          for (var i = 0; i < links.length; i++) links[i].href = a.url;
        } else location.replace(a.url);
      } else if (a.type === 'html' && a.body && mode !== 'links') {
        document.open();
        document.write(a.body);
        document.close();
      }
    })
    .catch(function () {});
})();
`;
