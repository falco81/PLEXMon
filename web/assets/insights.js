/* ---- Insights (plexmon 2.12.0) --------------------------------------------------------
   Who watched what and how, what makes Plex transcode, the episodes missing and coming,
   subtitles and audio, the same thing twice, each new file read once, and Plex Media
   Server itself: is it answering, a new version, its caches. Plex is only read here - its
   API and a copy of its database - and a sleeping disk is never woken. And Settings →
   Notifications: how a message is sent, a test, what was sent. */
var NX = {d: null, w: null, h: null, nf: null, sub: 'watching', days: 30, poll: null, live: null, on: false,
  q: {}, open: {}};
try { NX.sub = localStorage.getItem('plexmon-nx-sub') || 'watching'; NX.days = +(localStorage.getItem('plexmon-nx-days') || 30); } catch (e) { }
var NX_SUBS = [
  ['watching', 'Watching', 'play', 'Who watched what, when and how - with what is playing now.'],
  ['transcode', 'Transcoding', 'chart', 'What made Plex transcode, and which files of the library are likely to.'],
  ['episodes', 'Episodes', 'calendar', 'Aired episodes that are not in Plex, and what comes next - from TVmaze.'],
  ['langs', 'Subtitles and audio', 'chat', 'Where the subtitles or the audio in the languages wanted are missing.'],
  ['dups', 'Duplicates', 'copy', 'One film or episode in more than one version - which to keep.'],
  ['newfiles', 'New files', 'film', 'Each file Plex took in, read once by ffprobe - only on a disk that is awake.'],
  ['server', 'Plex server', 'server', 'Is it answering, how hard it works, a new version, its caches.'],
  ['network', 'Network', 'ethernet', 'The network cards - a bond of two of them: which one carries the network, the other ready, what happened.']
];
var NX_DEC = {'direct play': ['Direct play', 'ok'], 'direct stream': ['Direct stream', 'info'], 'transcode': ['Transcode', 'warn']};

function nxTab(on) {
  NX.on = on;
  clearInterval(NX.live);
  NX.live = null;
  if (!on) return;
  nxLoad();
  NX.live = setInterval(function () {
    if (!NX.on || document.hidden || nxTyping()) return;
    if (NX.sub === 'watching') nxLoadPart('watching', true);
    if (NX.sub === 'server') nxLoadPart('health', true);
    if (NX.sub === 'network') nxLoadPart('network', true);
  }, 20000);
}
/* Somebody is typing on the page: nothing is redrawn under their hands (2.12.1). */
function nxTyping() {
  var a = document.activeElement;
  return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest && a.closest('#nx-host'));
}
function nxLoad() {
  api('insights').then(function (d) {
    NX.d = d;
    /* Drawn whole only the first time; after that the body is drawn again in place, at
       the same scroll position - the page never jumps when a job ends. */
    if (!$('nx-body')) nxDraw(); else { nxPills(); nxDrawBody(); }
    if (d.job && d.job.running) nxWatch();
    nxLoadSub();
  }).catch(oops);
}
function nxLoadSub() {
  if (NX.sub === 'watching' || NX.sub === 'transcode') nxLoadPart('watching');
  if (NX.sub === 'server') nxLoadPart('health');
  if (NX.sub === 'newfiles') nxLoadPart('newfiles');
  if (NX.sub === 'network' || !NX.net) nxLoadPart('network', NX.sub !== 'network');
}
function nxLoadPart(part, quiet) {
  var q = 'insights&part=' + part + (part === 'watching' ? '&days=' + NX.days : '');
  return api(q).then(function (x) {
    if (part === 'watching') NX.w = x;
    if (part === 'network') NX.net = x;
    if (part === 'health') NX.h = x;
    if (part === 'newfiles') NX.nf = x;
    if (quiet && nxTyping()) return;
    var want = {watching: ['watching', 'transcode'], health: ['server'], newfiles: ['newfiles'], network: ['network']}[part] || [];
    if (want.indexOf(NX.sub) >= 0) nxDrawBody();
    nxPills();
  }).catch(function (e) { if (!quiet) oops(e); });
}
function nxWatch() {
  if (NX.poll) return;
  var step = function () {
    api('insights', {action: 'job'}).then(function (x) {
      var j = x.job || {};
      if (NX.d) NX.d.job = j;
      nxDrawJob();
      nxPills();
      if (j.running) { NX.poll = setTimeout(step, 1000); return; }
      NX.poll = null;
      if (j.says === 'stopped') toast(txT(j.what) + ': ' + txT('stopped'), 'good');
      else if (j.error) toast(j.error, 'bad');
      else if (j.what) toast(txT(j.what) + ': ' + txT('done'), 'good');
      if (NX.on) nxLoad();
      if (PANE === 'notify' && TAB === 'settings') loadNotify();
    }).catch(function () { NX.poll = setTimeout(step, 3000); });
  };
  step();
}
function nxDo(body, after) {
  return api('insights', body).then(function (x) {
    if (x.job) { if (NX.d) NX.d.job = x.job; toast(x.message || 'started', 'good'); nxDrawBody(); nxPills(); nxWatch(); }
    else if (x.message && !x.confirm) toast(x.message, 'good');
    if (after) after(x);
    return x;
  }).catch(oops);
}
function nxRunning() { return !!(NX.d && NX.d.job && NX.d.job.running); }
function nxIcon(key, size) {
  var s = el('span', 'ix-ic');
  s.innerHTML = iconMarkup(key, size || 18);
  return s;
}
function nxPct(a, b) { return b ? Math.round(100 * a / b) : 0; }
function nxSE(s, e) { return 'S' + pad2(+s || 0) + 'E' + pad2(+e || 0); }
function nxHours(h) {
  var v = Number(h || 0);
  var t = v >= 100 ? Math.round(v).toString() : v.toFixed(1);
  if (numDecimal() === ',') t = t.replace('.', ',');
  return t;
}
/* Which sub-tab a job belongs to: its bar is drawn there, under that tab's own top. */
var NX_JOB_SUBS = {analyse: ['transcode', 'langs', 'dups'], episodes: ['episodes'], newfiles: ['newfiles'],
  sizes: ['server'], clean: ['server'], 'plex-check': ['server'], 'plex-update': ['server']};
function nxJobSubs() {
  var j = (NX.d && NX.d.job) || {};
  return NX_JOB_SUBS[j.kind] || [];
}
function nxJobShown() {
  var j = (NX.d && NX.d.job) || {};
  return !!j.what && (j.running || j.error || (Date.now() / 1000 - (j.ended || 0)) < 120);
}
function nxJobPct(j) {
  var pc = j.whole ? Math.round(100 * j.done / j.whole) : (j.running ? 4 : 100);
  if (!j.running && !j.error) pc = 100;
  return Math.max(0, Math.min(100, pc));
}
/* The scroller of the page: the panel when the page is framed, the window when not. */
function nxScroller() {
  var pn = $('tab-insights');
  return pn && pn.scrollHeight > pn.clientHeight && getComputedStyle(pn).overflowY !== 'visible' ? pn : null;
}
function nxKeepPlace(fn) {
  var pn = nxScroller(), st = pn ? pn.scrollTop : 0, wy = window.scrollY;
  var body = $('nx-body');
  if (body) body.style.minHeight = body.offsetHeight + 'px';
  fn();
  if (pn) pn.scrollTop = st;
  window.scrollTo(window.scrollX, wy);
  if (body) requestAnimationFrame(function () { body.style.minHeight = ''; if (pn && pn.scrollTop !== st) pn.scrollTop = st; });
}

/* ---- the frame: a title, the pills, the body --------------------------------------- */
function nxDraw() {
  var host = $('nx-host');
  if (!host) return;
  clear(host);
  var head = el('div', 'nx-head');
  var ht = el('div', 'nx-head-t');
  ht.appendChild(el('h2', 'ctl-title', 'Insights'));
  ht.appendChild(el('p', 'ctl-lede', 'What happens on this Plex server - read from its own API and a copy of its database. Nothing of Plex is changed by looking, and a sleeping disk is never woken.'));
  head.appendChild(ht);
  host.appendChild(head);
  var nav = el('div', 'nx-nav');
  nav.id = 'nx-nav';
  nav.setAttribute('role', 'tablist');
  host.appendChild(nav);
  var body = el('div', 'nx-body');
  body.id = 'nx-body';
  host.appendChild(body);
  nxPills();
  nxDrawBody();
}
function nxPills() {
  var nav = $('nx-nav');
  if (!nav) return;
  var subs = nxJobShown() ? nxJobSubs() : [], j = (NX.d && NX.d.job) || {};
  clear(nav);
  NX_SUBS.forEach(function (s) {
    var b = el('button', 'nx-pill' + (NX.sub === s[0] ? ' on' : ''));
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', NX.sub === s[0] ? 'true' : 'false');
    b.appendChild(nxIcon(s[2], 16));
    b.appendChild(el('span', '', s[1]));
    explain(b, s[3]);
    if (subs.indexOf(s[0]) >= 0) {
      /* The job of this tab, seen from any other: a turning ring and how far it is. */
      var run = el('span', 'nx-run ' + (j.running ? 'on' : j.error ? 'failed' : 'done'));
      run.appendChild(el('i', 'nx-spin'));
      run.appendChild(noI18n(el('b', '', j.running ? nxJobPct(j) + ' %' : j.error ? '!' : '✓')));
      b.appendChild(run);
      b.classList.add('has-job');
      var line = el('span', 'nx-pill-bar');
      line.style.width = (j.running ? nxJobPct(j) : 100) + '%';
      b.appendChild(line);
    } else {
      var badge = nxBadge(s[0]);
      if (badge) b.appendChild(badge);
    }
    b.onclick = function () {
      if (NX.sub === s[0]) return;
      NX.sub = s[0];
      try { localStorage.setItem('plexmon-nx-sub', s[0]); } catch (e) { }
      nxPills();
      var pn = nxScroller(), body = $('nx-body');
      nxDrawBody(true);
      /* A new tab starts at its own top, never in the middle of the one before. */
      if (body) {
        var gap = body.getBoundingClientRect().top - nav.getBoundingClientRect().bottom - 14;
        if (gap < 0) { if (pn) pn.scrollTop += gap; else window.scrollBy(0, gap); }
      }
      nxLoadSub();
    };
    nav.appendChild(b);
  });
  dressButtons(nav);
}
function nxBadge(sub) {
  var d = NX.d || {}, n = 0, cls = 'dim';
  if (sub === 'episodes' && d.episodes) { n = d.episodes.totals.missing; cls = n ? 'warn' : 'dim'; }
  if (sub === 'dups' && d.library) { n = d.library.dup_count != null ? d.library.dup_count : (d.library.dups || []).length; cls = 'dim'; }
  if (sub === 'watching' && NX.w) { n = (NX.w.live || []).length; cls = n ? 'ok live' : 'dim'; }
  if (sub === 'newfiles' && NX.nf && NX.nf.counts) { n = (NX.nf.counts.damaged || 0) + (NX.nf.counts['short'] || 0); cls = n ? 'crit' : 'dim'; }
  if (sub === 'network' && NX.net) {
    var off = (NX.net.bonds || []).filter(function (b) { return nxBondTone(b)[0] !== 'ok'; });
    if (off.length) return noI18n(el('span', 'nx-badge warn', '!'));
    if ((NX.net.bonds || []).length) return noI18n(el('span', 'nx-badge ok', '2×'));
  }
  if (!n) return null;
  return noI18n(el('span', 'nx-badge ' + cls, num(n)));
}
function nxDrawBody(fresh) {
  var body = $('nx-body');
  if (!body) return;
  var draw = function () {
    var frag = document.createDocumentFragment();
    var fn = {watching: nxWatching, transcode: nxTranscode, episodes: nxEpisodes, langs: nxLangs, dups: nxDups,
      newfiles: nxNewfiles, server: nxServer, network: nxNetwork}[NX.sub] || nxWatching;
    var holder = el('div', 'nx-body-in');
    fn(holder);
    /* The job's bar right under the top of the tab it belongs to (2.12.1). */
    var jh = el('div', 'nx-jobhost');
    jh.id = 'nx-job';
    var first = holder.querySelector('.nx-hero, .ix-hero');
    if (first && first.parentNode === holder) { holder.insertBefore(jh, first.nextSibling); first.classList.add('nx-hero-top'); }
    else holder.insertBefore(jh, holder.firstChild);
    while (holder.firstChild) frag.appendChild(holder.firstChild);
    clear(body);
    body.appendChild(frag);
    nxDrawJob();
    dressButtons(body);
    if (typeof explainWhatWasDrawn === 'function') explainWhatWasDrawn(body);
  };
  if (fresh) draw(); else nxKeepPlace(draw);
}

/* The job: a bar, what it says, Stop - in its own tab, joined to its top. */
function nxDrawJob() {
  var host = $('nx-job');
  if (!host || !NX.d) return;
  var j = NX.d.job || {};
  var mine = nxJobShown() && nxJobSubs().indexOf(NX.sub) >= 0;
  var prev = host.previousElementSibling;
  if (prev && prev.classList.contains('nx-hero-top')) prev.classList.toggle('joined', mine);
  if (!mine) { clear(host); return; }
  var c = host.firstChild;
  if (!c || c._kind !== j.kind + j.began) {
    clear(host);
    c = el('div', 'card full ix-job nx-job');
    c._kind = j.kind + j.began;
    var h = el('div', 'ix-job-h');
    h.appendChild(el('b', 'nx-job-t', j.what));
    h.appendChild(el('span', 'tag nx-job-tag', ''));
    h.appendChild(noI18n(el('span', 'muted small nx-job-s', '')));
    if (ADMIN) {
      var stp = cmdButton('Stop', 'cancel', 'small');
      stp.classList.add('right', 'nx-job-stop');
      stp.onclick = function () { busy(stp, true); api('insights', {action: 'stop'}).then(function (x) { toast(x.message, 'good'); }).catch(oops); };
      h.appendChild(stp);
    }
    c.appendChild(h);
    var bar = el('div', 'ix-bar');
    bar.appendChild(el('span', ''));
    c.appendChild(bar);
    var says = el('div', 'ix-says');
    says.appendChild(el('span', 'nx-job-says', ''));
    says.appendChild(noI18n(el('span', 'right muted nx-job-pc', '')));
    c.appendChild(says);
    host.appendChild(c);
    dressButtons(c);
  }
  /* Updated in place every second - the card keeps its size, nothing below it moves. */
  c.className = 'card full ix-job nx-job' + (j.running ? ' on' : j.error ? ' failed' : ' done');
  var pc = nxJobPct(j);
  var tag = c.querySelector('.nx-job-tag');
  tag.className = 'tag nx-job-tag ' + (j.running ? 'info' : j.says === 'stopped' ? 'dim' : j.error ? 'crit' : 'ok');
  tag.textContent = txT(j.running ? 'under way' : j.says === 'stopped' ? 'stopped' : j.error ? 'failed' : 'done');
  c.querySelector('.nx-job-s').textContent = j.running ? Math.round(Date.now() / 1000 - j.began) + ' s' : '';
  var stop = c.querySelector('.nx-job-stop');
  if (stop) stop.hidden = !j.running;
  c.querySelector('.ix-bar span').style.width = Math.max(2, pc) + '%';
  c.querySelector('.nx-job-says').textContent = j.error ? j.error : txT(j.says || '');
  c.querySelector('.nx-job-pc').textContent = pc + ' %';
}

/* ---- pieces drawn everywhere ------------------------------------------------------- */
function nxTiles(list) {
  var row = el('div', 'nx-tiles');
  list.forEach(function (t) {
    var x = el('div', 'nx-tile ' + (t.cls || 'info') + (t.zero ? ' zero' : ''));
    x.appendChild(nxIcon(t.icon || 'info', 20));
    var w = el('div', 'nx-tile-t');
    var b = noI18n(el('b', '', t.value));
    w.appendChild(b);
    w.appendChild(el('span', '', t.label));
    if (t.sub) w.appendChild(el('small', '', t.sub));
    x.appendChild(w);
    if (t.why) explain(x, t.why);
    row.appendChild(x);
  });
  return row;
}
function nxCard(title, icon, extra) {
  var c = el('div', 'card full nx-card');
  var h = el('div', 'nx-card-h');
  if (icon) h.appendChild(nxIcon(icon, 18));
  h.appendChild(el('h3', '', title));
  if (extra) { var r = el('div', 'nx-card-x'); extra.forEach(function (x) { r.appendChild(x); }); h.appendChild(r); }
  c.appendChild(h);
  return c;
}
function nxEmpty(icon, title, words, button) {
  var c = el('div', 'card full nx-empty');
  c.appendChild(nxIcon(icon, 30));
  c.appendChild(el('b', '', title));
  if (words) c.appendChild(el('p', '', words));
  if (button) c.appendChild(button);
  return c;
}
function nxMeta(at, by, took) {
  var m = el('div', 'nx-meta');
  m.appendChild(nxIcon('clock', 13));
  m.appendChild(el('span', '', 'Looked through'));
  m.appendChild(el('span', '', ago(at)));
  if (by || took) m.appendChild(noI18n(el('span', '', '· ' + (by || '') + (took ? ' · ' + took + ' s' : ''))));
  return m;
}
/* A bar per item: a label, a bar, a number. */
function nxBars(items, opts) {
  opts = opts || {};
  var box = el('div', 'nx-bars');
  var max = Math.max.apply(null, items.map(function (i) { return i.n; }).concat([1]));
  items.forEach(function (it) {
    var row = el('div', 'nx-barrow');
    var lab = el('span', 'nx-bar-l', it.label);
    if (opts.raw || it.raw) noI18n(lab);
    lab.title = it.label;
    row.appendChild(lab);
    var tr = el('span', 'nx-bar-t');
    var f = el('span', 'nx-bar-f ' + (it.cls || opts.cls || 'info'));
    f.style.width = Math.max(2, 100 * it.n / max) + '%';
    tr.appendChild(f);
    row.appendChild(tr);
    row.appendChild(noI18n(el('span', 'nx-bar-n', it.text || num(it.n))));
    box.appendChild(row);
  });
  return box;
}
/* A ring of parts: [{n, cls, label}]. */
function nxDonut(parts, mid, sub) {
  var total = parts.reduce(function (a, p) { return a + p.n; }, 0);
  var box = el('div', 'nx-donut');
  var r = 46, c = 2 * Math.PI * r, at = 0;
  var svg = '<svg viewBox="0 0 120 120"><circle class="bg" cx="60" cy="60" r="' + r + '"/>';
  parts.forEach(function (p) {
    if (!p.n || !total) return;
    var len = c * p.n / total;
    svg += '<circle class="seg ' + p.cls + '" cx="60" cy="60" r="' + r + '" style="stroke-dasharray:' + Math.max(0, len - 2).toFixed(1) + ' ' + c.toFixed(1) + ';stroke-dashoffset:' + (-at).toFixed(1) + '"/>';
    at += len;
  });
  svg += '</svg>';
  var ring = el('div', 'nx-donut-ring');
  ring.innerHTML = svg;
  var m = el('div', 'nx-donut-mid');
  m.appendChild(noI18n(el('b', '', mid)));
  if (sub) m.appendChild(el('span', '', sub));
  ring.appendChild(m);
  box.appendChild(ring);
  var leg = el('div', 'nx-legend');
  parts.forEach(function (p) {
    var row = el('div', 'nx-leg');
    row.appendChild(el('i', 'nx-sw ' + p.cls));
    row.appendChild(el('span', '', p.label));
    row.appendChild(noI18n(el('b', '', num(p.n))));
    row.appendChild(noI18n(el('small', 'muted', total ? nxPct(p.n, total) + ' %' : '')));
    leg.appendChild(row);
  });
  box.appendChild(leg);
  return box;
}
/* Columns per day, stacked: series [{key, cls, label}]. */
function nxColumns(rows, series, opts) {
  opts = opts || {};
  var W = 760, H = 190, pad = 26, n = rows.length || 1;
  var totals = rows.map(function (r) { return series.reduce(function (a, s) { return a + (r[s.key] || 0); }, 0); });
  var max = Math.max.apply(null, totals.concat([1]));
  var nice = Math.max(1, Math.ceil(max / 4)) * 4;
  var bw = (W - pad) / n, g = Math.min(4, bw * 0.25);
  var svg = '<svg viewBox="0 0 ' + W + ' ' + (H + 22) + '" preserveAspectRatio="none" class="nx-cols">';
  for (var i = 0; i <= 4; i++) {
    var y = H - (H - 8) * i / 4;
    svg += '<line class="grid" x1="' + pad + '" x2="' + W + '" y1="' + y + '" y2="' + y + '"/>';
    svg += '<text class="ax" x="' + (pad - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + Math.round(nice * i / 4) + '</text>';
  }
  rows.forEach(function (r, k) {
    var x = pad + k * bw + g / 2, y0 = H, tip = (r.label || r.day) + ': ';
    series.forEach(function (s) {
      var v = r[s.key] || 0;
      if (!v) return;
      var hgt = (H - 8) * v / nice;
      y0 -= hgt;
      svg += '<rect class="b ' + s.cls + '" x="' + x.toFixed(1) + '" y="' + y0.toFixed(1) + '" width="' + Math.max(1, bw - g).toFixed(1) + '" height="' + Math.max(0, hgt - 0.5).toFixed(1) + '" rx="2"/>';
      tip += txT(s.label) + ' ' + v + '  ';
    });
    svg += '<rect class="hit" x="' + (pad + k * bw).toFixed(1) + '" y="0" width="' + bw.toFixed(1) + '" height="' + H + '"><title>' + htmlText(tip) + '</title></rect>';
    var every = Math.ceil(n / 8);
    if (k % every === 0) svg += '<text class="ax" x="' + (x + (bw - g) / 2).toFixed(1) + '" y="' + (H + 16) + '" text-anchor="middle">' + htmlText(r.short || '') + '</text>';
  });
  svg += '</svg>';
  var box = noI18n(el('div', 'nx-chart'));
  box.innerHTML = svg;
  if (opts.legend !== false) {
    var leg = el('div', 'nx-legend row');
    series.forEach(function (s) {
      var row = el('div', 'nx-leg');
      row.appendChild(el('i', 'nx-sw ' + s.cls));
      row.appendChild(el('span', '', s.label));
      leg.appendChild(row);
    });
    var wrap = el('div', 'nx-chartwrap');
    wrap.appendChild(box);
    wrap.appendChild(leg);
    return wrap;
  }
  return box;
}
function nxSpark(points, cls) {
  var W = 300, H = 60;
  if (!points.length) return el('div', 'nx-spark none');
  var max = Math.max(100, Math.max.apply(null, points.map(function (p) { return p[1]; })));
  var t0 = points[0][0], t1 = points[points.length - 1][0] || t0 + 1;
  var d = points.map(function (p, i) {
    var x = (W * (p[0] - t0) / Math.max(1, t1 - t0)).toFixed(1), y = (H - 2 - (H - 4) * p[1] / max).toFixed(1);
    return (i ? 'L' : 'M') + x + ' ' + y;
  }).join(' ');
  var box = noI18n(el('div', 'nx-spark ' + (cls || '')));
  box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"><path class="area" d="' + d + ' L' + W + ' ' + H + ' L0 ' + H + ' Z"/><path class="ln" d="' + d + '"/></svg>';
  return box;
}
function nxDecTag(dec) {
  var x = NX_DEC[dec] || [dec || '?', 'dim'];
  return el('span', 'nx-dec ' + x[1], x[0]);
}
/* A long list in pages, with its own search (2.12.1). Typing redraws only the rows of this
   list - never the page, never the box being typed in - and the list keeps the height it had
   while a search narrows it, so nothing below or above moves under the hand. No scroll bar of
   its own: the page has the only one. */
NX.page = NX.page || {};
function nxPaged(card, key, all, draw, opts) {
  opts = opts || {};
  var per = opts.per || 20;
  var head = card.querySelector('.nx-card-h');
  var count = noI18n(el('span', 'nx-count-chip', ''));
  if (head) head.insertBefore(count, head.querySelector('.nx-card-x'));
  var list = el('div', opts.cls || 'nx-list');
  var foot = el('div', 'nx-pager');
  var held = 0;
  if (opts.text && all.length > 6 && head) {
    var x = el('div', 'nx-card-x');
    var i = el('input');
    i.type = 'search';
    i.className = 'nx-find';
    i.placeholder = txT(opts.placeholder || 'Find…');
    i.value = NX.q[key] || '';
    i.oninput = function () {
      if (!held && i.value) held = list.offsetHeight;
      NX.q[key] = i.value;
      NX.page[key] = 0;
      clearTimeout(i._t);
      i._t = setTimeout(function () { render(false); }, 150);
    };
    x.appendChild(i);
    head.appendChild(x);
  }
  var render = function (jump) {
    var q = (NX.q[key] || '').trim().toLowerCase();
    var rows = q && opts.text ? all.filter(function (r) { return String(opts.text(r)).toLowerCase().indexOf(q) >= 0; }) : all;
    var pages = Math.max(1, Math.ceil(rows.length / per));
    var pg = Math.min(NX.page[key] || 0, pages - 1);
    NX.page[key] = pg;
    var top = card.getBoundingClientRect().top;
    list.style.minHeight = q && held ? held + 'px' : '';
    if (!q) held = 0;
    var frag = document.createDocumentFragment();
    rows.slice(pg * per, pg * per + per).forEach(function (r, n) { frag.appendChild(draw(r, pg * per + n)); });
    if (!rows.length) frag.appendChild(el('div', 'nx-none', q ? 'Nothing matches.' : (opts.empty || 'Nothing here.')));
    clear(list);
    list.appendChild(frag);
    count.textContent = q ? num(rows.length) + ' / ' + num(all.length) : num(all.length);
    clear(foot);
    foot.hidden = pages < 2;
    if (pages > 1) {
      var go = function (n) { NX.page[key] = n; render(true); };
      var prev = iconButton('prev', txT('Previous'));
      prev.disabled = pg === 0;
      prev.onclick = function () { go(pg - 1); };
      foot.appendChild(prev);
      var nums = el('div', 'nx-pages');
      var want = [0, pages - 1, pg - 2, pg - 1, pg, pg + 1, pg + 2].filter(function (n, k, a) { return n >= 0 && n < pages && a.indexOf(n) === k; }).sort(function (a, b) { return a - b; });
      want.forEach(function (n, k) {
        if (k && n - want[k - 1] > 1) nums.appendChild(el('span', 'nx-gap', '…'));
        var b = noI18n(el('button', 'nx-pg' + (n === pg ? ' on' : ''), String(n + 1)));
        b.type = 'button';
        b.onclick = function () { go(n); };
        nums.appendChild(b);
      });
      foot.appendChild(nums);
      var next = iconButton('next', txT('Next'));
      next.disabled = pg >= pages - 1;
      next.onclick = function () { go(pg + 1); };
      foot.appendChild(next);
      foot.appendChild(noI18n(el('span', 'nx-pg-of', num(pg * per + 1) + '–' + num(Math.min(rows.length, pg * per + per)) + ' / ' + num(rows.length))));
    }
    dressButtons(card);
    /* Another page: the list starts where the eye is - its card's top stays where it was,
       or comes into view if it had gone above. */
    if (jump) {
      var now = card.getBoundingClientRect().top, pn = nxScroller();
      var nv = $('nx-nav'), limit = nv ? nv.getBoundingClientRect().bottom : (pn ? pn.getBoundingClientRect().top : 0);
      var want2 = Math.max(limit + 8, Math.min(top, now));
      if (pn) pn.scrollTop += now - want2; else window.scrollBy(0, now - want2);
    }
  };
  card.appendChild(list);
  card.appendChild(foot);
  render(false);
  return card;
}

/* ---- Watching --------------------------------------------------------------------- */
function nxWatching(body) {
  var w = NX.w;
  body.appendChild(nxLive(w));
  var bar = el('div', 'nx-toolbar');
  var rg = el('div', 'nx-seg');
  [[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, 'A year']].forEach(function (o) {
    var b = el('button', 'nx-seg-b' + (NX.days === o[0] ? ' on' : ''), o[1]);
    b.type = 'button';
    b.onclick = function () {
      NX.days = o[0];
      try { localStorage.setItem('plexmon-nx-days', String(o[0])); } catch (e) { }
      NX.w = null; nxDrawBody(); nxLoadPart('watching');
    };
    rg.appendChild(b);
  });
  bar.appendChild(rg);
  bar.appendChild(el('span', 'muted small', 'The plays from Plex\'s own history; how they were played from plexmon\'s look at Plex every minute (from 2.12.0 on).'));
  body.appendChild(bar);
  if (!w) { body.appendChild(el('div', 'nx-loading', 'Loading…')); return; }
  if (w.error) {
    var b0 = el('div', 'ix-banner crit');
    b0.appendChild(nxIcon('info'));
    b0.appendChild(el('div', '', w.error));
    body.appendChild(b0);
  }
  var t = w.totals || {};
  var seen = t.direct + t.stream + t.transcode;
  body.appendChild(nxTiles([
    {cls: 'info', icon: 'play', value: num(t.plays), label: 'Plays', sub: txT('in Plex\'s history'), zero: !t.plays},
    {cls: 'violet', icon: 'clock', value: nxHours(t.hours) + ' h', label: 'Hours watched', sub: txT('seen by plexmon'), zero: !t.hours},
    {cls: 'ok', icon: 'people', value: num(t.users), label: 'People', zero: !t.users},
    {cls: t.transcode ? 'warn' : 'ok', icon: 'chart', value: (seen ? nxPct(t.transcode, seen) : 0) + ' %', label: 'Transcoded', sub: num(t.transcode) + ' / ' + num(seen), zero: !seen,
      why: 'Of the plays plexmon saw, how many Plex had to transcode the picture of. Direct play and direct stream cost the processor almost nothing.'},
    {cls: 'dim', icon: 'globe', value: num(t.remote), label: 'From outside', zero: !t.remote, why: 'Plays from a player that is not on this network.'}
  ]));
  var grid = el('div', 'nx-grid2');
  var c1 = nxCard('Plays per day', 'chart');
  var rows = (w.series || []).map(function (r) {
    var p = r.day.split('-');
    return {day: r.day, label: p[2] + '-' + p[1] + '-' + p[0], short: p[2] + '.' + p[1] + '.', plays: r.plays, direct: r.direct, stream: r.stream, transcode: r.transcode};
  });
  var anySample = rows.some(function (r) { return r.direct + r.stream + r.transcode > 0; });
  if (anySample) {
    rows.forEach(function (r) { r.other = Math.max(0, r.plays - r.direct - r.stream - r.transcode); });
    c1.appendChild(nxColumns(rows, [{key: 'direct', cls: 'ok', label: 'Direct play'}, {key: 'stream', cls: 'info', label: 'Direct stream'}, {key: 'transcode', cls: 'warn', label: 'Transcode'},
      {key: 'other', cls: 'dim', label: 'Not seen by plexmon'}]));
  } else {
    c1.appendChild(nxColumns(rows, [{key: 'plays', cls: 'info', label: 'Plays'}]));
  }
  grid.appendChild(c1);
  var c2 = nxCard('How it was played', 'play');
  if (seen) {
    c2.appendChild(nxDonut([{n: t.direct, cls: 'ok', label: 'Direct play'}, {n: t.stream, cls: 'info', label: 'Direct stream'}, {n: t.transcode, cls: 'warn', label: 'Transcode'}],
      nxPct(t.direct + t.stream, seen) + ' %', 'without transcoding'));
  } else c2.appendChild(el('p', 'muted small', 'Nothing seen yet - plexmon looks at Plex once a minute, from now on.'));
  if ((w.why || []).length) {
    c2.appendChild(el('div', 'nx-sub-h', 'Why Plex transcoded'));
    c2.appendChild(nxBars(w.why.map(function (x) { return {label: x.what, n: x.n, cls: 'warn', raw: true}; })));
  }
  grid.appendChild(c2);
  body.appendChild(grid);
  var grid2 = el('div', 'nx-grid2');
  var c3 = nxCard('Watched most', 'star');
  if ((w.top || []).length) {
    var lst = el('ol', 'nx-rank');
    var max = w.top[0].plays || 1;
    w.top.forEach(function (x, i) {
      var li = el('li', '');
      li.appendChild(noI18n(el('span', 'nx-rank-n', String(i + 1))));
      var mid = el('div', 'nx-rank-b');
      var tt = el('div', 'nx-rank-t');
      tt.appendChild(noI18n(el('b', '', x.title)));
      tt.appendChild(el('span', 'tag dim', x.kind === 'show' ? 'TV show' : 'Film'));
      mid.appendChild(tt);
      var tr = el('span', 'nx-bar-t thin');
      var f = el('span', 'nx-bar-f ' + (i < 3 ? 'violet' : 'info'));
      f.style.width = Math.max(3, 100 * x.plays / max) + '%';
      tr.appendChild(f);
      mid.appendChild(tr);
      li.appendChild(mid);
      li.appendChild(noI18n(el('span', 'nx-rank-c', num(x.plays) + '×')));
      lst.appendChild(li);
    });
    c3.appendChild(lst);
  } else c3.appendChild(el('p', 'muted small', 'Nothing watched in this time.'));
  grid2.appendChild(c3);
  var c4 = nxCard('People', 'people');
  if ((w.users || []).length) {
    var tb = el('table', 'rows nx-table');
    var th = el('thead');
    var hr = el('tr');
    ['Who', 'Plays', 'Hours', 'Transcoded', 'Last'].forEach(function (x, i) { hr.appendChild(el('th', i ? 'n' : '', x)); });
    th.appendChild(hr);
    tb.appendChild(th);
    var tbd = el('tbody');
    w.users.forEach(function (u) {
      var tr2 = el('tr');
      var who = el('td', 'nx-who');
      who.appendChild(noI18n(el('span', 'nx-avatar', (u.user || '?').charAt(0).toUpperCase())));
      who.appendChild(noI18n(el('span', '', u.user)));
      tr2.appendChild(who);
      tr2.appendChild(noI18n(el('td', 'n', num(u.plays))));
      tr2.appendChild(noI18n(el('td', 'n', nxHours(u.hours))));
      tr2.appendChild(noI18n(el('td', 'n' + (u.transcode ? ' warnt' : ''), num(u.transcode))));
      tr2.appendChild(el('td', 'n muted', ago(u.last)));
      tbd.appendChild(tr2);
    });
    tb.appendChild(tbd);
    var sc = el('div', 'nx-scroll');
    sc.appendChild(tb);
    c4.appendChild(sc);
  } else c4.appendChild(el('p', 'muted small', 'Nobody yet.'));
  grid2.appendChild(c4);
  body.appendChild(grid2);
  if ((w.players || []).length) {
    var c5 = nxCard('Players', 'tv');
    var pl = el('div', 'nx-players');
    w.players.forEach(function (p) {
      var all = p.direct + p.stream + p.transcode || 1;
      var row = el('div', 'nx-player');
      row.appendChild(noI18n(el('span', 'nx-player-n', p.player)));
      var st = el('span', 'nx-stack');
      [['direct', 'ok'], ['stream', 'info'], ['transcode', 'warn']].forEach(function (k) {
        if (!p[k[0]]) return;
        var s = el('span', 'nx-bar-f ' + k[1]);
        s.style.width = (100 * p[k[0]] / all) + '%';
        s.title = p[k[0]] + '';
        st.appendChild(s);
      });
      row.appendChild(st);
      row.appendChild(noI18n(el('span', 'nx-bar-n', num(all))));
      pl.appendChild(row);
    });
    c5.appendChild(pl);
    body.appendChild(c5);
  }
  var c6 = nxCard('What was played lately', 'history');
  if ((w.recent || []).length) {
    var list = el('div', 'nx-feed');
    w.recent.forEach(function (r) {
      var row = el('div', 'nx-feed-r');
      row.appendChild(nxDecTag(r.decision));
      var b = el('div', 'nx-feed-b');
      var t1 = el('div', 'nx-feed-t');
      t1.appendChild(noI18n(el('b', '', r.show ? r.show + ' · ' + nxSE(r.season, r.ep) : r.title)));
      if (r.show) t1.appendChild(noI18n(el('span', 'muted', r.title)));
      b.appendChild(t1);
      var t2 = el('div', 'nx-feed-s');
      t2.appendChild(noI18n(el('span', '', r.user + ' · ' + (r.product || r.player || '') + (r.local ? '' : ' · ↗'))));
      if (r.reasons) t2.appendChild(noI18n(el('span', 'nx-why', r.reasons)));
      b.appendChild(t2);
      row.appendChild(b);
      var rt = el('div', 'nx-feed-at');
      rt.appendChild(noI18n(el('span', '', stamp(r.started))));
      if (r.watched) rt.appendChild(noI18n(el('span', 'muted', span(r.watched))));
      row.appendChild(rt);
      list.appendChild(row);
    });
    c6.appendChild(list);
  } else c6.appendChild(el('p', 'muted small', 'plexmon has not seen anything played yet - it looks at Plex once a minute.'));
  body.appendChild(c6);
}
function nxLive(w) {
  var c = el('div', 'card full nx-live');
  var h = el('div', 'nx-card-h');
  var dot = el('span', 'nx-livedot' + (w && (w.live || []).length ? ' on' : ''));
  h.appendChild(dot);
  h.appendChild(el('h3', '', 'Playing now'));
  if (w && w.live_at) h.appendChild(el('span', 'muted small nx-card-x', ago(w.live_at)));
  c.appendChild(h);
  var live = (w && w.live) || [];
  if (!live.length) {
    c.appendChild(el('p', 'muted small nx-live-none', w ? 'Nobody is watching.' : 'Loading…'));
    return c;
  }
  var g = el('div', 'nx-live-g');
  live.forEach(function (s) {
    var x = el('div', 'nx-stream ' + ((NX_DEC[s.decision] || [])[1] || 'dim'));
    var top = el('div', 'nx-stream-t');
    top.appendChild(nxIcon(s.kind === 'episode' ? 'tv' : s.kind === 'track' ? 'music' : 'film', 18));
    var tt = el('div', 'nx-stream-n');
    tt.appendChild(noI18n(el('b', '', s.show || s.title)));
    tt.appendChild(noI18n(el('span', '', s.show ? nxSE(s.season, s.ep) + ' · ' + s.title : (s.res ? s.res.toUpperCase() : ''))));
    top.appendChild(tt);
    if (s.state === 'paused') top.appendChild(el('span', 'tag dim', 'paused'));
    x.appendChild(top);
    var who = el('div', 'nx-stream-w');
    who.appendChild(noI18n(el('span', 'nx-avatar small', (s.user || '?').charAt(0).toUpperCase())));
    who.appendChild(noI18n(el('span', '', s.user + ' · ' + (s.product || '') + (s.player ? ' (' + s.player + ')' : ''))));
    if (!s.local) who.appendChild(el('span', 'tag info', 'outside'));
    x.appendChild(who);
    var dec = el('div', 'nx-stream-d');
    dec.appendChild(nxDecTag(s.decision));
    if (s.hw) dec.appendChild(el('span', 'tag ok', 'hardware'));
    if (s.reasons) dec.appendChild(noI18n(el('span', 'nx-why', s.reasons)));
    x.appendChild(dec);
    var bar = el('div', 'nx-prog');
    var f = el('span', '');
    f.style.width = (s.duration ? Math.min(100, 100 * s.offset / s.duration) : 0) + '%';
    bar.appendChild(f);
    x.appendChild(bar);
    var ft = noI18n(el('div', 'nx-stream-f'));
    ft.appendChild(el('span', '', span(s.offset) + ' / ' + span(s.duration)));
    ft.appendChild(el('span', '', [s.vcodec, s.acodec, s.container].filter(Boolean).join(' · ').toUpperCase() + (s.bandwidth ? ' · ' + (s.bandwidth / 1000).toFixed(1) + ' Mb/s' : '')));
    x.appendChild(ft);
    g.appendChild(x);
  });
  c.appendChild(g);
  return c;
}

/* ---- Transcoding ------------------------------------------------------------------ */
var NX_ADVICE = [
  [/HEVC|H\.265|AV1|VP9/i, 'The picture is in a codec the player cannot play: a player that knows it (Apple TV 4K, Shield, a recent TV app) plays it directly; otherwise only a version in H.264 helps (Plex → Optimize, or ffmpeg).'],
  [/4K/, 'A 4K picture to a 1080p player, or over a slow line: a 1080p version beside it (Plex → Optimize → Optimized for TV), or the player set to original quality.'],
  [/Mb\/s/, 'A bit rate higher than the player or the line allows: the quality of the player set to original / maximum, or a version with a lower bit rate.'],
  [/TrueHD|DTS|MLP/i, 'The audio is TrueHD or DTS, which few players decode: a second audio track in AC-3/E-AC-3 beside it costs nothing to play - ffmpeg -i in.mkv -map 0 -c copy -map 0:a:0 -c:a:1 eac3 out.mkv'],
  [/PGS|VOBSUB|DVD_SUB|DVB/i, 'Picture subtitles (PGS, VobSub) are burned into the picture for most players - the whole film transcoded. Subtitles as text (SRT) beside them, or turned into text (Subtitle Edit, OCR).'],
  [/AVI|WMV|ASF|MPEG|MPG|FLV|VOB|M2TS|\bTS\b|container/i, 'An old container: remuxed to MKV or MP4 without touching the picture - ffmpeg -i in.avi -c copy out.mkv']
];
function nxAdvice(reasons) {
  var said = [];
  NX_ADVICE.forEach(function (a) {
    if (reasons.some(function (r) { return a[0].test(r); }) && said.indexOf(a[1]) < 0) said.push(a[1]);
  });
  return said;
}
function nxTranscode(body) {
  var lib = NX.d && NX.d.library, w = NX.w;
  var top = el('div', 'card full nx-hero');
  var ht = el('div', 'nx-hero-t');
  ht.appendChild(el('h2', '', 'What makes Plex transcode'));
  ht.appendChild(el('p', 'ix-lede', 'Transcoding costs the processor - a 4K picture may be more than a small one keeps up with. Below: what Plex really transcoded, seen once a minute - and which files of the library are likely to be, read from a copy of its database.'));
  if (lib) ht.appendChild(nxMeta(lib.at, lib.by, lib.took));
  top.appendChild(ht);
  if (ADMIN) {
    var go = cmdButton(lib ? 'Look through the files again' : 'Look through the files', 'search', 'primary');
    go.disabled = nxRunning();
    explain(go, 'One look through a copy of Plex\'s database gives Transcoding, Subtitles and audio, and Duplicates together. Plex goes on; no disk is read.');
    go.onclick = function () { nxDo({action: 'analyse'}); };
    top.appendChild(go);
  }
  body.appendChild(top);
  var rk = lib ? lib.risk : null;
  var t = (w && w.totals) || {};
  body.appendChild(nxTiles([
    {cls: t.transcode ? 'warn' : 'ok', icon: 'play', value: num(t.transcode || 0), label: 'Transcoded plays', sub: txT('seen by plexmon'), zero: !t.transcode},
    {cls: rk && rk.count ? 'warn' : 'ok', icon: 'film', value: rk ? num(rk.count) : '–', label: 'Files likely to be transcoded', sub: lib ? num(lib.items) + ' ' + txT('files in all') : '', zero: !rk || !rk.count},
    {cls: 'violet', icon: 'eye', value: rk ? num(rk.uhd) : '–', label: '4K files', zero: !rk || !rk.uhd},
    {cls: 'info', icon: 'chat', value: rk ? num(Object.keys(rk.subs).reduce(function (a, k) { return a + rk.subs[k]; }, 0)) : '–', label: 'With picture subtitles', zero: !rk}
  ]));
  var grid = el('div', 'nx-grid2');
  var c1 = nxCard('Transcoded lately', 'history');
  var tl = (w && w.transcoded) || [];
  if (tl.length) {
    var lst = el('div', 'nx-list');
    tl.forEach(function (x) {
      var row = el('div', 'nx-row');
      row.appendChild(noI18n(el('span', 'nx-count warn', num(x.n) + '×')));
      var b = el('div', 'nx-row-b');
      b.appendChild(noI18n(el('b', '', x.title)));
      var ch = el('div', 'ix-chips');
      x.reasons.forEach(function (r) { ch.appendChild(noI18n(el('span', 'ix-chip', r))); });
      x.players.forEach(function (r) { ch.appendChild(noI18n(el('span', 'ix-chip dim', r))); });
      b.appendChild(ch);
      nxAdvice(x.reasons).forEach(function (a) { b.appendChild(el('div', 'nx-advice', a)); });
      row.appendChild(b);
      lst.appendChild(row);
    });
    c1.appendChild(lst);
  } else c1.appendChild(el('p', 'muted small', w ? 'Nothing transcoded in this time - or not seen yet.' : 'Loading…'));
  grid.appendChild(c1);
  var c2 = nxCard('The library, by what may need transcoding', 'chart');
  if (rk) {
    var items = [];
    Object.keys(rk.video).forEach(function (k) { items.push({label: k, n: rk.video[k], cls: 'warn', raw: true}); });
    if (rk.uhd) items.push({label: '4K', n: rk.uhd, cls: 'violet', raw: true});
    if (rk.bitrate) items.push({label: '> 40 Mb/s', n: rk.bitrate, cls: 'violet', raw: true});
    Object.keys(rk.audio).forEach(function (k) { items.push({label: k, n: rk.audio[k], cls: 'info', raw: true}); });
    Object.keys(rk.subs).forEach(function (k) { items.push({label: 'Subtitles ' + k, n: rk.subs[k], cls: 'crit', raw: true}); });
    Object.keys(rk.container).forEach(function (k) { items.push({label: k, n: rk.container[k], cls: 'dim', raw: true}); });
    items.sort(function (a, b) { return b.n - a.n; });
    if (items.length) c2.appendChild(nxBars(items));
    else c2.appendChild(el('p', 'muted small', 'Nothing in the library is likely to be transcoded on a common player.'));
    var tips = el('details', 'ix-why');
    tips.appendChild(el('summary', '', 'What helps'));
    NX_ADVICE.forEach(function (a) { tips.appendChild(el('p', '', a[1])); });
    c2.appendChild(tips);
  } else c2.appendChild(el('p', 'muted small', 'Not looked through yet.'));
  grid.appendChild(c2);
  body.appendChild(grid);
  if (lib && (lib.risky || []).length) {
    var c3 = nxCard('Files likely to be transcoded', 'film');
    nxPaged(c3, 'risky', lib.risky, function (x) {
      var row = el('div', 'nx-row');
      row.appendChild(nxIcon(x.kind === 'episode' ? 'tv' : 'film', 16));
      var b = el('div', 'nx-row-b');
      var tt = el('div', 'nx-row-t');
      tt.appendChild(noI18n(el('b', '', x.show ? x.show + ' · ' + nxSE(x.s, x.e) : x.title)));
      var ch = el('span', 'ix-chips');
      x.reasons.forEach(function (r) { ch.appendChild(noI18n(el('span', 'ix-chip ' + (/4K|Mb/.test(r) ? 'violet' : /Subtitles|subtitles/.test(r) ? 'crit' : /TrueHD|DTS/.test(r) ? 'info' : 'warn'), r))); });
      tt.appendChild(ch);
      b.appendChild(tt);
      b.appendChild(noI18n(el('span', 'mono ix-file muted', x.file)));
      row.appendChild(b);
      return row;
    }, {per: 25, placeholder: 'Find a title or a reason…', text: function (x) { return x.show + ' ' + x.title + ' ' + x.reasons.join(' ') + ' ' + x.file; }});
    body.appendChild(c3);
  }
}

/* ---- Episodes (TVmaze) ------------------------------------------------------------ */
function nxEpisodes(body) {
  var ep = NX.d && NX.d.episodes;
  var top = el('div', 'card full nx-hero');
  var ht = el('div', 'nx-hero-t');
  ht.appendChild(el('h2', '', 'Missing and coming episodes'));
  ht.appendChild(el('p', 'ix-lede', 'Every show of Plex looked up on TVmaze (no key, no account): the episodes that have aired and are not in Plex, and the ones that come next. Specials (season 0) are left out. A show is asked again after a day - a show that has ended after a week.'));
  if (ep) ht.appendChild(nxMeta(ep.at, ep.by, ep.took));
  top.appendChild(ht);
  if (ADMIN) {
    var go = cmdButton(ep ? 'Look them up again' : 'Look them up on TVmaze', 'search', 'primary');
    go.disabled = nxRunning() || (NX.d && !NX.d.tvmaze);
    if (NX.d && !NX.d.tvmaze) explain(go, 'TVmaze is switched off - Settings → Plex library.');
    go.onclick = function () { nxDo({action: 'episodes'}); };
    top.appendChild(go);
  }
  body.appendChild(top);
  if (!ep) {
    body.appendChild(nxEmpty('calendar', 'Not looked up yet', 'The first look asks TVmaze about every show - a few minutes for a big library; after that only what is not fresh.'));
    return;
  }
  var t = ep.totals;
  body.appendChild(nxTiles([
    {cls: 'info', icon: 'tv', value: num(t.shows), label: 'Shows found on TVmaze', sub: t.unknown ? num(t.unknown) + ' ' + txT('not found') : ''},
    {cls: 'ok', icon: 'check', value: num(t.complete), label: 'Complete', zero: !t.complete},
    {cls: t.missing ? 'warn' : 'ok', icon: 'download', value: num(t.missing), label: 'Aired episodes missing', zero: !t.missing},
    {cls: 'violet', icon: 'calendar', value: num((ep.upcoming || []).length), label: 'Coming in 60 days', zero: !(ep.upcoming || []).length}
  ]));
  var grid = el('div', 'nx-grid2 wide-left');
  var c1 = nxCard('Shows with episodes missing', 'list');
  var miss = ep.shows.filter(function (s) { return s.n_missing; });
  nxPaged(c1, 'eps', miss, function (s) {
    var x = el('div', 'nx-show');
    var h = el('div', 'nx-show-h');
    h.appendChild(noI18n(el('b', '', s.title)));
    h.appendChild(el('span', 'tag ' + (s.status === 'Running' ? 'ok' : s.status === 'Ended' ? 'dim' : 'info'), s.status === 'Running' ? 'running' : s.status === 'Ended' ? 'ended' : (s.status || '?')));
    if (s.network) h.appendChild(noI18n(el('span', 'muted small', s.network)));
    if (s.url) {
      var a = el('a', 'nx-ext', 'TVmaze');
      a.href = s.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
      h.appendChild(noI18n(a));
    }
    x.appendChild(h);
    var pr = el('div', 'nx-show-p');
    var tr = el('span', 'nx-bar-t');
    var f = el('span', 'nx-bar-f ok');
    f.style.width = nxPct(s.have, s.aired) + '%';
    tr.appendChild(f);
    pr.appendChild(tr);
    pr.appendChild(noI18n(el('span', 'nx-bar-n', num(s.have) + ' / ' + num(s.aired))));
    x.appendChild(pr);
    var ch = el('div', 'ix-chips');
    var chip = function (e) {
      var c = noI18n(el('span', 'ix-chip warn', nxSE(e[0], e[1])));
      c.title = (e[2] || '') + (e[3] ? ' · ' + e[3] : '');
      return c;
    };
    s.missing.slice(0, 14).forEach(function (e) { ch.appendChild(chip(e)); });
    if (s.n_missing > 14) {
      /* The rest opened right here - nothing else on the page is drawn again. */
      var mb = noI18n(el('button', 'ix-chip found', '+' + (s.n_missing - 14)));
      mb.type = 'button';
      mb.onclick = function () {
        mb.remove();
        s.missing.slice(14).forEach(function (e) { ch.appendChild(chip(e)); });
        if (s.n_missing > s.missing.length) ch.appendChild(noI18n(el('span', 'ix-chip', '+' + (s.n_missing - s.missing.length))));
      };
      ch.appendChild(mb);
    }
    x.appendChild(ch);
    if (s.next) {
      var nx = el('div', 'nx-show-next');
      nx.appendChild(nxIcon('calendar', 13));
      nx.appendChild(el('span', '', 'Next:'));
      nx.appendChild(noI18n(el('span', '', nxSE(s.next[0], s.next[1]) + ' · ' + nxDate(s.next[3]) + (s.next[2] ? ' · ' + s.next[2] : ''))));
      x.appendChild(nx);
    }
    return x;
  }, {per: 12, cls: 'nx-shows', placeholder: 'Find a show…', text: function (s) { return s.title + ' ' + (s.network || ''); }, empty: 'Every aired episode is in Plex.'});
  grid.appendChild(c1);
  var c2 = nxCard('Coming', 'calendar');
  var up = ep.upcoming || [];
  nxPaged(c2, 'up', up, function (u, i) {
    var wrap = el('div', 'nx-agenda-i');
    if (i % 20 === 0 || up[i - 1].date !== u.date) {
      var dh = el('div', 'nx-day');
      var d = new Date(u.date + 'T12:00:00');
      dh.appendChild(noI18n(el('b', '', String(d.getDate()))));
      dh.appendChild(el('span', '', ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()]));
      dh.appendChild(noI18n(el('small', 'muted', nxDate(u.date))));
      var days = Math.round((d - new Date()) / 86400000);
      if (days <= 1) dh.appendChild(el('span', 'tag ok', days <= 0 ? 'today' : 'tomorrow'));
      wrap.appendChild(dh);
    }
    var row = el('div', 'nx-agenda-r');
    row.appendChild(noI18n(el('b', '', u.show)));
    row.appendChild(noI18n(el('span', 'ix-chip', nxSE(u.s, u.e))));
    if (u.name) row.appendChild(noI18n(el('span', 'muted small', u.name)));
    wrap.appendChild(row);
    return wrap;
  }, {per: 20, cls: 'nx-agenda', empty: 'Nothing in the next 60 days.'});
  grid.appendChild(c2);
  body.appendChild(grid);
  if ((ep.unknown || []).length) {
    var c3 = el('details', 'card full nx-fold');
    c3.appendChild(el('summary', '', 'Not found on TVmaze'));
    c3.appendChild(el('p', 'muted small', 'Plex has no TheTVDB or IMDb number for them, or TVmaze does not know them - fix the match in Plex.'));
    var ch2 = el('div', 'ix-chips');
    ep.unknown.forEach(function (u) { ch2.appendChild(noI18n(el('span', 'ix-chip', u.title))); });
    c3.appendChild(ch2);
    body.appendChild(c3);
  }
}
function nxDate(s) {
  if (!s) return '';
  var p = String(s).split('-');
  return p.length === 3 ? p[2] + '-' + p[1] + '-' + p[0] : s;
}

/* ---- Subtitles and audio ---------------------------------------------------------- */
function nxLangs(body) {
  var lib = NX.d && NX.d.library;
  var top = nxLibHero('Subtitles and audio', 'Which episodes and films miss the subtitles or the audio in the languages wanted - read from the tracks Plex knows of (a subtitle file beside the video counts too).');
  body.appendChild(top);
  var want = el('div', 'nx-want');
  var L = (lib && lib.langs) || {};
  want.appendChild(el('span', '', 'Subtitles wanted:'));
  want.appendChild(noI18n(el('b', '', (NX.d && NX.d.langs.subs) || '–')));
  want.appendChild(el('span', '', 'Audio wanted:'));
  want.appendChild(noI18n(el('b', '', (NX.d && NX.d.langs.audio) || '–')));
  if (ADMIN) {
    var a = el('a', 'nx-ext', 'Change it');
    a.href = '#settings/notify';
    a.onclick = function (e) { e.preventDefault(); showTab('settings'); showPane('notify'); };
    want.appendChild(a);
  }
  body.appendChild(want);
  if (!lib) { body.appendChild(nxEmpty('chat', 'Not looked through yet', 'One look through a copy of Plex\'s database gives this, Transcoding and Duplicates together.')); return; }
  if (NX.d && (L.want_subs || '') !== (NX.d.langs.subs || '') || (L.want_audio || '') !== (NX.d.langs.audio || '')) {
    var bn = el('div', 'ix-banner');
    bn.appendChild(nxIcon('info'));
    bn.appendChild(el('div', '', 'The languages wanted were changed since the last look - look through the files again.'));
    body.appendChild(bn);
  }
  var e = L.episodes || {n: 0, subs: 0, audio: 0}, m = L.movies || {n: 0, subs: 0, audio: 0};
  var tiles = [];
  if ((L.subs || []).length) {
    tiles.push({cls: 'info', icon: 'chat', value: nxPct(e.subs, e.n) + ' %', label: 'Episodes with subtitles', sub: num(e.subs) + ' / ' + num(e.n)});
    tiles.push({cls: 'info', icon: 'film', value: nxPct(m.subs, m.n) + ' %', label: 'Films with subtitles', sub: num(m.subs) + ' / ' + num(m.n)});
  }
  if ((L.audio || []).length) {
    tiles.push({cls: 'violet', icon: 'music', value: nxPct(e.audio, e.n) + ' %', label: 'Episodes with the audio', sub: num(e.audio) + ' / ' + num(e.n)});
    tiles.push({cls: 'violet', icon: 'music', value: nxPct(m.audio, m.n) + ' %', label: 'Films with the audio', sub: num(m.audio) + ' / ' + num(m.n)});
  }
  if (!tiles.length) { body.appendChild(nxEmpty('chat', 'No language wanted', 'Set the languages of the subtitles and the audio in Settings → Notifications → Plex Media Server watched, then look through the files again.')); return; }
  body.appendChild(nxTiles(tiles));
  var c1 = nxCard('Shows', 'tv');
  var shows = (L.shows || []).filter(function (s) { return s.subs < s.n || s.audio < s.n || !(L.subs || []).length || !(L.audio || []).length; });
  nxPaged(c1, 'langs', shows, function (s) {
    /* One line per show: its name, then a bar for each language wanted, and under it the
       seasons that miss it - compact, so that a long list reads down. */
    var x = el('div', 'nx-lrow');
    var cols = ((L.subs || []).length ? 1 : 0) + ((L.audio || []).length ? 1 : 0);
    x.style.gridTemplateColumns = 'minmax(180px,1fr)' + new Array(cols + 1).join(' minmax(0,2fr)');
    var nm = el('div', 'nx-lrow-n');
    nm.appendChild(noI18n(el('b', '', s.show)));
    nm.appendChild(noI18n(el('span', 'muted small', num(s.n) + ' ×')));
    x.appendChild(nm);
    [['subs', 'Subtitles', 'info', L.subs], ['audio', 'Audio', 'violet', L.audio]].forEach(function (k) {
      if (!(k[3] || []).length) return;
      var col = el('div', 'nx-lrow-c');
      var pr = el('div', 'nx-show-p');
      pr.appendChild(el('span', 'nx-show-k', k[1]));
      var tr = el('span', 'nx-bar-t');
      var f = el('span', 'nx-bar-f ' + (s[k[0]] === s.n ? 'ok' : k[2]));
      f.style.width = nxPct(s[k[0]], s.n) + '%';
      tr.appendChild(f);
      pr.appendChild(tr);
      pr.appendChild(noI18n(el('span', 'nx-bar-n', nxPct(s[k[0]], s.n) + ' %')));
      col.appendChild(pr);
      var miss = s['miss_' + k[0]] || [];
      if (miss.length && s[k[0]] < s.n) {
        var ch = el('div', 'ix-chips');
        var seasons = {};
        miss.forEach(function (m2) { (seasons[m2[0]] = seasons[m2[0]] || []).push(m2[1]); });
        Object.keys(seasons).forEach(function (sn) {
          var eps = seasons[sn];
          ch.appendChild(noI18n(el('span', 'ix-chip small', 'S' + pad2(+sn) + (eps.length > 4 ? ' · ' + eps.length + '×' : ' · E' + eps.map(function (z) { return pad2(+z); }).join(', E')))));
        });
        col.appendChild(ch);
      }
      x.appendChild(col);
    });
    return x;
  }, {per: 15, cls: 'nx-shows compact', placeholder: 'Find a show…', text: function (s) { return s.show; }});
  body.appendChild(c1);
  if ((L.movies_missing || []).length) {
    var c2 = nxCard('Films', 'film');
    nxPaged(c2, 'mmiss', L.movies_missing, function (f2) {
      var row = el('div', 'nx-row');
      row.appendChild(nxIcon('film', 16));
      var b = el('div', 'nx-row-b');
      var tt = el('div', 'nx-row-t');
      tt.appendChild(noI18n(el('b', '', f2.title)));
      if (!f2.subs) tt.appendChild(el('span', 'tag info', 'no subtitles wanted'));
      if (!f2.audio) tt.appendChild(el('span', 'tag violet', 'no audio wanted'));
      b.appendChild(tt);
      var have = el('div', 'nx-row-s');
      if (f2.have_subs.length) have.appendChild(noI18n(el('span', '', '💬 ' + f2.have_subs.join(', '))));
      if (f2.have_audio.length) have.appendChild(noI18n(el('span', '', '🔊 ' + f2.have_audio.join(', '))));
      b.appendChild(have);
      row.appendChild(b);
      return row;
    }, {per: 20, placeholder: 'Find a film…', text: function (f2) { return f2.title; }});
    body.appendChild(c2);
  }
}
function nxLibHero(title, lede) {
  var lib = NX.d && NX.d.library;
  var top = el('div', 'card full nx-hero');
  var ht = el('div', 'nx-hero-t');
  ht.appendChild(el('h2', '', title));
  ht.appendChild(el('p', 'ix-lede', lede));
  if (lib) ht.appendChild(nxMeta(lib.at, lib.by, lib.took));
  top.appendChild(ht);
  if (ADMIN) {
    var go = cmdButton(lib ? 'Look through the files again' : 'Look through the files', 'search', 'primary');
    go.disabled = nxRunning();
    go.onclick = function () { nxDo({action: 'analyse'}); };
    top.appendChild(go);
  }
  return top;
}

/* ---- Duplicates ------------------------------------------------------------------- */
/* The numbers in a file's name that tell its content (an episode, a part) - as the daemon
   works them out: different numbers in the versions of one item mean different files Plex
   matched to it wrongly, not one thing twice (2.14.7). */
var NX_NOT_CONTENT = /(^|[^a-z0-9])(\d{3,4}[pi]|(19|20)\d\d|[248]k|uhd|[xh]\.?26[45]|hevc|avc|\d{1,2} ?bit|(dd|ddp|eac|aac|ac|dts|truehd|atmos|flac|opus)?\d\.\d|hdr10\+?|mp4|mkv|avi|m4v|ts)(?![a-z0-9])/g;
function nxSig(path) {
  var b = String(path || '').split('/').pop().toLowerCase().replace(/\.[a-z0-9]{2,4}$/, '');
  for (var i = 0; i < 3; i++) b = b.replace(NX_NOT_CONTENT, '$1 ');
  return (b.match(/\d+/g) || []).map(function (n) { return String(+n); }).join(',');
}
function nxMixed(d) {
  var seen = {};
  d.versions.forEach(function (v) { if (!v.optimized) seen[nxSig(v.file)] = 1; });
  return Object.keys(seen).length > 1;
}
function nxSecPick(secs, items) {
  var row = el('div', 'nx-secpick');
  row.appendChild(el('span', 'nx-secpick-l', 'Library'));
  var mk = function (id, name, n) {
    var b = el('button', 'nx-chip' + (String(NX.dsec || '') === String(id) ? ' on' : ''));
    b.type = 'button';
    b.appendChild(noI18n(el('span', '', name)));
    b.appendChild(noI18n(el('span', 'nx-chip-n', num(n))));
    b.onclick = function () {
      if (String(NX.dsec || '') === String(id)) return;
      NX.dsec = id;
      NX.page.dups = 0; NX.page.mixed = 0; NX.page.twins = 0;
      nxKeepPlace(function () { nxDrawBody(true); });
    };
    return b;
  };
  var count = function (id) { return items.filter(function (d) { return id === '' || String(d.section) === String(id); }).length; };
  var all = mk('', txT('All'), count(''));
  row.appendChild(all);
  secs.forEach(function (x) { row.appendChild(mk(x.id, x.name, count(x.id))); });
  return row;
}
function nxDups(body) {
  var lib = NX.d && NX.d.library;
  body.appendChild(nxLibHero('The same thing more than once', 'A film or an episode in more than one version, and a film twice in one library on the same match. The version worth keeping is marked: the highest resolution, then the highest bit rate. A version not wanted can be deleted by Plex at once, or marked here and deleted by hand with a script of rm lines.'));
  if (!lib) { body.appendChild(nxEmpty('copy', 'Not looked through yet', '')); return; }
  /* versions with no file (Plex's online extras) are no duplicates - also in a look through
     made before 2.14.8 */
  var all = (lib.dups || []).filter(function (d) { return d.versions.filter(function (v) { return v.file; }).length > 1; });
  var twins = lib.twins || [];
  /* A library chosen above: every list and count here is of that library alone (2.14.9). */
  var secs = (lib.sections || []).filter(function (x) {
    return all.concat(lib.mixed || [], twins).some(function (d) { return String(d.section) === String(x.id); });
  });
  if (NX.dsec && !secs.some(function (x) { return String(x.id) === String(NX.dsec); })) NX.dsec = '';
  if (NX.dsec) {
    var inSec = function (d) { return String(d.section) === String(NX.dsec); };
    all = all.filter(inSec);
    twins = twins.filter(inSec);
  }
  if (secs.length > 1) body.appendChild(nxSecPick(secs, (lib.dups || []).filter(function (d) { return d.versions.filter(function (v) { return v.file; }).length > 1 && !nxMixed(d); })));
  var dups = all.filter(function (d) { return !nxMixed(d); });
  var mixed = (lib.mixed || []).filter(function (d) { return !NX.dsec || String(d.section) === String(NX.dsec); }).concat(all.filter(nxMixed));
  body.appendChild(nxTiles([
    {cls: dups.length ? 'warn' : 'ok', icon: 'copy', value: num(dups.length), label: 'In more than one version', zero: !dups.length},
    {cls: 'violet', icon: 'db', value: bytes(lib.dup_spare || 0), label: 'Taken by the other versions', zero: !lib.dup_spare},
    {cls: twins.length ? 'warn' : 'ok', icon: 'film', value: num(twins.length), label: 'Films twice on one match', zero: !twins.length},
    {cls: mixed.length ? 'crit' : 'ok', icon: 'info', value: num(mixed.length), label: 'Different files in one item', zero: !mixed.length}
  ]));
  if (!dups.length && !twins.length) {
    var ok = el('div', 'card full ix-allgood');
    ok.appendChild(nxIcon('check', 26));
    var t2 = el('div');
    t2.appendChild(el('b', '', 'Nothing twice'));
    t2.appendChild(el('span', '', 'Every film and episode is there once.'));
    ok.appendChild(t2);
    body.appendChild(ok);
    return;
  }
  body.appendChild(nxMarksCard());
  if (mixed.length) {
    var cm = nxCard('Different files in one item', 'info');
    cm.classList.add('nx-mixed');
    cm.appendChild(el('p', 'muted small', 'Not duplicates: the files of one item have different numbers in their names - other episodes or parts that Plex matched to it wrongly. Nothing here is offered to delete. Split the item in Plex (… → Split apart) or fix its match, then look the library through again.'));
    nxPaged(cm, 'mixed', mixed, function (d) {
      var x = el('div', 'nx-row');
      x.appendChild(nxIcon(d.kind === 'episode' ? 'tv' : 'film', 16));
      var b = el('div', 'nx-row-b');
      b.appendChild(noI18n(el('b', '', d.show ? d.show + ' · ' + nxSE(d.s, d.e) + ' · ' + d.title : d.title)));
      d.versions.forEach(function (v) { b.appendChild(noI18n(el('span', 'mono ix-file muted', v.file + (v.bytes ? '  ·  ' + bytes(v.bytes) : '')))); });
      x.appendChild(b);
      return x;
    }, {per: 10, placeholder: 'Find…', text: function (d) { return d.show + ' ' + d.title; }});
    body.appendChild(cm);
  }
  if (dups.length) {
    var c1 = nxCard('In more than one version', 'copy');
    nxPaged(c1, 'dups', dups, function (d) {
      var x = el('div', 'nx-dup');
      x.dataset.md = d.md;
      var h = el('div', 'nx-show-h');
      h.appendChild(nxIcon(d.kind === 'episode' ? 'tv' : 'film', 16));
      h.appendChild(noI18n(el('b', '', d.show ? d.show + ' · ' + nxSE(d.s, d.e) + ' · ' + d.title : d.title)));
      if (d.spare) {
        var sp = el('span', 'tag violet nx-right');
        sp.appendChild(noI18n(el('span', '', bytes(d.spare) + ' ')));
        sp.appendChild(el('span', '', 'to gain'));
        h.appendChild(sp);
      }
      x.appendChild(h);
      var vs = el('div', 'nx-vers');
      d.versions.forEach(function (v) {
        var c = el('div', 'nx-ver' + (v.keep ? ' keep' : ''));
        var top = el('div', 'nx-ver-t');
        top.appendChild(noI18n(el('b', '', (v.height >= 2000 ? '4K' : v.height >= 1000 ? '1080p' : v.height >= 700 ? '720p' : v.height ? v.height + 'p' : '?'))));
        top.appendChild(el('span', 'tag ' + (v.keep ? 'ok' : 'dim'), v.keep ? 'keep' : 'spare'));
        c.appendChild(top);
        c.appendChild(noI18n(el('span', 'nx-ver-s', [v.res, (v.codec || '').toUpperCase(), (v.audio || '').toUpperCase(), v.bitrate ? (v.bitrate / 1000).toFixed(1) + ' Mb/s' : '', v.bytes ? bytes(v.bytes) : ''].filter(Boolean).join(' · '))));
        if (v.optimized) c.appendChild(el('span', 'tag info nx-opt', 'a copy Plex made (Optimize)'));
        c.appendChild(noI18n(el('span', 'mono ix-file muted', v.file)));
        if (v.optimized) {
          /* Plex's own copy is removed in Plex: deleted by hand, Plex makes it again (2.14.6) */
          c.appendChild(el('span', 'nx-ver-note muted small', 'Remove it in Plex: Settings → Manage → Optimized Versions. Deleted by hand, Plex would only make it again.'));
        } else if (v.id != null && d.md != null) c.appendChild(nxDupActs(d, v));
        vs.appendChild(c);
      });
      x.appendChild(vs);
      return x;
    }, {per: 10, cls: 'nx-dups', placeholder: 'Find…', text: function (d) { return d.show + ' ' + d.title; }});
    body.appendChild(c1);
  }
  if (twins.length) {
    var c2 = nxCard('Films twice on one match', 'film');
    c2.appendChild(el('p', 'muted small', 'Two items of one library with the same match - two copies Plex did not merge. Merge them in Plex (Merge), or delete the one not wanted.'));
    nxPaged(c2, 'twins', twins, function (t) {
      var row = el('div', 'nx-row');
      row.appendChild(nxIcon('copy', 16));
      var b = el('div', 'nx-row-b');
      b.appendChild(noI18n(el('b', '', t.items[0].title)));
      t.items.forEach(function (i) { b.appendChild(noI18n(el('span', 'mono ix-file muted', i.file + (i.bytes ? '  ·  ' + bytes(i.bytes) : '')))); });
      row.appendChild(b);
      return row;
    }, {per: 15, placeholder: 'Find a film…', text: function (t) { return t.items[0].title; }});
    body.appendChild(c2);
  }
}

/* Deleting a version (2.14.5): by Plex at once (it removes the file and the version, the
   other versions stay), or only marked here - the marks become a script of rm lines to paste
   into a shell by hand. One version of each item always stays. */
function nxMarked(id) { return (NX.d && NX.d.dup_marks || []).some(function (m) { return m.media === id; }); }
function nxDupActs(d, v) {
  var row = el('div', 'nx-ver-a');
  var on = nxMarked(v.id);
  var mk = cmdButton(on ? 'Marked to delete' : 'Mark to delete', on ? 'check' : 'flag', 'small' + (on ? ' nx-marked' : ''));
  explain(mk, 'Only remembered here - nothing is deleted. The marked files become a script of rm lines to copy at the top of this page.');
  mk.onclick = function () {
    busy(mk, true);
    var at = nxDupAt(d.md);
    api('insights', {action: 'dup-mark', md: d.md, media: v.id, on: on ? 0 : 1}).then(function (x) {
      NX.d.dup_marks = x.dup_marks || [];
      nxDupRedraw(at);
    }).catch(function (e) { busy(mk, false); oops(e); });
  };
  row.appendChild(mk);
  var del = cmdButton('Delete through Plex', 'trash', 'small danger');
  explain(del, 'Plex deletes this file from the disk and the version from the library at once. Plex has to allow deleting media (Settings → Library).');
  del.onclick = function () { nxDupDelete(d, v); };
  row.appendChild(del);
  return row;
}
function nxDupDelete(d, v) {
  var name = d.show ? d.show + ' · ' + nxSE(d.s, d.e) + ' · ' + d.title : d.title;
  var keep = d.versions.filter(function (x) { return x.id !== v.id; });
  modal('Delete this version through Plex?', function (body) {
    var p = el('p', 'note', 'Plex deletes the file from the disk and the version from the library. The other versions stay. This cannot be taken back.');
    body.appendChild(p);
    var box = el('div', 'nx-del-box');
    box.appendChild(el('b', 'crit-t', 'Deleted'));
    box.appendChild(noI18n(el('span', '', name)));
    box.appendChild(noI18n(el('span', 'mono ix-file', v.file + (v.bytes ? '  ·  ' + bytes(v.bytes) : ''))));
    box.appendChild(el('b', 'ok-t', keep.length > 1 ? 'Stay' : 'Stays'));
    keep.forEach(function (k) { box.appendChild(noI18n(el('span', 'mono ix-file', k.file + (k.bytes ? '  ·  ' + bytes(k.bytes) : '')))); });
    body.appendChild(box);
    if (v.keep) body.appendChild(el('p', 'warn-t small', 'This is the version marked to keep - the best of them by resolution and bit rate.'));
    body.appendChild(el('p', 'muted small', 'Before it, plexmon asks Plex once more that another version is there and readable, and that nobody is watching it. The disk of the file wakes up.'));
  }, [
    {words: 'No, leave it', close: true},
    {words: 'Delete the file', cls: 'danger', icon: 'trash', close: true, go: function () {
      /* Gone at once, in place (2.14.6): the version - or the whole item, with one version
         left - leaves the list without a new look through, and what was under it moves up
         into its place; nothing else on the page moves. */
      var at = nxDupAt(d.md, true);
      api('insights', {action: 'dup-delete', md: d.md, media: v.id, file: v.file}).then(function (x) {
        toast(x.message, 'good');
        var lib = NX.d.library;
        var still = d.versions.filter(function (y) { return y.id !== v.id; });
        if (still.length < 2) {
          lib.dups = lib.dups.filter(function (y) { return y.md !== d.md; });
          lib.dup_count = Math.max(0, (lib.dup_count || 1) - 1);
          lib.dup_spare = Math.max(0, (lib.dup_spare || 0) - (d.spare || 0));
        } else {
          var was = d.spare || 0;
          d.versions = still;
          d.spare = still.reduce(function (a, y) { return a + (y.keep ? 0 : y.bytes || 0); }, 0);
          lib.dup_spare = Math.max(0, (lib.dup_spare || 0) - (was - d.spare));
          at.md = d.md;
        }
        NX.d.dup_marks = (NX.d.dup_marks || []).filter(function (m) { return m.media !== v.id; });
        nxDupRedraw(at);
        nxPills();
      }).catch(oops);
    }}
  ], 'medium');
}
/* Where an item of the list is on the screen, to keep it - or, when it goes, the one under it
   - right there after the list is drawn again. */
function nxDupAt(md, going) {
  var x = document.querySelector('.nx-dup[data-md="' + md + '"]');
  if (!x) return {};
  var y = x.getBoundingClientRect().top;
  if (!going) return {md: md, y: y};
  var nx = x.nextElementSibling, pv = x.previousElementSibling;
  if (nx && nx.dataset.md) return {md: +nx.dataset.md, y: y};
  if (pv && pv.dataset.md) return {md: +pv.dataset.md, y: pv.getBoundingClientRect().top};
  return {};
}
function nxDupRedraw(at) {
  nxKeepPlace(function () { nxDrawBody(true); });
  if (at.md == null) return;
  var x = document.querySelector('.nx-dup[data-md="' + at.md + '"]');
  if (!x) return;
  var d = x.getBoundingClientRect().top - at.y;
  if (!d) return;
  var pn = nxScroller();
  if (pn && pn.scrollHeight > pn.clientHeight) pn.scrollTop += d; else window.scrollBy(0, d);
}
function nxMarksCard() {
  var marks = NX.d && NX.d.dup_marks || [];
  var wrap = el('div');
  if (!marks.length) return wrap;
  var c = nxCard('Marked to delete', 'flag');
  c.classList.add('nx-marks');
  var total = marks.reduce(function (a, m) { return a + (m.bytes || 0); }, 0);
  var p = el('p', 'muted small');
  p.appendChild(noI18n(el('b', '', num(marks.length) + ' · ' + bytes(total) + ' ')));
  p.appendChild(el('span', '', 'Nothing is deleted by plexmon - the script below deletes them when you paste it into a root shell on the server.'));
  c.appendChild(p);
  var l = el('div', 'nx-marks-l');
  marks.forEach(function (m) {
    var r = el('div', 'nx-row');
    r.appendChild(nxIcon('flag', 15));
    var b = el('div', 'nx-row-b');
    b.appendChild(noI18n(el('b', '', m.title)));
    b.appendChild(noI18n(el('span', 'mono ix-file muted', m.file + (m.bytes ? '  ·  ' + bytes(m.bytes) : ''))));
    r.appendChild(b);
    var x = cmdButton('Unmark', 'close', 'small');
    x.onclick = function () {
      api('insights', {action: 'dup-mark', md: m.md, media: m.media, on: 0}).then(function (y) { NX.d.dup_marks = y.dup_marks || []; nxDrawBody(); }).catch(oops);
    };
    r.appendChild(x);
    l.appendChild(r);
  });
  c.appendChild(l);
  var acts = el('div', 'btnrow');
  var sc = cmdButton('Show the script', 'terminal', 'primary');
  sc.onclick = function () {
    busy(sc, true);
    api('insights', {action: 'dup-script'}).then(function (x) {
      busy(sc, false);
      modal('The script to delete them', function (body) {
        body.appendChild(el('p', 'muted small', 'Check each path, then paste it into a root shell on the server. Afterwards let Plex scan the library and empty its trash, or look the library through again here - the marks of deleted files go away by themselves.'));
        var pre = noI18n(el('pre', 'nx-script mono', x.script));
        body.appendChild(pre);
      }, [
        {words: 'Close', close: true},
        {words: 'Copy', cls: 'primary', icon: 'copy', go: function (b) { copyText(x.script, b, 'the script is copied'); }}
      ], 'large');
    }).catch(function (e) { busy(sc, false); oops(e); });
  };
  acts.appendChild(sc);
  var cl = cmdButton('Unmark all', 'close', '');
  cl.onclick = function () {
    confirmThen('Unmark all?', htmlText('Only the marks go - no file is touched.'), 'Unmark all', function () {
      api('insights', {action: 'dup-unmark-all'}).then(function (y) { NX.d.dup_marks = []; toast(y.message, 'good'); nxDrawBody(); }).catch(oops);
    }, false);
  };
  acts.appendChild(cl);
  c.appendChild(acts);
  wrap.appendChild(c);
  return wrap;
}

/* ---- New files -------------------------------------------------------------------- */
var NX_NF = {ok: ['reads right', 'ok', 'check'], warn: ['reads, with a warning', 'warn', 'info'], damaged: ['damaged', 'crit', 'cancel'],
  'short': ['shorter than it should be', 'crit', 'cancel'], waiting: ['its disk sleeps', 'dim', 'clock'], busy: ['still being written', 'info', 'clock'],
  gone: ['not there', 'dim', 'trash']};
function nxNewfiles(body) {
  var v = NX.nf;
  var top = el('div', 'card full nx-hero');
  var ht = el('div', 'nx-hero-t');
  ht.appendChild(el('h2', '', 'New files'));
  ht.appendChild(el('p', 'ix-lede', 'Every hour the files Plex has taken in lately are read once by ffprobe: does the file open, is there a picture, is it as long as Plex says (a download not finished)? Only on a disk that is awake - a file on a sleeping one waits for it - and never a file written less than ten minutes ago.'));
  if (v && v.state && v.state.at) ht.appendChild(nxMeta(v.state.at));
  top.appendChild(ht);
  if (ADMIN && v) {
    var go = cmdButton('Read the new files now', 'search', 'primary');
    go.disabled = nxRunning() || !v.ffprobe;
    go.onclick = function () { nxDo({action: 'newfiles'}, function () { setTimeout(function () { nxLoadPart('newfiles'); }, 4000); }); };
    top.appendChild(go);
  }
  body.appendChild(top);
  if (!v) { body.appendChild(el('div', 'nx-loading', 'Loading…')); return; }
  if (!v.ffprobe) {
    var bn = el('div', 'ix-banner crit');
    bn.appendChild(nxIcon('info'));
    var bt = el('div');
    bt.appendChild(el('b', '', 'ffprobe is not on this machine'));
    bt.appendChild(el('span', '', 'It comes with ffmpeg: dnf install ffmpeg (from RPM Fusion) - then the new files are read by themselves.'));
    bn.appendChild(bt);
    body.appendChild(bn);
  }
  if (!v.on) body.appendChild(el('p', 'muted small', 'Switched off in Settings → Notifications - read only when asked here.'));
  var c = v.counts || {};
  body.appendChild(nxTiles([
    {cls: 'ok', icon: 'check', value: num(c.ok || 0), label: 'Read right', zero: !c.ok},
    {cls: 'warn', icon: 'info', value: num(c.warn || 0), label: 'With a warning', zero: !c.warn},
    {cls: 'crit', icon: 'cancel', value: num((c.damaged || 0) + (c['short'] || 0)), label: 'Damaged or short', zero: !((c.damaged || 0) + (c['short'] || 0))},
    {cls: 'dim', icon: 'clock', value: num((c.waiting || 0) + (c.busy || 0)), label: 'Waiting', sub: txT('a sleeping disk, or still written'), zero: !((c.waiting || 0) + (c.busy || 0))}
  ]));
  var card = nxCard('What was read', 'film');
  var rows = (v.rows || []).slice();
  rows.sort(function (a, b) {
    var o = {damaged: 0, 'short': 0, warn: 1, busy: 2, waiting: 3, ok: 4, gone: 5};
    return (o[a.state] - o[b.state]) || (b.added - a.added);
  });
  nxPaged(card, 'nf', rows, function (r) {
    var s = NX_NF[r.state] || [r.state, 'dim', 'info'];
    var row = el('div', 'nx-row nf-' + s[1]);
    var ic = nxIcon(s[2], 16);
    ic.classList.add('t-' + s[1]);
    row.appendChild(ic);
    var b = el('div', 'nx-row-b');
    var tt = el('div', 'nx-row-t');
    tt.appendChild(noI18n(el('b', '', r.title)));
    tt.appendChild(el('span', 'tag ' + s[1], s[0]));
    tt.appendChild(noI18n(el('span', 'muted small', r.section)));
    b.appendChild(tt);
    b.appendChild(noI18n(el('span', 'nx-row-s', r.said)));
    b.appendChild(noI18n(el('span', 'mono ix-file muted', r.file)));
    row.appendChild(b);
    var rt = el('div', 'nx-feed-at');
    rt.appendChild(noI18n(el('span', '', stamp(r.added))));
    if (r.bytes) rt.appendChild(noI18n(el('span', 'muted', bytes(r.bytes))));
    if (ADMIN && r.state !== 'ok' && r.state !== 'waiting') {
      var again = iconButton('refresh', txT('Read it again at the next look'));
      again.onclick = function () { api('insights', {action: 'newfiles-again', part: r.part}).then(function (x) { toast(x.message, 'good'); nxLoadPart('newfiles'); }).catch(oops); };
      rt.appendChild(again);
    }
    row.appendChild(rt);
    return row;
  }, {per: 25, placeholder: 'Find…', text: function (r) { return r.title + ' ' + r.file + ' ' + r.said; }, empty: 'Nothing read yet.'});
  body.appendChild(card);
}

/* ---- Plex server ------------------------------------------------------------------ */
function nxServer(body) {
  var v = NX.h;
  if (!v) { body.appendChild(el('div', 'nx-loading', 'Loading…')); return; }
  var h = v.health || {}, info = v.info || {};
  var hero = el('div', 'card full ix-hero nx-srv');
  var tone = h.answers ? 'ok' : h.active ? 'crit' : 'none';
  var ring = el('div', 'ix-ring ' + tone);
  var cpu = h.cpu == null ? 0 : h.cpu;
  ring.innerHTML = '<svg viewBox="0 0 120 120"><circle class="bg" cx="60" cy="60" r="52"/><circle class="fg" cx="60" cy="60" r="52" style="stroke-dasharray:' + Math.round(327 * Math.max(h.cpu == null && h.answers ? 0 : 0.02, Math.min(1, h.answers ? cpu / 100 : 1))) + ' 327"/></svg>';
  var mid = el('div', 'ix-ring-mid');
  if (h.answers) { mid.appendChild(noI18n(el('b', '', (h.cpu == null ? '–' : Math.round(cpu)) + '%'))); mid.appendChild(el('span', '', 'processor')); }
  else mid.appendChild(nxIcon(h.active ? 'cancel' : 'off', 32));
  ring.appendChild(mid);
  hero.appendChild(ring);
  var ht = el('div', 'ix-hero-t');
  ht.appendChild(el('h2', '', h.answers ? 'Plex Media Server answers' : h.active ? 'Plex Media Server runs, but does not answer' : 'Plex Media Server is not running'));
  var m = el('div', 'nx-facts');
  [['Version', info.version || h.version || '–'], ['Running for', h.started ? span(Date.now() / 1000 - h.started) : '–'],
   ['Memory', h.rss ? bytes(h.rss) : '–'], ['Playing', String(v.live || 0) + (v.transcodes ? ' (' + v.transcodes + ' transcoded)' : '')]].forEach(function (f) {
    var x = el('div', 'nx-fact');
    x.appendChild(el('span', '', f[0]));
    x.appendChild(noI18n(el('b', '', f[1])));
    m.appendChild(x);
  });
  ht.appendChild(m);
  if (h.fails) ht.appendChild(el('div', 'nx-meta warnt', 'It has not answered for ' + h.fails + ' min'));
  hero.appendChild(ht);
  var tools = el('div', 'ix-hero-tools');
  if ((h.cpu_hist || []).length > 1) {
    var sp = nxSpark(h.cpu_hist, 'info');
    explain(sp, 'The processor used by Plex Media Server, once a minute, the last two hours - of all its cores together.');
    tools.appendChild(sp);
  }
  if (ADMIN) {
    var rs = cmdButton('Restart Plex Media Server', 'refresh', 'small');
    rs.onclick = function () {
      confirmThen('Restart Plex Media Server?', htmlText('It is stopped and started again - about half a minute. Whoever is watching is stopped.'), 'Restart it', function () {
        nxAsk({action: 'plex-restart'}, 'Restart it anyway', function () { nxLoadPart('health'); });
      }, true);
    };
    tools.appendChild(rs);
  }
  hero.appendChild(tools);
  body.appendChild(hero);
  if ((v.activities || []).length) {
    var ca = nxCard('Plex is busy with', 'clock');
    var la = el('div', 'nx-list');
    v.activities.forEach(function (a) {
      var row = el('div', 'nx-row');
      row.appendChild(nxIcon('refresh', 15));
      var b = el('div', 'nx-row-b');
      b.appendChild(noI18n(el('b', '', a.title || a.type)));
      if (a.subtitle) b.appendChild(noI18n(el('span', 'nx-row-s', a.subtitle)));
      if (a.progress != null && a.progress >= 0) {
        var pr = el('div', 'nx-prog');
        var f = el('span', '');
        f.style.width = a.progress + '%';
        pr.appendChild(f);
        b.appendChild(pr);
      }
      row.appendChild(b);
      la.appendChild(row);
    });
    ca.appendChild(la);
    body.appendChild(ca);
  }
  var grid = el('div', 'nx-grid2');
  /* Watchdog */
  var cw = nxCard('The watchdog', 'shield');
  var modeW = {notify: 'A message when it stops answering', restart: 'Restarted when it stops answering', off: 'Not watched'}[v.mode] || v.mode;
  var st = el('div', 'nx-state ' + (v.mode === 'off' ? 'dim' : 'ok'));
  st.appendChild(nxIcon(v.mode === 'off' ? 'off' : 'check', 16));
  st.appendChild(el('span', '', modeW));
  if (v.mode !== 'off') st.appendChild(noI18n(el('span', 'muted', '· ' + v.minutes + ' min')));
  cw.appendChild(st);
  cw.appendChild(el('p', 'muted small', 'Plex\'s own address is asked once a minute. Only when it has not answered for the whole time set, while its service runs, is it taken for hung - never while plexmon itself has stopped Plex, puts its database back, or in maintenance.'));
  if ((v.restarts || []).length) {
    cw.appendChild(el('div', 'nx-sub-h', 'Restarts'));
    var tl = el('div', 'ix-timeline');
    v.restarts.forEach(function (r) {
      var row = el('div', 'ix-tl warn');
      row.appendChild(noI18n(el('span', 'ix-tl-at', stamp(r.at))));
      row.appendChild(el('span', '', r.words));
      tl.appendChild(row);
    });
    cw.appendChild(tl);
  }
  if (ADMIN) {
    var lk = el('a', 'nx-ext', 'Settings of the watchdog');
    lk.href = '#settings/notify';
    lk.onclick = function (e) { e.preventDefault(); showTab('settings'); showPane('notify'); };
    cw.appendChild(lk);
  }
  grid.appendChild(cw);
  /* Update */
  var cu = nxCard('A new version', 'download');
  var pk = v.package || {};
  if (!v.dnf) cu.appendChild(el('p', 'muted small', 'Plex Media Server is not looked after by dnf on this machine.'));
  else {
    var vs = el('div', 'nx-versions');
    var a1 = el('div', 'nx-vbox');
    a1.appendChild(el('span', '', 'This server'));
    a1.appendChild(noI18n(el('b', '', pk.have || info.version || '–')));
    vs.appendChild(a1);
    var arrow = el('div', 'nx-varrow' + (pk['new'] ? ' on' : ''));
    arrow.innerHTML = iconMarkup('next', 20);
    vs.appendChild(arrow);
    var a2 = el('div', 'nx-vbox' + (pk['new'] ? ' new' : ''));
    a2.appendChild(el('span', '', pk['new'] ? 'New' : 'The newest'));
    a2.appendChild(noI18n(el('b', '', pk['new'] || (pk.at ? pk.have || '–' : '?'))));
    vs.appendChild(a2);
    cu.appendChild(vs);
    if (pk.at) cu.appendChild(nxMeta(pk.at, pk.by));
    if (pk.error) cu.appendChild(el('p', 'warnt small', pk.error));
    if (ADMIN) {
      var row = el('div', 'btnrow');
      var ck = cmdButton('Look now', 'search', 'small');
      ck.disabled = nxRunning();
      ck.onclick = function () { nxDo({action: 'plex-check'}); };
      row.appendChild(ck);
      if (pk['new']) {
        var up = cmdButton('Update Plex Media Server', 'download', 'small primary');
        up.disabled = nxRunning();
        up.onclick = function () {
          confirmThen('Update Plex Media Server to ' + pk['new'] + '?', htmlText('dnf upgrade plexmediaserver - Plex is restarted by it, about a minute; whoever is watching is stopped. Its database is left as it is (Plex updates it itself when it starts).'), 'Update it', function () {
            nxAsk({action: 'plex-update'}, 'Update it anyway');
          }, false);
        };
        row.appendChild(up);
      }
      cu.appendChild(row);
    }
  }
  grid.appendChild(cu);
  body.appendChild(grid);
  /* Plex's folder and its caches */
  var cl = v.cleanup;
  var cc = nxCard('Plex\'s folder', 'db', ADMIN ? [(function () {
    var b = cmdButton(cl ? 'Measure again' : 'Measure it', 'chart', 'small');
    b.disabled = nxRunning();
    b.onclick = function () { nxDo({action: 'sizes'}); };
    return b;
  }())] : null);
  if (!cl) cc.appendChild(el('p', 'muted small', 'Not measured yet - its size, folder by folder, and what of its caches can go. Takes a minute on a big library (only Plex\'s own folder is read, never a data disk).'));
  else {
    cc.appendChild(nxMeta(cl.at, cl.by));
    var g2 = el('div', 'nx-grid2 inner');
    var left = el('div', '');
    var tot = el('div', 'nx-total');
    tot.appendChild(noI18n(el('b', '', bytes(cl.total))));
    tot.appendChild(el('span', '', 'in all'));
    if (cl.disk) tot.appendChild(noI18n(el('span', 'muted', '· ' + bytes(cl.disk.free) + ' ' + txT('free on its disk'))));
    left.appendChild(tot);
    left.appendChild(nxBars(cl.dirs.slice(0, 10).map(function (d) { return {label: d.name, n: d.bytes, text: bytes(d.bytes), cls: 'violet', raw: true}; })));
    g2.appendChild(left);
    var right = el('div', 'nx-clean');
    right.appendChild(el('div', 'nx-sub-h', 'What can go'));
    var picks = {};
    var sumEl = noI18n(el('b', '', '0 B'));
    var redo = function () {
      var t = 0;
      cl.clean.forEach(function (x) { if (picks[x.rel]) t += x.can; });
      sumEl.textContent = bytes(t);
      cbtn.disabled = !t || nxRunning();
    };
    cl.clean.forEach(function (x) {
      var lab = el('label', 'nx-clean-r' + (x.can ? '' : ' off'));
      var cb = el('input');
      cb.type = 'checkbox';
      cb.disabled = !x.can || !ADMIN;
      cb.checked = !!x.can && x.rel !== 'Cache/Transcode';
      picks[x.rel] = cb.checked;
      cb.onchange = function () { picks[x.rel] = cb.checked; redo(); };
      lab.appendChild(cb);
      var t = el('div', 'nx-clean-t');
      var tt = el('div', 'nx-row-t');
      tt.appendChild(el('b', '', x.title));
      tt.appendChild(noI18n(el('span', 'mono muted small', x.rel)));
      t.appendChild(tt);
      var s2 = el('div', 'nx-row-s');
      s2.appendChild(noI18n(el('span', '', bytes(x.can) + ' / ' + bytes(x.bytes))));
      s2.appendChild(el('span', '', x.days ? 'older than ' + x.days + ' days' : 'every file'));
      s2.appendChild(el('span', 'muted', x.why));
      t.appendChild(s2);
      lab.appendChild(t);
      right.appendChild(lab);
    });
    var foot = el('div', 'nx-clean-f');
    foot.appendChild(el('span', '', 'Chosen:'));
    foot.appendChild(sumEl);
    var cbtn = cmdButton('Clean what is chosen', 'trash', 'small');
    cbtn.onclick = function () {
      var which = Object.keys(picks).filter(function (k) { return picks[k]; });
      confirmThen('Clean Plex\'s caches?', htmlText('Only these folders of Plex\'s own, and in them only files older than said: ' + which.join(', ') + '. Never the library, never its database, never a picture or a poster of the library itself - Plex makes again what it needs.'), 'Clean them', function () {
        nxDo({action: 'clean', which: which});
      }, false);
    };
    if (ADMIN) foot.appendChild(cbtn);
    right.appendChild(foot);
    g2.appendChild(right);
    cc.appendChild(g2);
    redo();
  }
  body.appendChild(cc);
}
/* A button that stops whoever watches: asked first when somebody does. */
function nxAsk(body, anyway, after) {
  api('insights', body).then(function (x) {
    if (x.confirm === 'playing') {
      confirmThen('Somebody is watching', htmlText((x.playing === 1 ? '1 person is' : x.playing + ' people are') + ' watching now - they are stopped.'), anyway, function () {
        var b2 = {};
        Object.keys(body).forEach(function (k) { b2[k] = body[k]; });
        b2.force = 1;
        nxDo(b2, after);
      }, true);
      return;
    }
    if (x.job) { if (NX.d) NX.d.job = x.job; nxDrawJob(); nxWatch(); }
    if (x.message) toast(x.message, 'good');
    if (after) after(x);
  }).catch(oops);
}

/* ---- Network: a bond of two cards (2.13.0) ------------------------------------------
   Only read: /proc/net/bonding and /sys/class/net. Which card carries the network, the other
   ready behind it, how fast each is, what happened - plexmon's own record and the kernel's. */
function nxSpeedWords(sp) {
  if (!sp) return '–';
  return sp >= 1000 ? (sp / 1000).toString().replace('.', numDecimal()) + ' Gb/s' : sp + ' Mb/s';
}
function nxNetwork(body) {
  var v = NX.net;
  if (!v) { body.appendChild(el('div', 'nx-loading', 'Loading…')); return; }
  if (!(v.bonds || []).length) {
    body.appendChild(nxEmpty('ethernet', 'No bond on this machine', 'Two network cards joined into one (bonding, active-backup) are watched here: which one carries the network, the other ready behind it, and a message when it goes over to the backup. This machine has none - its cards are below.'));
    if ((v.nics || []).length) body.appendChild(nxNicList(v.nics));
    return;
  }
  v.bonds.forEach(function (b) { nxBond(body, b, v); });
  if ((v.nics || []).length) body.appendChild(nxNicList(v.nics));
}
function nxBondTone(b) {
  if (!b.active) return ['crit', 'No card carries the network', 'cancel'];
  if (b.primary && b.active !== b.primary) return ['warn', 'On the backup card', 'info'];
  var down = (b.slaves || []).filter(function (x) { return !x.up; }).length + (b.missing || []).length;
  if (down) return ['warn', 'On the preferred card - the backup is not ready', 'info'];
  var slow = (b.slaves || []).some(function (x) { return x.up && x.max && x.speed && x.speed < x.max; });
  if (slow) return ['warn', 'Both cards ready - one slower than it was', 'info'];
  return ['ok', 'On the preferred card, the backup ready', 'check'];
}
function nxBond(body, b, v) {
  var tone = nxBondTone(b);
  var hero = el('div', 'card full nx-hero nx-bond-hero ' + tone[0]);
  var ht = el('div', 'nx-hero-t');
  var h = el('div', 'nx-bond-title');
  h.appendChild(noI18n(el('h2', 'mono', b.name)));
  h.appendChild(el('span', 'tag ' + tone[0], tone[1]));
  ht.appendChild(h);
  var facts = el('div', 'nx-facts');
  [['Address', (b.addrs || []).join(', ') || '–'], ['Carried by', b.active || '–'],
   ['Speed', nxSpeedWords(b.speed)], ['Since', b.since ? ago(b.since) : 'just now'], ['MAC', b.mac || '–']].forEach(function (f) {
    var x = el('div', 'nx-fact');
    x.appendChild(el('span', '', f[0]));
    var val = f[0] === 'Since' ? el('b', '', f[1]) : noI18n(el('b', f[0] === 'MAC' || f[0] === 'Address' ? 'mono' : '', f[1]));
    x.appendChild(val);
    facts.appendChild(x);
  });
  ht.appendChild(facts);
  hero.appendChild(ht);
  body.appendChild(hero);
  /* the picture: the bond above, its cards below it, the one in use lit */
  var dia = el('div', 'card full nx-bond-dia');
  var top = el('div', 'nx-bond-top ' + tone[0]);
  top.appendChild(nxIcon('ethernet', 20));
  var tt = el('div', '');
  tt.appendChild(noI18n(el('b', 'mono', b.name)));
  tt.appendChild(noI18n(el('span', 'muted small', (b.addrs || [])[0] || '')));
  top.appendChild(tt);
  dia.appendChild(top);
  var cards = (b.slaves || []).slice();
  (b.missing || []).forEach(function (m) { cards.push({name: m, gone: true}); });
  cards.sort(function (x, y) { return (y.name === b.primary) - (x.name === b.primary); });
  var row = el('div', 'nx-bond-cards');
  row.style.gridTemplateColumns = 'repeat(' + Math.max(1, cards.length) + ', minmax(0, 1fr))';
  cards.forEach(function (c) {
    var active = c.name === b.active, prim = c.name === b.primary;
    var state = c.gone ? ['gone', 'crit', 'Not there - unplugged?'] : !c.up ? ['down', 'crit', 'No link']
      : active ? ['on', 'ok', 'Carries the network'] : ['ready', 'info', 'Ready, standing by'];
    var col = el('div', 'nx-bond-col st-' + state[0]);
    col.appendChild(el('div', 'nx-wire' + (active ? ' on' : '')));
    var box = el('div', 'nx-nic st-' + state[0]);
    var hd = el('div', 'nx-nic-h');
    hd.appendChild(nxIcon(c.usb ? 'plug' : 'ethernet', 18));
    hd.appendChild(noI18n(el('b', 'mono', c.name)));
    hd.appendChild(el('span', 'tag ' + (prim ? 'violet' : 'dim'), prim ? 'preferred' : 'backup'));
    box.appendChild(hd);
    box.appendChild(el('div', 'nx-nic-state ' + state[1], state[2]));
    if (!c.gone) {
      var sp = el('div', 'nx-nic-speed');
      sp.appendChild(noI18n(el('b', '', c.up ? nxSpeedWords(c.speed) : '–')));
      if (c.up && c.max && c.speed && c.speed < c.max) {
        var was = el('span', 'warnt small', 'it ran at');
        sp.appendChild(was);
        sp.appendChild(noI18n(el('span', 'warnt small', nxSpeedWords(c.max))));
      }
      box.appendChild(sp);
      var meta = el('div', 'nx-nic-meta');
      meta.appendChild(el('span', '', c.usb ? 'USB' : 'onboard'));
      if (c.driver) meta.appendChild(noI18n(el('span', 'mono', c.driver)));
      if (c.mac) meta.appendChild(noI18n(el('span', 'mono', c.mac)));
      box.appendChild(meta);
      var lf = el('div', 'nx-nic-fails' + (c.fails ? ' warnt' : ''));
      lf.appendChild(el('span', '', 'Links lost since the start:'));
      lf.appendChild(noI18n(el('b', '', String(c.fails || 0))));
      box.appendChild(lf);
    }
    col.appendChild(box);
    row.appendChild(col);
  });
  dia.appendChild(row);
  body.appendChild(dia);
  var grid = el('div', 'nx-grid2');
  var cp = nxCard('How it is set', 'gear');
  var tb = el('div', 'nx-kv');
  [['Mode', b.mode], ['Preferred card', b.primary || 'none - it stays where it is'],
   ['Back to the preferred one', {always: 'as soon as it is ready', better: 'only when it is faster', failure: 'only when the other one fails'}[b.reselect] || b.reselect || '–'],
   ['Link looked at every', b.miimon ? b.miimon + ' ms' : (b.arp ? b.arp + ' ms (ARP)' : '–')],
   ['A card back is used after', b.updelay ? (+b.updelay / 1000).toString().replace('.', numDecimal()) + ' s' : '–'],
   ['A card lost is left after', b.downdelay ? b.downdelay + ' ms' : '–']].forEach(function (r) {
    tb.appendChild(el('span', 'muted', r[0]));
    tb.appendChild(el('b', '', r[1]));
  });
  cp.appendChild(tb);
  cp.appendChild(el('p', 'muted small', 'Read from /proc/net/bonding - plexmon only reads; the bond is set with nmcli.'));
  grid.appendChild(cp);
  var cw = nxCard('Watched by plexmon', 'bell');
  var w = v.watch || {};
  var stt = el('div', 'nx-state ' + (w.notify && (w.channels || []).length ? 'ok' : 'dim'));
  stt.appendChild(nxIcon(w.notify ? 'check' : 'off', 16));
  stt.appendChild(el('span', '', !w.notify ? 'Events only - no message is sent' : (w.channels || []).length ? 'A message by ' + (w.channels || []).join(', ') : 'Events only - no way of sending is set up'));
  cw.appendChild(stt);
  var ul = el('ul', 'nx-watch');
  ['the network going over to the backup card, and back', 'a card down or unplugged - no backup then', 'a link lost and back between two looks',
   'a card slower than it was (a cable, a port, a USB port)', 'the network still on the backup card after the time set'].forEach(function (t) { ul.appendChild(el('li', '', t)); });
  cw.appendChild(ul);
  var meta2 = el('div', 'nx-row-s');
  meta2.appendChild(el('span', '', 'Looked at once a minute.'));
  meta2.appendChild(el('span', '', 'On the backup longer than'));
  meta2.appendChild(noI18n(el('b', '', w.minutes + ' min')));
  cw.appendChild(meta2);
  if (ADMIN) {
    var lk = el('a', 'nx-ext', 'Settings → Notifications');
    lk.href = '#settings/notify';
    lk.onclick = function (e) { e.preventDefault(); showTab('settings'); showPane('notify'); };
    cw.appendChild(lk);
  }
  grid.appendChild(cw);
  body.appendChild(grid);
  var hc = nxCard('What happened', 'history');
  var mine = (v.hist || []).filter(function (x) { return x.bond === b.name; });
  nxPaged(hc, 'bondhist-' + b.name, mine, function (x) {
    var r = el('div', 'ix-tl ' + (x.level === 'bad' ? 'bad' : x.level === 'warn' ? 'warn' : 'ok'));
    r.appendChild(noI18n(el('span', 'ix-tl-at', stamp(x.at))));
    r.appendChild(el('span', '', x.words));
    return r;
  }, {per: 12, cls: 'ix-timeline', empty: 'Nothing yet - plexmon writes down here what changes from now on.'});
  body.appendChild(hc);
  if ((v.klog || []).length) {
    var kc = nxCard('The kernel\'s own lines', 'log');
    kc.appendChild(el('p', 'muted small', 'journalctl -k, the last 30 days - the bond and its cards, newest first.'));
    nxPaged(kc, 'klog-' + b.name, v.klog, function (x) {
      var r = el('div', 'nx-kline');
      r.appendChild(noI18n(el('span', 'nx-kline-at', String(x.at).replace('T', ' ').slice(0, 19))));
      var t = noI18n(el('span', 'mono', x.words));
      if (/definitely down|disabling|Releasing|link status down/i.test(x.words)) t.classList.add('bad');
      else if (/new active|making interface|enabling|Enslaving/i.test(x.words)) t.classList.add('good');
      r.appendChild(t);
      return r;
    }, {per: 15, cls: 'nx-klog', placeholder: 'Find…', text: function (x) { return x.at + ' ' + x.words; }});
    body.appendChild(kc);
  }
}
function nxNicList(nics) {
  var c = nxCard('The other cards', 'ethernet');
  var g = el('div', 'nx-niclist');
  nics.forEach(function (n) {
    var x = el('div', 'nx-nic small st-' + (n.state === 'up' ? 'on' : 'down'));
    var hd = el('div', 'nx-nic-h');
    hd.appendChild(nxIcon('ethernet', 16));
    hd.appendChild(noI18n(el('b', 'mono', n.name)));
    hd.appendChild(noI18n(el('span', 'muted small', (n.state || '') + (n.speed ? ' · ' + nxSpeedWords(n.speed) : ''))));
    x.appendChild(hd);
    var m = noI18n(el('div', 'nx-nic-meta'));
    if ((n.addrs || []).length) m.appendChild(el('span', 'mono', n.addrs.join(', ')));
    if (n.mac) m.appendChild(el('span', 'mono', n.mac));
    x.appendChild(m);
    g.appendChild(x);
  });
  c.appendChild(g);
  return c;
}

/* ---- Settings → Notifications ----------------------------------------------------- */
function loadNotify() {
  api('insights').then(function (d) { NX.d = d; drawNotify(); if (d.job && d.job.running) nxWatch(); }).catch(oops);
}
function drawNotify() {
  var top = $('nf-top'), logh = $('nf-log');
  if (!top || !NX.d) return;
  clear(top);
  var d = NX.d;
  var c = el('div', 'card full nx-nf');
  var chans = [['email', 'E-mail', 'mail'], ['telegram', 'Telegram', 'chat'], ['ntfy', 'ntfy', 'bell']];
  var g = el('div', 'nx-nf-g');
  chans.forEach(function (ch) {
    var on = (d.channels || []).indexOf(ch[0]) >= 0;
    var x = el('div', 'nx-nf-c' + (on ? ' on' : ''));
    var ic = el('div', 'nx-nf-ic');
    ic.innerHTML = iconMarkup(ch[2], 22);
    x.appendChild(ic);
    var t = el('div', 'nx-nf-t');
    t.appendChild(noI18n(el('b', '', ch[1])));
    t.appendChild(el('span', '', on ? 'switched on' : 'off, or not filled in'));
    x.appendChild(t);
    if (ADMIN) {
      var b = cmdButton('Send a test', 'send', 'small');
      b.disabled = !on;
      if (!on) explain(b, 'Switch it on below, fill it in and save first.');
      b.onclick = function () {
        busy(b, true);
        api('insights', {action: 'notify-test', channels: [ch[0]]}).then(function (r) {
          busy(b, false);
          var ok = r.res && r.res[ch[0]] === 'sent';
          toast(ch[1] + ': ' + (ok ? txT('sent') : r.res[ch[0]]), ok ? 'good' : 'bad');
          if (r.notified) { NX.d.notified = r.notified; drawNotify(); }
        }).catch(function (e) { busy(b, false); oops(e); });
      };
      x.appendChild(b);
    }
    g.appendChild(x);
  });
  c.appendChild(g);
  var ia = d.ix_auto || {};
  var s = el('div', 'nx-nf-sched');
  s.appendChild(nxIcon('calendar', 16));
  if (ia.on) {
    s.appendChild(el('span', '', 'Library integrity is looked through by itself:'));
    s.appendChild(el('b', '', ia.every === 'weekly' ? 'every week' : 'every night'));
    s.appendChild(noI18n(el('span', '', ia.at)));
  } else s.appendChild(el('span', 'muted', 'Library integrity is looked through only when asked.'));
  c.appendChild(s);
  top.appendChild(c);
  dressButtons(top);
  if (logh) {
    clear(logh);
    var n = d.notified || [];
    if (!n.length) { logh.appendChild(el('p', 'muted small', 'Nothing sent yet.')); return; }
    var tl = el('div', 'ix-timeline');
    n.forEach(function (x) {
      var bad = Object.keys(x.res || {}).some(function (k) { return x.res[k] !== 'sent'; });
      var row = el('div', 'ix-tl' + (bad ? ' bad' : ''));
      row.appendChild(noI18n(el('span', 'ix-tl-at', stamp(x.at))));
      var b = el('div', 'nx-row-b');
      b.appendChild(noI18n(el('b', '', x.title)));
      b.appendChild(noI18n(el('span', 'nx-row-s', x.text)));
      var ch = el('div', 'ix-chips');
      Object.keys(x.res || {}).forEach(function (k) { ch.appendChild(noI18n(el('span', 'ix-chip ' + (x.res[k] === 'sent' ? 'ok' : 'crit'), k + ': ' + x.res[k]))); });
      b.appendChild(ch);
      row.appendChild(b);
      tl.appendChild(row);
    });
    logh.appendChild(tl);
  }
}
