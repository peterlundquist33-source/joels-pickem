/* The Handicapper — shared site chrome (nav + footer + icon sprite).
 *
 * Ported from the same chrome/style system as Peter's chabels-dynasty site
 * (js/site.js there) — same approach (inline stroke-icon sprite, fixed nav
 * bar with active-state detection, a plain footer), not a new design
 * language. Only the icons actually used here are kept; team/league content
 * is obviously this site's own. Every page carries <div id="site-nav"></div>
 * and <div id="site-footer"></div> plus <script src="site.js"></script>.
 */
(function () {
  var PAGE = (location.pathname.split('/').pop() || 'index.html').toLowerCase();

  /* ---- inline icon sprite (stroke, 24-grid, one style) ---- */
  var SPRITE =
    '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true">' +
    '<symbol id="i-target" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></symbol>' +
    '<symbol id="i-chart" viewBox="0 0 24 24"><path d="M4 5v15h16M8 16v-4M12 16V8M16 16v-6"/></symbol>' +
    '<symbol id="i-lock" viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></symbol>' +
    '<symbol id="i-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/></symbol>' +
    '<symbol id="i-check" viewBox="0 0 24 24"><path d="M4 12l5 5L20 6"/></symbol>' +
    '<symbol id="i-trophy" viewBox="0 0 24 24"><path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 20h8M9 20l.5-2h5l.5 2"/></symbol>' +
    '</svg>';
  document.body.insertAdjacentHTML('afterbegin', SPRITE);

  var NAV = [
    { href: 'index.html', label: 'Home' },
    { href: 'slate.html', label: 'Make Picks' },
    { href: 'my-picks.html', label: 'My Picks' },
    { href: 'standings.html', label: 'Standings' },
    { href: 'how-it-works.html', label: 'How It Works' }
  ];

  function frag(html) {
    var t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstChild;
  }
  function isActive(href) { return href.split('#')[0] === PAGE; }

  var links = NAV.map(function (item) {
    return '<a href="' + item.href + '"' + (isActive(item.href) ? ' class="active"' : '') + '>' + item.label + '</a>';
  }).join('');

  var nav = frag(
    '<nav class="nav" aria-label="Primary">' +
      '<div class="nav-inner">' +
        '<a href="index.html" class="nav-logo">THE HANDICAPPER<span class="sub">NFL Pick\'em Pool</span></a>' +
        '<span class="nav-toggle" role="button" tabindex="0" aria-label="Menu"><span></span><span></span><span></span></span>' +
        '<div class="nav-links">' + links + '</div>' +
      '</div>' +
    '</nav>');

  var mount = document.getElementById('site-nav');
  if (mount) mount.replaceWith(nav);
  else document.body.insertBefore(nav, document.body.firstChild);

  var toggle = nav.querySelector('.nav-toggle');
  var linkbox = nav.querySelector('.nav-links');
  toggle.addEventListener('click', function () {
    var open = linkbox.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
  });

  var footer = frag(
    '<footer class="footer"><p><span class="accent">THE HANDICAPPER</span>' +
    ' &middot; <a href="https://github.com/peterlundquist33-source/joels-pickem">source</a></p></footer>');
  var fmount = document.getElementById('site-footer');
  if (fmount) fmount.replaceWith(footer);
  else document.body.appendChild(footer);

  /* ---- Commissioner nav link: only for an actually-signed-in commissioner ----
   * Left out of NAV entirely above (never in the initial markup) rather than
   * rendered-then-hidden, since Peter's call (2026-12-29) was that it
   * shouldn't show at all for anyone else, including on the login page
   * before anyone's signed in. handicapperConfig/roles is a normal public
   * read (same doc commissioner.html itself checks) — this is UX only, the
   * real gate is the Firestore rule on the commissioner-only writes
   * themselves. Fails closed: any error here just leaves the link out. */
  try {
    if (typeof firebase !== 'undefined' && typeof firebase.auth === 'function' && window.FIREBASE_CONFIG) {
      if (!firebase.apps.length) firebase.initializeApp(window.FIREBASE_CONFIG);
      firebase.auth().onAuthStateChanged(function (user) {
        if (!user) {
          // Signed out (no page reload happens on logout) — drop the link
          // immediately rather than leaving a stale one visible.
          var existing = linkbox.querySelector('a[href="commissioner.html"]');
          if (existing) existing.remove();
          return;
        }
        firebase.firestore().collection('handicapperConfig').doc('roles').get().then(function (snap) {
          var commissioners = (snap.exists && snap.data().commissioners) || [];
          if (commissioners.indexOf(user.uid) === -1) return;
          if (linkbox.querySelector('a[href="commissioner.html"]')) return; // onAuthStateChanged can refire
          var href = 'commissioner.html';
          var a = document.createElement('a');
          a.href = href;
          a.textContent = 'Commissioner';
          if (isActive(href)) a.className = 'active';
          linkbox.appendChild(a);
        }).catch(function () {});
      });
    }
  } catch (e) {}
})();
