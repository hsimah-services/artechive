(async () => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const ed = { html: $('html'), css: $('css'), js: $('js') };
  const read = (path) => fetch(path, { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : ''))
    .then((text) => text.replace(/\r\n?/g, '\n')) // as a textarea does, so an unedited pane compares equal
    .catch(() => '');
  const [html, css, js, manifest] = await Promise.all(['./snippet.html', './snippet.css', './snippet.js', './artefact.json'].map(read));
  const original = { html, css, js };
  try {
    const { title, description } = JSON.parse(manifest);
    document.title = $('title').textContent = title;
    $('about').textContent = $('about').title = description;
  } catch (e) { /* no manifest: keep the general title */ }

  const auto = $('auto'), stage = $('stage'), log = $('log'), count = $('count'), stamp = $('stamp');
  // Every artefact shares one localStorage, so each snippet needs a key of its
  // own. The fiddle keeps the one it had before it was a template. A preview
  // has no slug and saves nothing.
  const slug = (/^\/a\/([^/]+)\//.exec(location.pathname) || [])[1];
  const KEY = slug && (slug === 'fiddle' ? 'artechive.fiddle.v1' : 'artechive.fiddle.v1:' + slug);
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  if (isMac) { $('kbd').textContent = '⌘ ↵'; $('run').title = 'Run (⌘+Enter)'; }

  // ---- Saved work -------------------------------------------------------
  function load() {
    if (!KEY) return null;
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      // Edits to an older version of the snippet would hide the new one.
      if (saved && typeof saved === 'object' && (!saved.original || JSON.stringify(saved.original) === JSON.stringify(original))) return saved;
    } catch (e) { /* storage unavailable or corrupt: start from the original */ }
    return null;
  }
  function save() {
    if (!KEY) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({
        html: ed.html.value, css: ed.css.value, js: ed.js.value, auto: auto.checked, original,
      }));
    } catch (e) { /* private mode or quota: work just isn't kept */ }
  }
  const saved = load();
  for (const k of ['html', 'css', 'js']) {
    ed[k].value = saved && typeof saved[k] === 'string' ? saved[k] : original[k];
  }
  if (saved && typeof saved.auto === 'boolean') auto.checked = saved.auto;

  // ---- Console ------------------------------------------------------------
  let lines = 0, errors = 0;
  function clearLog() {
    log.textContent = '';
    lines = 0; errors = 0;
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Nothing logged yet.';
    log.appendChild(empty);
    updateCount();
  }
  function updateCount() {
    count.textContent = String(lines);
    count.classList.toggle('has-err', errors > 0);
  }
  function addLine(level, text) {
    if (lines === 0) log.textContent = '';
    if (lines >= 1000) log.removeChild(log.firstChild);
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 24;
    const row = document.createElement('div');
    row.className = level;
    row.textContent = text;
    log.appendChild(row);
    lines++;
    if (level === 'error') errors++;
    updateCount();
    if (atBottom) log.scrollTop = log.scrollHeight;
  }

  // ---- Running ------------------------------------------------------------
  // This script goes first in the preview. It forwards console calls and
  // uncaught errors to this page with postMessage.
  function bridge(token) {
    return `(function(){
var T=${JSON.stringify(token)};
function fmt(v,d,seen){
  d=d||0;seen=seen||[];
  if(typeof v==='string')return d?JSON.stringify(v):v;
  if(v===null||v===undefined||typeof v==='number'||typeof v==='boolean')return String(v);
  if(typeof v==='bigint')return v+'n';
  if(typeof v==='symbol')return v.toString();
  if(typeof v==='function')return 'ƒ '+(v.name||'anonymous')+'()';
  if(v instanceof Error)return v.name+': '+v.message+(v.stack&&d===0?'\\n'+v.stack.split('\\n').slice(0,4).join('\\n'):'');
  if(typeof Element!=='undefined'&&v instanceof Element){var s='<'+v.tagName.toLowerCase();if(v.id)s+='#'+v.id;if(v.className&&typeof v.className==='string')s+='.'+v.className.trim().split(/\\s+/).join('.');return s+'>';}
  if(seen.indexOf(v)>=0)return '[Circular]';
  if(d>3)return Array.isArray(v)?'[…]':'{…}';
  seen=seen.concat([v]);
  try{
    if(Array.isArray(v))return '['+v.slice(0,100).map(function(x){return fmt(x,d+1,seen)}).join(', ')+(v.length>100?', …':'')+']';
    if(v instanceof Map)return 'Map('+v.size+') {'+Array.from(v).slice(0,50).map(function(e){return fmt(e[0],d+1,seen)+' => '+fmt(e[1],d+1,seen)}).join(', ')+'}';
    if(v instanceof Set)return 'Set('+v.size+') {'+Array.from(v).slice(0,50).map(function(x){return fmt(x,d+1,seen)}).join(', ')+'}';
    var ks=Object.keys(v),n=v.constructor&&v.constructor.name;
    var body='{'+ks.slice(0,50).map(function(k){return k+': '+fmt(v[k],d+1,seen)}).join(', ')+(ks.length>50?', …':'')+'}';
    return (n&&n!=='Object'?n+' ':'')+body;
  }catch(e){return String(v)}
}
function send(level,args,line){
  var text;try{text=Array.prototype.map.call(args,function(a){return fmt(a)}).join(' ')}catch(e){text='[unprintable]'}
  try{parent.postMessage({fiddle:T,level:level,text:text,line:line||0},'*')}catch(e){}
}
['log','info','warn','error','debug'].forEach(function(m){
  var orig=console[m];
  console[m]=function(){send(m==='debug'?'log':m,arguments);if(orig)orig.apply(console,arguments)};
});
var oc=console.clear;console.clear=function(){send('clear',[]);if(oc)oc.call(console)};
addEventListener('error',function(e){
  send('error',[e.error&&e.error.name?e.error.name+': '+e.error.message:e.message||'Script error'],e.lineno);
});
addEventListener('unhandledrejection',function(e){send('error',['Uncaught (in promise) ',e.reason])});
addEventListener('securitypolicyviolation',function(e){
  if(e.blockedURI==='eval')return; // eval already throws an EvalError the code can see
  send('error',['Blocked by the security policy: '+e.violatedDirective+(e.blockedURI?' ('+e.blockedURI+')':'')]);
});
})();`;
  }

  // Keep user text from closing our wrapper tags early.
  const guard = (s, tag) => s.replace(new RegExp('</' + tag, 'gi'), '<\\/' + tag);

  let token = '', jsLine = 1;
  function run() {
    clearTimeout(timer);
    token = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const head = '<!DOCTYPE html><html><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<script>' + bridge(token) + '<\/script>'
      // The theme's variables work in every snippet. Its dark mode doesn't switch on by itself:
      // a snippet that never mentions it would get white text. Importing /theme.css turns it on.
      + '<link rel="stylesheet" href="/theme.css"><style>:root{color-scheme:normal}</style>'
      + '<style>' + guard(ed.css.value, 'style') + '</style>'
      + '</head><body>' + ed.html.value
      + '<script>';
    // Line in the preview document where the JavaScript pane starts, to report errors against the pane.
    jsLine = head.split('\n').length;
    const doc = head + guard(ed.js.value, 'script') + '\n<\/script></body></html>';

    // A fresh iframe each run, so timers and listeners from the last run die with it.
    // No allow-same-origin: the user's code can't reach this page or its storage.
    const frame = document.createElement('iframe');
    frame.title = 'Preview';
    frame.setAttribute('sandbox', 'allow-scripts allow-modals');
    frame.srcdoc = doc;
    stage.replaceChildren(frame);

    clearLog();
    const t = new Date();
    stamp.textContent = 'ran ' + t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  window.addEventListener('message', (e) => {
    const frame = stage.firstElementChild;
    if (!frame || e.source !== frame.contentWindow) return;
    const d = e.data;
    if (!d || d.fiddle !== token) return;
    if (d.level === 'clear') { clearLog(); addLine('sys', 'Console was cleared'); return; }
    let text = String(d.text);
    const line = Number(d.line) - jsLine + 1;
    if (d.line && line >= 1) text += '  (JavaScript line ' + line + ')';
    addLine(['log', 'info', 'warn', 'error'].includes(d.level) ? d.level : 'log', text);
  });

  // ---- Editing --------------------------------------------------------------
  let timer = 0, saveTimer = 0;
  function changed() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 300);
    if (auto.checked) { clearTimeout(timer); timer = setTimeout(run, 700); }
  }

  // insertText keeps the browser's undo history; fall back if it isn't supported.
  function insert(ta, text) {
    ta.focus();
    if (!document.execCommand || !document.execCommand('insertText', false, text)) {
      ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  }

  let escaped = false;
  for (const ta of Object.values(ed)) {
    ta.addEventListener('input', changed);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { escaped = true; return; }
      const wasEscaped = escaped; escaped = false;
      if (e.key === 'Tab' && !wasEscaped && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Tab indents. Press Esc first to Tab out of the editor instead.
        const { value, selectionStart: s, selectionEnd: end } = ta;
        if (s === end && !e.shiftKey) { e.preventDefault(); insert(ta, '  '); return; }
        e.preventDefault();
        const from = value.lastIndexOf('\n', s - 1) + 1;
        const block = value.slice(from, end);
        const out = e.shiftKey ? block.replace(/^ {1,2}/gm, '') : block.replace(/^/gm, '  ');
        ta.setSelectionRange(from, end);
        insert(ta, out);
        ta.setSelectionRange(from, from + out.length);
        return;
      }
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
        // Keep the current line's indentation, and indent one more after { ( [ or an opening tag.
        const s = ta.selectionStart;
        const line = ta.value.slice(ta.value.lastIndexOf('\n', s - 1) + 1, s);
        let indent = line.match(/^[ \t]*/)[0];
        if (/[{([]\s*$/.test(line) || /<([a-z][\w-]*)(\s[^>]*)?>\s*$/i.test(line) && !/<\/|\/>\s*$/.test(line)) indent += '  ';
        e.preventDefault();
        insert(ta, '\n' + indent);
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); }
  });
  $('run').addEventListener('click', run);
  $('clear').addEventListener('click', clearLog);
  for (const button of document.querySelectorAll('[data-copy]')) {
    button.addEventListener('click', async () => {
      const ta = ed[button.dataset.copy];
      try {
        await navigator.clipboard.writeText(ta.value);
        button.textContent = 'Copied';
      } catch (e) {
        ta.select();
        button.textContent = 'Selected';
      }
      setTimeout(() => { button.textContent = 'Copy'; }, 1500);
    });
  }
  auto.addEventListener('change', () => { save(); if (auto.checked) run(); });
  $('reset').addEventListener('click', () => {
    const edited = ['html', 'css', 'js'].some((k) => ed[k].value !== original[k]);
    if (edited && !confirm('Undo your edits in all three panes? They will be lost.')) return;
    for (const k of ['html', 'css', 'js']) ed[k].value = original[k];
    save();
    run();
  });

  run();
})();
