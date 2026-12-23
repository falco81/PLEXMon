# Settings → Network (2.14.0)

The network of the server as NetworkManager keeps it, seen and changed from the page. A change
of the network can cut off the very page it is made from, so every change is made the way a
careful person makes it over SSH - with a net under it, which this page cannot forget.

## What is shown

- The host name - shown only. plexmon keeps its own data (the certificates, the settings of the
  web) under it; change it on the server (`hostnamectl set-hostname`) and restart plexmon.
- The connection that carries the network (the one the default route leaves by, or the bond its
  card belongs to), its addresses, the gateway, DNS and the search domains as they are live
  (`ip`, `/etc/resolv.conf`), the MTU, and the address this page is open on.
- Every connection of NetworkManager, its device, whether it is active and starts by itself.
- *Changes made here* and the copies taken before each of them.
- For a bond, each card live (2.14.3): its port with the link LED in the colour of its speed
  (violet 10G, blue 2.5/5G, amber 1G, green 100M) and the activity LED blinking with traffic, its
  speed and duplex, and a chart of download and upload over the last two minutes - from
  `/sys/class/net` every two seconds while the pane is open.

## What can be changed

Per connection that is not a port of a bond (Ethernet, bond, VLAN, bridge):

| | |
|---|---|
| IPv4 | a fixed address (one or more, with the prefix) and the gateway, or DHCP; the DNS servers in order; the search domains; with DHCP, whether its DNS servers are used |
| IPv6 | off, link-local only, automatic (SLAAC), DHCPv6 or fixed (addresses, gateway); DNS; stable-privacy or EUI-64 |
| MTU | automatic, 1500, 9000 or another value (576-9216) |
| a bond (active-backup) | the preferred card (or none), when it goes back to it (always, better, failure), miimon, updelay (presets: 0, 2, 10, 35 s - see below), downdelay; a port activated again (`nmcli con up`), never the card carrying the network |

Not changed here: the mode of a bond and its MAC address, Wi-Fi, the host name. Everything is
done with `nmcli con mod` - NetworkManager writes its own files.

updelay is how long a card that got its link back waits before it is used. With classic STP on the
switch (no PortFast) a port forwards only ~30 s after its link comes up: 35 s. With the ports as
edge / PortFast: 0-2 s. With RSTP without edge ports: 5-10 s.

## The net under a change

1. **Checked first.** Every address with its prefix; the gateway within the network of an address
   and not the server's own; DNS servers as addresses; domain names; updelay and downdelay
   multiples of miimon; IPv4 cannot be switched off on the connection the page is reached by.
2. **Shown first.** Every change old → new, and what it leaves behind when the address or the
   network changes: rules of the firewall (`/etc/sysconfig/iptables`, `ip6tables`,
   `/etc/nftables.conf`) and nginx naming the old address, Plex's own network settings
   (`Preferences.xml`), DNS names that still lead to the old address. DHCP: the router chooses the
   address - set a reservation for the MAC first.
3. **A copy** of `/etc/NetworkManager/system-connections`, `/etc/sysconfig/network-scripts`, the
   firewall and `resolv.conf` in `/var/lib/plexmon/net/backups/` (the last 15, downloadable). To
   put one back on the server: `tar xzf net-….tar.gz -C /`, `nmcli con reload`.
4. **A unit of its own.** The change runs as `systemd-run --unit plexmon-net-…`, outside plexmon:
   it is finished - or put back - whatever happens to the page, the connection or plexmon.
   IP settings are applied with `nmcli device reapply` (no down and up); the bond's timing and
   preferred card are also written to `/sys/class/net/<bond>/bonding/` so they apply at once.
5. **The gateway** must answer a ping within 15 s, or everything goes back at once.
6. **Confirmed, or put back.** What may cut the page off - an address, the gateway, DHCP, the MTU,
   the preferred card, IPv6 when the page is open over IPv6 - must be confirmed within the time
   chosen (60 s to 10 min, 2 min by default). When the address changes, the page shows a link to
   the new address (`/smart/settings/net-confirm.php?id=…&token=…`): it needs no sign-in - the
   link's own secret is the key, and all it can do is keep a change that the page reached on that
   very address. Not confirmed in time, or *Put it back now*: everything goes back as it was.
   DNS, the search domains and IPv6 (when the page is on IPv4) are kept as soon as the gateway
   answers.
7. **A restart in between.** A change that was still waiting when the machine (or the unit)
   stopped is put back when plexmon starts.
8. **A connection not in use** is only changed, never brought up - up, an old profile of a card
   could take it away from what carries the network.

Every change, its confirmation and its way back are in Events.
