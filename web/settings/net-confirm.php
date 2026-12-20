<?php
/**
 * settings/net-confirm.php — Settings → Network (2.14.0): a change of the address confirmed
 * on the NEW address. Nobody is signed in here yet (a new address is a new cookie); the link's
 * own secret is the key, and all it can do is keep a change that this very page reached.
 * Not confirmed in time, plexmon puts the network back as it was by itself.
 */
declare(strict_types=1);
header('Cache-Control: no-store');
header("Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:");
$lang = trim((string) @file_get_contents('/run/plexmon/ui-lang')) ?: 'cs';
$cs = $lang === 'cs';
$t = function (string $en, string $csw) use ($cs): string { return htmlspecialchars($cs ? $csw : $en, ENT_QUOTES); };
?><!doctype html>
<html lang="<?= $cs ? 'cs' : 'en' ?>"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title><?= $t('Keep the new network setting?', 'Ponechat nové nastavení sítě?') ?></title>
<style>
:root{--bg:#0d1117;--panel:#161b22;--panel2:#1c222b;--line:#262c37;--tx:#e6e9ef;--dim:#8b94a3;--ok:#3fb950;--warn:#d29922;--crit:#f85149;--info:#58a6ff}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:radial-gradient(80% 60% at 50% 0%,rgba(88,166,255,.12),transparent 60%),var(--bg);
color:var(--tx);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;padding:20px}
.card{width:100%;max-width:560px;background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:28px;display:flex;flex-direction:column;gap:16px;box-shadow:0 20px 60px rgba(0,0,0,.45)}
h1{margin:0;font-size:22px}.dim{color:var(--dim);font-size:13.5px;margin:0}
.ring{width:110px;height:110px;position:relative;align-self:center}.ring svg{width:110px;height:110px;transform:rotate(-90deg)}
.ring circle{fill:none;stroke-width:8}.ring .bg{stroke:var(--panel2)}.ring .fg{stroke:var(--info);stroke-linecap:round;transition:stroke-dasharray 1s linear}
.ring b{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:26px;font-variant-numeric:tabular-nums}
ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
li{background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:8px 12px;font-size:13px}
li span{color:var(--dim)}li code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px}
button{appearance:none;border:0;border-radius:12px;padding:14px 18px;font:inherit;font-weight:700;font-size:16px;cursor:pointer;background:linear-gradient(135deg,#2ea043,#3fb950);color:#fff}
button:disabled{opacity:.5;cursor:default}.msg{padding:12px 14px;border-radius:12px;font-size:14px}
.msg.ok{background:rgba(63,185,80,.12);color:var(--ok);border:1px solid rgba(63,185,80,.4)}.msg.bad{background:rgba(248,81,73,.12);color:var(--crit);border:1px solid rgba(248,81,73,.4)}
a{color:var(--info)}
</style></head><body>
<div class="card" id="card">
  <h1><?= $t('Does the network work on this address?', 'Funguje síť na této adrese?') ?></h1>
  <p class="dim"><?= $t('This page reached the server on its new address - so the change works from here. Keep it? Otherwise it goes back by itself when the time runs out.', 'Tato stránka se k serveru dostala na jeho nové adrese - změna tedy odsud funguje. Ponechat ji? Jinak se po vypršení času sama vrátí.') ?></p>
  <div class="ring" id="ring"><svg viewBox="0 0 120 120"><circle class="bg" cx="60" cy="60" r="52"/><circle class="fg" id="fg" cx="60" cy="60" r="52" style="stroke-dasharray:327 327"/></svg><b id="left">…</b></div>
  <ul id="said"></ul>
  <button id="go" disabled><?= $t('Yes, it works - keep it', 'Ano, funguje - ponechat') ?></button>
  <div id="msg"></div>
</div>
<script>
(function () {
  var cs = <?= $cs ? 'true' : 'false' ?>;
  var q = new URLSearchParams(location.search), id = q.get('id') || '', token = q.get('token') || '';
  var $ = function (i) { return document.getElementById(i); };
  var msg = function (w, k) { $('msg').className = 'msg ' + k; $('msg').textContent = w; };
  var end = 0, timer = null;
  fetch('./?api=net-confirm&id=' + encodeURIComponent(id) + '&token=' + encodeURIComponent(token), {credentials: 'same-origin'})
    .then(function (r) { return r.json(); }).then(function (d) {
      if (!d || d.ok === false || !d.id) { msg(cs ? 'Žádná změna tu nečeká na potvrzení (už je potvrzená, nebo vrácená).' : 'No change is waiting here (confirmed already, or put back).', 'bad'); return; }
      (d.said || []).forEach(function (x) {
        var li = document.createElement('li');
        var s = document.createElement('span'); s.textContent = x.what + ': ';
        var c = document.createElement('code'); c.textContent = (x.old || '–') + '  →  ' + (x.new || '–');
        li.appendChild(s); li.appendChild(c); $('said').appendChild(li);
      });
      end = (d.at + d.confirm_s + 4) * 1000;
      var tick = function () {
        var left = Math.max(0, Math.round((end - Date.now()) / 1000));
        $('left').textContent = left + ' s';
        $('fg').style.strokeDasharray = Math.round(327 * left / Math.max(1, d.confirm_s)) + ' 327';
        if (!left) { clearInterval(timer); $('go').disabled = true; msg(cs ? 'Čas vypršel - síť se vrací do původního stavu.' : 'The time ran out - the network goes back as it was.', 'bad'); }
      };
      tick(); timer = setInterval(tick, 1000);
      $('go').disabled = d.state !== 'waiting';
      if (d.state !== 'waiting') msg(cs ? 'Změna se ještě ověřuje (' + d.state + ') - chvíli počkejte a obnovte stránku.' : 'The change is still being checked (' + d.state + ') - wait a moment and reload.', 'bad');
    }).catch(function () { msg(cs ? 'Server neodpovídá.' : 'The server does not answer.', 'bad'); });
  $('go').onclick = function () {
    $('go').disabled = true;
    fetch('./?api=net-confirm', {method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: id, token: token})})
      .then(function (r) { return r.json(); }).then(function (d) {
        if (d && d.ok !== false) {
          clearInterval(timer); $('left').textContent = '✓'; $('fg').style.stroke = '#3fb950'; $('fg').style.strokeDasharray = '327 327';
          msg(cs ? 'Potvrzeno - nové nastavení zůstává.' : 'Confirmed - the new setting stays.', 'ok');
          var a = document.createElement('a'); a.href = './#settings/net'; a.textContent = cs ? 'Do nastavení (přihlásit se na nové adrese)' : 'To Settings (sign in on the new address)';
          $('msg').appendChild(document.createElement('br')); $('msg').appendChild(a);
        } else { msg((d && d.error) || 'failed', 'bad'); $('go').disabled = false; }
      }).catch(function () { msg(cs ? 'Server neodpovídá.' : 'The server does not answer.', 'bad'); $('go').disabled = false; });
  };
}());
</script>
</body></html>
