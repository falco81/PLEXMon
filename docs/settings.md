# Settings

`https://<server>/smart/settings/` - the administration taken over from otp: the same
pages, the same controls (header, tabs, the bar on the left, windows, the *Save the
changes* bar at the bottom). The daemon always decides; the PHP pages only ask it on 127.0.0.1.

## Accounts

- **full admin** may do everything, **read only** only looks.
- A password set by someone else is changed by its owner at the first sign-in.
- *Second step* of signing in: `admin_2fa` (Accounts → the settings at the bottom) - a code
  from an authenticator app; reset: the button by the account or `plexmon --reset-2fa NAME`.
- **Passkeys - Face ID, Touch ID, Windows Hello** (`passkeys`, off by default): an account
  signed in with its password adds a passkey of its device in *Your account → Add a passkey of
  this device*; the sign-in page then offers *Sign in with a passkey* - no name, no password,
  the face, a finger or the device's PIN. Only on the pages opened by their **name** over
  **HTTPS** with a certificate the browser trusts (`https://plex.example.com/smart/settings/`,
  not an address), the same name to add and to sign in; on an iPad the iCloud Keychain on.
  With the second step on, a passkey is both steps (`passkey_is_2fa`, on by default; off: the
  code is asked for after it). The server keeps only the public half; a full administrator sees
  and takes away anybody's passkeys by the key button beside the account (a lost iPad).
  Command line: `plexmon --set passkeys=1`, `plexmon --passkeys [NAME]`,
  `plexmon --passkey-forget ID|all`.
- *Signed in now* - ending a sign-in elsewhere; *Locked out* - addresses and names
  with failed attempts, freed with one click.
- *Columns of the tables* - everyone lays the tables out their own way (your name → Edit the
  columns); export / import of your own settings as JSON.

## Certificates and TLS

The card of the server's certificate: who issued it, until when it is good, the names (SAN), the chain,
the root, the state in nginx. The buttons:

| | |
|---|---|
| Upload | PEM (certificate, key, chain, root - in any order) or PFX / PKCS#12 with its password; a **dual** certificate (RSA + ECDSA of the same names) as both pairs in PEM, two PFX files, or the ZIP *Download → Both certificates* gives - RSA is the main one, ECDSA goes beside it, each with its own chain |
| Request (CSR) | the key is made here and stays here; the request goes to your CA, you upload only the certificate |
| Self-signed | for a try, or until the real one comes |
| TLS settings | Standard (TLS 1.2 + 1.3, ECDHE), Mozilla intermediate / modern, custom; DH parameters; the server picks the cipher; HSTS |
| Download | in the format chosen (PEM, DER, PKCS#7, PFX, with or without the private key); for a dual certificate **Both certificates** gives the RSA and the ECDSA one - each with its own chain and key - in one ZIP |
| Let go | plexmon stops looking after TLS, nginx keeps the files |

The certificate is written to the files the Plex vhost names
(`/etc/nginx/certs/server.pem` + `.key`), the TLS settings to
`/etc/nginx/plexmon/tls.conf`; nginx is asked (`nginx -t`) and reloaded; if it
refuses, everything is put back.

### Certificates from acme (acme push)

A card of its own, **off by default**: switched on, an *acme* - the
certificate manager - may put its certificates in here and renew them by
itself. It is one more way for a certificate to arrive and replaces nothing:
upload, request, self-signed, the TLS settings and Automatic certificates work
as before. The details are in [acme-push.md](acme-push.md).

### Plex Media Server uses this certificate too

Plex Media Server (port 32400) has its own certificate `*.plex.direct`. With
`plex_cert` on, it also gets plexmon's certificate as its *custom certificate*:
`/var/lib/plexmediaserver/plexmon/plexmon.p12` (a random password, sealed);
`customCertificatePath`, `customCertificateKey`
and `customCertificateDomain` are set in `Preferences.xml` (the domain = `plex_cert_domain`, otherwise the certificate's CN).
Plex reads the certificate only when it starts: with `plex_cert_restart` (the default) it is restarted
(playback stops for a moment). Every further certificate - renewed through
ACME too - goes to Plex as well. *Plex back to its own* removes the names from Preferences.xml.
In Plex then set *Custom server access URLs* to `https://plex.example.cz:32400`.

## The performance meter

Settings → About → *The performance meter in the header* (`perf_meter`, **off by default** - and
off, off altogether: the pages load nothing of it and ask nothing):
how busy the server is - the processor, the memory, the disks and the network - beside the state
at the top of the pages, every 5 s, with a graph of the last two minutes. Pointed at (tapped on an
iPad), a number opens its details: each core with its frequency and temperature, the sensors,
each disk, the filesystems, each network card, the processes taking most. Only a full
administrator sees it and asks for it; each chooses in *Your account → The performance meter*
the look of the numbers (a graph, pills, one line, rings, not shown) and of the details (tiles,
a table, a map of the cores, one wide panel, none). It reads `/proc` and `/sys` only when a page
asks: while a page with the meter is open, the daemon reads one sample every 5 s and keeps the
last two minutes in **one small row of this node in the database**, written over every 5 s; 45 s
after the last page is closed the sampling ends by itself. A hidden page asks nothing, the
details are read only while their panel is open. A page loaded again (F5), another tab, another
device - or the daemon started again - draws the same graphs at once. A graph is drawn when a
reading comes and moved by **one animation** of its own in between, evenly and by time (a point
stands where its time is now, so a graph drawn again is exactly where the moving one was);
nothing is redrawn by a timer. Where readings are missing (the meter was closed a while) the line breaks. From ai 1.0.72-1.0.76.

**It never wakes a sleeping disk**, as nothing in plexmon does: it reads only the kernel's
counters (`/proc/stat`, `/proc/diskstats`, `/proc/net/dev`, `/proc/meminfo`, the processes in
`/proc`, sizes and names in `/sys/block`), never a command to a disk - no SMART, no `hdparm`, and
never the `drivetemp` sensors (their reading is an ATA command to the disk, through a USB bridge
too). A disk's temperature is the one plexmon's own SMART read gave while the disk was turning
anyway; a sleeping disk is shown as *asleep*. Free space is asked only of the kernel's own
filesystems (ext4, xfs, btrfs, zfs…), which answer from memory - as the dashboard asks them
already - never of FUSE (mergerfs, ntfs-3g), network shares or FAT.

## On an iPad

*Share → Add to Home Screen* in Safari: plexmon gets its own icon and opens in a window of
its own, without Safari's bars, turning with the iPad (the dashboard can be added the same
way, as *Plex status*). The home-screen app keeps its own sign-in: sign in there once (with a
passkey it is one tap and the face). With a finger, what the mouse points at opens with a tap:
the counts of the library (*in 10 of 12*) open their card, tapped again or anywhere else it
closes; a button's explanation comes by holding the finger on it, and the button itself works
with the first tap. A popup is never taller than what the keyboard on the screen leaves. An
iPad with a trackpad or a mouse points as a PC does.

## Languages

The pages are written in English; `lang/cs.json` (`/var/www/html/smart/lang/`) says
what each sentence is in Czech - the same engine as isemon and otp. The default language:
*About → Language of the pages* (`ui_lang`, for the dashboard too); everyone may
choose their own (your name → Language, on the dashboard the EN / CS switch).

The file can be edited: change only `text`, never `source`; an empty `text` = English.
`{0:jeden|dva až čtyři|pět a víc}` picks the Czech form by the number. A new language =
a new file with its own `code`; it appears in the menus by itself.

## The whole chain of the certificate (2.9.6)

nginx sends the certificate followed by every intermediate authority up to a root - never the
root itself. Whatever way a certificate comes (*Upload* of PEM or PFX, a *Request (CSR)* signed
elsewhere, *Self-signed*, Automatic certificates, acme push), it is put in order (each the issuer
of the one before), checked against the system's root authorities
(`/etc/pki/tls/certs/ca-bundle.crt`), and where it does not reach one it is completed the way
browsers do it: the intermediate fetched from the *CA Issuers* address of the last certificate
(at most four steps). A fetched intermediate is trusted only as a link to a root of the system.

The card of the certificate shows *Chain*: complete (with what was fetched), or incomplete and
why - also for the file nginx has now. *Complete the chain* (or *Check the chain*) does it for
the certificate already in place. After every reload plexmon connects to nginx itself as a
client that fetches nothing, as the Plex apps and curl do; when that client would refuse it,
an event says so.

*Upload the missing authority* (2.9.8) - when it cannot be fetched (no CA Issuers address, no
way out, a private CA): only that authority, as PEM or a .cer / .crt file; the dialog says
which one is missing. A root goes beside the chain, kept to check with and never sent.

A private CA: send its root with the certificate (*Root* in *Upload*, or *Upload the missing
authority*) - it is never sent by nginx, and the clients must trust it.

## Library integrity (2.11.0)

The Library integrity tab (at the top, after Plex library; 2.11.1) finds where Plex's library no longer agrees with itself or with
the disks (P1 to P8), on a copy of its database, and puts right what can be put right safely -
see [library-integrity.md](library-integrity.md). Settings → The database follows Plex's own
Optimize and Clean Bundles to the end, with their progress beside the buttons; Optimize makes a
checked copy of the database first.

## Insights and notifications (2.12.0)

The Insights tab (after Library integrity) and Settings → Notifications - who watched what and
how, transcoding, episodes from TVmaze, subtitles and audio, duplicates, new files read by
ffprobe, a watchdog of Plex Media Server, its new version and caches; notifications by e-mail,
Telegram or ntfy; Library integrity on a schedule. See [insights.md](insights.md).

## Network (2.14.0)

Settings → Network changes the address, the gateway, DNS, the search domains, IPv6, the MTU and a
bond of two cards through NetworkManager - with a copy first, the change in a unit of its own,
the gateway checked and a confirmation (on the new address) or a way back by itself. See
[network.md](network.md).
