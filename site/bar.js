// The library button: the artechive logo in the top-right corner of every
// artefact. Hovering it (or tapping it, or tabbing to it) slides open a menu
// with a way back to the library, a link to the artefact's folder in the
// artefacts repo (when /status.json has a source_url), and what the artefact
// is, read from its artefact.json; moving off it shrinks it back to the logo.
// nginx adds this
// script to every HTML page under /a/<slug>/ and /preview/<token>/, and the
// Markdown viewer loads it with data-viewer (the artefact is then the one in
// ?src=). It draws only on an artefact's own page, never inside a frame,
// and lives in a shadow root so neither side's CSS reaches the other. Hiding it
// is remembered per artefact in localStorage, and an artefact can leave it out
// altogether with "hide_library_button": true in its artefact.json. It also
// gives the page artechive's tab icon when the artefact doesn't set one.
(() => {
  if (window.__artechiveBar) return;
  window.__artechiveBar = true;
  try { if (window.top !== window) return; } catch { return; }

  const script = document.currentScript;
  const viewer = !!script && script.hasAttribute('data-viewer');
  const ART = /^\/(?:a\/([a-z0-9]+(?:-[a-z0-9]+)*)|preview\/([a-f0-9]{32}))\//;

  // Where the artefact lives: this page's own folder, or the viewer's ?src=.
  let m;
  if (viewer) {
    m = ART.exec(new URLSearchParams(location.search).get('src') || '');
  } else {
    m = ART.exec(location.pathname);
    if (m && !/^\/[^/]+\/[^/]+\/(index\.html?)?$/.test(location.pathname)) return;
  }
  if (!m) return;

  // The tab icon: artechive's, unless the artefact declares its own. Done
  // before any of the checks below, so it applies even when the button is hidden.
  if (!document.querySelector('link[rel~="icon" i]')) {
    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.type = 'image/svg+xml';
    icon.href = '/favicon.svg';
    document.head.append(icon);
  }

  const slug = m[1] || null;
  const preview = !!m[2];
  const base = m[0];
  const key = slug && `artechive-bar:hidden:${slug}`;

  const store = {
    hidden() { try { return !!key && localStorage.getItem(key) === '1'; } catch { return false; } },
    hide() { try { if (key) localStorage.setItem(key, '1'); } catch { /* private mode */ } },
  };
  if (store.hidden()) return;

  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
    for (const k of kids.flat()) if (k != null && k !== '') e.append(k instanceof Node ? k : String(k));
    return e;
  };
  const fmt = (d) => {
    const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || '');
    return p ? new Date(+p[1], +p[2] - 1, +p[3]).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  };

  const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 22" shape-rendering="crispEdges" aria-hidden="true" focusable="false">
<path fill="#7a4a2a" d="M8 0h4v1h-4zM3 2h3v1h-3zM14 2h3v1h-3z"/>
<path fill="#f4e6bf" d="M8 1h3v1h-3zM8 2h3v1h-3zM3 3h2v1h-2zM8 3h3v1h-3zM14 3h2v1h-2zM3 4h2v1h-2zM8 4h3v1h-3zM14 4h2v1h-2zM3 5h2v1h-2zM8 5h3v1h-3zM14 5h2v1h-2zM4 6h1v1h-1zM8 6h3v1h-3zM14 6h1v1h-1zM9 7h1v1h-1z"/>
<path fill="#d4b97a" d="M11 1h1v1h-1zM11 2h1v1h-1zM5 3h1v1h-1zM11 3h1v1h-1zM16 3h1v1h-1zM5 4h1v1h-1zM11 4h1v1h-1zM16 4h1v1h-1zM5 5h1v1h-1zM11 5h1v1h-1zM16 5h1v1h-1zM5 6h1v1h-1zM11 6h1v1h-1zM15 6h1v1h-1zM10 7h1v1h-1z"/>
<path fill="#0e1f15" d="M2 5h1v1h-1zM6 5h1v1h-1zM13 5h1v1h-1zM17 5h1v1h-1zM1 6h1v1h-1zM3 6h1v1h-1zM6 6h2v1h-2zM12 6h2v1h-2zM16 6h1v1h-1zM18 6h1v1h-1zM1 7h1v1h-1zM4 7h2v1h-2zM8 7h1v1h-1zM11 7h1v1h-1zM14 7h2v1h-2zM18 7h1v1h-1zM0 8h1v1h-1zM5 8h1v1h-1zM9 8h2v1h-2zM14 8h1v1h-1zM19 8h1v1h-1zM0 9h1v1h-1zM5 9h1v1h-1zM14 9h1v1h-1zM19 9h1v1h-1zM0 10h1v1h-1zM4 10h1v1h-1zM15 10h1v1h-1zM19 10h1v1h-1zM1 11h1v1h-1zM3 11h1v1h-1zM7 11h1v1h-1zM12 11h1v1h-1zM16 11h1v1h-1zM18 11h1v1h-1zM1 12h1v1h-1zM3 12h1v1h-1zM8 12h1v1h-1zM11 12h1v1h-1zM16 12h1v1h-1zM18 12h1v1h-1zM2 13h1v1h-1zM9 13h2v1h-2zM17 13h1v1h-1zM2 14h1v1h-1zM5 14h1v1h-1zM14 14h1v1h-1zM17 14h1v1h-1zM3 15h1v1h-1zM6 15h1v1h-1zM13 15h1v1h-1zM16 15h1v1h-1zM4 16h2v1h-2zM14 16h2v1h-2zM6 17h8v1h-8zM9 18h1v1h-1zM9 19h1v1h-1zM11 19h1v1h-1zM10 20h1v1h-1zM10 21h1v1h-1zM12 21h1v1h-1z"/>
<path fill="#8cc66b" d="M2 6h1v1h-1zM17 6h1v1h-1zM3 7h1v1h-1zM6 7h1v1h-1zM13 7h1v1h-1zM16 7h1v1h-1zM1 8h1v1h-1zM3 8h1v1h-1zM6 8h1v1h-1zM8 8h1v1h-1zM11 8h1v1h-1zM13 8h1v1h-1zM16 8h1v1h-1zM18 8h1v1h-1zM2 9h1v1h-1zM7 9h1v1h-1zM9 9h2v1h-2zM12 9h1v1h-1zM17 9h1v1h-1zM8 10h1v1h-1zM11 10h1v1h-1zM4 11h1v1h-1zM9 11h2v1h-2zM15 11h1v1h-1zM5 12h1v1h-1zM7 12h1v1h-1zM12 12h1v1h-1zM14 12h1v1h-1zM6 13h1v1h-1zM8 13h1v1h-1zM11 13h1v1h-1zM13 13h1v1h-1zM7 14h1v1h-1zM12 14h1v1h-1z"/>
<path fill="#c8e89a" d="M2 7h1v1h-1zM17 7h1v1h-1zM2 8h1v1h-1zM7 8h1v1h-1zM12 8h1v1h-1zM17 8h1v1h-1zM8 9h1v1h-1zM11 9h1v1h-1zM9 10h2v1h-2zM6 12h1v1h-1zM13 12h1v1h-1zM7 13h1v1h-1zM12 13h1v1h-1z"/>
<path fill="#4f9a52" d="M7 7h1v1h-1zM12 7h1v1h-1zM4 8h1v1h-1zM15 8h1v1h-1zM1 9h1v1h-1zM3 9h1v1h-1zM6 9h1v1h-1zM13 9h1v1h-1zM16 9h1v1h-1zM18 9h1v1h-1zM2 10h1v1h-1zM5 10h1v1h-1zM7 10h1v1h-1zM12 10h1v1h-1zM14 10h1v1h-1zM17 10h1v1h-1zM5 11h1v1h-1zM8 11h1v1h-1zM11 11h1v1h-1zM14 11h1v1h-1zM4 12h1v1h-1zM9 12h2v1h-2zM15 12h1v1h-1zM4 13h1v1h-1zM15 13h1v1h-1zM6 14h1v1h-1zM8 14h1v1h-1zM11 14h1v1h-1zM13 14h1v1h-1zM7 15h1v1h-1zM12 15h1v1h-1zM10 18h1v1h-1zM10 19h1v1h-1zM11 20h1v1h-1zM11 21h1v1h-1z"/>
<path fill="#2f6b3f" d="M4 9h1v1h-1zM15 9h1v1h-1zM1 10h1v1h-1zM3 10h1v1h-1zM6 10h1v1h-1zM13 10h1v1h-1zM16 10h1v1h-1zM18 10h1v1h-1zM2 11h1v1h-1zM6 11h1v1h-1zM13 11h1v1h-1zM17 11h1v1h-1zM2 12h1v1h-1zM17 12h1v1h-1zM3 13h1v1h-1zM5 13h1v1h-1zM14 13h1v1h-1zM16 13h1v1h-1zM3 14h2v1h-2zM9 14h2v1h-2zM15 14h2v1h-2zM4 15h2v1h-2zM8 15h1v1h-1zM11 15h1v1h-1zM14 15h2v1h-2zM6 16h2v1h-2zM12 16h2v1h-2z"/>
<path fill="#7b4a8c" d="M9 15h2v1h-2zM8 16h4v1h-4z"/>
</svg>`;

  // Collapsed, the box is clipped to the 40px logo button in its top-right
  // corner; clip-path also limits where it takes clicks, so the rest of the
  // page stays usable. Open, the clip grows to show the whole menu.
  const css = `
:host{all:initial}
.box{position:fixed;top:10px;right:10px;z-index:2147483647;box-sizing:border-box;width:min(340px,calc(100vw - 20px));max-height:calc(100vh - 20px);overflow:hidden;
  font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#f4e6bf;background:#1f3b2a;border:1px solid #2f6b3f;border-radius:12px;
  box-shadow:0 4px 18px rgba(0,0,0,.35);text-align:start;
  clip-path:inset(0 0 calc(100% - 42px) calc(100% - 42px) round 12px);
  transition:clip-path .2s ease .25s}
.box:hover,.box.open,.box:has(:focus-visible){clip-path:inset(0 round 12px);transition-delay:0s}
.head{display:flex;align-items:center;gap:8px;padding:0 0 0 10px;height:40px}
a.btn{color:#c8e89a;text-decoration:none;font-weight:600;padding:4px 10px;border:1px solid #2f6b3f;border-radius:6px;white-space:nowrap}
a.btn:hover{border-color:#d4b97a}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;padding:0}
button.logo{margin-inline-start:auto;flex:none;width:40px;height:40px;display:grid;place-items:center;position:relative;opacity:.85;transition:opacity .15s}
.box:hover button.logo,.box.open button.logo{opacity:1}
button.logo svg{width:22px;height:auto;display:block}
button.logo .dot{position:absolute;top:6px;right:6px;width:8px;height:8px;border-radius:50%;background:#d4b97a;box-shadow:0 0 0 2px #1f3b2a}
.body{padding:4px 14px 12px;max-height:calc(100vh - 80px);overflow:auto}
.title{margin:0;font-weight:700;font-size:16px;overflow-wrap:anywhere}
.meta{margin:2px 0 0;color:#d4b97a;font-size:13px}
.desc{margin:8px 0 0}
dl{display:grid;grid-template-columns:max-content 1fr;gap:3px 12px;margin:10px 0 0;font-size:13px}
dt{color:#d4b97a}
dd{margin:0;overflow-wrap:anywhere}
button.hide{margin-top:12px;font-size:13px;color:#d4b97a;text-decoration:underline}
:focus-visible{outline:2px solid #8cc66b;outline-offset:2px;border-radius:4px}
@media (prefers-reduced-motion:reduce){.box,button.logo{transition:none}}
@media print{.box{display:none}}`;

  const host = el('div', { id: 'artechive-bar' });
  const root = host.attachShadow({ mode: 'open' });

  const back = el('a', { class: 'btn', href: '/', title: 'Back to the artechive library' }, '\u2190 Library');
  back.addEventListener('click', (e) => {
    // Coming from the gallery: go back, so its search and tag filter survive.
    try {
      const r = document.referrer && new URL(document.referrer);
      if (r && r.origin === location.origin && r.pathname === '/' && history.length > 1) { e.preventDefault(); history.back(); }
    } catch { /* follow the link */ }
  });
  const logo = el('button', { class: 'logo', type: 'button', 'aria-label': 'artechive: about this artefact', 'aria-expanded': 'false', 'aria-controls': 'menu' });
  logo.innerHTML = LOGO + (preview ? '<span class="dot"></span>' : '');
  const title = el('p', { class: 'title' }, slug || 'Preview');
  const meta = el('p', { class: 'meta' }, preview ? 'Preview, not published' : '');
  const body = el('div', { class: 'body', id: 'menu' }, title, meta);
  const hide = el('button', { class: 'hide', type: 'button' }, preview ? 'Hide' : 'Hide on this artefact');
  const box = el('div', { class: 'box', role: 'navigation', 'aria-label': 'artechive' },
    el('div', { class: 'head' }, back, logo),
    body);
  root.append(el('style', {}, css), box);

  // Hover opens it where there's a mouse; a tap or click pins it open until
  // the next tap, a tap elsewhere, or Escape.
  const setOpen = (open) => { box.classList.toggle('open', open); logo.setAttribute('aria-expanded', String(open)); };
  logo.addEventListener('click', () => setOpen(!box.classList.contains('open')));
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { setOpen(false); logo.blur(); } });
  document.addEventListener('pointerdown', (e) => { if (!e.composedPath().includes(host)) setOpen(false); }, true);
  hide.addEventListener('click', () => { if (!preview) store.hide(); host.remove(); });

  const getJson = (url) => fetch(url, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

  // The artefact's folder in the artefacts repo. A preview isn't in the repo yet.
  if (slug) {
    getJson('/status.json').then((s) => {
      const url = s && s.source_url;
      // Only a web address: a javascript: link would run on artechive's origin.
      if (typeof url !== 'string' || !/^https?:\/\//.test(url)) return;
      back.after(el('a', { class: 'btn', href: `${url}/${slug}`, target: '_blank', rel: 'noopener', title: 'Source code of this artefact' }, 'Source \u2197'));
    });
  }

  // Wait for artefact.json before drawing, so an artefact that opts out never shows the button.
  getJson(`${base}artefact.json`)
    .then((a) => {
      if (a && typeof a === 'object' && a.hide_library_button === true) return;
      document.body.append(host);
      if (a && typeof a === 'object') {
        if (a.title) title.textContent = a.title;
        const added = [fmt(a.created) && `Added ${fmt(a.created)}`, a.submitted_by && `by ${a.submitted_by}`].filter(Boolean).join(' ');
        meta.textContent = [preview ? 'Preview, not published' : '', added].filter(Boolean).join(' \u00b7 ');
        const facts = [];
        const add = (k, v) => { if (v) facts.push(el('dt', {}, k), el('dd', {}, v)); };
        add('Made with', a.made_with);
        add('Tags', Array.isArray(a.tags) ? a.tags.map((t) => `#${t}`).join(' ') : '');
        add('Prompt', a.prompt);
        add('Template for', a.template?.use_for);
        add('Made from', a.from_template && `the ${a.from_template} template`);
        body.append(a.description ? el('p', { class: 'desc' }, a.description) : '', facts.length ? el('dl', {}, facts) : '');
      }
      body.append(hide);
    });
})();
