#!/usr/bin/env python3
"""plexmon_net.py - Settings → Network (2.14.0).

The network of this server as NetworkManager keeps it, seen and changed from the page: the
IPv4 and IPv6 addresses, the gateway, DNS, the search domains, the MTU, and for a bond of two
cards (active-backup) the preferred card and its timing - the same `nmcli con mod` a person
would type, never a file written by hand.

A change can cut this very page off, so it is made the way it is made over SSH, with a net:

  1. Everything asked is checked first (addresses, the gateway within the network, ...), and
     what it would touch is said: the firewall's rules with the old address, nginx listening on
     it, Plex's own list of networks, a DNS name still pointing at the old address.
  2. A copy of NetworkManager's connections is put aside (/var/lib/plexmon/net/backups).
  3. The change runs in a unit of its own (systemd-run), outside plexmon - it is finished, or
     put back, whatever happens to the page, the connection or plexmon itself.
  4. The gateway must answer within 15 s, or everything is put back at once.
  5. A change that may cut the page off (an address, the gateway, the way the address is had,
     the MTU, the preferred card) must then be confirmed from a browser - on the new address
     when it is a new one - within the time chosen (2 min by default). Not confirmed: put back.
  6. Should the machine restart in between, plexmon puts it back when it starts.

The host name is only shown: plexmon keeps its own data under it.
"""

import ipaddress
import json
import os
import re
import secrets
import shlex
import shutil
import socket
import subprocess
import tarfile
import threading
import time
from pathlib import Path

A = None
HX = None
NETBIN = os.environ.get('PLEXMON_NETBIN', '')      # the tests' own nmcli, ip, ping
_LOCK = threading.Lock()


def bind(admin, host):
    global A, HX
    A, HX = admin, host


def _cmd(name):
    if NETBIN and os.path.exists(os.path.join(NETBIN, name)):
        return os.path.join(NETBIN, name)
    return shutil.which(name) or name


def ndir():
    d = Path(str(A.STATE_DIR)) / 'net'
    (d / 'backups').mkdir(parents=True, exist_ok=True)
    os.chmod(str(d), 0o700)
    return d


def run(argv, timeout=20):
    try:
        got = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, timeout=timeout)
    except FileNotFoundError:
        return 127, '', '%s is not installed' % argv[0]
    except subprocess.TimeoutExpired:
        return 124, '', '%s did not finish in %d s' % (argv[0], timeout)
    return got.returncode, got.stdout.decode('utf-8', 'replace'), got.stderr.decode('utf-8', 'replace')


def nm(*args, timeout=20):
    return run([_cmd('nmcli')] + list(args), timeout)


def _unesc(v):
    return v.replace('\\:', ':').replace('\\\\', '\\')


def _split_terse(line):
    """A line of `nmcli -t`: fields split on ':' not escaped."""
    out, cur, i = [], '', 0
    while i < len(line):
        c = line[i]
        if c == '\\' and i + 1 < len(line):
            cur += line[i + 1]
            i += 2
            continue
        if c == ':':
            out.append(cur)
            cur = ''
        else:
            cur += c
        i += 1
    out.append(cur)
    return out


def _list(v):
    return [x.strip() for x in re.split(r'[,\s]+', v or '') if x.strip() and x.strip() != '--']


# ---------------------------------------------------------------------------
# What there is
# ---------------------------------------------------------------------------
FIELDS = ['connection.id', 'connection.uuid', 'connection.type', 'connection.interface-name',
          'connection.autoconnect', 'connection.master', 'ipv4.method', 'ipv4.addresses',
          'ipv4.gateway', 'ipv4.dns', 'ipv4.dns-search', 'ipv4.ignore-auto-dns', 'ipv6.method',
          'ipv6.addresses', 'ipv6.gateway', 'ipv6.dns', 'ipv6.dns-search', 'ipv6.addr-gen-mode',
          '802-3-ethernet.mtu', '802-3-ethernet.cloned-mac-address', 'bond.options']
EDITABLE_TYPES = ('802-3-ethernet', 'bond', 'vlan', 'bridge', 'ethernet')


def nm_ok():
    rc, out, err = nm('-t', '-f', 'RUNNING', 'general')
    return rc == 0 and 'running' in out


def connections():
    rc, out, err = nm('-t', '-f', 'NAME,UUID,TYPE,DEVICE,ACTIVE,AUTOCONNECT', 'con', 'show')
    res = []
    if rc != 0:
        return res
    for ln in out.splitlines():
        f = _split_terse(ln)
        if len(f) < 6:
            continue
        res.append({'name': f[0], 'uuid': f[1], 'type': f[2], 'device': f[3] if f[3] != '--' else '',
                    'active': f[4] == 'yes', 'autoconnect': f[5] == 'yes'})
    return res


def conn_fields(uuid):
    """Every field at once (`nmcli -g a,b,c` writes one line each, in order); where a field is
    not there for this kind of connection nmcli refuses the lot - then one by one."""
    rc, v, err = nm('-t', '-f', ','.join(FIELDS), 'con', 'show', uuid)
    if rc == 0:
        got = {}
        for ln in v.splitlines():
            k, sep, val = ln.partition(':')
            if sep and k in FIELDS:
                got[k] = _unesc(val.strip())
        if all(k in got for k in FIELDS if not k.startswith(('bond.', '802-3-ethernet.'))):
            return {k: got.get(k) for k in FIELDS}
    out = {}
    for k in FIELDS:
        rc, v, err = nm('-g', k, 'con', 'show', uuid)
        out[k] = _unesc(v.strip()) if rc == 0 else None
    return out


def devices():
    rc, out, err = nm('-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device')
    res = []
    for ln in out.splitlines() if rc == 0 else []:
        f = _split_terse(ln)
        if len(f) >= 4:
            res.append({'device': f[0], 'type': f[1], 'state': f[2], 'connection': f[3] if f[3] != '--' else ''})
    return res


def ip_json(*args):
    rc, out, err = run([_cmd('ip'), '-j'] + list(args), 10)
    try:
        return json.loads(out or '[]') if rc == 0 else []
    except ValueError:
        return []


def default_dev():
    for r in ip_json('route', 'show', 'default'):
        if r.get('dev'):
            return r['dev'], r.get('gateway', '')
    return '', ''


def live():
    addrs = {}
    for x in ip_json('addr'):
        n = x.get('ifname')
        addrs[n] = {'state': x.get('operstate', ''), 'mac': x.get('address', ''), 'mtu': x.get('mtu'),
                    'master': x.get('master', ''),
                    'v4': ['%s/%s' % (a['local'], a['prefixlen']) for a in x.get('addr_info') or []
                           if a.get('family') == 'inet'],
                    'v6': ['%s/%s' % (a['local'], a['prefixlen']) for a in x.get('addr_info') or []
                           if a.get('family') == 'inet6']}
    gw4 = [r.get('gateway') for r in ip_json('route', 'show', 'default') if r.get('gateway')]
    gw6 = [r.get('gateway') for r in ip_json('-6', 'route', 'show', 'default') if r.get('gateway')]
    dns = []
    try:
        with open(os.environ.get('PLEXMON_RESOLV', '/etc/resolv.conf')) as f:
            for ln in f:
                p = ln.split()
                if len(p) >= 2 and p[0] in ('nameserver', 'search'):
                    dns.append([p[0], ' '.join(p[1:])])
    except OSError:
        pass
    return {'ifaces': addrs, 'gw4': gw4, 'gw6': gw6, 'resolv': dns}


def bond_opts(s):
    out = {}
    for part in (s or '').split(','):
        if '=' in part:
            k, v = part.split('=', 1)
            out[k.strip()] = v.strip()
    return out


def view(store, host=''):
    if not shutil.which(_cmd('nmcli')) and not os.path.exists(_cmd('nmcli')):
        return {'nm': False, 'why': 'NetworkManager (nmcli) is not on this machine'}
    if not nm_ok():
        return {'nm': False, 'why': 'NetworkManager is not running'}
    conns = connections()
    dev, gw = default_dev()
    lv = live()
    main_dev = dev
    if dev and (lv['ifaces'].get(dev) or {}).get('master'):
        main_dev = lv['ifaces'][dev]['master']
    devs = devices()
    edit = []
    fields_of = {c['uuid']: conn_fields(c['uuid']) for c in conns if c['type'] in EDITABLE_TYPES}
    for c in conns:
        if c['type'] not in EDITABLE_TYPES:
            continue
        f = fields_of[c['uuid']]
        if f.get('connection.master') not in (None, '', '--'):
            continue
        item = dict(c, fields=f, main=bool(c['device'] and c['device'] == main_dev))
        if c['type'] == 'bond':
            opts = bond_opts(f.get('bond.options'))
            item['bond'] = opts
            ports = []
            for p in conns:
                if p['type'] not in ('802-3-ethernet', 'ethernet'):
                    continue
                pf = fields_of.get(p['uuid']) or {}
                if pf.get('connection.master') in (c['name'], c['uuid'], f.get('connection.interface-name')):
                    ports.append(dict(p, iface=pf.get('connection.interface-name') or p['device']))
            item['ports'] = ports
            item['runtime'] = bond_runtime(f.get('connection.interface-name') or c['device'])
            item['stats'] = port_stats([p['iface'] for p in ports if p.get('iface')])
        edit.append(item)
    edit.sort(key=lambda x: (not x['main'], not x['active'], x['name']))
    return {'nm': True, 'conns': conns, 'editable': edit, 'devices': devs, 'live': lv,
            'main_dev': main_dev, 'host': socket.gethostname(), 'fqdn': socket.getfqdn(),
            'pending': pending_view(), 'backups': backups(), 'page_host': host,
            'history': (_read('history.json', []) or [])[:30]}


def port_stats(names):
    """Link, speed, duplex and the bytes moved of each card named - only read from /sys."""
    base = os.path.join(str(getattr(A, 'LOAD_SYS', '/sys')), 'class/net')
    out = {}
    for n in names[:8]:
        n = n.strip()
        if not re.match(r'^[A-Za-z0-9_.:-]{1,15}$', n):
            continue
        d = os.path.join(base, n)
        if not os.path.isdir(d):
            out[n] = {'there': False}
            continue

        def rd(k):
            try:
                with open(os.path.join(d, k)) as f:
                    return f.read().strip()
            except OSError:
                return ''
        sp = rd('speed')
        car = rd('carrier')
        rx, tx = rd('statistics/rx_bytes'), rd('statistics/tx_bytes')
        out[n] = {'there': True, 'up': car == '1', 'state': rd('operstate'),
                  'speed': int(sp) if sp.lstrip('-').isdigit() and int(sp) > 0 and car == '1' else None,
                  'duplex': rd('duplex') if car == '1' else '', 'mac': rd('address'),
                  'rx': int(rx) if rx.isdigit() else None, 'tx': int(tx) if tx.isdigit() else None,
                  'usb': '/usb' in os.path.realpath(os.path.join(d, 'device')) if os.path.exists(os.path.join(d, 'device')) else False}
    return out


def bond_runtime(name):
    base = os.path.join(str(getattr(A, 'LOAD_SYS', '/sys')), 'class/net', name or '-', 'bonding')
    out = {}
    for k in ('mode', 'primary', 'primary_reselect', 'miimon', 'updelay', 'downdelay', 'active_slave', 'slaves'):
        try:
            with open(os.path.join(base, k)) as f:
                out[k] = f.read().strip()
        except OSError:
            pass
    return out


# ---------------------------------------------------------------------------
# What is asked: checked, and turned into nmcli's words
# ---------------------------------------------------------------------------
class Bad(ValueError):
    pass


DOMAIN = re.compile(r'^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.?$')


def _v4iface(s):
    try:
        i = ipaddress.IPv4Interface(s.strip())
    except ValueError:
        raise Bad('%s is not an IPv4 address with its prefix, like 192.168.40.24/24' % s)
    if '/' not in s:
        raise Bad('%s: the prefix is missing - 192.168.40.24/24' % s)
    a = i.ip
    if not (8 <= i.network.prefixlen <= 32):
        raise Bad('%s: a prefix from /8 to /32' % s)
    if a.is_loopback or a.is_multicast or a.is_unspecified or a.is_link_local:
        raise Bad('%s cannot be the address of the server' % s)
    if i.network.prefixlen <= 30 and a in (i.network.network_address, i.network.broadcast_address):
        raise Bad('%s is the address of the network itself or its broadcast' % s)
    return i


def _v6iface(s):
    try:
        i = ipaddress.IPv6Interface(s.strip())
    except ValueError:
        raise Bad('%s is not an IPv6 address with its prefix, like 2001:db8::24/64' % s)
    if '/' not in s:
        raise Bad('%s: the prefix is missing - 2001:db8::24/64' % s)
    if i.ip.is_loopback or i.ip.is_multicast or i.ip.is_unspecified:
        raise Bad('%s cannot be the address of the server' % s)
    return i


def _ip(s, fam=None):
    try:
        a = ipaddress.ip_address(s.strip())
    except ValueError:
        raise Bad('%s is not an IP address' % s)
    if fam and a.version != fam:
        raise Bad('%s is not an IPv%d address' % (s, fam))
    return a


def plan(body, cur):
    """(nmcli args of the IP part, of the bond part, runtime bond writes, undo of each, what
    changes in words, whether it may cut the page off, the gateway to ask)."""
    f = cur['fields']
    ip_args, undo_ip, bond_new, bond_old, said = [], [], {}, {}, []
    risky = False

    def ch(key, new, old, words, may_cut=False):
        nonlocal risky
        if (new or '') != (old or ''):
            ip_args.extend([key, new])
            undo_ip.extend([key, old or ''])
            said.append({'what': words, 'old': old or '', 'new': new or ''})
            if may_cut:
                risky = True

    v4 = body.get('ipv4') or {}
    m4 = v4.get('method', f['ipv4.method'])
    if m4 not in ('manual', 'auto', 'disabled'):
        raise Bad('IPv4: manual or automatic (DHCP)')
    gw_check = ''
    if m4 == 'manual':
        addrs = [_v4iface(a) for a in v4.get('addresses') or [] if a.strip()]
        if not addrs:
            raise Bad('IPv4: at least one address, with its prefix')
        gw = (v4.get('gateway') or '').strip()
        if gw:
            g = _ip(gw, 4)
            if not any(g in a.network for a in addrs):
                raise Bad('the gateway %s is not in the network of any address (%s)' % (
                    gw, ', '.join(str(a.network) for a in addrs)))
            if any(g == a.ip for a in addrs):
                raise Bad('the gateway cannot be the server\'s own address')
            gw_check = gw
        a_new = ','.join(str(a) for a in addrs)
    else:
        a_new, gw = '', ''
    if m4 == 'disabled' and cur.get('main'):
        raise Bad('IPv4 cannot be switched off on the connection this page is reached by')
    ch('ipv4.method', m4, f['ipv4.method'], 'IPv4: how the address is had', True)
    ch('ipv4.addresses', a_new, _canon_list(f['ipv4.addresses']), 'IPv4 addresses', True)
    ch('ipv4.gateway', gw if m4 == 'manual' else '', (f['ipv4.gateway'] or '').replace('--', ''),
       'IPv4 gateway', True)
    dns4 = [str(_ip(x)) for x in v4.get('dns') or [] if x.strip()]
    if len(dns4) > 6:
        raise Bad('six DNS servers at most')
    ch('ipv4.dns', ','.join(d for d in dns4 if ':' not in d), _canon_list(f['ipv4.dns']), 'DNS servers (IPv4)')
    srch = [x.strip().rstrip('.') for x in v4.get('search') or [] if x.strip()]
    for x in srch:
        if not DOMAIN.match(x):
            raise Bad('%s is not a domain name' % x)
    ch('ipv4.dns-search', ','.join(srch), _canon_list(f['ipv4.dns-search']), 'Search domains')
    if 'ignore_auto_dns' in v4 and m4 == 'auto':
        ch('ipv4.ignore-auto-dns', 'yes' if v4['ignore_auto_dns'] else 'no',
           f.get('ipv4.ignore-auto-dns') or 'no', 'Only the DNS servers given here (not the DHCP ones)')

    v6 = body.get('ipv6') or {}
    m6 = v6.get('method', f['ipv6.method'])
    if m6 not in ('ignore', 'disabled', 'link-local', 'auto', 'dhcp', 'manual'):
        raise Bad('IPv6: off, link-local only, automatic (SLAAC), DHCPv6 or manual')
    if m6 == 'manual':
        a6 = [_v6iface(a) for a in v6.get('addresses') or [] if a.strip()]
        if not a6:
            raise Bad('IPv6 manual: at least one address, with its prefix')
        g6 = (v6.get('gateway') or '').strip()
        if g6:
            _ip(g6, 6)
        a6_new = ','.join(str(a) for a in a6)
    else:
        a6_new, g6 = '', ''
    ch('ipv6.method', m6, f['ipv6.method'], 'IPv6: how the address is had',
       body.get('via_v6', False))
    ch('ipv6.addresses', a6_new, _canon_list(f['ipv6.addresses']), 'IPv6 addresses', body.get('via_v6', False))
    ch('ipv6.gateway', g6, (f['ipv6.gateway'] or '').replace('--', ''), 'IPv6 gateway', body.get('via_v6', False))
    dns6 = [str(_ip(x, 6)) for x in v6.get('dns') or [] if x.strip()]
    ch('ipv6.dns', ','.join(dns6), _canon_list(f['ipv6.dns']), 'DNS servers (IPv6)')
    if v6.get('addr_gen') and f.get('ipv6.addr-gen-mode') is not None:
        if v6['addr_gen'] not in ('stable-privacy', 'eui64', 'default-or-eui64', 'default'):
            raise Bad('IPv6 address generation: stable-privacy, eui64, default-or-eui64 or default')
        ch('ipv6.addr-gen-mode', v6['addr_gen'], f['ipv6.addr-gen-mode'], 'How the IPv6 address is made')

    if 'mtu' in body and f.get('802-3-ethernet.mtu') is not None:
        mtu = str(body.get('mtu') or 'auto').strip().lower()
        if mtu not in ('auto', '0'):
            if not mtu.isdigit() or not (576 <= int(mtu) <= 9216):
                raise Bad('MTU: automatic, or 576 to 9216')
        mtu = 'auto' if mtu in ('auto', '0') else mtu
        old = (f['802-3-ethernet.mtu'] or 'auto').lower()
        ch('802-3-ethernet.mtu', mtu, 'auto' if old in ('auto', '0', '') else old, 'MTU', True)

    runtime_new, runtime_old = [], []
    if cur.get('type') == 'bond' and body.get('bond'):
        b = body['bond']
        opts = bond_opts(f.get('bond.options'))
        if opts.get('mode', 'active-backup') not in ('active-backup', '1'):
            raise Bad('only a bond in active-backup is changed here')
        ports = [p['iface'] for p in cur.get('ports') or []]
        new = dict(opts)
        prim = (b.get('primary') or '').strip()
        if prim and prim not in ports:
            raise Bad('%s is not a card of this bond (%s)' % (prim, ', '.join(ports)))
        if prim:
            new['primary'] = prim
        else:
            new.pop('primary', None)
        res = b.get('reselect') or opts.get('primary_reselect', 'always')
        if res not in ('always', 'better', 'failure'):
            raise Bad('back to the preferred card: always, better or failure')
        if res == 'always':
            new.pop('primary_reselect', None)
        else:
            new['primary_reselect'] = res
        mii = int(b.get('miimon', opts.get('miimon', 100)) or 0)
        if not (10 <= mii <= 10000):
            raise Bad('the link is looked at every 10 to 10000 ms')
        new['miimon'] = str(mii)
        for k, words in (('updelay', 'the wait before a card back is used'),
                         ('downdelay', 'the wait before a card lost is left')):
            v = int(b.get(k, opts.get(k, 0)) or 0)
            if v < 0 or v > 600000 or v % mii:
                raise Bad('%s: 0 to 600000 ms, a multiple of %d (the look at the link)' % (words, mii))
            if v:
                new[k] = str(v)
            else:
                new.pop(k, None)
        if new != opts:
            order = ['mode', 'primary', 'primary_reselect', 'miimon', 'updelay', 'downdelay']
            keys = order + sorted(k for k in new if k not in order)
            s_new = ','.join('%s=%s' % (k, new[k]) for k in keys if k in new)
            bond_new = {'bond.options': s_new}
            bond_old = {'bond.options': f.get('bond.options') or ''}
            names = {'primary': 'Bond: the preferred card', 'primary_reselect': 'Bond: back to the preferred card',
                     'miimon': 'Bond: the link looked at every (ms)', 'updelay': 'Bond: a card back is used after (ms)',
                     'downdelay': 'Bond: a card lost is left after (ms)'}
            dflt = {'primary': '', 'primary_reselect': 'always', 'updelay': '0', 'downdelay': '0'}
            for k in ('primary', 'primary_reselect', 'miimon', 'updelay', 'downdelay'):
                o, n2 = opts.get(k, dflt.get(k, '')), new.get(k, dflt.get(k, ''))
                if str(o) != str(n2):
                    said.append({'what': names[k], 'old': str(o), 'new': str(n2)})
            if new.get('primary') != opts.get('primary'):
                risky = True
            ifn = f.get('connection.interface-name') or cur.get('device')
            rt = cur.get('runtime') or {}
            for k in ('miimon', 'updelay', 'downdelay', 'primary_reselect', 'primary'):
                nv = new.get(k, {'primary': '', 'primary_reselect': 'always', 'updelay': '0',
                                 'downdelay': '0'}.get(k, ''))
                ov = (rt.get(k) or '').split(' ')[0]
                if str(nv) != ov:
                    runtime_new.append((ifn, k, str(nv)))
                    runtime_old.append((ifn, k, ov))
    if not said:
        raise Bad('nothing is different from what is set now')
    return {'ip_args': ip_args, 'undo_ip': undo_ip, 'bond_new': bond_new, 'bond_old': bond_old,
            'rt_new': runtime_new, 'rt_old': runtime_old[::-1], 'said': said, 'risky': risky,
            'gw': gw_check or (f['ipv4.gateway'] or '').replace('--', '') if m4 == 'manual' else ''}


def _canon_list(v):
    return ','.join(_list(v))


# ---------------------------------------------------------------------------
# What a change of the address would leave behind
# ---------------------------------------------------------------------------
def _grep(paths, needles):
    hits = []
    for p in paths:
        try:
            with open(p, errors='replace') as f:
                for n, ln in enumerate(f, 1):
                    s = ln.strip()
                    if s.startswith('#'):
                        continue
                    if any(x and x in s for x in needles):
                        hits.append({'file': p, 'line': n, 'text': s[:200]})
        except OSError:
            continue
    return hits[:40]


def preflight(cur, body, page_host=''):
    f = cur['fields']
    old = [x.split('/')[0] for x in _list(f['ipv4.addresses'])]
    old_nets = []
    for x in _list(f['ipv4.addresses']):
        try:
            old_nets.append(ipaddress.IPv4Interface(x).network)
        except ValueError:
            pass
    v4 = body.get('ipv4') or {}
    new = [x.split('/')[0].strip() for x in v4.get('addresses') or [] if x.strip()]
    new_nets = []
    for x in v4.get('addresses') or []:
        try:
            new_nets.append(ipaddress.IPv4Interface(x.strip()).network)
        except ValueError:
            pass
    warn = []
    if v4.get('method') == 'auto' and f['ipv4.method'] != 'auto':
        mac = (f.get('802-3-ethernet.cloned-mac-address') or '').lower()
        warn.append({'kind': 'dhcp', 'title': 'The router chooses the address',
                     'words': 'Which one is not known beforehand: set a reservation for this server at the router '
                              'first, then confirm the change on the address it gives (see the router, or the '
                              'console of the server: ip -br addr).', 'hits': [{'file': 'MAC', 'line': 0,
                              'text': mac or '(the MAC of the card)'}]})
    gone = [a for a in old if a not in new] if v4.get('method', 'manual') == 'manual' else old
    if not gone and set(old_nets) == set(new_nets):
        return {'warnings': warn, 'new_url': ''}
    needles = gone + [str(n) for n in old_nets if n not in new_nets]
    fw = _grep(['/etc/sysconfig/iptables', '/etc/sysconfig/ip6tables', '/etc/nftables.conf'], needles)
    if fw:
        warn.append({'kind': 'firewall', 'title': 'The firewall has rules with the old address or network',
                     'words': 'Put the new one in after the change, or what they let in stops at the old one.',
                     'hits': fw})
    ng = []
    for root in ('/etc/nginx/conf.d', '/etc/nginx/sites-enabled'):
        try:
            ng += [os.path.join(root, n) for n in os.listdir(root) if n.endswith('.conf') or root.endswith('enabled')]
        except OSError:
            pass
    ngh = _grep(ng + ['/etc/nginx/nginx.conf'], [a for a in gone])
    if ngh:
        warn.append({'kind': 'nginx', 'title': 'nginx names the old address',
                     'words': 'A listen on the old address answers no more - the Plex address and these pages with it.',
                     'hits': ngh})
    prefs = Path(str(getattr(HX, 'PLEX_DATA', '/nonexistent'))) / 'Preferences.xml'
    try:
        x = prefs.read_text(errors='replace')
        found = []
        for k in ('LanNetworksBandwidth', 'allowedNetworks', 'customConnections', 'PreferredNetworkInterface'):
            m = re.search(r'%s="([^"]*)"' % k, x)
            if m and any(n in m.group(1) for n in needles + [cur.get('device') or '-']):
                found.append({'file': str(prefs), 'line': 0, 'text': '%s="%s"' % (k, m.group(1)[:160])})
        if found:
            warn.append({'kind': 'plex', 'title': 'Plex Media Server\'s own settings name the old address or network',
                         'words': 'Plex → Settings → Network: the LAN networks, the networks allowed without signing in, custom server addresses.',
                         'hits': found})
    except OSError:
        pass
    names = set()
    for k in ('plex_cert_domain', 'acme_node_name'):
        v = str(A.CONFIG.get(k) or '').strip()
        if v:
            names.add(v)
    fq = socket.getfqdn()
    if '.' in fq:
        names.add(fq)
    if page_host and not _is_ip(page_host):
        names.add(page_host)
    dn = []
    for n in sorted(names):
        try:
            got = {a[4][0] for a in socket.getaddrinfo(n, None, socket.AF_INET)}
        except OSError:
            continue
        if got & set(gone):
            dn.append({'file': 'DNS', 'line': 0, 'text': '%s → %s' % (n, ', '.join(sorted(got)))})
    if dn:
        warn.append({'kind': 'dns', 'title': 'DNS names still lead to the old address',
                     'words': 'Change the record (A) at the DNS server - until then the name leads nowhere. Confirm the change on the new address itself.',
                     'hits': dn})
    new_url = ''
    if page_host and new and (page_host in gone or not _is_ip(page_host)):
        new_url = new[0]
    return {'warnings': warn, 'new_url': new_url}


def _is_ip(h):
    try:
        ipaddress.ip_address(h.strip('[]'))
        return True
    except ValueError:
        return False


# ---------------------------------------------------------------------------
# The change: in a unit of its own, with the way back
# ---------------------------------------------------------------------------
def _read(name, default=None):
    try:
        return json.loads((ndir() / name).read_text())
    except (OSError, ValueError):
        return default


def _write(name, data):
    p = ndir() / name
    tmp = p.with_suffix('.part')
    tmp.write_text(json.dumps(data, ensure_ascii=False))
    os.chmod(str(tmp), 0o600)
    os.replace(str(tmp), str(p))


def backup(why):
    d = ndir() / 'backups'
    name = 'net-%s.tar.gz' % time.strftime('%Y%m%d-%H%M%S')
    p = d / name
    with tarfile.open(str(p), 'w:gz') as t:
        for src in (os.environ.get('PLEXMON_NM_DIR', '/etc/NetworkManager/system-connections'),
                    '/etc/sysconfig/network-scripts', '/etc/sysconfig/iptables', '/etc/sysconfig/ip6tables',
                    '/etc/resolv.conf'):
            if os.path.exists(src):
                try:
                    t.add(src)
                except OSError:
                    pass
        info = json.dumps({'why': why, 'at': time.time(), 'connections': connections()}, ensure_ascii=False).encode()
        ti = tarfile.TarInfo('plexmon-net-state.json')
        ti.size = len(info)
        ti.mtime = int(time.time())
        import io
        t.addfile(ti, io.BytesIO(info))
    os.chmod(str(p), 0o600)
    kept = sorted(d.glob('net-*.tar.gz'))
    for old in kept[:-15]:
        try:
            old.unlink()
        except OSError:
            pass
    return name


def backups():
    d = ndir() / 'backups'
    out = []
    for p in sorted(d.glob('net-*.tar.gz'), reverse=True):
        try:
            out.append({'name': p.name, 'bytes': p.stat().st_size, 'at': p.stat().st_mtime})
        except OSError:
            pass
    return out


def _script(pid, uuid, dev, pl, confirm_s, gw):
    q = shlex.quote
    nmc, ipc, png = q(_cmd('nmcli')), q(_cmd('ip')), q(_cmd('ping'))
    d = str(ndir())
    st, log, ok = q('%s/run-%s.state' % (d, pid)), q('%s/run-%s.log' % (d, pid)), q('%s/run-%s.confirm' % (d, pid))
    sysb = str(getattr(A, 'LOAD_SYS', '/sys'))

    def mod(args):
        return '%s con mod %s %s' % (nmc, q(uuid), ' '.join(q(a) for a in args)) if args else 'true'

    def rt(writes):
        return '\n'.join('  echo %s > %s 2>>%s || true' % (q(v), q('%s/class/net/%s/bonding/%s' % (sysb, i, k)), log)
                         for i, k, v in writes) or '  true'
    bond_new = [x for kv in pl['bond_new'].items() for x in kv]
    bond_old = [x for kv in pl['bond_old'].items() for x in kv]
    # A connection not in use is only changed, never brought up: up, an old profile of a card
    # would take the card away from what carries the network now.
    reapply = '%s device reapply %s >>%s 2>&1 || %s con up %s >>%s 2>&1' % (nmc, q(dev), log, nmc, q(uuid), log) \
        if dev else 'true'
    return '''#!/bin/bash
# plexmon: a change of the network, with the way back (Settings → Network)
set -u
say() {{ echo "$(date '+%F %T') $*" >> {log}; }}
state() {{ echo "$1" > {st}; say "state: $1"; }}
forward() {{
  say "change: {words}"
  {mod_ip} >>{log} 2>&1 || {{ say "nmcli con mod (IP) failed"; return 1; }}
  if [ {has_ip} = 1 ]; then {reapply}; fi
  {mod_bond} >>{log} 2>&1 || {{ say "nmcli con mod (bond) failed"; return 1; }}
{rt_new}
  return 0
}}
back() {{
  say "putting it back"
  {undo_bond} >>{log} 2>&1
{rt_old}
  {undo_ip} >>{log} 2>&1
  if [ {has_ip} = 1 ]; then {reapply}; fi
}}
gateway_ok() {{
  local gw={gw}
  [ -z "$gw" ] && gw=$({ipc} -4 route show default 2>/dev/null | awk '{{print $3; exit}}')
  [ -z "$gw" ] && {{ say "no gateway to ask"; return 0; }}
  for i in $(seq 15); do
    {png} -c1 -W1 "$gw" >/dev/null 2>&1 && {{ say "the gateway $gw answers"; return 0; }}
    sleep 1
  done
  say "the gateway $gw does not answer"
  return 1
}}
echo $$ > {pidf}
state applying
if ! forward; then back; state failed; exit 1; fi
sleep 3
state checking
if ! gateway_ok; then back; state rolled-back-gateway; exit 1; fi
if [ {confirm} = 0 ]; then state kept; exit 0; fi
state waiting
for i in $(seq {confirm}); do
  [ -f {ok} ] && {{ state kept; exit 0; }}
  [ -f {giveup} ] && {{ say "put back when asked"; back; state rolled-back-asked; exit 0; }}
  sleep 1
done
back
state rolled-back-timeout
'''.format(log=log, st=st, ok=ok, giveup=q('%s/run-%s.giveup' % (d, pid)), pidf=q('%s/run-%s.pid' % (d, pid)), words=' / '.join(x['what'] for x in pl['said']).replace('"', ''),
           mod_ip=mod(pl['ip_args']), mod_bond=mod(bond_new), undo_bond=mod(bond_old), undo_ip=mod(pl['undo_ip']),
           has_ip=1 if pl['ip_args'] else 0, reapply=reapply, rt_new=rt(pl['rt_new']), rt_old=rt(pl['rt_old']),
           gw=q(pl.get('gw') or ''), ipc=ipc, png=png, confirm=int(confirm_s))


def _start(pid, path):
    if HX.under_systemd():
        rc, out, err = run(['systemd-run', '--quiet', '--collect', '--unit', 'plexmon-net-%s' % pid,
                            '--description', 'plexmon: a change of the network', '/bin/bash', path], 30)
        if rc != 0:
            raise Bad('systemd-run: %s' % (err or out).strip()[-300:])
    else:
        subprocess.Popen(['/bin/bash', path], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True, close_fds=True)


def apply(store, by, body, page_host=''):
    with _LOCK:
        pv = pending_view()
        if pv and pv.get('running'):
            raise Bad('a change of the network is under way - confirm it or let it go back first')
        v = view(store, page_host)
        if not v.get('nm'):
            raise Bad(v.get('why') or 'NetworkManager is not here')
        uuid = str(body.get('uuid') or '')
        cur = next((c for c in v['editable'] if c['uuid'] == uuid), None)
        if not cur:
            raise Bad('there is no such connection that can be changed here')
        body = dict(body, via_v6=':' in (page_host or '') and cur.get('main'))
        pl = plan(body, cur)
        if not cur.get('active') or not cur.get('device'):
            pl['risky'] = False
            pl['rt_new'], pl['rt_old'] = [], []
        pf = preflight(cur, body, page_host) if cur.get('active') else {'warnings': [], 'new_url': ''}
        if body.get('preview'):
            return {'preview': True, 'said': pl['said'], 'risky': pl['risky'], 'warnings': pf['warnings'],
                    'new_url': pf['new_url']}
        confirm_s = int(body.get('confirm_s') or 120)
        if not (60 <= confirm_s <= 600):
            raise Bad('the time to confirm: 60 to 600 s')
        if not cur.get('active') or not cur.get('device'):
            pl['risky'] = False          # not in use: nothing of it is live, nothing to cut off
            pl['rt_new'], pl['rt_old'] = [], []
        if not pl['risky']:
            confirm_s = 0
        pid = secrets.token_hex(4)
        token = secrets.token_urlsafe(24)
        bk = backup('before: %s' % ', '.join(x['what'] for x in pl['said']))
        dev = cur.get('device') or ''
        path = ndir() / ('run-%s.sh' % pid)
        path.write_text(_script(pid, uuid, dev, pl, confirm_s, pl.get('gw')))
        os.chmod(str(path), 0o700)
        _write('pending.json', {'id': pid, 'uuid': uuid, 'name': cur['name'], 'device': dev, 'by': by,
                                'at': time.time(), 'confirm_s': confirm_s, 'said': pl['said'],
                                'risky': pl['risky'], 'token': token, 'backup': bk, 'new_url': pf['new_url'],
                                'undo_ip': pl['undo_ip'], 'bond_old': pl['bond_old'], 'rt_old': pl['rt_old']})
        store.add_event('network', '%s changes the network (%s): %s' % (
            by, cur['name'], '; '.join('%s %s → %s' % (x['what'], x['old'] or '-', x['new'] or '-')
                                       for x in pl['said'])), 'warn', who=by)
        _start(pid, str(path))
        return {'id': pid, 'token': token, 'confirm_s': confirm_s, 'risky': pl['risky'],
                'new_url': pf['new_url'], 'said': pl['said']}


def _state(pid):
    try:
        return (ndir() / ('run-%s.state' % pid)).read_text().strip()
    except OSError:
        return ''


def _alive(pid):
    try:
        p = int((ndir() / ('run-%s.pid' % pid)).read_text().strip())
    except (OSError, ValueError):
        return False
    try:
        with open('/proc/%d/stat' % p) as f:
            return f.read().rsplit(')', 1)[1].split()[0] not in ('Z', 'X')   # a zombie is gone too
    except (OSError, IndexError):
        return False


def pending_view():
    p = _read('pending.json')
    if not p:
        return None
    st = _state(p['id'])
    running = st in ('', 'applying', 'checking', 'waiting') and (_alive(p['id']) or time.time() - p['at'] < 10)
    try:
        lines = (ndir() / ('run-%s.log' % p['id'])).read_text().splitlines()[-30:]
    except OSError:
        lines = []
    out = {k: p.get(k) for k in ('id', 'name', 'by', 'at', 'confirm_s', 'said', 'risky', 'new_url', 'backup')}
    left = None
    if st == 'waiting':
        try:
            since = (ndir() / ('run-%s.state' % p['id'])).stat().st_mtime
            left = max(0, int(since + p['confirm_s'] - time.time()))
        except OSError:
            pass
    out.update(state=st or 'starting', running=running, log=lines, left=left)
    return out


def confirm(pid, token=None, by=''):
    p = _read('pending.json')
    if not p or p['id'] != pid:
        raise Bad('there is no such change waiting')
    if token is not None and not secrets.compare_digest(str(token), str(p.get('token'))):
        raise Bad('this link is not the one of the change')
    if _state(pid) != 'waiting':
        raise Bad('the change is not waiting for a yes (%s)' % (_state(pid) or 'starting'))
    (ndir() / ('run-%s.confirm' % pid)).write_text(by or 'yes')
    return {'message': 'confirmed - the new setting stays'}


def undo_now(pid):
    """Let it go back at once: the unit's own way back, by taking away its time."""
    p = _read('pending.json')
    if not p or p['id'] != pid or _state(pid) != 'waiting':
        raise Bad('nothing is waiting to be put back')
    # the unit counts down; a file asking it to stop waiting is the same as the time run out
    # - its own back() then runs, exactly as without anyone.
    path = ndir() / ('run-%s.pid' % pid)
    try:
        os.kill(int(path.read_text().strip()), 0)
    except (OSError, ValueError):
        pass
    (ndir() / ('run-%s.giveup' % pid)).write_text('1')
    return {'message': 'it is put back'}


def history_add(entry):
    h = _read('history.json', []) or []
    h.insert(0, entry)
    _write('history.json', h[:50])


_DONE = {'id': None}


def tick(store):
    """The end of a change written down once; one left half-done at a restart put back."""
    p = _read('pending.json')
    if not p:
        return
    st = _state(p['id'])
    if st in ('kept', 'failed') or st.startswith('rolled-back'):
        if _DONE['id'] != p['id'] and not p.get('logged'):
            _DONE['id'] = p['id']
            words = {'kept': 'kept', 'failed': 'could not be made - nothing changed',
                     'rolled-back-gateway': 'put back: the gateway did not answer',
                     'rolled-back-timeout': 'put back: not confirmed in time',
                     'rolled-back-asked': 'put back when asked',
                     'rolled-back-boot': 'put back when plexmon started'}.get(st, st)
            store.add_event('network', 'the change of the network (%s) %s' % (p['name'], words),
                            'info' if st == 'kept' else 'warn', who=p.get('by', ''))
            history_add({'at': time.time(), 'name': p['name'], 'by': p.get('by'), 'state': st,
                         'said': p.get('said'), 'backup': p.get('backup')})
            p['logged'] = True
            _write('pending.json', p)
        return
    if st in ('', 'applying', 'checking', 'waiting') and not _alive(p['id']) and time.time() - p['at'] > 30:
        # the machine or the unit was stopped in the middle: back as it was
        rollback_left(p)
        (ndir() / ('run-%s.state' % p['id'])).write_text('rolled-back-boot')


def rollback_left(p):
    nmc = _cmd('nmcli')
    if p.get('bond_old'):
        args = [x for kv in p['bond_old'].items() for x in kv]
        run([nmc, 'con', 'mod', p['uuid']] + args)
    for i, k, v in p.get('rt_old') or []:
        try:
            with open(os.path.join(str(getattr(A, 'LOAD_SYS', '/sys')), 'class/net', i, 'bonding', k), 'w') as f:
                f.write(v)
        except OSError:
            pass
    if p.get('undo_ip'):
        run([nmc, 'con', 'mod', p['uuid']] + p['undo_ip'])
        if p.get('device'):              # only what is in use is reapplied - never brought up from nothing
            rc, out, err = run([nmc, 'device', 'reapply', p['device']], 30)
            if rc != 0:
                run([nmc, 'con', 'up', p['uuid']], 60)


def port_up(store, by, uuid):
    """A port of a bond activated again (nmcli con up) - never the card that carries the network."""
    v = view(store)
    for c in v.get('editable') or []:
        for p in c.get('ports') or []:
            if p['uuid'] == uuid:
                if (c.get('runtime') or {}).get('active_slave') == p['iface']:
                    raise Bad('%s carries the network now' % p['iface'])
                rc, out, err = nm('con', 'up', uuid, timeout=60)
                store.add_event('network', '%s activated %s (%s) again' % (by, p['name'], p['iface']), who=by)
                if rc != 0:
                    raise Bad((err or out).strip()[-300:] or 'nmcli said %d' % rc)
                return {'message': '%s is activated' % p['iface']}
    raise Bad('there is no such port')
