/* ---- Settings → Network (plexmon 2.14.0) -------------------------------------------------
   NetworkManager's connections of this server: IPv4, IPv6, DNS, the search domains, the MTU,
   and a bond's preferred card and timing - changed with a net under it: a copy first, the change
   in a unit of its own, the gateway asked, and what may cut this page off confirmed from a
   browser (on the new address when it is a new one) or put back by itself. */
var NET = {d: null, sel: null, f: null, orig: null, poll: null, token: null, confirm_s: 120};
try { var _nt = JSON.parse(sessionStorage.getItem('plexmon-net-token') || 'null'); if (_nt) NET.token = _nt; } catch (e) { }
try { NET.confirm_s = +(localStorage.getItem('plexmon-net-confirm') || 120); } catch (e) { }

function loadNet(keep) {
  api('net&host=' + encodeURIComponent(location.hostname)).then(function (d) {
    NET.d = d;
    /* What is typed and not used yet is never thrown away by a load that comes back later
       (the page asks again when Settings is drawn again) - nor redrawn under the hand. */
    if (keep && NET.f && nntDirty() && $('net-host') && $('net-host').firstChild) { nntPendDraw(); nntBar(); }
    else {
      if (!keep || !NET.f || !nntDirty()) nntPick(NET.sel);
      drawNet();
    }
    if (d.pending && d.pending.running) nntWatch();
  }).catch(oops);
}
function nntPick(uuid) {
  var ed = (NET.d && NET.d.editable) || [];
  var c = ed.filter(function (x) { return x.uuid === uuid; })[0] || ed[0];
  NET.sel = c ? c.uuid : null;
  NET.f = c ? nntForm(c) : null;
  NET.orig = NET.f ? JSON.stringify(NET.f) : null;
  NET.origN = NET.f ? nntNorm(NET.f) : null;
}
function nntList(v) { return String(v || '').split(/[\s,]+/).filter(function (x) { return x && x !== '--'; }); }
function nntForm(c) {
  var f = c.fields || {}, b = c.bond || {};
  var form = {
    uuid: c.uuid,
    ipv4: {method: f['ipv4.method'] === 'auto' ? 'auto' : f['ipv4.method'] === 'disabled' ? 'disabled' : 'manual',
           addresses: nntList(f['ipv4.addresses']), gateway: (f['ipv4.gateway'] || '').replace('--', ''),
           dns: nntList(f['ipv4.dns']), search: nntList(f['ipv4.dns-search']),
           ignore_auto_dns: f['ipv4.ignore-auto-dns'] === 'yes'},
    ipv6: {method: f['ipv6.method'] || 'auto', addresses: nntList(f['ipv6.addresses']),
           gateway: (f['ipv6.gateway'] || '').replace('--', ''), dns: nntList(f['ipv6.dns']),
           addr_gen: f['ipv6.addr-gen-mode'] || ''}
  };
  if (!form.ipv4.addresses.length) form.ipv4.addresses = [''];
  if (f['802-3-ethernet.mtu'] != null) form.mtu = String(f['802-3-ethernet.mtu'] || 'auto').toLowerCase() === '0' ? 'auto' : String(f['802-3-ethernet.mtu'] || 'auto').toLowerCase();
  if (c.type === 'bond') form.bond = {primary: b.primary || '', reselect: b.primary_reselect || 'always', miimon: +(b.miimon || 100),
                                      updelay: +(b.updelay || 0), downdelay: +(b.downdelay || 0)};
  return form;
}
/* The form as it would be sent: the empty boxes left out - an empty box drawn is no change. */
function nntNorm(f) {
  var c = JSON.parse(JSON.stringify(f));
  var cl = function (l) { return (l || []).map(function (x) { return String(x).trim(); }).filter(Boolean); };
  ['ipv4', 'ipv6'].forEach(function (k) { ['addresses', 'dns', 'search'].forEach(function (x) { if (c[k][x]) c[k][x] = cl(c[k][x]); }); ['gateway'].forEach(function (x) { c[k][x] = String(c[k][x] || '').trim(); }); });
  return JSON.stringify(c);
}
function nntDirty() { return !!NET.f && nntNorm(NET.f) !== NET.origN; }
function nntConn() { return ((NET.d && NET.d.editable) || []).filter(function (x) { return x.uuid === NET.sel; })[0]; }
function nntIcon(k, s) { var x = el('span', 'ix-ic'); x.innerHTML = iconMarkup(k, s || 18); return x; }

function drawNet() {
  var host = $('net-host');
  if (!host || !NET.d) return;
  var pn = document.querySelector('#tab-settings'), st = pn ? pn.scrollTop : 0;
  clear(host);
  var d = NET.d;
  if (!d.nm) {
    var e = el('div', 'card full nx-empty');
    e.appendChild(nntIcon('ethernet', 30));
    e.appendChild(el('b', '', 'The network is not set here'));
    e.appendChild(el('p', '', d.why || ''));
    host.appendChild(e);
    return;
  }
  host.appendChild(nntPending());
  host.appendChild(nntOverview(d));
  var c = nntConn();
  if (c) {
    host.appendChild(nntPicker(d));
    host.appendChild(nntEditor(c));
  }
  host.appendChild(nntBottom(d));
  if (c) host.appendChild(nntBarEl());
  if (!NET.ptimer) nntPortsTick();
  nntBar();
  dressButtons(host);
  if (pn) pn.scrollTop = st;
}

/* ---- the change under way: a ring of the time left, confirm, put back ---------------- */
function nntPending() {
  var box = el('div', 'nt-pendhost');
  box.id = 'nt-pend';
  nntPendDraw(box);
  return box;
}
function nntPendDraw(box) {
  box = box || $('nt-pend');
  if (!box || !NET.d) return;
  clear(box);
  var p = NET.d.pending;
  if (!p) return;
  var age = Date.now() / 1000 - p.at;
  if (!p.running && age > 900) return;
  var st = p.state || '';
  var tone = p.running ? (st === 'waiting' ? 'warn' : 'info') : st === 'kept' ? 'ok' : 'crit';
  var c = el('div', 'card full nt-pend ' + tone);
  var ring = el('div', 'ix-ring nt-ring ' + (tone === 'ok' ? 'ok' : tone === 'crit' ? 'crit' : 'warn'));
  if (st === 'waiting' && p.left != null && !p._end) p._end = Date.now() / 1000 + p.left;
  var left = st === 'waiting' && p._end ? Math.max(0, Math.round(p._end - Date.now() / 1000)) : 0;
  var frac = st === 'waiting' ? Math.max(0.02, Math.min(1, left / Math.max(1, p.confirm_s))) : p.running ? 0.15 : 1;
  ring.innerHTML = '<svg viewBox="0 0 120 120"><circle class="bg" cx="60" cy="60" r="52"/><circle class="fg" cx="60" cy="60" r="52" style="stroke-dasharray:' + Math.round(327 * frac) + ' 327"/></svg>';
  var mid = el('div', 'ix-ring-mid');
  if (st === 'waiting') { mid.appendChild(noI18n(el('b', '', String(left)))); mid.appendChild(el('span', '', 's left')); }
  else mid.appendChild(nntIcon(p.running ? 'refresh' : st === 'kept' ? 'check' : 'undo', 30));
  ring.appendChild(mid);
  c.appendChild(ring);
  var t = el('div', 'nt-pend-t');
  var words = {starting: 'The change starts', applying: 'The change is being made', checking: 'Is the gateway answering?',
    waiting: 'Does it work? Confirm it', kept: 'The change stays', failed: 'The change could not be made - nothing changed',
    'rolled-back-gateway': 'Put back: the gateway did not answer', 'rolled-back-timeout': 'Put back: not confirmed in time',
    'rolled-back-asked': 'Put back when asked', 'rolled-back-boot': 'Put back when plexmon started'}[st] || st;
  t.appendChild(el('h3', '', words));
  if (st === 'waiting') t.appendChild(el('p', 'muted small', 'Everything works from where you are? Then keep it. Not confirmed, the network goes back as it was when the time runs out - by itself, whatever happens to this page.'));
  var ul = el('div', 'nt-said');
  (p.said || []).forEach(function (x) {
    var r = el('div', 'nt-said-r');
    r.appendChild(el('span', 'muted', x.what));
    r.appendChild(noI18n(el('code', 'old', x.old || '–')));
    r.appendChild(nntIcon('next', 14));
    r.appendChild(noI18n(el('code', 'new', x.new || '–')));
    ul.appendChild(r);
  });
  t.appendChild(ul);
  if (st === 'waiting' && p.new_url && NET.token && NET.token.id === p.id) {
    var nu = el('div', 'nt-newurl');
    nu.appendChild(nntIcon('globe', 18));
    var w = el('div', '');
    w.appendChild(el('b', '', 'The new address must say yes'));
    w.appendChild(el('span', 'muted small', 'This page is on the old address. Open the new one - it asks you there:'));
    var link = location.protocol + '//' + p.new_url + (location.port ? ':' + location.port : '') + location.pathname.replace(/[^\/]*$/, '') + 'net-confirm.php?id=' + encodeURIComponent(p.id) + '&token=' + encodeURIComponent(NET.token.token);
    var a = noI18n(el('a', 'mono', link));
    a.href = link; a.target = '_blank'; a.rel = 'noopener';
    w.appendChild(a);
    nu.appendChild(w);
    var cp = iconButton('copy', txT('Copy'));
    cp.onclick = function () { copyText(link, cp); };
    nu.appendChild(cp);
    t.appendChild(nu);
  }
  var row = el('div', 'btnrow');
  if (st === 'waiting') {
    var ok = cmdButton('It works - keep it', 'check', 'primary');
    ok.onclick = function () { busy(ok, true); api('net', {action: 'confirm', id: p.id}).then(function (x) { toast(x.message, 'good'); nntStatus(); }).catch(function (e) { busy(ok, false); oops(e); }); };
    row.appendChild(ok);
    var un = cmdButton('Put it back now', 'undo', '');
    un.onclick = function () { busy(un, true); api('net', {action: 'undo', id: p.id}).then(function (x) { toast(x.message, 'good'); nntStatus(); }).catch(function (e) { busy(un, false); oops(e); }); };
    row.appendChild(un);
  }
  if (!p.running) {
    var cl = cmdButton('Close', 'close', 'small');
    cl.onclick = function () { NET.d.pending = null; nntPendDraw(); };
    row.appendChild(cl);
  }
  t.appendChild(row);
  if ((p.log || []).length) {
    var det = el('details', 'ix-why');
    det.appendChild(el('summary', '', 'What was done, step by step'));
    var lg = noI18n(el('div', 'ix-lines'));
    p.log.forEach(function (l) { lg.appendChild(el('div', '', l)); });
    det.appendChild(lg);
    t.appendChild(det);
  }
  c.appendChild(t);
  box.appendChild(c);
  dressButtons(box);
}
function nntStatus() {
  return api('net', {action: 'status'}).then(function (x) {
    var was = NET.d.pending;
    if (x.pending && was && was.id === x.pending.id && was._end && x.pending.state === 'waiting') x.pending._end = was._end;
    NET.d.pending = x.pending;
    /* The change is in place and waits for a yes: what is shown is drawn again from what is set now. */
    if (x.pending && x.pending.state === 'waiting' && (!was || was.state !== 'waiting')) loadNet(false);
    nntPendDraw();
    if (x.pending && !x.pending.running && was && was.running) {
      toast(x.pending.state === 'kept' ? txT('The new network setting stays') : txT('The network is back as it was'), x.pending.state === 'kept' ? 'good' : 'bad');
      loadNet(false);
    }
    return x;
  });
}
function nntWatch() {
  if (NET.poll) return;
  var step = function () {
    nntStatus().then(function (x) {
      if (x.pending && x.pending.running && PANE === 'net' && TAB === 'settings') NET.poll = setTimeout(step, 1000);
      else NET.poll = null;
    }).catch(function () { nntPendDraw(); NET.poll = setTimeout(step, 2000); });
  };
  step();
}

/* ---- how it is now ------------------------------------------------------------------- */
function nntOverview(d) {
  var c = el('div', 'card full nt-over');
  var main = (d.editable || []).filter(function (x) { return x.main; })[0];
  var lv = (d.live.ifaces || {})[d.main_dev] || {};
  var top = el('div', 'nt-over-top');
  var ic = el('div', 'nt-over-ic');
  ic.innerHTML = iconMarkup(main && main.type === 'bond' ? 'net' : 'ethernet', 30);
  top.appendChild(ic);
  var h = el('div', 'nt-over-h');
  var hn = el('div', 'nt-host');
  hn.appendChild(noI18n(el('h2', '', d.fqdn || d.host)));
  var lock = el('span', 'tag dim', 'host name');
  explain(lock, 'Shown only: plexmon keeps its own data (certificates, settings of the web) under the host name - it is changed on the server, with hostnamectl, and plexmon restarted.');
  hn.appendChild(lock);
  h.appendChild(hn);
  h.appendChild(noI18n(el('span', 'muted', (main ? main.name + ' · ' : '') + (d.main_dev || '') + (lv.mac ? ' · ' + lv.mac : ''))));
  top.appendChild(h);
  c.appendChild(top);
  var g = el('div', 'nt-facts');
  var fact = function (k, vals, mono) {
    var x = el('div', 'nt-fact');
    x.appendChild(el('span', '', k));
    var vv = el('div', 'nt-fact-v');
    (vals.length ? vals : ['–']).forEach(function (v) { vv.appendChild(noI18n(el('b', mono ? 'mono' : '', v))); });
    x.appendChild(vv);
    g.appendChild(x);
  };
  fact('IPv4', lv.v4 || [], true);
  fact('Gateway', d.live.gw4 || [], true);
  fact('DNS', (d.live.resolv || []).filter(function (r) { return r[0] === 'nameserver'; }).map(function (r) { return r[1]; }), true);
  fact('Search domains', (d.live.resolv || []).filter(function (r) { return r[0] === 'search'; }).map(function (r) { return r[1]; }), true);
  fact('IPv6', (lv.v6 || []).filter(function (a) { return !/^fe80/i.test(a); }).concat((lv.v6 || []).some(function (a) { return /^fe80/i.test(a); }) ? ['link-local'] : []), true);
  fact('MTU', lv.mtu ? [String(lv.mtu)] : [], true);
  c.appendChild(g);
  var pg = el('div', 'nt-page');
  pg.appendChild(nntIcon('globe', 14));
  pg.appendChild(el('span', '', 'This page is open on'));
  pg.appendChild(noI18n(el('b', 'mono', location.host)));
  c.appendChild(pg);
  return c;
}
function nntPicker(d) {
  var ed = d.editable || [];
  var nav = el('div', 'nt-picker');
  if (ed.length < 2) { nav.hidden = true; return nav; }
  ed.forEach(function (x) {
    var b = el('button', 'nt-pick' + (x.uuid === NET.sel ? ' on' : ''));
    b.type = 'button';
    b.appendChild(nntIcon(x.type === 'bond' ? 'net' : 'ethernet', 16));
    b.appendChild(noI18n(el('b', '', x.name)));
    b.appendChild(el('span', 'tag ' + (x.main ? 'ok' : x.active ? 'info' : 'dim'), x.main ? 'carries the network' : x.active ? 'in use' : 'not in use'));
    b.onclick = function () {
      if (nntDirty() && !window.confirm(txT('Leave the changes not used?'))) return;
      nntPick(x.uuid); drawNet();
    };
    nav.appendChild(b);
  });
  return nav;
}

/* ---- a card of the bond, live (2.14.3): its RJ45 port with the link and activity LEDs as on
   the card itself - the link lit in the colour of its speed, activity blinking with traffic -
   its speed, and beside it the download and upload of the last two minutes. Read from
   /sys/class/net every two seconds while this pane is open, drawn in place. */
NET.hist = NET.hist || {};
NET.last = NET.last || {};
function nntSpeedCls(st) { return !st || !st.up || !st.speed ? '' : st.speed >= 10000 ? 'p' : st.speed >= 2500 ? 'b' : st.speed >= 1000 ? 'a' : 'g'; }
function nntSpeedWords(v) { return !v ? '–' : v >= 1000 ? String(v / 1000).replace('.', numDecimal()) + ' Gb/s' : v + ' Mb/s'; }
function nntJack() {
  var pins = '';
  for (var i = 0; i < 8; i++) pins += '<rect x="' + (25 + i * 6.6) + '" y="26" width="3.2" height="12" rx="1" fill="#d8b04c"/>';
  return '<svg viewBox="0 0 100 84" class="ntj" aria-hidden="true"><rect x="2" y="2" width="96" height="80" rx="7" fill="#c9ced6"/>'
    + '<rect x="5" y="5" width="90" height="74" rx="5" fill="#9aa1ab"/>'
    + '<rect class="led ntj-link" x="9" y="9" width="18" height="10" rx="2"/><rect class="led ntj-act" x="73" y="9" width="18" height="10" rx="2"/>'
    + '<path d="M17 24h66v36H62v10H38V60H17z" fill="#14181e"/>' + pins + '</svg>';
}
function nntPortLive(iface, st) {
  var w = el('div', 'nt-live');
  w.dataset.if = iface;
  var j = el('div', 'nt-jack');
  j.innerHTML = nntJack();
  w.appendChild(j);
  var sp = el('div', 'nt-sp');
  sp.appendChild(noI18n(el('b', '', '–')));
  sp.appendChild(el('span', 'nt-sp-l', ''));
  sp.appendChild(noI18n(el('span', 'nt-sp-r mono', '')));
  w.appendChild(sp);
  var ch = el('div', 'nt-chart');
  /* the scale and the key in a row of their own above the plot - never over the lines (2.14.4) */
  ch.innerHTML = '<div class="nt-chart-h"><span class="nt-chart-max mono"></span><span class="nt-chart-k"><i class="d"></i>' + htmlText(txT('download'))
    + ' <i class="u"></i>' + htmlText(txT('upload')) + '</span></div><svg aria-hidden="true"></svg>';
  w.appendChild(ch);
  nntPortPaint(w, (NET.stats || {})[iface] || st);
  return w;
}
function nntRate(v) { return v == null ? '–' : bytes(v) + '/s'; }
function nntPortPaint(w, st) {
  st = st || {};
  var cls = nntSpeedCls(st), h = NET.hist[w.dataset.if] || [], last = h[h.length - 1];
  var busyNow = last && (last.rx + last.tx) > 2048;
  var link = w.querySelector('.ntj-link'), act = w.querySelector('.ntj-act');
  link.setAttribute('class', 'led ntj-link' + (cls ? ' ' + cls + ' glow' : ''));
  act.setAttribute('class', 'led ntj-act' + (st.up ? ' y glow' + (busyNow ? ' blink' : '') : ''));
  w.classList.toggle('down', !st.up);
  w.querySelector('.nt-sp b').textContent = st.up ? nntSpeedWords(st.speed) : '–';
  w.querySelector('.nt-sp b').className = 'c-' + (cls || 'x');
  w.querySelector('.nt-sp-l').textContent = st.there === false ? txT('the card is not there') : st.up ? txT('link up') + (st.duplex ? ' · ' + txT(st.duplex + ' duplex') : '') : txT('link down');
  w.querySelector('.nt-sp-r').textContent = last ? '↓ ' + nntRate(last.rx) + '  ↑ ' + nntRate(last.tx) : '';
  nntChart(w.querySelector('.nt-chart'), h, cls);
  /* the line under it follows the link too: a card that lost it says so at once */
  var said = w.parentNode && w.parentNode.querySelector('.nx-nic-state');
  if (said && st.there !== undefined) {
    if (!said.dataset.was) said.dataset.was = said.className + '|' + said.textContent;
    var was = said.dataset.was.split('|');
    if (st.there === false || st.up === false) {
      said.className = 'nx-nic-state crit';
      said.textContent = txT(st.there === false ? 'Not there - unplugged?' : 'No link');
    } else { said.className = was[0]; said.textContent = was[1]; }
  }
}
function nntChart(box, h, cls) {
  var svg = box.querySelector('svg');
  var W = Math.max(120, svg.clientWidth || box.clientWidth || 240), H = Math.max(30, svg.clientHeight || 56), n = 60;
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  var pts = h.slice(-n), max = 1024;
  pts.forEach(function (p) { max = Math.max(max, p.rx, p.tx); });
  var x = function (i) { return W - (pts.length - 1 - i) * (W / (n - 1)); };
  var y = function (v) { return H - 3 - (H - 10) * v / max; };
  var line = function (k) { return pts.map(function (p, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p[k]).toFixed(1); }).join(' '); };
  var grid = '';
  for (var g = 1; g <= 3; g++) grid += '<line x1="0" x2="' + W + '" y1="' + (H - 3 - (H - 10) * g / 3).toFixed(1) + '" y2="' + (H - 3 - (H - 10) * g / 3).toFixed(1) + '" class="g"/>';
  var out = grid;
  if (pts.length > 1) {
    out += '<path class="da" d="' + line('rx') + ' L' + x(pts.length - 1).toFixed(1) + ' ' + (H - 3) + ' L' + x(0).toFixed(1) + ' ' + (H - 3) + ' Z"/>';
    out += '<path class="dl" d="' + line('rx') + '"/><path class="ul" d="' + line('tx') + '"/>';
  }
  svg.innerHTML = out;
  box.querySelector('.nt-chart-max').textContent = pts.length > 1 ? nntRate(max) : '';
}
function nntPortsTick() {
  clearTimeout(NET.ptimer);
  NET.ptimer = null;
  if (TAB !== 'settings' || PANE !== 'net' || document.hidden) { NET.ptimer = setTimeout(nntPortsTick, 4000); return; }
  var ws = Array.prototype.slice.call(document.querySelectorAll('#net-host .nt-live'));
  if (!ws.length) { NET.ptimer = setTimeout(nntPortsTick, 4000); return; }
  var ifs = ws.map(function (w) { return w.dataset.if; });
  api('net&part=ports&ifs=' + encodeURIComponent(ifs.join(','))).then(function (r) {
    Object.keys(r.ports || {}).forEach(function (k) {
      var st = r.ports[k], lst = NET.last[k];
      if (st.rx != null && lst && r.at > lst.at && st.rx >= lst.rx && st.tx >= lst.tx) {
        var dt = r.at - lst.at;
        (NET.hist[k] = NET.hist[k] || []).push({rx: (st.rx - lst.rx) / dt, tx: (st.tx - lst.tx) / dt});
        if (NET.hist[k].length > 90) NET.hist[k].shift();
      }
      if (st.rx != null) NET.last[k] = {rx: st.rx, tx: st.tx, at: r.at};
      NET.stats = NET.stats || {};
      NET.stats[k] = st;
    });
    ws.forEach(function (w) { if (w.isConnected) nntPortPaint(w, NET.stats[w.dataset.if]); });
    NET.ptimer = setTimeout(nntPortsTick, 2000);
  }).catch(function () { NET.ptimer = setTimeout(nntPortsTick, 5000); });
}

/* ---- the form ---------------------------------------------------------------------------- */
function nntSeg(opts, now, set) {
  var s = el('div', 'nx-seg nt-seg');
  opts.forEach(function (o) {
    var b = el('button', 'nx-seg-b' + (now === o[0] ? ' on' : ''), o[1]);
    b.type = 'button';
    if (o[2]) explain(b, o[2]);
    b.onclick = function () { set(o[0]); };
    s.appendChild(b);
  });
  return s;
}
function nntField(label, help, input) {
  var w = el('label', 'nt-field');
  var l = el('span', 'nt-label', label);
  w.appendChild(l);
  w.appendChild(input);
  if (help) w.appendChild(el('small', 'muted', help));
  return w;
}
function nntInput(val, ph, on, check) {
  var i = el('input');
  i.type = 'text'; i.value = val || ''; i.placeholder = ph || ''; i.spellcheck = false; i.autocomplete = 'off';
  i.className = 'nt-in mono';
  var mark = function () { var bad = i.value.trim() && check && !check(i.value.trim()); i.classList.toggle('bad', !!bad); };
  i.oninput = function () { on(i.value); mark(); nntBar(); };
  mark();
  return i;
}
var NT_V4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
var NT_V4P = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}\/([89]|[12]\d|3[0-2])$/;
var NT_V6 = /^[0-9a-fA-F:]+:[0-9a-fA-F:.]*$/;
var NT_V6P = /^[0-9a-fA-F:]+:[0-9a-fA-F:.]*\/(\d|[1-9]\d|1[01]\d|12[0-8])$/;
var NT_DOM = /^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.?$/;
/* A list of values, each in its own box: + another, × away. */
function nntMulti(list, ph, check, max) {
  var box = el('div', 'nt-multi');
  var draw = function () {
    clear(box);
    list.forEach(function (v, i) {
      var row = el('div', 'nt-multi-r');
      row.appendChild(nntInput(v, ph, function (nv) { list[i] = nv; }, check));
      if (list.length > 1 || v) {
        var x = iconButton('close', txT('Take it away'));
        x.onclick = function () { list.splice(i, 1); if (!list.length) list.push(''); draw(); nntBar(); };
        row.appendChild(x);
      }
      box.appendChild(row);
    });
    if (list.length < (max || 6)) {
      var add = el('button', 'nt-add', '+ ' + txT('another'));
      add.type = 'button';
      add.onclick = function () { list.push(''); draw(); var ins = box.querySelectorAll('input'); if (ins.length) ins[ins.length - 1].focus(); };
      box.appendChild(add);
    }
    dressButtons(box);
  };
  if (!list.length) list.push('');
  draw();
  return box;
}
function nntEditor(c) {
  var f = NET.f, wrap = el('div', 'nt-editor');
  if (!c.active) {
    var n = el('div', 'ix-banner');
    n.appendChild(nntIcon('info'));
    n.appendChild(el('div', '', 'This connection is not in use: it is only changed, never brought up - up, it could take a card away from what carries the network now.'));
    wrap.appendChild(n);
  }
  var grid = el('div', 'nx-grid2');
  /* IPv4 */
  var c4 = nxCard('IPv4', 'globe');
  var b4 = el('div', 'nt-form');
  var redraw = function () { var e2 = nntEditor(c); wrap.replaceWith(e2); dressButtons(e2); nntBar(); };
  b4.appendChild(nntSeg([['manual', 'Fixed address', 'The address, the gateway and DNS written here.'], ['auto', 'From DHCP', 'The router gives the address - set a reservation for the MAC there, or the address may change.']],
    f.ipv4.method, function (v) { f.ipv4.method = v; redraw(); }));
  if (f.ipv4.method === 'manual') {
    b4.appendChild(nntField('Addresses', 'With the prefix: 192.168.40.24/24', nntMulti(f.ipv4.addresses, '192.168.40.24/24', function (v) { return NT_V4P.test(v); }, 8)));
    b4.appendChild(nntField('Gateway', 'The router, in the same network', nntInput(f.ipv4.gateway, '192.168.40.1', function (v) { f.ipv4.gateway = v.trim(); }, function (v) { return NT_V4.test(v); })));
  } else {
    var ig = el('label', 'ix-check');
    var cb = el('input'); cb.type = 'checkbox'; cb.checked = !!f.ipv4.ignore_auto_dns;
    cb.onchange = function () { f.ipv4.ignore_auto_dns = cb.checked; nntBar(); };
    ig.appendChild(cb); ig.appendChild(el('span', '', 'Only the DNS servers below, not those of DHCP'));
    b4.appendChild(ig);
  }
  b4.appendChild(nntField('DNS servers', 'In order - the first one asked first', nntMulti(f.ipv4.dns, '192.168.40.254', function (v) { return NT_V4.test(v) || NT_V6.test(v); }, 6)));
  b4.appendChild(nntField('Search domains', 'A short name is looked for in them: plex → plex.falco81.net', nntMulti(f.ipv4.search, 'falco81.net', function (v) { return NT_DOM.test(v); }, 6)));
  c4.appendChild(b4);
  grid.appendChild(c4);
  /* IPv6 */
  var c6 = nxCard('IPv6', 'globe');
  var b6 = el('div', 'nt-form');
  var sel = selectBox([['ignore', txT('Off')], ['link-local', txT('Link-local only (fe80::)')], ['auto', txT('Automatic (SLAAC, router advertisements)')], ['dhcp', txT('DHCPv6')], ['manual', txT('Fixed address')]], f.ipv6.method);
  sel.className = 'nt-in';
  sel.onchange = function () { f.ipv6.method = sel.value; redraw(); };
  b6.appendChild(nntField('How the address is had', '', sel));
  if (f.ipv6.method === 'manual') {
    b6.appendChild(nntField('Addresses', 'With the prefix: 2001:db8::24/64', nntMulti(f.ipv6.addresses, '2001:db8::24/64', function (v) { return NT_V6P.test(v); }, 8)));
    b6.appendChild(nntField('Gateway', '', nntInput(f.ipv6.gateway, 'fe80::1', function (v) { f.ipv6.gateway = v.trim(); }, function (v) { return NT_V6.test(v); })));
  }
  if (f.ipv6.method !== 'ignore' && f.ipv6.method !== 'disabled') {
    b6.appendChild(nntField('DNS servers (IPv6)', '', nntMulti(f.ipv6.dns, '2001:db8::53', function (v) { return NT_V6.test(v); }, 4)));
    if (f.ipv6.addr_gen) {
      var ag = selectBox([['stable-privacy', txT('Stable, private (stable-privacy)')], ['eui64', txT('From the MAC address (EUI-64)')],
                          ['default-or-eui64', txT('NetworkManager\'s default, else EUI-64 (default-or-eui64)')], ['default', txT('NetworkManager\'s default (default)')]], f.ipv6.addr_gen);
      ag.className = 'nt-in';
      ag.onchange = function () { f.ipv6.addr_gen = ag.value; nntBar(); };
      b6.appendChild(nntField('How the address is made', 'stable-privacy: the same on this network, not telling the MAC', ag));
    }
  }
  c6.appendChild(b6);
  grid.appendChild(c6);
  wrap.appendChild(grid);
  /* the bond */
  if (f.bond) {
    var cb2 = nxCard('The bond', 'net');
    var bb = el('div', 'nt-bond');
    var ports = (c.ports || []);
    var rt = c.runtime || {};
    var pl = el('div', 'nt-ports');
    ports.forEach(function (p) {
      var on = rt.active_slave === p.iface;
      var x = el('div', 'nt-port' + (on ? ' on' : '') + (f.bond.primary === p.iface ? ' pref' : ''));
      var hd = el('div', 'nx-nic-h');
      hd.appendChild(nntIcon('ethernet', 16));
      hd.appendChild(noI18n(el('b', 'mono', p.iface || p.name)));
      if (f.bond.primary === p.iface) hd.appendChild(el('span', 'tag violet', 'preferred'));
      x.appendChild(hd);
      x.appendChild(noI18n(el('span', 'muted small', p.name)));
      var stt = (c.stats || {})[p.iface] || {};
      x.appendChild(nntPortLive(p.iface, stt));
      x.appendChild(el('span', 'nx-nic-state ' + (on ? 'ok' : stt.there === false || stt.up === false ? 'crit' : p.active ? 'info' : 'crit'),
        on ? 'Carries the network' : stt.there === false ? 'Not there - unplugged?' : stt.up === false ? 'No link' : p.active ? 'Ready, standing by' : 'Not active'));
      var acts = el('div', 'btnrow');
      var mk = cmdButton(f.bond.primary === p.iface ? 'Preferred' : 'Make it preferred', 'star', 'small');
      mk.disabled = f.bond.primary === p.iface;
      mk.onclick = function () { f.bond.primary = p.iface; redraw(); };
      acts.appendChild(mk);
      if (!p.active) {
        var up = cmdButton('Activate it again', 'refresh', 'small');
        explain(up, 'nmcli con up ' + p.name + ' - the card joins the bond again (after a USB card was plugged back, say).');
        up.onclick = function () { busy(up, true); api('net', {action: 'port-up', uuid: p.uuid}).then(function (r) { toast(r.message, 'good'); loadNet(true); }).catch(function (e) { busy(up, false); oops(e); }); };
        acts.appendChild(up);
      }
      x.appendChild(acts);
      pl.appendChild(x);
    });
    bb.appendChild(pl);
    var fm = el('div', 'nt-form nt-form-2');
    var ps = selectBox([['', txT('None - it stays on the card it went over to')]].concat(ports.map(function (p) { return [p.iface, p.iface]; })), f.bond.primary);
    ps.className = 'nt-in';
    ps.onchange = function () { f.bond.primary = ps.value; redraw(); };
    fm.appendChild(nntField('Preferred card', 'Carries the network whenever it is ready', ps));
    var rs = selectBox([['always', txT('As soon as it is ready (always)')], ['better', txT('Only when it is faster (better)')], ['failure', txT('Only when the other one fails (failure)')]], f.bond.reselect);
    rs.className = 'nt-in';
    rs.onchange = function () { f.bond.reselect = rs.value; nntBar(); };
    fm.appendChild(nntField('Back to the preferred card', '', rs));
    var mi = nntInput(String(f.bond.miimon), '100', function (v) { f.bond.miimon = +v || 0; }, function (v) { return /^\d+$/.test(v) && +v >= 10 && +v <= 10000; });
    fm.appendChild(nntField('Link looked at every (ms)', 'miimon - 100 is usual', mi));
    var up2 = nntInput(String(f.bond.updelay), '35000', function (v) { f.bond.updelay = +v || 0; }, function (v) { return /^\d+$/.test(v) && (+v % (f.bond.miimon || 1)) === 0; });
    var upw = el('div', 'nt-updelay');
    upw.appendChild(up2);
    var pre = el('div', 'nt-presets');
    [[0, '0 s', 'The ports of the switch as edge / PortFast'], [2000, '2 s', 'Edge / PortFast, a moment to settle'], [10000, '10 s', 'RSTP without edge ports'], [35000, '35 s', 'Classic STP without PortFast - the port forwards only after ~30 s']].forEach(function (o) {
      var b = el('button', 'nt-chip' + (f.bond.updelay === o[0] ? ' on' : ''), o[1]);
      b.type = 'button';
      explain(b, o[2]);
      b.onclick = function () { f.bond.updelay = o[0]; redraw(); };
      pre.appendChild(b);
    });
    upw.appendChild(pre);
    fm.appendChild(nntField('A card back is used after (ms)', 'updelay - a multiple of the look at the link', upw));
    fm.appendChild(nntField('A card lost is left after (ms)', 'downdelay - 0: at once', nntInput(String(f.bond.downdelay), '0', function (v) { f.bond.downdelay = +v || 0; }, function (v) { return /^\d+$/.test(v) && (+v % (f.bond.miimon || 1)) === 0; })));
    bb.appendChild(fm);
    cb2.appendChild(bb);
    cb2.appendChild(el('p', 'muted small', 'The mode (active-backup) and the MAC address of the bond are left as they are.'));
    wrap.appendChild(cb2);
  }
  /* MTU and the net under the change */
  var g2 = el('div', 'nx-grid2');
  if (f.mtu != null) {
    var cm = nxCard('MTU', 'chart');
    var custom = ['auto', '1500', '9000'].indexOf(f.mtu) < 0;
    cm.appendChild(nntSeg([['auto', 'Automatic'], ['1500', '1500'], ['9000', '9000 (jumbo)', 'Only where every switch and card on the way takes jumbo frames'], ['custom', 'Other']], custom ? 'custom' : f.mtu, function (v) { f.mtu = v === 'custom' ? '1400' : v; redraw(); }));
    if (custom) cm.appendChild(nntField('MTU', '576 to 9216', nntInput(f.mtu, '1500', function (v) { f.mtu = v.trim(); }, function (v) { return /^\d+$/.test(v) && +v >= 576 && +v <= 9216; })));
    g2.appendChild(cm);
  }
  var cs = nxCard('The net under a change', 'shield');
  var steps = el('ol', 'ix-plan');
  ['A copy of NetworkManager\'s connections is put aside.', 'The change runs in a unit of its own - finished or put back, whatever happens to this page.',
   'The gateway must answer within 15 s - otherwise everything goes back at once.', 'What may cut this page off (an address, the gateway, DHCP, the MTU, the preferred card) must be confirmed - on the new address when it is a new one.'].forEach(function (s) { steps.appendChild(el('li', '', s)); });
  cs.appendChild(steps);
  var tsel = selectBox([['60', '60 s'], ['120', '2 min'], ['180', '3 min'], ['300', '5 min'], ['600', '10 min']], String(NET.confirm_s));
  tsel.className = 'nt-in';
  tsel.onchange = function () { NET.confirm_s = +tsel.value; try { localStorage.setItem('plexmon-net-confirm', tsel.value); } catch (e) { } };
  cs.appendChild(nntField('Time to confirm', 'Then it goes back by itself', tsel));
  g2.appendChild(cs);
  wrap.appendChild(g2);
  setTimeout(nntBar, 0);
  return wrap;
}
/* The bar of the pane, as on every other page of Settings (2.14.1): the buttons at the left,
   what is said after them; below the end of the pane until something is changed - then stuck
   to the bottom (the classes of the save bar itself). */
function nntBarEl() {
  var bar = el('div', 'save-bar nt-bar');
  bar.id = 'nt-bar';
  var go = cmdButton('Look at the change…', 'check', 'primary');
  go.onclick = nntPreview;
  explain(go, 'Every change shown first, old → new, with what it touches - nothing is done before you say so.');
  bar.appendChild(go);
  var reset = cmdButton('Leave it as it is', 'undo', '');
  reset.onclick = function () { NET.f = JSON.parse(NET.orig); drawNet(); };
  explain(reset, 'Throw away what was changed here and show the network as it is set now.');
  bar.appendChild(reset);
  bar.appendChild(el('span', 'muted small nt-bar-t', ''));
  return bar;
}
function nntBar() {
  var bar = $('nt-bar');
  if (!bar) return;
  var dirty = nntDirty(), bad = !!document.querySelector('#net-host input.bad');
  var running = NET.d && NET.d.pending && NET.d.pending.running;
  bar.classList.toggle('dirty', dirty);
  var t = bar.querySelector('.nt-bar-t');
  t.textContent = txT(running && dirty ? 'A change is under way' : bad ? 'Something written is not right (red)' : dirty ? 'Changed, not used yet' : '');
  var b = bar.querySelectorAll('button');
  b[0].disabled = !dirty || bad || running;
  b[1].disabled = !dirty;
}
function nntClean() {
  var f = JSON.parse(JSON.stringify(NET.f));
  var cl = function (l) { return (l || []).map(function (x) { return String(x).trim(); }).filter(Boolean); };
  f.ipv4.addresses = cl(f.ipv4.addresses); f.ipv4.dns = cl(f.ipv4.dns); f.ipv4.search = cl(f.ipv4.search);
  f.ipv6.addresses = cl(f.ipv6.addresses); f.ipv6.dns = cl(f.ipv6.dns);
  if (!f.ipv6.addr_gen) delete f.ipv6.addr_gen;
  f.confirm_s = NET.confirm_s;
  return f;
}
function nntPreview() {
  var ch = nntClean();
  var go = document.querySelector('#nt-bar button.primary');
  if (go) busy(go, true);
  api('net', {action: 'preview', change: ch, host: location.hostname}).then(function (pv) {
    if (go) busy(go, false);
    modal(txT('Use this change of the network?'), function (body) {
      var risk = el('div', 'nt-risk ' + (pv.risky ? 'warn' : 'ok'));
      risk.appendChild(nntIcon(pv.risky ? 'shield' : 'check', 20));
      var rt = el('div', '');
      rt.appendChild(el('b', '', pv.risky ? 'It may cut this page off - so it must be confirmed' : 'It does not touch how this page reaches the server'));
      rt.appendChild(el('span', 'muted small', pv.risky ? 'After the change you have ' + (NET.confirm_s >= 120 ? NET.confirm_s / 60 + ' min' : NET.confirm_s + ' s') + ' to say it works. Not confirmed, it goes back by itself.' : 'Kept as soon as the gateway answers; the copy of the connections is kept all the same.'));
      risk.appendChild(rt);
      body.appendChild(risk);
      var tb = el('div', 'nt-said big');
      (pv.said || []).forEach(function (x) {
        var r = el('div', 'nt-said-r');
        r.appendChild(el('span', 'muted', x.what));
        r.appendChild(noI18n(el('code', 'old', x.old || '–')));
        r.appendChild(nntIcon('next', 14));
        r.appendChild(noI18n(el('code', 'new', x.new || '–')));
        tb.appendChild(r);
      });
      body.appendChild(tb);
      (pv.warnings || []).forEach(function (w) {
        var b = el('div', 'nt-warn');
        b.appendChild(nntIcon('info', 18));
        var t = el('div', '');
        t.appendChild(el('b', '', w.title));
        t.appendChild(el('span', 'muted small', w.words));
        var ul = el('div', 'nt-hits');
        (w.hits || []).forEach(function (h) { ul.appendChild(noI18n(el('code', '', (h.line ? h.file + ':' + h.line + '  ' : '') + h.text))); });
        t.appendChild(ul);
        b.appendChild(t);
        body.appendChild(b);
      });
      if (pv.new_url) {
        var nu = el('div', 'nt-warn info');
        nu.appendChild(nntIcon('globe', 18));
        var t2 = el('div', '');
        t2.appendChild(el('b', '', 'The page moves to the new address'));
        t2.appendChild(noI18n(el('span', 'mono', pv.new_url)));
        t2.appendChild(el('span', 'muted small', 'This page will not reach the server on the old one. A link to open the new address is shown here - say yes there.'));
        nu.appendChild(t2);
        body.appendChild(nu);
      }
    }, [{words: 'No, leave it', close: true},
        {words: 'Use it', cls: 'primary', icon: 'check', close: true, go: function () { nntApply(ch); }}], 'medium');
  }).catch(function (e) { if (go) busy(go, false); oops(e); });
}
function nntApply(ch) {
  api('net', {action: 'apply', change: ch, host: location.hostname}).then(function (r) {
    NET.token = {id: r.id, token: r.token};
    try { sessionStorage.setItem('plexmon-net-token', JSON.stringify(NET.token)); } catch (e) { }
    NET.d.pending = {id: r.id, at: Date.now() / 1000, said: r.said, risky: r.risky, confirm_s: r.confirm_s, new_url: r.new_url, state: 'starting', running: true};
    nntPendDraw();
    nntBar();
    var pn = document.querySelector('#tab-settings');
    if (pn && $('nt-pend')) pn.scrollTop = Math.max(0, $('nt-pend').offsetTop - 80);
    nntWatch();
  }).catch(oops);
}

/* ---- what was done, the copies, every connection --------------------------------------- */
function nntBottom(d) {
  var w = el('div', 'nt-bottom');
  var g = el('div', 'nx-grid2');
  var h = nxCard('Changes made here', 'history');
  var hs = d.history || [];
  if (!hs.length) h.appendChild(el('p', 'muted small', 'None yet.'));
  var tl = el('div', 'ix-timeline');
  hs.forEach(function (x) {
    var r = el('div', 'ix-tl ' + (x.state === 'kept' ? 'ok' : 'warn'));
    r.appendChild(noI18n(el('span', 'ix-tl-at', stamp(x.at))));
    var b = el('div', 'nx-row-b');
    var tt = el('div', 'nx-row-t');
    tt.appendChild(noI18n(el('b', '', x.name)));
    tt.appendChild(el('span', 'tag ' + (x.state === 'kept' ? 'ok' : 'warn'), {kept: 'kept', failed: 'not made', 'rolled-back-gateway': 'put back - gateway', 'rolled-back-timeout': 'put back - not confirmed', 'rolled-back-asked': 'put back', 'rolled-back-boot': 'put back at start'}[x.state] || x.state));
    if (x.by) tt.appendChild(noI18n(el('span', 'muted small', x.by)));
    b.appendChild(tt);
    b.appendChild(el('span', 'nx-row-s', (x.said || []).map(function (s) { return s.what; }).join(' · ')));
    r.appendChild(b);
    tl.appendChild(r);
  });
  h.appendChild(tl);
  g.appendChild(h);
  var bk = nxCard('Copies of the connections', 'archive');
  bk.appendChild(el('p', 'muted small', 'Taken before every change: /etc/NetworkManager/system-connections, the firewall, resolv.conf - the last fifteen. To put one back: tar xzf … -C / on the server, nmcli con reload.'));
  var bl = el('div', 'ix-packs');
  (d.backups || []).forEach(function (x) {
    var row = el('div', 'ix-pack');
    row.appendChild(nntIcon('archive', 13));
    var a = noI18n(el('a', 'mono small', x.name));
    a.href = '?api=net-backup&name=' + encodeURIComponent(x.name);
    row.appendChild(a);
    row.appendChild(noI18n(el('span', 'muted small', bytes(x.bytes))));
    bl.appendChild(row);
  });
  if (!(d.backups || []).length) bl.appendChild(el('span', 'muted small', 'None yet.'));
  bk.appendChild(bl);
  g.appendChild(bk);
  w.appendChild(g);
  var all = nxCard('Every connection of NetworkManager', 'list');
  var t = el('table', 'rows nx-table');
  var hr = el('tr');
  ['Name', 'Type', 'Device', 'Active', 'Starts by itself'].forEach(function (x) { hr.appendChild(el('th', '', x)); });
  var th = el('thead'); th.appendChild(hr); t.appendChild(th);
  var tb = el('tbody');
  (d.conns || []).forEach(function (c) {
    var r = el('tr');
    r.appendChild(noI18n(el('td', 'mono', c.name)));
    r.appendChild(noI18n(el('td', 'muted', c.type)));
    r.appendChild(noI18n(el('td', 'mono', c.device || '–')));
    r.appendChild(el('td', c.active ? 'ok' : 'muted', c.active ? 'yes' : 'no'));
    r.appendChild(el('td', 'muted', c.autoconnect ? 'yes' : 'no'));
    tb.appendChild(r);
  });
  t.appendChild(tb);
  var sc = el('div', 'nx-scroll'); sc.appendChild(t); all.appendChild(sc);
  w.appendChild(all);
  return w;
}
