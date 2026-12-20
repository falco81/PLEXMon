<?php
/**
 * settings/index.php — plexmon's Settings.
 *
 * otp's administration pages, for a Plex server: the same header, the same
 * tabs, the same settings down a rail at the left edge, the same popups. It
 * collects nothing itself and decides nothing: every word comes from the
 * plexmon daemon over its API on localhost, and the daemon decides whether
 * whoever is signed in may have it. The dashboard (../) stays open to the
 * LAN without signing in; this does not.
 */
declare(strict_types=1);

define('PM_COOKIE', 'plexmon_session');
define('PM_COOKIE_PATH', rtrim(dirname((string) ($_SERVER['SCRIPT_NAME'] ?? '/smart/settings/index.php')), '/') . '/');
require_once dirname(__DIR__) . '/plexmon-page.php';
require_once dirname(__DIR__) . '/plexmon-admin-api.php';

/* Where the pages are: /smart/ as the Plex vhost serves them. */
$base = rtrim(dirname(PM_COOKIE_PATH), '/') . '/';

if (isset($_GET['api'])) {
    $what = (string) $_GET['api'];
    $post = $_SERVER['REQUEST_METHOD'] === 'POST';
    /* acme push (2.6.0): an acme - the certificate manager - asks these four
       of the daemon, signed with its key; no session and no CSRF check, as
       nothing a browser can be made to send carries a valid signature. The
       page decides nothing and keeps nothing: the raw body, byte for byte,
       and the five X-Acme-Push-* headers go to the daemon as they came. */
    if (preg_match('/^acme-push-(hello|pair|inventory|install)$/', $what, $pm_push)) {
        $op = $pm_push[1];
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        if (($op === 'hello') === $post) {
            http_response_code(405);
            echo json_encode(['ok' => false, 'code' => 'bad_request',
                              'error' => $op === 'hello' ? 'hello is a GET' : $op . ' is a POST']);
            exit;
        }
        $raw = '';
        if ($post) {
            $len = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
            if ($len > 1048576) {
                http_response_code(413);
                echo json_encode(['ok' => false, 'code' => 'too_big', 'error' => 'the request is over 1 MiB']);
                exit;
            }
            $raw = (string) file_get_contents('php://input', false, null, 0, 1048577);
            if (strlen($raw) > 1048576) {
                http_response_code(413);
                echo json_encode(['ok' => false, 'code' => 'too_big', 'error' => 'the request is over 1 MiB']);
                exit;
            }
        }
        $hdr = [];
        foreach (['Version', 'Key', 'Time', 'Nonce', 'Signature'] as $h) {
            $v = (string) ($_SERVER['HTTP_X_ACME_PUSH_' . strtoupper($h)] ?? '');
            $hdr[$h] = substr($v, 0, 300);
        }
        if (pm_token() === null) {
            http_response_code(503);
            echo json_encode(['ok' => false, 'code' => 'down', 'error' => 'the daemon is not answering']);
            exit;
        }
        [$status, $body] = $post
            ? pm_call('/api/acme-push/' . $op, 'POST', ['body' => base64_encode($raw), 'headers' => $hdr], 60.0)
            : pm_call('/api/acme-push/hello', 'GET', null, 20.0);
        if ($status === 0 || !is_array(json_decode((string) $body, true))) {
            http_response_code(503);
            echo json_encode(['ok' => false, 'code' => 'down', 'error' => 'the daemon is not answering']);
            exit;
        }
        http_response_code($status);
        echo $body;
        exit;
    }
    if ($what === 'lang' && !$post) {
        pm_serve_lang();
    }
    /* How far an upgrade is (2.9.9), with no API at all: read from the file beside the pages -
       while plexmon's API is restarting the pages still know what goes on, and when it answers
       again. Who asked and the reason only for a page with a session. */
    if ($what === 'upgrade-state' && !$post) {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo json_encode(['ok' => true, 'upgrading' => pm_upgrading(pm_session() !== ''),
                          'pages' => PM_VERSION, 'api' => pm_token() !== null && is_array(pm_get('/api/health', 3.0))]);
        exit;
    }
    /* The status with the upgrade in it (2.9.9): the band is there at once, before anything
       restarts. */
    if ($what === 'status' && !$post) {
        $u = pm_upgrading(pm_session() !== '');
        if ($u !== null && pm_token() !== null) {
            $q = $_GET;
            unset($q['api']);
            [$status, $body] = pm_call('/api/status' . ($q ? '?' . http_build_query($q) : ''), 'GET', null, 60.0);
            $data = $status === 200 ? json_decode((string) $body, true) : null;
            if (is_array($data)) {
                header('Content-Type: application/json; charset=utf-8');
                header('Cache-Control: no-store');
                $data['upgrading'] = $u;
                echo json_encode($data);
                exit;
            }
        }
    }
    if ($what === 'software' && !$post) {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        [$status, $body] = pm_call('/api/software', 'GET', null, 20.0);
        $data = json_decode((string) $body, true);
        if ($status !== 200 || !is_array($data)) {
            http_response_code($status ?: 503);
            echo $body ?: json_encode(['ok' => false, 'error' => 'the daemon is not answering']);
            exit;
        }
        $ext = [];
        foreach (get_loaded_extensions() as $e) {
            $v = phpversion($e);
            $ext[$e] = ($v === false || $v === PHP_VERSION) ? '' : (string) $v;
        }
        ksort($ext, SORT_NATURAL | SORT_FLAG_CASE);
        $data['pages'] = [
            'php' => PHP_VERSION, 'sapi' => PHP_SAPI, 'extensions' => $ext,
            'opcache' => function_exists('opcache_get_status') && is_array(@opcache_get_status(false))
                && !empty(@opcache_get_status(false)['opcache_enabled']),
            'server' => (string) ($_SERVER['SERVER_SOFTWARE'] ?? ''),
            'os' => PHP_OS_FAMILY,
        ];
        echo json_encode($data);
        exit;
    }
    if ($what === 'plex-img' && !$post) {
        /* A poster, a backdrop, a face: made small by Plex's own transcoder and
           kept by the daemon; Plex's token never leaves it. Cached by the
           browser for a week - an image of an item does not change under the
           same address (Plex puts the time it changed into it). */
        $u = (string) ($_GET['u'] ?? '');
        $w = (int) ($_GET['w'] ?? 300);
        $hh = (int) ($_GET['h'] ?? 450);
        if ($u === '' || strlen($u) > 1000) {
            http_response_code(400);
            exit;
        }
        [$status, $body] = pm_call('/api/plex/img?' . http_build_query(['u' => $u, 'w' => $w, 'h' => $hh]),
                                   'GET', null, 60.0);
        if ($status !== 200 || $body === '') {
            http_response_code($status ?: 503);
            header('Cache-Control: no-store');
            exit;
        }
        $type = 'image/jpeg';
        if (strncmp($body, "\x89PNG", 4) === 0) {
            $type = 'image/png';
        } elseif (strncmp($body, 'RIFF', 4) === 0 && substr($body, 8, 4) === 'WEBP') {
            $type = 'image/webp';
        }
        header('Content-Type: ' . $type);
        header('Content-Length: ' . strlen($body));
        header('Cache-Control: private, max-age=604800, immutable');
        header('X-Content-Type-Options: nosniff');
        echo $body;
        exit;
    }
    if ($post) {
        pm_guard_post();
    }
    if ($what === 'login' && $post) {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        $sent = sent_body();
        [$status, $body] = pm_call('/api/auth/login', 'POST', [
            'name'     => (string) ($sent['name'] ?? ''),
            'password' => (string) ($sent['password'] ?? ''),
        ], 30.0);
        if ($status === 0) {
            http_response_code(503);
            echo json_encode(['ok' => false, 'error' =>
                'the daemon is not answering — is plexmon.service running?']);
            exit;
        }
        $data = json_decode($body, true);
        if ($status === 200 && is_array($data) && !empty($data['token'])) {
            pm_set_session((string) $data['token']);
            unset($data['token']);
            echo json_encode($data);
            exit;
        }
        http_response_code($status === 200 ? 400 : $status);
        echo json_encode(is_array($data) ? $data : ['ok' => false, 'error' => 'sign-in failed']);
        exit;
    }
    if ($what === 'passkey-login' && $post) {
        /* A passkey's answer (2.6.9): as a password's - the daemon checks it,
           and its session goes into the cookie the same way. */
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        $sent = sent_body();
        $pick = [];
        foreach (['id', 'clientDataJSON', 'authenticatorData', 'signature', 'userHandle'] as $k) {
            $pick[$k] = substr((string) ($sent[$k] ?? ''), 0, 20000);
        }
        [$status, $body] = pm_call('/api/auth/passkey/login', 'POST', $pick, 30.0);
        if ($status === 0) {
            http_response_code(503);
            echo json_encode(['ok' => false, 'error' =>
                'the daemon is not answering — is plexmon.service running?']);
            exit;
        }
        $data = json_decode($body, true);
        if ($status === 200 && is_array($data) && !empty($data['token'])) {
            pm_set_session((string) $data['token']);
            unset($data['token']);
            echo json_encode($data);
            exit;
        }
        http_response_code($status === 200 ? 400 : $status);
        echo json_encode(is_array($data) ? $data : ['ok' => false, 'error' => 'sign-in failed']);
        exit;
    }
    if ($what === 'mfa' && $post) {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        [$status, $body] = pm_call('/api/auth/mfa', 'POST', sent_json(), 90.0);
        if ($status === 0) {
            http_response_code(503);
            echo json_encode(['ok' => false, 'error' =>
                'the daemon is not answering — is plexmon.service running?']);
            exit;
        }
        $data = json_decode($body, true);
        if (is_array($data) && !empty($data['token'])) {
            if ($status === 200) {
                pm_set_session((string) $data['token']);
            }
            unset($data['token']);
            $body = json_encode($data);
        }
        http_response_code($status);
        echo $body;
        exit;
    }
    if ($what === 'upgrade-package' && $post) {
        /* A new version of plexmon: the .tar.gz itself is the body. A full
           administrator only, asked before a byte is read; the daemon checks
           its signature, and root checks it again before putting it in. */
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        $who = pm_whoami();
        if (!is_array($who) || ($who['role'] ?? '') !== 'fulladmin') {
            http_response_code(401);
            echo json_encode(['ok' => false, 'error' => is_array($who)
                ? 'only a full administrator may send a new version'
                : 'not signed in']);
            exit;
        }
        [$tmp, $why] = pm_take_body(64 * 1024 * 1024);
        if ($tmp === null) {
            http_response_code(400);
            echo json_encode(['ok' => false, 'error' => $why]);
            exit;
        }
        try {
            [$status, $body] = pm_send_file('/api/upgrade/package', $tmp);
        } finally {
            @unlink($tmp);
        }
        if ($status === 0) {
            http_response_code(503);
            echo json_encode(['ok' => false, 'error' =>
                'the daemon is not answering — is plexmon.service running?']);
            exit;
        }
        http_response_code($status);
        echo $body;
        exit;
    }
    if ($what === 'rbackup-upload' && $post) {
        /* A backup to be put back: the file itself as the body, a full
           administrator only, asked before a byte is read. */
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        $who = pm_whoami();
        if (!is_array($who) || ($who['role'] ?? '') !== 'fulladmin') {
            http_response_code(401);
            echo json_encode(['ok' => false, 'error' => 'only a full administrator may put a backup back']);
            exit;
        }
        [$tmp, $why] = pm_take_body(8 * 1024 * 1024 * 1024);
        if ($tmp === null) {
            http_response_code(400);
            echo json_encode(['ok' => false, 'error' => $why]);
            exit;
        }
        try {
            [$status, $body] = pm_send_file('/api/rbackup/upload', $tmp);
        } finally {
            @unlink($tmp);
        }
        http_response_code($status ?: 503);
        echo $body ?: json_encode(['ok' => false, 'error' => 'the daemon is not answering']);
        exit;
    }
    if ($what === 'net-confirm') {
        /* Settings → Network (2.14.0): the page on a NEW address has nobody signed in yet. The
           change's own secret (in the link) is the key; all it can do is keep a change that is
           reached on that very address. */
        if ($post) {
            $b = json_decode((string) file_get_contents('php://input'), true);
            pm_relay('/api/net/confirm', 'POST', ['id' => (string) ($b['id'] ?? ''), 'token' => (string) ($b['token'] ?? '')], 20.0);
        } else {
            pm_relay('/api/net/confirm?' . http_build_query(['id' => (string) ($_GET['id'] ?? ''),
                                                              'token' => (string) ($_GET['token'] ?? '')]), 'GET', null, 20.0);
        }
        exit;
    }
    if (($what === 'db-file' || $what === 'rbackup-download' || $what === 'integrity-package' || $what === 'net-backup') && !$post) {
        /* A copy or a backup, as a download - passed through a lump at a time. */
        $q = $_GET;
        unset($q['api']);
        $path = ($what === 'db-file' ? '/api/db/file' : ($what === 'integrity-package'
            ? '/api/integrity/package' : ($what === 'net-backup' ? '/api/net/backup' : '/api/rbackup/download')))
            . ($q ? '?' . http_build_query($q) : '');
        [$status, $body] = pm_pipe($path, '', 3600.0);
        if ($status !== 200) {
            http_response_code($status ?: 503);
            header('Content-Type: text/plain; charset=utf-8');
            $d = json_decode((string) $body, true);
            echo is_array($d) && !empty($d['error']) ? $d['error'] : 'it could not be fetched';
        }
        exit;
    }
    if ($what === 'logout' && $post) {
        pm_call('/api/auth/logout', 'POST', [], 10.0);
        pm_clear_session();
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode(['ok' => true]);
        exit;
    }
    /* Reads apart from writes, so a GET can never reach a road that changes
       something, whatever is typed in the address bar. */
    $reads = [
        'status' => '/api/status', 'settings' => '/api/settings', 'users' => '/api/users',
        'sessions' => '/api/sessions', 'events' => '/api/events', 'log' => '/api/log',
        'whoami' => '/api/auth/whoami', 'my-settings' => '/api/auth/settings',
        'upgrade' => '/api/upgrade', 'web' => '/api/web', 'lockouts' => '/api/lockouts',
        'console-login' => '/api/console-login', 'mfa' => '/api/auth/mfa', 'acme' => '/api/acme',
        'plex' => '/api/plex', 'plex-items' => '/api/plex/items', 'plex-item' => '/api/plex/item',
        'plex-children' => '/api/plex/children', 'plex-job' => '/api/plex/job',
        'plex-labels' => '/api/plex/labels', 'plex-titles' => '/api/plex/titles',
        'plex-matches' => '/api/plex/matches', 'plex-watchlist' => '/api/plex/watchlist',
        'plex-person' => '/api/plex/person', 'plex-discover' => '/api/plex/discover',
        'power' => '/api/power', 'ntp' => '/api/ntp', 'osup' => '/api/osup', 'db' => '/api/db',
        'rbackup' => '/api/rbackup', 'acme-push' => '/api/acme-push',
        'passkey-state' => '/api/auth/passkey/state', 'passkeys' => '/api/auth/passkeys',
        'load' => '/api/load', 'tasks' => '/api/tasks', 'selinux' => '/api/selinux',
        'osroots' => '/api/osroots', 'integrity' => '/api/integrity', 'insights' => '/api/insights',
        'net' => '/api/net',
    ];
    $writes = [
        'settings' => '/api/settings', 'users' => '/api/users', 'sessions' => '/api/sessions',
        'password' => '/api/auth/password', 'prefs' => '/api/auth/prefs',
        'columns' => '/api/auth/columns', 'my-settings' => '/api/auth/settings',
        'upgrade' => '/api/upgrade', 'web' => '/api/web', 'lockouts' => '/api/lockouts',
        'console-login' => '/api/console-login', 'mfa' => '/api/auth/mfa', 'acme' => '/api/acme',
        'plex' => '/api/plex',
        'power' => '/api/power', 'ntp' => '/api/ntp', 'osup' => '/api/osup', 'db' => '/api/db',
        'rbackup' => '/api/rbackup', 'proxy' => '/api/proxy', 'acme-push' => '/api/acme-push',
        'passkey-begin' => '/api/auth/passkey/begin', 'passkey-register' => '/api/auth/passkey/register',
        'passkeys' => '/api/auth/passkeys', 'tasks' => '/api/tasks', 'selinux' => '/api/selinux',
        'osroots' => '/api/osroots', 'integrity' => '/api/integrity', 'insights' => '/api/insights',
        'net' => '/api/net',
    ];
    if ($post) {
        if (!isset($writes[$what])) {
            http_response_code(404);
            header('Content-Type: application/json');
            echo json_encode(['ok' => false, 'error' => 'unknown endpoint']);
            exit;
        }
        pm_relay($writes[$what], 'POST', sent_json(), 120.0);
        exit;
    }
    if (!isset($reads[$what])) {
        http_response_code(404);
        header('Content-Type: application/json');
        echo json_encode(['ok' => false, 'error' => 'unknown endpoint']);
        exit;
    }
    $query = $_GET;
    unset($query['api']);
    pm_relay($reads[$what] . ($query ? '?' . http_build_query($query) : ''), 'GET', null, 60.0);
    exit;
}

/* ---- the page ------------------------------------------------------------ */
$me      = pm_whoami();
$mfa     = (is_array($me) && !empty($me['mfa'])) ? (string) $me['mfa'] : '';
if ($mfa !== '') { $me = null; }
$health  = pm_get('/api/health', 5.0);
$alive   = is_array($health);
$token_there = file_exists(PM_TOKEN);
$token_ok    = pm_token() !== null;
$web_user    = function_exists('posix_getpwuid') && function_exists('posix_geteuid')
    ? (posix_getpwuid(posix_geteuid())['name'] ?? '?') : '?';
if (!$me && !pm_local()) {
    $token_there = false;
    if (!$token_ok || empty($health['database']['ok']) || empty($health['users'])) {
        $alive = false;
    }
    $health = ['lang' => (string) ($health['lang'] ?? 'cs'), 'database' => ['ok' => true],
               'users' => 1];
}
$initial = $me ? (pm_get('/api/status?perf=1', 8.0) ?: null) : null;   /* with the meter's last state (2.7.9) */
if (is_array($initial) && ($pm_up0 = pm_upgrading(true)) !== null) {
    $initial['upgrading'] = $pm_up0;       /* an upgrade under way: its band at once (2.9.9) */
}
$host    = (string) ($_SERVER['HTTP_HOST'] ?? php_uname('n'));
$site    = (string) ($initial['site'] ?? '');
$title   = $site !== '' ? $site . ' · plexmon' : 'plexmon';
$lang    = pm_lang_pick($me, (string) ($health['lang'] ?? 'cs'));
$load    = $lang !== 'en' && pm_lang_pack($lang) !== null;
if ($me && ($_COOKIE['plexmon_lang'] ?? '') !== $lang) {
    setcookie('plexmon_lang', $lang, ['expires' => time() + 365 * 86400, 'path' => '/',
              'secure' => pm_https(), 'httponly' => false, 'samesite' => 'Strict']);
}
?>
<!doctype html>
<html lang="<?= h($lang) ?>" class="app-shell-root<?= $load ? ' i18n-wait' : '' ?>">
<head>
<?php pm_head($title, $lang, $load, $nonce, $base); ?>
</head>
<body class="app-shell fold-words<?= $me ? ' framed' : '' ?>">
<div class="wrap">

<?php if (!$me): ?>
<div class="signin">
  <div class="signbox">
    <div class="card">
    <h1 data-no-i18n><?= h($title) ?></h1>
    <p class="lede">Settings of the Plex server on <span data-no-i18n><?= h($host) ?></span>. Sign in to go on.</p>
    <?php if (!$token_ok && $token_there): ?>
      <div class="offline">
        The daemon is running, but this page may not read what it wrote.<br><br>
        <span class="mono"><?= h(PM_TOKEN) ?></span> exists and is not readable by
        <span class="mono"><?= h($web_user) ?></span>, which is what this page runs as.
        On the server:<br>
        <span class="mono">chgrp <?= h($web_user) ?> /run/plexmon /run/plexmon/api-token</span><br>
        <span class="mono">systemctl restart plexmon</span>
      </div>
    <?php elseif (!$alive && ($pm_up = pm_upgrading()) !== null && $pm_up['state'] === 'running'): ?>
      <!-- An upgrade under way (2.9.9): said as such, and this page loads again by itself once
           plexmon answers. -->
      <div class="upband-signin" id="upband-signin">
        <b>plexmon is being upgraded<?= $pm_up['version'] !== '' ? ' to <span data-no-i18n>' . h($pm_up['version']) . '</span>' : '' ?></b>
        <div class="upb-bar"><span style="width:<?= (int) round(100 * max(0, $pm_up['part'] - 1) / max(1, $pm_up['parts'])) ?>%"></span></div>
        <div class="small muted"><span data-no-i18n><?= h($pm_up['words']) ?></span> · <span>step</span> <span data-no-i18n><?= (int) $pm_up['part'] ?></span> <span>of</span> <span data-no-i18n><?= (int) $pm_up['parts'] ?></span></div>
        <div class="small">plexmon and these pages restart once - this page loads again by itself when they are back.</div>
      </div>
      <script nonce="<?= h($nonce) ?>">
      (function () {
        function ask() {
          fetch('?api=upgrade-state', {credentials: 'same-origin', cache: 'no-store'})
            .then(function (r) { return r.json(); })
            .then(function (d) { if (d && d.api) location.reload(); else setTimeout(ask, 2000); })
            .catch(function () { setTimeout(ask, 2000); });
        }
        setTimeout(ask, 2000);
      })();
      </script>
    <?php elseif (!$alive): ?>
      <div class="offline">The daemon is not answering. Nobody can sign in until
        <span class="mono">plexmon.service</span> is running:<br>
        <span class="mono">systemctl status plexmon</span> ·
        <span class="mono">journalctl -u plexmon -n 50</span></div>
    <?php elseif (empty($health['database']['ok'])): ?>
      <div class="offline">The daemon is running, but its database will not open. On the
        server: <span class="mono">plexmon --status</span> · <span class="mono">journalctl -u plexmon -n 50</span></div>
    <?php elseif (empty($health['users'])): ?>
      <div class="offline">There is no account on this machine yet. Make one on the server:<br>
        <span class="mono">plexmon --add-user yourname --role fulladmin</span></div>
    <?php endif; ?>
    <div id="mfa-box" data-stage="<?= h($mfa) ?>" hidden></div>
    <form id="signin-form" autocomplete="on"<?= $mfa !== '' ? ' hidden' : '' ?>>
      <input type="text" id="in-name" name="username" placeholder="name" autocomplete="username"
             autocapitalize="none" spellcheck="false" required>
      <input type="password" id="in-pass" name="password" placeholder="password"
             autocomplete="current-password" required>
      <button class="btn primary cmd" type="submit" id="in-go"><svg
        viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
        stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
        ><path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4"/><path d="M14 12h7"/><path
        d="M18 9l3 3-3 3"/></svg><span>Sign in</span></button>
      <div class="said" id="in-said"></div>
      <!-- A passkey (2.6.9): shown only when it is switched on, an account has
           one, and the browser can (HTTPS, the pages opened by their name). -->
      <div class="pk-or" id="pk-or" hidden>
        <span class="muted small">or</span>
        <button class="btn cmd" type="button" id="pk-go"><svg viewBox="0 0 24 24" width="17"
          height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
          stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="9" r="4"/><path
          d="M2 21v-1a6 6 0 0 1 9-5.2"/><path d="M15.5 13.5a3 3 0 1 1 3 3v4.5l-1.5 1-1.5-1v-1l1-1-1-1v-1.5"
          /></svg><span>Sign in with a passkey (Face ID, Touch ID)</span></button>
      </div>
    </form>
    <div style="margin-top:14px;display:flex;justify-content:space-between;align-items:center">
      <span class="muted small"><a class="fgo" href="<?= h($base) ?>">← the dashboard</a> · plexmon <?= h(PM_VERSION) ?></span>
      <span class="langpick" id="langpick"></span>
    </div>
    </div>
  </div>
</div>
</div>
<script nonce="<?= h($nonce) ?>" src="<?= h($base) ?>assets/core.js?v=<?= h(PM_VERSION) ?>"></script>
<script nonce="<?= h($nonce) ?>">
(function () {
  var form = $('signin-form'), said = $('in-said'), go = $('in-go');
  var host = $('langpick');
  if (host && window.OTP_LANGS && window.OTP_LANGS.length > 1) {
    window.OTP_LANGS.forEach(function (l) {
      var b = el('button', l.code === window.OTP_LANG ? 'on' : '', l.code.toUpperCase());
      b.type = 'button';
      b.setAttribute('data-no-i18n', '');
      b.title = l.name;
      b.onclick = function () {
        document.cookie = 'plexmon_lang=' + encodeURIComponent(l.code) + '; path=/; max-age=31536000; '
          + 'samesite=strict' + (location.protocol === 'https:' ? '; secure' : '');
        location.reload();
      };
      host.appendChild(b);
    });
  }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    said.className = 'said';
    said.textContent = '';
    go.disabled = true;
    var words = go.querySelector('span');
    words.textContent = 'Signing in…';
    api('login', {name: $('in-name').value, password: $('in-pass').value}).then(function (d) {
      if (d && d.mfa) { form.hidden = true; mfaStep(); return; }
      said.className = 'said good';
      said.textContent = 'Welcome back.';
      location.reload();
    }).catch(function (e) {
      said.className = 'said bad';
      said.textContent = String(e.message || e);
      go.disabled = false;
      words.textContent = 'Sign in';
      $('in-pass').value = '';
      $('in-pass').focus();
    });
  });
  /* Sign in with a passkey (2.6.9). */
  var canPasskey = window.PublicKeyCredential && navigator.credentials
    && (location.protocol === 'https:' || location.hostname === 'localhost')
    && !/^[0-9.]+$|^\[/.test(location.hostname);
  if (canPasskey && !$('mfa-box').dataset.stage) {
    api('passkey-state').then(function (st) { if (st && st.on && st.any) $('pk-or').hidden = false; }).catch(function () {});
  }
  $('pk-go').onclick = function () {
    var b = $('pk-go'), words = b.querySelector('span');
    said.className = 'said'; said.textContent = '';
    b.disabled = true;
    api('passkey-begin', {}).then(function (d) {
      var o = d.publicKey;
      o.challenge = pkBytes(o.challenge);
      return navigator.credentials.get({publicKey: o});
    }).then(function (cr) {
      return api('passkey-login', {id: cr.id,
        clientDataJSON: pkText(cr.response.clientDataJSON), authenticatorData: pkText(cr.response.authenticatorData),
        signature: pkText(cr.response.signature), userHandle: cr.response.userHandle ? pkText(cr.response.userHandle) : ''});
    }).then(function (d) {
      if (d && d.mfa) { form.hidden = true; mfaStep(); return; }
      said.className = 'said good';
      said.textContent = 'Welcome back.';
      location.reload();
    }).catch(function (e) {
      b.disabled = false;
      if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return;   /* cancelled */
      said.className = 'said bad';
      said.textContent = String((e && e.message) || e);
    });
  };
  if ($('mfa-box').dataset.stage) mfaStep(); else $('in-name').focus();
}());
</script>
</body>
</html>
<?php exit; endif; ?>

<header>
  <h1 data-no-i18n><?= h($site ?: 'plexmon') ?> <span class="host"><?= h($host) ?></span></h1>
  <span id="state-pill" class="pill unknown"><span class="dot"></span><span>…</span></span>
  <?php $pm_meter = ($me['role'] ?? '') === 'fulladmin' && !empty($initial['perf_meter']); ?>
  <?php if ($pm_meter): ?>
  <!-- The performance meter (2.7.0): a full administrator's, and only while it is
       switched on - off, nothing of it is on the page at all (2.7.5). -->
  <link rel="stylesheet" nonce="<?= h($nonce) ?>" href="<?= h($base) ?>assets/hload.css?v=<?= h(PM_VERSION . '-' . (int) @filemtime(dirname(__DIR__) . '/assets/hload.css')) ?>">
  <div class="hload" id="hload" hidden aria-live="off"></div>
  <?php endif; ?>
  <div class="spacer"></div>
  <div class="btnrow">
    <a class="btn small" id="to-dash" href="<?= h($base) ?>" data-icon="chart"
       title="The dashboard of the Plex server - open to the LAN without signing in.">Dashboard</a>
    <button type="button" class="btn small mebtn" id="me-btn" data-icon="person"
            title="The account you are signed in as: what it may do, its password, the language of these pages, the columns of the tables and your settings in a file."><span class="me-name" data-no-i18n><?= h($me['name']) ?></span></button>
    <button class="btn small" id="signout" data-icon="out">Sign out</button>
  </div>
  <div class="updated" id="updated" title="Click to pause or resume the live updates">
    <b>live</b><br><span id="updated-at">…</span></div>
</header>

<div id="upband" class="offline upband" hidden></div>
<div id="offline" class="offline" hidden></div>
<div id="phpsafety" class="offline" hidden></div>
<div id="problems" class="offline warnish" hidden></div>

<div class="tabs" role="tablist">
  <button role="tab" aria-selected="false" data-tab="library" data-icon="list"
          title="The movies and shows of this Plex server: their posters and details, and the tools - the default audio and subtitles, watched, labels, titles in another language, the watchlist, the ratings.">Plex library</button>
  <button role="tab" aria-selected="false" data-tab="integrity" data-icon="search" class="fulladmin-only"
          title="Where Plex's library no longer agrees with itself or with the disks - found on a copy of its database, put right safely.">Library integrity</button>
  <button role="tab" aria-selected="false" data-tab="insights" data-icon="chart"
          title="Who watched what and how, what makes Plex transcode, the episodes missing and coming, subtitles and audio, duplicates, the new files, and Plex Media Server itself.">Insights</button>
  <button role="tab" aria-selected="false" data-tab="events" data-icon="history"
          title="Every sign-in, every change of a setting, every certificate put in - and the daemon’s own log.">Events</button>
  <!-- Settings always the last one, at the right (2.6.8). -->
  <button role="tab" aria-selected="true" data-tab="settings" data-icon="gear"
          title="The accounts, the certificates of the Plex server and how TLS is spoken, automatic certificates, upgrades and what this is.">Settings</button>
</div>

<!-- ===================== Plex library ===================== -->
<section class="panel" id="tab-library" hidden>
  <div class="px" id="px-root"></div>
</section>

<!-- ===================== Library integrity (a tab of its own, 2.11.1) ===================== -->
<section class="panel ix-tab" id="tab-integrity" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Library integrity</h2>
      <p class="ctl-lede">Where Plex Media Server's library no longer agrees with itself or with the disks: a
        file Plex shows nowhere, a file under another show, a file on the disk Plex has not taken in, a file
        Plex has that is gone. Found on a copy of its database - Plex goes on; put right only after a checked
        copy of the database, and a sleeping disk is never woken.</p></div>
    <div id="ix-host"></div>
</section>

<!-- ===================== Insights (2.12.0) ===================== -->
<section class="panel nx-tab" id="tab-insights" hidden>
    <div id="nx-host"></div>
</section>

<!-- ===================== Events ===================== -->
<section class="panel" id="tab-events" hidden>
  <div class="card full" data-hold>
    <h2>What this daemon has done</h2>
    <p class="note">Every sign-in, every account made or changed, every change of a setting,
      every certificate put in or renewed, every upgrade. Kept in the database, so it survives
      a restart.</p>
    <div class="btnrow filters">
      <input type="search" id="ev-q" placeholder="anything in an event…" style="flex:1;min-width:200px">
      <select id="ev-kind"><option value="">everything</option></select>
    </div>
    <div id="ev-table" class="scroll rowsonly"></div>
    <div class="pager" id="ev-pager"></div>
  </div>
  <div class="card full fulladmin-only aside">
    <h2>The daemon's own log</h2>
    <p class="note">The tail of <span class="mono">/var/log/plexmon/plexmon.log</span>. Switch on
      <i>debug</i> in Settings → About to have it say every step.</p>
    <div class="btnrow"><button class="btn cmd" id="log-read" data-icon="log">Read it</button>
      <select id="log-lines"><option>200</option><option selected>600</option><option>2000</option></select></div>
    <pre class="lines" id="log-out" style="margin-top:12px" hidden></pre>
  </div>
</section>

<!-- ===================== Settings ===================== -->
<section class="panel" id="tab-settings">
<div class="ctl-layout">
  <nav class="ctl-nav" id="ctl-nav" aria-label="Settings sections">
    <div class="ctl-navtop">
      <button type="button" class="ctl-pin" id="ctl-pin" aria-pressed="false" aria-label="Keep this menu open"></button>
      <div class="ctl-find-wrap">
        <input type="search" id="ctl-find" placeholder="Find a setting…" autocomplete="off" aria-label="Find a setting">
        <div class="ctl-found" id="ctl-found" hidden></div>
      </div>
    </div>
    <div class="ctl-group">Access</div>
    <button type="button" data-pane="people" data-icon="person" title="Who may open these pages, what each of them may do, and who is signed in right now.">Accounts</button>
    <div class="ctl-group">Certificates</div>
    <button type="button" data-pane="web" data-icon="lock" title="The certificate the Plex address answers with, and how TLS is spoken - and Plex Media Server's own.">Certificates and TLS</button>
    <button type="button" class="fulladmin-only" data-pane="acme" data-icon="lock" title="The certificate ordered from Let's Encrypt (or another ACME CA) and renewed by itself.">Automatic certificates</button>
    <div class="ctl-group">The machine</div>
    <button type="button" class="fulladmin-only" data-pane="proxy" data-icon="globe" title="An HTTP proxy - used only by what you switch on: upgrades, system updates, ACME, the DNS API, Plex Discover, the ratings.">Proxy</button>
    <button type="button" class="fulladmin-only" data-pane="net" data-icon="net" title="The network of this server: its address, the gateway, DNS, IPv6, the MTU, a bond of two cards - changed with a net under it, put back by itself unless confirmed.">Network</button>
    <button type="button" class="fulladmin-only" data-pane="time" data-icon="clock" title="The clock of this server: chrony, its time servers, how far off it is, the time zone.">Time</button>
    <button type="button" class="fulladmin-only" data-pane="power" data-icon="power" title="Restart or switch off this server - now, or a restart on a schedule.">Restart and power off</button>
    <button type="button" class="fulladmin-only" data-pane="selinux" data-icon="shield" title="SELinux on this server: how it is, what plexmon needs of it, and the way to enforcing.">SELinux</button>
    <button type="button" class="fulladmin-only" data-pane="osup" data-icon="download" title="The operating system's packages updated by dnf; a restart offered when one is needed.">System updates</button>
    <div class="ctl-group">Data</div>
    <button type="button" class="fulladmin-only" data-pane="db" data-icon="db" title="plexmon's database and Plex Media Server's own: copies, a check, putting one back.">The database</button>
    <button type="button" class="fulladmin-only" data-pane="notify" data-icon="bell" title="Messages by e-mail, Telegram or ntfy: the disks, Plex Media Server, the backups, the library, the certificates - and the look through the library on a schedule.">Notifications</button>
    <button type="button" class="fulladmin-only" data-pane="backup" data-icon="archive" title="Backups of everything to another machine - FTP, FTPS, SFTP, SCP, SMB or a folder - locked with a password, on a schedule, Plex's database in them too.">Backups</button>
    <div class="ctl-group">The server</div>
    <button type="button" class="fulladmin-only" data-pane="upgrade" data-icon="up" title="A new version, put in from here - from the web or as a file.">Upgrades</button>
    <button type="button" data-pane="plex" data-icon="list" title="The language titles are put into, and the keys of the databases the ratings come from (TMDB, OMDb, Trakt, TVmaze).">Plex library</button>
    <button type="button" data-pane="about" data-icon="info" title="Version, what is running, the language, the console at login, the debug log.">About</button>
  </nav>

  <div class="ctl-main">
  <div class="card full" id="readonly-note" hidden>
    <h2>You may look, but not change</h2>
    <p class="note" style="margin:0">This account may not change the settings. A full administrator can change that under <i>Accounts</i>.</p>
  </div>

  <div class="ctl-pane" id="pane-people">
    <div class="ctl-head"><h2 class="ctl-title">Accounts</h2>
      <p class="ctl-lede">Who may open these pages. <b>full admin</b> may change everything;
        <b>read only</b> may look and change nothing. The dashboard itself asks nobody.</p></div>
    <div class="card full">
      <h2>Accounts <span class="right"><button class="btn cmd small primary admin-only" id="us-add" data-icon="add">Make an account</button></span></h2>
      <div id="us-table"></div>
    </div>
    <div class="card full fulladmin-only"><h2>Signed in now</h2><div id="se-table"></div></div>
    <div class="card full fulladmin-only" id="lo-card"><h2>Locked out <span class="right" id="lo-tools"></span></h2>
      <p class="note">Addresses and names with wrong attempts still counted - at the limit they
        are locked out until the time runs out. Clear one, or all of them, and they may try
        again at once.</p>
      <div id="lo-table"></div></div>
    <div class="card full" id="cols-card">
      <h2>Columns of the tables <span class="right" id="cols-count"></span></h2>
      <p class="note">Every table on these pages can be laid out the way you read it. Press
        your name at the top right and switch on <b>Edit the columns</b>; then drag the edge of
        a column's heading to make it wider or narrower, and drag the heading itself to move
        the column. The right button on a heading hides a column, brings a hidden one back or
        adds an empty one for room. Twice on an edge puts that table's widths back. Each change
        is kept with your account the moment you let go, not in this browser, and comes back
        wherever you sign in; nobody else's tables change. The switch is for this sign-in
        only: signing out, the sign-in running out or the service restarting turn it off
        again, and the columns stay as you left them.</p>
      <div class="btnrow" style="margin-top:12px">
        <button class="btn cmd" id="cols-edit-go" data-icon="edit"
                title="The same switch as under your name: on for this sign-in only.">Edit the columns</button>
        <button class="btn cmd" id="cols-reset" data-icon="undo"
                title="Every table back as it comes: the widths and the order of the columns you set, on every page. Nobody else's are touched.">Put my columns back as they come</button>
        <button class="btn cmd" id="cols-export" data-icon="download"
                title="How you have set these pages up for yourself, saved as a JSON file.">Export my settings</button>
        <button class="btn cmd" id="cols-import" data-icon="upload"
                title="Read a file saved by Export my settings - here or on another machine running plexmon.">Import settings…</button>
      </div>
    </div>
    <div class="card full"><div id="sect-people"></div></div>
  </div>

  <div class="ctl-pane" id="pane-web" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Certificates and TLS</h2>
      <p class="ctl-lede">How the Plex address speaks HTTPS - nginx in front of Plex Media
        Server, the dashboard and these pages: the certificate with its chain, the protocols,
        the ciphers. And, where asked, the same certificate in Plex Media Server itself.</p></div>
    <div class="card full">
      <h2>Certificates</h2>
      <p class="note">The certificate of this server's name. A certificate is sent as PEM files
        (the certificate, its key, the chain, the root - in any order, or all in one file) or as
        a PFX / PKCS#12 file, with its password or without; or the request is made here and only
        what the authority sends back is uploaded. It goes into the files the Plex vhost of
        nginx names, nginx is asked before it is reloaded, and everything is put back as it was
        when nginx says no.</p>
      <div id="web-certs" class="cert-grid"></div>
    </div>
    <div class="card full" id="web-push-card">
      <h2>Certificates from acme <span class="right" id="web-push-state"></span></h2>
      <p class="note">acme, the certificate manager, can give this server its certificate and renew it
        by itself (acme push). Paired once with a code shown here, acme signs every request with its key and
        sends the certificate's private key sealed for this server alone; the certificate is kept exactly where
        an upload above keeps it, and the Automatic certificates leave it alone from then on. Off until switched
        on; acme's address must be among those that may reach these pages.</p>
      <div id="web-push"></div>
    </div>
    <div class="card full" id="plex-card">
      <h2>Plex Media Server</h2>
      <p class="note">Plex Media Server answers on port 32400 with a certificate of its own
        (*.plex.direct). Switched on below, it is given this certificate too - as its custom
        certificate - so the Plex apps that reach it straight by your own name see the same
        one. Plex reads it only when it starts.</p>
      <div id="plex-state"></div>
      <div id="sect-web"></div>
    </div>
    <!-- The system's trusted roots (2.9.0, as otp's): certificate authorities of one's own put
         into the trust of the operating system, beside the distribution's list. -->
    <div class="card full" id="osr-card">
      <h2>Trusted roots of the system</h2>
      <p class="note">Certificate authorities of your own - your company's root, an intermediate -
        trusted by the operating system of this server as a whole: curl, dnf, mail, LDAPS,
        plexmon's own connections - every program that uses the system's trust. The
        distribution's own list stays as it is and keeps coming with the system's updates; these
        are added beside it, the way the system itself takes local additions (update-ca-trust on
        RHEL, AlmaLinux and Rocky, update-ca-certificates on Debian and Ubuntu), and stay there
        through those updates. Plex Media Server keeps a list of its own and is not touched.</p>
      <div id="osr-host"></div>
    </div>
  </div>

  <div class="ctl-pane" id="pane-acme" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Automatic certificates</h2>
      <p class="ctl-lede">The certificate of this Plex server ordered from Let's Encrypt or
        another ACME CA and renewed by itself well before it runs out. The CA checks the name by
        asking it on port 80 (HTTP-01) - nginx answers it from a folder of plexmon's - or by a
        record in DNS (DNS-01), for a server the CA cannot see from the internet.</p></div>
    <div id="ac-host"></div>
    <div class="card full"><h2>Settings</h2><div id="sect-acme"></div></div>
  </div>

  <div class="ctl-pane" id="pane-upgrade" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Upgrades and maintenance</h2>
      <p class="ctl-lede">A new version put in from here: send the package, and the server is
        upgraded - taken out of service first, so plexmon does nothing by itself while it is,
        and brought back only once it answers again. The command line (install.sh --upgrade)
        works as it always has.</p></div>
    <!-- What only root can do (2.8.0): a band each while one is to do (2.8.2: here,
         on Upgrades - the Settings tab and the Upgrades item of the menu carry a badge). -->
    <div id="tasks" class="card full tcard fulladmin-only"><h2>To be done by hand</h2></div>
    <div class="card full" id="up-nodes-card">
      <h2>The nodes</h2>
      <p class="note">A server in maintenance does nothing by itself - no backups, copies of the
        databases, system updates or restarts on a schedule, no renewal of its certificate, no
        routine SMART read of the disks; these pages and the dashboard go on working, and
        everything can still be done by hand. plexmon is one server: there is no other node to
        take over.</p>
      <div id="up-nodes"></div>
    </div>
    <div class="card full admin-only" id="up-web-card">
      <h2>From the web</h2>
      <p class="note">Where new versions are published - the address below - is looked at once a
        day. A newer plexmon found there is offered here, and put in with one click: fetched, its
        signature checked like a package sent by hand, then put in. Nothing is put in by
        itself.</p>
      <div id="up-web"></div>
      <div id="sect-upgrade"></div>
    </div>
    <div class="card full admin-only">
      <h2>A new version</h2>
      <p class="note">The .tar.gz of a new plexmon, as it was released. It is checked before
        anything else: it must be signed by a release key this server trusts, every file in
        it must be the one signed, and it must not be older than what runs here. Root checks
        it all again before it is put in.</p>
      <div class="drop" id="up-drop">
        <input type="file" id="up-file" accept=".gz,.tgz,application/gzip,application/octet-stream" hidden>
        <span id="up-drop-says">Drop the plexmon-X.Y.Z.tar.gz here, or press to choose it</span>
      </div>
      <div id="up-pkg"></div>
      <div class="btnrow" style="margin-top:10px">
        <button class="btn cmd primary" id="up-start" data-icon="play" disabled>Upgrade</button>
        <button class="btn cmd" id="up-forget" data-icon="trash" hidden>Forget the package</button>
      </div>
      <div id="up-ready"></div>
    </div>
    <div class="card full admin-only" id="up-down-card" hidden>
      <h2>Going back to an older version</h2>
      <p class="note">Only to a version that is safe: one that reads what the newer versions
        wrote into the database the same - each version says how far back it may go, and the
        highest of what ran on this database and was installed on this machine counts. The
        database is not put back nor changed: the older version runs on it as it is.</p>
      <div id="up-down"></div>
    </div>
    <div class="card full" id="up-plan-card" hidden>
      <h2>The upgrade</h2>
      <div id="up-plan"></div>
      <p class="note small" id="up-retry" style="min-height:1.4em;margin:6px 0 0"></p>
      <div class="btnrow" style="margin-top:10px">
        <button class="btn cmd danger admin-only" id="up-cancel" data-icon="cancel" hidden>Stop it</button>
      </div>
    </div>
    <div class="card full">
      <h2>What root said last <span class="mono small muted" id="up-log-node" data-no-i18n></span></h2>
      <p class="note"><span>The output of install.sh, the last time this server was upgraded from these pages.</span>
        <span class="mono" data-no-i18n>/var/lib/plexmon/upgrade/last.log</span></p>
      <!-- Folded until asked for (as otp 1.0.196): a long log pushed the rest down. -->
      <details class="fold" id="up-log-fold">
        <summary>the output</summary>
        <div class="seg" id="up-log-nodes" hidden style="margin:10px 0"></div>
        <pre class="lines" id="up-log">–</pre>
      </details>
    </div>
    <div class="card full">
      <h2>On the command line</h2>
      <p class="note">The same, by hand, as root:</p>
      <pre class="lines">plexmon --maintenance on --why "upgrade"  # out of service
plexmon --upgrade-check                    # what is at the address
plexmon --upgrade-online                   # the newest: fetched, checked, put in
tar xzf plexmon-X.Y.Z.tar.gz && cd plexmon-X.Y.Z
./install.sh --upgrade                     # a package by hand
plexmon --maintenance off                  # back in service (if it was put out by hand)
plexmon --upgrade-status                   # an upgrade started on these pages</pre>
    </div>
  </div>

  <div class="ctl-pane" id="pane-proxy" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Proxy</h2>
      <p class="ctl-lede">Where the server may reach the web only through an HTTP proxy. Off, and used
        nowhere, until it is switched on - and then only by what is switched on beside it: the new
        versions of plexmon, the system updates (dnf), the certificates from the ACME CA, the DNS API
        of DNS-01, Plex Discover and its posters, the rating databases. What is left off goes out as
        without a proxy. Plex Media Server, the dashboard, the televisions and the backups never
        use it.</p></div>
    <div class="card full"><h2>Settings</h2><div id="sect-proxy"></div></div>
    <div id="px-host"></div>
  </div>
  <div class="ctl-pane" id="pane-selinux" hidden>
    <div class="ctl-head"><h2 class="ctl-title">SELinux</h2>
      <p class="ctl-lede">What SELinux refuses to nginx, php-fpm and the rest when it is enforcing -
        and what plexmon needs of it. Nothing changes here unless asked: disabled stays disabled,
        and plexmon runs as always. The way to enforcing is disabled, permissive (a restart, every
        file labelled - the data disks left out), a day or two of use, then enforcing once nothing
        was refused. On the server: plexmon --selinux-check.</p></div>
    <div id="se-host"></div>
  </div>
  <div class="ctl-pane" id="pane-net" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Network</h2>
      <p class="ctl-lede">The network of this server as NetworkManager keeps it: the address, the gateway, DNS, the
        search domains, IPv6, the MTU and a bond of two cards. A change is made the safe way: a copy of the
        connections first, the change in a unit of its own, the gateway asked - and what could cut this page off
        must be confirmed from a browser (on the new address when it is a new one), or it goes back by itself.</p></div>
    <div id="net-host"></div>
  </div>
  <div class="ctl-pane" id="pane-time" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Time</h2>
      <p class="ctl-lede">The clock of this server, kept with chrony: how far off it is, which servers it
        follows, the time servers set here and the time zone. The logs, the history of the dashboard
        and the certificates are worked out from it.</p></div>
    <div id="ntp-host"></div>
  </div>
  <div class="ctl-pane" id="pane-power" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Restart and power off</h2>
      <p class="ctl-lede">This server restarted or switched off from here. While it is down nothing answers -
        Plex Media Server, the dashboard, these pages; whoever is watching is stopped. The page follows it
        down and up again.</p></div>
    <div id="pw-host"></div>
    <div class="card full fulladmin-only"><h2>On a schedule</h2><div id="sect-power"></div></div>
  </div>
  <div class="ctl-pane" id="pane-osup" hidden>
    <div class="ctl-head"><h2 class="ctl-title">System updates</h2>
      <p class="ctl-lede">The operating system's packages, updated by dnf - in a job of its own, its output
        here as it comes. Plex Media Server's own package is left out unless asked: updating it restarts
        Plex in the middle of a film. A restart an update needs is offered when it is done, or made by
        itself.</p></div>
    <div id="ou-host"></div>
    <div class="card full fulladmin-only"><h2>On a schedule</h2><div id="sect-osup"></div></div>
  </div>
  <div class="ctl-pane" id="pane-db" hidden>
    <div class="ctl-head"><h2 class="ctl-title">The database</h2>
      <p class="ctl-lede">Two databases live on this server. plexmon's own (SQLite) holds the accounts,
        the settings, the certificates and the events. Plex Media Server's holds the whole library -
        what you have, what was watched, the posters chosen, the collections; it is copied here while
        Plex runs, and checked on the copy, never on Plex's own file.</p></div>
    <div id="db-top"></div>
    <div class="card full"><h2>Plex Media Server's database <span class="right" id="pdb-tools"></span></h2>
      <div id="pdb-host"></div></div>
    <div class="card full"><h2>Copies of Plex's database on a schedule</h2><div id="sect-plexdb"></div></div>
    <div class="card full"><h2>plexmon's database <span class="right" id="odb-tools"></span></h2>
      <div id="odb-host"></div></div>
    <div class="card full"><h2>Copies of plexmon's database, and what is kept</h2><div id="sect-db"></div></div>
  </div>
  <div class="ctl-pane" id="pane-notify" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Notifications</h2>
      <p class="ctl-lede">A message when something needs you: a disk the dashboard warns of, Plex Media Server
        that stopped answering, a backup that failed, new problems of the library, a certificate. Sent by
        e-mail, Telegram or ntfy - any of them, or all. The same thing is said once in six hours at most,
        twenty messages an hour at most.</p></div>
    <div id="nf-top"></div>
    <div class="card full fulladmin-only"><h2>How they are sent</h2><div id="sect-notify"></div></div>
    <div class="card full fulladmin-only"><h2>What is sent</h2><div id="sect-notifyon"></div></div>
    <div class="card full fulladmin-only"><h2>Plex Media Server watched</h2><div id="sect-plexwatch"></div></div>
    <div class="card full fulladmin-only"><h2>Library integrity on a schedule</h2><div id="sect-ixauto"></div></div>
    <div class="card full fulladmin-only"><h2>What was sent <span class="right" id="nf-log-tools"></span></h2><div id="nf-log"></div></div>
  </div>
  <div class="ctl-pane" id="pane-backup" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Backups</h2>
      <p class="ctl-lede">A backup is everything plexmon is: its database (accounts, settings, the
        certificates, the events), the key that opens its secrets, the dashboard's and Settings'
        configuration and the files of nginx's TLS - and, if wanted, a copy of Plex Media Server's
        database and its Preferences.xml - with RESTORE.md, the exact steps to bring it back on a
        machine installed from nothing. Locked with the password below; sent to every destination
        switched on - a folder, FTP, FTPS, SFTP, SCP or a Windows/Samba share.</p></div>
    <div id="rb-top"></div>
    <div class="card full" id="rb-tried-card" hidden><h2>Backups tried <span class="right" id="rb-tried-tools"></span></h2><div id="rb-tried"></div></div>
    <div class="card full"><h2>When, how many, and the password</h2><div id="sect-backup"></div></div>
    <div class="card full"><h2>Where they go <span class="right" id="rb-add-host"></span></h2>
      <div id="rb-targets"></div></div>
    <div class="card full"><h2>What was sent <span class="right" id="rb-runs-tools"></span></h2><div id="rb-runs"></div></div>
  </div>
  <div class="ctl-pane" id="pane-plex" hidden>
    <div class="ctl-head"><h2 class="ctl-title">Plex library</h2>
      <p class="ctl-lede">The tools of the Plex library (the tab above) ask Plex Media Server on this
        machine with its own token - nobody signs in to Plex, nothing leaves the server but the
        questions for the ratings and the watchlist. Here: the language a title in another one is
        put into, and the keys of the databases the ratings come from. A key is kept sealed; you
        see its last two characters.</p></div>
    <div class="card full"><div id="sect-plex"></div></div>
  </div>
  <div class="ctl-pane" id="pane-about" hidden>
    <div class="ctl-head"><h2 class="ctl-title">About</h2></div>
    <div class="card full"><div id="about-state"></div></div>
    <div class="card full"><div id="sect-about"></div></div>
  </div>

  <div class="card full" id="rest-card" hidden><div id="sect-rest"></div></div>

  <div class="save-bar admin-only" id="save-bar">
    <button class="btn cmd primary" id="set-save" data-icon="save"
            title="Save the changed settings into the database. They take effect the moment they are saved - nothing restarts.">Save the changes</button>
    <button class="btn cmd" id="set-reset" data-icon="undo"
            title="Throw away the changes on this page and read the settings back from the daemon as they are.">Put them back</button>
    <span class="muted small" id="set-said"></span>
  </div>
  </div>
</div>
</section>

</div><!-- /wrap -->

<div class="modal" id="modal" hidden>
  <div class="box" id="modal-box">
    <div class="head"><h3 id="modal-title">…</h3>
      <button class="xbtn" id="modal-x" data-icon="close" aria-label="Close"></button></div>
    <div class="body" id="modal-body"></div>
    <div class="foot" id="modal-foot"></div>
  </div>
</div>
<div class="toast" id="toast"></div>
<script nonce="<?= h($nonce) ?>">
var ME = <?= json_encode($me, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP) ?>;
var STATUS = <?= $initial ? json_encode($initial, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP) : 'null' ?>;
var HLOAD_SRC = <?= json_encode(['js' => $base . 'assets/hload.js?v=' . PM_VERSION . '-' . (int) @filemtime(dirname(__DIR__) . '/assets/hload.js'), 'css' => $base . 'assets/hload.css?v=' . PM_VERSION . '-' . (int) @filemtime(dirname(__DIR__) . '/assets/hload.css')], JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP) ?>;
var PHP_SAFETY = <?= ($me['role'] ?? '') === 'fulladmin' ? json_encode(pm_php_safety(), JSON_HEX_TAG | JSON_HEX_AMP) : 'null' ?>;
</script>
<script nonce="<?= h($nonce) ?>" src="<?= h($base) ?>assets/core.js?v=<?= h(PM_VERSION) ?>"></script>
<script nonce="<?= h($nonce) ?>" src="<?= h($base) ?>assets/cols.js?v=<?= h(PM_VERSION) ?>"></script>
<script nonce="<?= h($nonce) ?>" src="<?= h($base) ?>assets/admin.js?v=<?= h(PM_VERSION) ?>"></script>
<script nonce="<?= h($nonce) ?>" src="<?= h($base) ?>assets/host.js?v=<?= h(PM_VERSION . '-' . (int) @filemtime(dirname(__DIR__) . '/assets/host.js')) ?>"></script>
<script nonce="<?= h($nonce) ?>" src="<?= h($base) ?>assets/net.js?v=<?= h(PM_VERSION . '-' . (int) @filemtime(dirname(__DIR__) . '/assets/net.js')) ?>"></script>
<script nonce="<?= h($nonce) ?>" src="<?= h($base) ?>assets/insights.js?v=<?= h(PM_VERSION . '-' . (int) @filemtime(dirname(__DIR__) . '/assets/insights.js')) ?>"></script>
<script nonce="<?= h($nonce) ?>" src="<?= h($base) ?>assets/integrity.js?v=<?= h(PM_VERSION . '-' . (int) @filemtime(dirname(__DIR__) . '/assets/integrity.js')) ?>"></script>
<script nonce="<?= h($nonce) ?>" src="<?= h($base) ?>assets/plexlib.js?v=<?= h(PM_VERSION . '-' . (int) @filemtime(dirname(__DIR__) . '/assets/plexlib.js')) ?>"></script>
<?php if (!empty($pm_meter)): ?>
<script nonce="<?= h($nonce) ?>" src="<?= h($base) ?>assets/hload.js?v=<?= h(PM_VERSION . '-' . (int) @filemtime(dirname(__DIR__) . '/assets/hload.js')) ?>"></script>
<?php endif; ?>
</body>
</html>
