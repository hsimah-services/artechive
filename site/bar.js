// The library top bar: a way back to the gallery and a short note of what the
// artefact is, read from its artefact.json. nginx adds this script to every
// HTML page under /a/<slug>/ and /preview/<token>/, and the Markdown and n8n
// viewers load it with data-inline. It draws only on an artefact's own page,
// never inside a frame, and lives in a shadow root so neither side's CSS
// reaches the other. Dismissing it is remembered per artefact in localStorage.
(() => {
  if (window.__artechiveBar) return;
  window.__artechiveBar = true;
  try { if (window.top !== window) return; } catch { return; }

  const script = document.currentScript;
  const inline = !!script && script.hasAttribute('data-inline');
  const ART = /^\/(?:a\/([a-z0-9]+(?:-[a-z0-9]+)*)|preview\/([a-f0-9]{32}))\//;

  // Where the artefact lives: this page's own folder, or the viewer's ?src=.
  let m;
  if (inline) {
    m = ART.exec(new URLSearchParams(location.search).get('src') || '');
  } else {
    m = ART.exec(location.pathname);
    if (m && !/^\/[^/]+\/[^/]+\/(index\.html?)?$/.test(location.pathname)) return;
  }
  if (!m) return;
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

  const css = `
:host{all:initial}
.bar{position:${inline ? 'relative' : 'fixed'};top:0;left:0;right:0;z-index:2147483647;box-sizing:border-box;
  font:14px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#1f3b2a;color:#f4e6bf;
  border-bottom:1px solid #2f6b3f;${inline ? '' : 'box-shadow:0 2px 10px rgba(0,0,0,.35);'}text-align:start}
.row{display:flex;align-items:center;gap:10px;padding:4px 8px;min-height:40px;box-sizing:border-box}
a.back{flex:none;color:#c8e89a;text-decoration:none;font-weight:600;padding:5px 10px;border:1px solid #2f6b3f;border-radius:6px;white-space:nowrap}
a.back:hover{border-color:#d4b97a}
.what{flex:1;min-width:0;display:flex;align-items:baseline;gap:10px;overflow:hidden}
.title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:0 1 auto;min-width:0}
.meta{color:#d4b97a;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1 1 0;min-width:0}
.badge{flex:none;background:#d4b97a;color:#1f3b2a;border-radius:10px;padding:1px 8px;font-size:12px;font-weight:600;white-space:nowrap}
button{flex:none;font:inherit;color:inherit;background:none;border:1px solid transparent;border-radius:6px;min-width:34px;min-height:34px;padding:0 8px;cursor:pointer}
button:hover{border-color:#2f6b3f}
:focus-visible{outline:2px solid #8cc66b;outline-offset:1px}
.panel{padding:2px 14px 12px;max-width:80ch}
.panel p{margin:4px 0 8px}
.panel dl{display:grid;grid-template-columns:max-content 1fr;gap:3px 12px;margin:0;font-size:13px}
.panel dt{color:#d4b97a}
.panel dd{margin:0;overflow-wrap:anywhere}
.panel[hidden]{display:none}
@media (max-width:560px){.meta{display:none}}
@media print{.bar{display:none}}`;

  const host = el('div', { id: 'artechive-bar' });
  const root = host.attachShadow({ mode: 'open' });
  const back = el('a', { class: 'back', href: '/', title: 'Back to the artechive library' }, '\u2190 Library');
  back.addEventListener('click', (e) => {
    // Coming from the gallery: go back, so its search and tag filter survive.
    try {
      const r = document.referrer && new URL(document.referrer);
      if (r && r.origin === location.origin && r.pathname === '/' && history.length > 1) { e.preventDefault(); history.back(); }
    } catch { /* follow the link */ }
  });
  const title = el('span', { class: 'title' }, slug || 'Preview');
  const meta = el('span', { class: 'meta' });
  const what = el('span', { class: 'what' }, title, meta);
  const about = el('button', { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'about', title: 'About this artefact' }, 'About');
  const close = el('button', { type: 'button', 'aria-label': 'Hide this bar', title: preview ? 'Hide this bar' : 'Hide this bar for this artefact' }, '\u00d7');
  const panel = el('div', { class: 'panel', id: 'about', hidden: '' });
  const bar = el('div', { class: 'bar', role: 'navigation', 'aria-label': 'artechive' },
    el('div', { class: 'row' }, back, preview ? el('span', { class: 'badge' }, 'Preview, not published') : null, what, about, close),
    panel);
  root.append(el('style', {}, css), bar);

  const setOpen = (open) => { panel.hidden = !open; about.setAttribute('aria-expanded', String(open)); };
  about.addEventListener('click', () => setOpen(panel.hidden));
  bar.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });
  close.addEventListener('click', () => { if (!preview) store.hide(); host.remove(); });

  const header = inline && document.querySelector('body > header.top');
  if (header) header.after(host); else document.body.prepend(host);

  fetch(`${base}artefact.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .then((a) => {
      if (!a || typeof a !== 'object') { about.remove(); return; }
      if (a.title) title.textContent = a.title;
      const by = [fmt(a.created) && `added ${fmt(a.created)}`, a.submitted_by && `by ${a.submitted_by}`].filter(Boolean).join(' ');
      meta.textContent = [by, a.description].filter(Boolean).join(' \u00b7 ');
      const facts = [];
      const add = (k, v) => { if (v) facts.push(el('dt', {}, k), el('dd', {}, v)); };
      add('Added', [fmt(a.created), a.submitted_by && `by ${a.submitted_by}`].filter(Boolean).join(' '));
      add('Made with', a.made_with);
      add('Tags', Array.isArray(a.tags) ? a.tags.map((t) => `#${t}`).join(' ') : '');
      add('Prompt', a.prompt);
      add('Address', slug ? `/a/${slug}/` : '');
      panel.append(a.description ? el('p', {}, a.description) : '', facts.length ? el('dl', {}, facts) : '');
    })
    .catch(() => about.remove());
})();
