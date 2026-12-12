# Site visit — connect the MikroTik to the dashboard

Everything here runs on the router. Nothing needs to be looked up or copied
off it: the one secret involved is a password you choose yourself, below.

> **Two keys are missing from this page on purpose.** The router's private key
> and the VPS public key are not written here, because this repository is
> public and a private key in a public repository is a published key. Get both
> from the chat, or from the VPS at `/etc/wireguard/` on the server.

**Before you leave, know this:** the dashboard cannot reach the router directly.
Starlink puts you behind CGNAT, so nothing on the internet can dial in. The
router instead dials *out* to a rented server (the VPS) and holds that path
open. The dashboard then talks to the VPS, which passes the request down the
tunnel. That is why the address you type into the web app is the VPS, never
the router.

---

## STEP 0 — Choose the API password now

Write it here and keep it. It is not recoverable, and you will type it twice:
once on the router, once in the web app.

```
API password: ______________________________________
```

Make it long. This account can read and change everything on the router.

---

## STEP 1 — Paste into Winbox → New Terminal

Three things to fill in: both keys, and the password from STEP 0.

```
/interface wireguard
add name=wg-vps listen-port=51820 private-key="ROUTER-PRIVATE-KEY-HERE"

/ip address
add address=10.10.0.2/24 interface=wg-vps

/interface wireguard peers
add interface=wg-vps public-key="VPS-PUBLIC-KEY-HERE" \
    endpoint-address=64.177.46.226 endpoint-port=51820 \
    allowed-address=10.10.0.0/24 persistent-keepalive=25s

/ip service set api disabled=no port=8728

/ip firewall filter
add chain=input action=accept protocol=tcp dst-port=8728 src-address=10.10.0.1 \
    comment="API from VPS" place-before=0

/user group add name=api-group policy=api,read,write,test
/user add name=dashboard group=api-group password=PUT-PASSWORD-HERE
```

`persistent-keepalive=25s` is the line that matters most. It makes the router
send a packet every 25 seconds, which is the only thing holding the path open
through CGNAT. Without it the tunnel dies the moment it goes quiet.

---

## STEP 2 — Confirm the tunnel came up

```
/interface wireguard peers print
```

Look for **`last-handshake`**. A recent value (seconds, or a few minutes) means
it is working. Empty means it is not — see the bottom of this page.

---

## STEP 3 — On the VPS

From a laptop: `ssh root@64.177.46.226`

```
wg show
ping -c 3 10.10.0.2
```

Replies from `10.10.0.2` confirm the VPS can reach the router.

Then open the API port, which is currently blocked:

```
iptables -D INPUT -p tcp --dport 8728 -j DROP
iptables -A INPUT -p tcp --dport 8728 -m conntrack --ctstate NEW \
    -m limit --limit 6/min --limit-burst 6 -j ACCEPT
iptables -A INPUT -p tcp --dport 8728 -j DROP
netfilter-persistent save
```

That allows connections but caps password guessing at six attempts a minute.

---

## STEP 4 — In the web app

Routers → Add Router:

| Field | Value |
|---|---|
| Host | `64.177.46.226` |
| Port | `8728` |
| Username | `dashboard` |
| Password | the one from STEP 0 |

Then **Test Connection**.

**The host is the VPS, not `10.5.50.1`.** This is the single most common
mistake. The router has no address the internet can reach; the VPS is the door.

---

## If `last-handshake` is empty

Work through these in order:

1. **Endpoint typo.** `/interface wireguard peers print detail` — the
   endpoint must read `64.177.46.226:51820`.
2. **Keys swapped.** The router holds the *router's private* key; the peer
   entry holds the *VPS public* key. If these are crossed nothing handshakes,
   and there is no error message to tell you so.
3. **VPS firewall.** In the Vultr panel, UDP 51820 must be open.
4. **VPS not running.** `systemctl status wg-quick@wg0` on the server.

---

## To undo everything

Nothing below touches your hotspot or your customers.

```
/interface wireguard remove [find name=wg-vps]
/user remove dashboard
/user group remove api-group
/ip service set api disabled=yes
```
