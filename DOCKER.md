# Run your own Once Budget server (optional)

The Once Budget app works fully offline with no server. Run this only if you want your budget synced
between phones and a browser, and new screens delivered to the app without an app update. The
server is yours: RightToOwn LLC never sees it or your data.

## What you need

- A computer that's always on at home: a NAS (Unraid, Synology, TrueNAS), a Raspberry Pi 4 or 5,
  a mini PC, or an always-on Windows or Mac computer.
- Docker on it (built into Unraid and Synology; Docker Desktop on Windows/Mac).
- About 200 MB of disk, plus your data (a small SQLite file and 14 days of backups).

## Install

The server is published as a ready-made image, `ghcr.io/righttoownllc/once-budget`, for PCs and NAS boxes
(amd64) and Raspberry Pi (arm64). Pick your setup:

### Unraid
1. Until Once Budget is in Community Applications, save its template on the server. Open the Unraid
   terminal (**>_** at the top right) and paste:
   ```
   wget -O /boot/config/plugins/dockerMan/templates-user/my-OnceBudget.xml https://raw.githubusercontent.com/righttoownllc/Once-Budget/main/budget/unraid/once-budget.xml
   ```
   Then **Docker › Add Container**, and choose **OnceBudget** in the **Template** list.
2. Leave the defaults (port 8085, data in `/mnt/user/appdata/once-budget/data`), set your time zone, and
   tap **Apply**.
3. Updates: **Docker › Check for updates › Update**.

### Synology (Container Manager)
1. **Container Manager › Registry**, search `ghcr.io/righttoownllc/once-budget`, download `latest`.
2. **Image › Run**: port 8085 → 8080, add a folder (for example `docker/once-budget`) mounted at `/data`,
   add the variables `TZ` (your time zone) and `AUTH_MODE=password`, and tick **auto-restart**.
   Optionally add `PUID` and `PGID` (your user's IDs, from `id` over SSH) so the files in that folder
   are yours; otherwise they belong to user 1000.
3. Updates: **Image › Update**.

### Raspberry Pi, Linux, Windows or Mac (Docker Compose)
1. Make a folder, put `docker-compose.example.yml` in it as `docker-compose.yml`, and set your time
   zone.
2. `docker compose up -d`
3. Updates: `docker compose pull && docker compose up -d`

## First visit: create the password

Open `http://<server-address>:8085` in a browser (for example `http://192.168.1.10:8085`). The first
visit asks you to **create the server password**. Write it down: your data stays on your own
hardware, so there's no "forgot password". After that, any browser signs in with it, and each
browser or phone gets its own key that you can remove under **Pair a phone › Devices**.

Next comes a short **setup**: your accounts, your paycheck, your regular bills and roughly what you
spend on everyday things. Skip any step. The last step, **Connect your phone**, opens the pairing
code (below), or tap **Not now** and pair later from **Settings › Sync & server › Pair a phone**.

## Connect the Android app: scan a code

1. On the server's web page, open **Settings › Sync & server › Pair a phone** (or go to
   `http://<server-address>:8085/pair`). A QR code and a 6-digit code appear; they work once, for
   10 minutes.
2. On the phone, open the **camera app** and point it at the QR code. Once Budget opens and asks
   **Connect this budget to your server?** Tap **Connect**.
3. If both the phone and the server already have a budget, Budget asks whether to use the server's
   or merge both, and keeps a safety copy of the phone's first.

No camera handy? In Once Budget: **Settings › Sync & server › Pair with a code**, type the server's
address and the 6-digit code.

Budget never asks for camera permission: your phone's own camera app reads the code and hands it to
Budget.

## Using it away from home

Don't forward the port on your router. Instead:

- **Tailscale (recommended, free):** install Tailscale on the server and on the phone, signed in to
  the same account. The server gets an address like `http://100.64.1.2:8085` that works from
  anywhere. Put it in **Pair a phone › Address from away** before pairing, and phones switch to it
  automatically when they're out.
- **Your own domain with Cloudflare Tunnel** (advanced): see *Reaching it from outside* below.

**Older setups** (`AUTH_MODE=open` or `cloudflare`) keep working: in the app, **Settings › Sync &
server › Set up by address instead…** connects with home and away addresses as before.

### Home and Cloudflare together

`AUTH_MODE=cloudflare` refuses every request that didn't come through Cloudflare, so the server's
home address (its local IP) only says *unauthenticated*. To have both, use **`AUTH_MODE=password`
and keep `CF_ACCESS_TEAM` and `CF_ACCESS_AUD`**. Then:

- **Away**, through your Cloudflare hostname, a Cloudflare sign-in is accepted as that person, as
  before. Each person still sees only their own and shared budgets.
- **At home**, the server password signs browsers in, and phones pair with a code.
- The admin is the same person either way, so the budgets are the same.

Switching an existing Cloudflare server:

1. Change `AUTH_MODE=cloudflare` to `AUTH_MODE=password` (leave the two `CF_ACCESS_…` lines) and
   restart the container. Phones connected through Cloudflare keep syncing.
2. Create the server password **through your Cloudflare address**, signed in as yourself (an owner
   of the main budget): in the app or the browser, **Settings › Sync & server › Server password ›
   Create server password** (or open `/setup` on the Cloudflare address). On a server that already
   has budgets, the password can't be created from the home network, so nobody else there can
   claim it first. Whoever creates it is the server's admin.
3. On **Pair a phone**, set **Address from away** to your Cloudflare address.
4. On the phone: **Settings › Sync & server › Pair with a code (to sync at home too)**, and enter
   the server's local address and the code (or scan the QR code with the camera). The phone keeps
   its Cloudflare sign-in for away and now also syncs directly at home.

**Server password** in the same place changes it later (with the current password). Forgot it?
Open the server through Cloudflare, signed in as the admin, and set a new one there without the
old one.

To go back to Cloudflare only, set `AUTH_MODE=cloudflare` again.

Data lives in the folder mounted at `/data`: `budget.db` plus nightly backups in `data/backups/`.

The server makes its own screens signing key the first time it starts and keeps it inside
`budget.db`, so it carries over container updates and is in every backup. Keep your backups
private. The key's short code is printed in the server log as `Screens key: xxxx xxxx xxxx xxxx xxxx`
(`docker logs` with your container's name, or the container's log on Unraid) and on the **Pair a phone** page.
If you start over with an empty data folder, the server makes a new key and phones show
"screens key changed": confirm the new key on each phone (compare it with the code in the log),
or pair them again.

## Several budgets

One server can hold several completely separate budgets (a household, a business, a shared trip).
Each is stored apart inside the server's database, and all are in the nightly backup. In the
browser: **Menu › Budgets** to create, rename, switch and delete them (delete asks for YES and
takes a backup first). In the app: **Menu › Budgets › On your server › Add to this phone**, or
pick the server budget when connecting. Budgets that live only on the phone (offline) are an app
feature; a browser never keeps a budget that isn't on the server.

## Other people on your server

Each budget belongs to the people in it; nobody else on the server can open it or see that it
exists. Owners share a budget from **Settings › Sync & server › Who can open this budget**.

- **`AUTH_MODE=password`:** you (whoever knows the server password) are the **admin**. On **Pair a
  phone**, **Add a person** gives them a name and either an empty budget of their own or one of
  yours to share, then shows a one-time code for them: scan it with their phone, or type it on a
  browser's sign-in page (**Sign in with a code**). They never learn the server password.
- **`AUTH_MODE=cloudflare`:** each person is their Cloudflare Access email. Let them into your
  Access policy; the first time they open the server they get an empty budget of their own. Share
  one with them by typing their email in the app.
- **`AUTH_MODE=open` / `local`:** no separation. Everyone who reaches the server sees every budget.

When sharing, the owner picks a level: **Change everything**, **Add purchases** (only adding
purchases and changing their own) or **View only**. The server enforces it on every change. Only
owners can rename, delete, erase or restore a budget, or see its backups. The server's files
and nightly backups still hold everyone's budgets, so whoever runs the server could read them.
Upgrading from before 1.40 keeps things as they were: everyone who had signed in owns every
existing budget (the first of them is the admin), and newcomers start with only their own.

## Protecting it

**`AUTH_MODE=password` (recommended, the default in the example compose file):** the server's own
password, set on the first visit. Browsers sign in with it; phones pair with a one-time code and
keep their own key. Wrong passwords and codes are slowed down (5 password tries, 10 code tries per
10 minutes from one address; after 20 wrong passwords in 10 minutes from internet addresses, each
further try from the internet waits for the one before, 1 second doubling up to a minute; after 30
wrong codes in 10 minutes from anywhere, every outstanding code is cancelled and codes are refused
for 10 minutes). The password cap counts and holds back only internet (public) addresses: someone
guessing from the internet can't lock you out at home, where only the 5-tries-per-address limit
applies. Behind a proxy or tunnel, that works only with `TRUST_PROXY` set (below); otherwise
everyone shares the proxy's one address and its 5 tries. The code cap
means anyone who can reach the server can pause pairing for 10 minutes by sending wrong codes; that's
the accepted price of stopping code guessing. Paired phones and browsers already signed in are never
affected by either cap. Until the password is created, the server answers only to the same names as
open mode (below), so a web page can't create it for you. Only the newest code shown for a person works.
Remove a lost phone under **Pair a phone › Devices with access**. Changing the server password signs
out every other browser and phone: pair them again afterwards.

The limits count the address each request comes from. Behind a reverse proxy or Cloudflare Tunnel,
every request seems to come from the proxy, so everyone would share one limit: set `TRUST_PROXY`
(below) to the proxy's address so the visitor's own address is used.

`AUTH_MODE=open` means the server has no login of its own: **anything that can reach port 8085
can read and change the budget.** That's fine on a home network. Never forward port 8085 on your
router. So that a web page can't reach it by pointing a name of its own at your server (DNS
rebinding), open mode (and `local`) answers only to IP addresses, `localhost`, single names (`nas`),
names under suffixes nobody can register in public DNS (`.local`, `.lan`, `.home.arpa`, `.internal`,
`.localdomain`, `.home`, `.intranet`, `.corp`, `.private`), any home and away addresses saved on Pair
a phone while the server ran in password mode (open mode has no Pair a phone page, so it can't set
them), and requests that arrive through your Cloudflare Access application (when `CF_ACCESS_TEAM`
and `CF_ACCESS_AUD` are set). If you reach it by another name of your own, such as
`budget.home.example.com` or a Tailscale `*.ts.net` name (anyone can get a `ts.net` name, so it isn't
allowed by itself), add it to `ALLOWED_HOSTS`. Other names get *This server doesn't answer to "…"*,
and the page and the log say exactly what to add.

**Upgrading to 1.71.0 with `AUTH_MODE=open`:** if the app or browser now shows *This server doesn't
answer to "budget.example.com"*, add `ALLOWED_HOSTS=budget.example.com` (the name it shows) to the
server's environment in docker-compose.yml or the Unraid template and restart; several names are
separated by commas. Open mode through Cloudflare Tunnel with `CF_ACCESS_TEAM` set but no
`CF_ACCESS_AUD` is refused through the tunnel too: set `CF_ACCESS_AUD` (the Application Audience tag
from Zero Trust) or add the tunnel's hostname to `ALLOWED_HOSTS`.

In every mode, changes another website tries to make through your browser are refused (the browser
says where a request came from), and the server's pages can't be shown inside another site.

To reach it from outside, pick one:

- **VPN (simplest):** Tailscale or WireGuard. Use the server's VPN address as the away address;
  nothing is exposed to the internet.
- **Cloudflare Tunnel + Access:** a tunnel to `http://<server-ip>:8085` with an Access policy
  (email codes, Google, GitHub…). Set `CF_ACCESS_TEAM` and `CF_ACCESS_AUD` in the compose file so
  the server also verifies the Access token and records who made each change. In the app, use the
  public hostname as the away address and sign in:
  - **Sign in here:** email codes, GitHub and similar.
  - **Sign in with browser:** works with every login type, including Google.
  - **Service token:** create one in Zero Trust, allow it in the policy (Service Auth) and enter
    it under *Cloudflare service token*. Never expires; changes are recorded as "local".
- **Your own reverse proxy** (Caddy, nginx, Traefik) with authentication in front. Add its
  public name to `ALLOWED_HOSTS` in open mode, and set `TRUST_PROXY` to the proxy's address.

**Behind Cloudflare Tunnel or a reverse proxy, set `TRUST_PROXY`.** Without it the server believes
no forwarded header (`X-Forwarded-For`, `CF-Connecting-IP`, `X-Forwarded-Host`, `X-Forwarded-Proto`),
because anyone on your network could send them. Set it to the address the proxy connects from, as
the server sees it: for `cloudflared` running in Docker on the same machine, usually the Docker
network gateway or the cloudflared container's address (for example `172.17.0.1` or a range like
`172.16.0.0/12`); for cloudflared or a proxy on another computer, that computer's IP. Use `private`
to trust any private address, or `true` only if nothing but the proxy can reach the server's port.
Hostnames that pass through a proxy that rewrites the Host header also need `ALLOWED_HOSTS`.

Keep `TRUST_PROXY` as narrow as you can: the proxy's own address, not `private` or `true`, when
anything else on your network can reach the server's port. Everything it covers is believed about the
visitor's address, so a broad value lets any computer on the LAN pick a new address for each password
try (the server-wide cap above still applies). With `true`, if the server's port can also be reached
directly (not only through the proxy), anyone whose connection arrives from a private address (another
machine on your network, some Docker port mappings) can send an `X-Forwarded-For` with a private address
and skip the server-wide cap entirely (from a public address that claim is not believed); the server
prints a warning at startup when `TRUST_PROXY` is `true`. List the proxy's address instead, or make sure the port isn't published directly. A forwarded `X-Forwarded-Host` is never used instead of
the Host the connection carried: both must be names the server answers to, so even a broad value
can't be used to get past the open-mode name check.

`TRUST_PROXY_HEADER` says which header names the visitor, and only that one is read:
`x-forwarded-for` (the default; its last entry, the one your proxy added) for nginx, Caddy, Traefik
and most proxies, or `cf-connecting-ip` when `cloudflared` connects straight to the server. Don't use
`cf-connecting-ip` behind another proxy: nginx, Caddy and Traefik pass a `CF-Connecting-IP` header the
visitor sent straight through.

Sessions through Cloudflare last as long as your Access application's session duration (up to a
month). When it runs out the app shows **Sign in again to sync** and keeps changes on the phone
until then.

## Updating

With the published image: Unraid **Update**, Synology **Image › Update**, or
`docker compose pull && docker compose up -d`. Built from source: replace the source folder and run
`docker compose up -d --build`. Phones connected
to the server show **Update ready** the next time they sync; one tap loads the new screens.
Native parts of the app (tap-to-pay capture, notifications) still update through the app store.

## Other settings

| Variable | Default | |
|---|---|---|
| `TZ` | UTC | Time zone for the 03:00 backup and reminders |
| `KEEP_DAYS` | 14 | Days of backups kept in `data/backups/`: one nightly copy per day (`budget-daily-YYYY-MM-DD.db`, overwritten if taken again that day), and manual/safety copies are removed after this many days (the newest 3 always stay) |
| `REMIND_HOUR` | 8 | Hour for "bill due today" push to *browsers* (the app schedules its own) |
| `AUTH_MODE` | open | `password` (recommended: server password + phone pairing; with the two Cloudflare settings below, Cloudflare sign-ins work too); `open`; `cloudflare` (require an Access token on every request, which blocks the home address); `local` (LAN testing) |
| `CF_ACCESS_TEAM`, `CF_ACCESS_AUD` | — | Verify Cloudflare Access tokens. With `AUTH_MODE=password`: also accept Cloudflare sign-ins (home and away together). With `AUTH_MODE=open`: requests through your Access application are answered whatever their hostname |
| `TRUST_PROXY` | — (trust nothing) | The reverse proxy or Cloudflare Tunnel (`cloudflared`) in front of the server, so its forwarded headers are believed: the visitor's address for the sign-in limits, and the address the browser used. Comma-separated IP addresses and IPv4 ranges (`172.17.0.1`, `10.0.0.0/8`), `private` (any private or loopback address), or `true` (anyone: only when nothing but the proxy can reach the port) |
| `TRUST_PROXY_HEADER` | x-forwarded-for | Which header a `TRUST_PROXY` proxy names the visitor in: `x-forwarded-for` (last entry) or `cf-connecting-ip` (`cloudflared` straight to the server, no other proxy) |
| `ALLOWED_HOSTS` | — | `AUTH_MODE=open` and `local` (and password mode before its password exists): extra names the server answers to besides IP addresses, `localhost`, single names and names ending in `.local`, `.lan`, `.home.arpa`, `.internal`, `.localdomain`, `.home`, `.intranet`, `.corp` or `.private`, comma-separated (`budget.example.com`, `*.example.com`; `*` turns the check off). Also accepted as where the server's own pages were opened from |
