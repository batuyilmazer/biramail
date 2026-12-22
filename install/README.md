# Self-hosting biramail

One command on a fresh Linux server (2 GB RAM, Docker or nothing yet):

```sh
curl -fsSL https://raw.githubusercontent.com/batuyilmazer/biramail/main/install.sh | sudo sh
```

The installer checks the server (Docker, memory, disk, free ports, outbound port 25), installs
the `biramail` command, and starts the setup wizard. The wizard asks for your domain and writes
the install folder (`/opt/biramail`). Without questions, for scripts and AI agents:

```sh
curl -fsSL .../install.sh | sudo sh -s -- --domain example.com --yes
```

## What you need

- A domain whose DNS you control. `biramail dns` prints every record; with a Cloudflare API
  token (`Zone.DNS` edit) `biramail dns --cloudflare-token <token>` creates them.
- Reverse DNS (PTR) of the server's IP set to the mail host (`mail.example.com`), at your
  hosting provider.
- Outbound port 25. Many providers block it until you ask.
- Free ports 25, 80, 443, 465, 587, 993, 995 (or an existing Traefik, see below).

## The `biramail` command

| Command | What it does |
| --- | --- |
| `biramail setup` | Asks again (Enter keeps the current value) and rewrites the config; secrets stay |
| `biramail up` / `down` / `restart` | Start or stop the stack |
| `biramail status` / `logs [service]` | Containers and their logs |
| `biramail doctor` | Checks DNS, reverse DNS, ports, TLS, HTTPS and blocklists, says how to fix each problem |
| `biramail dns` | DNS records: table, `--format zone` (BIND) or `--json` |
| `biramail update [--tag T]` | Pulls the app image, refreshes the compose files, restarts; rolls back if unhealthy. `--all` also updates PostgreSQL, Rspamd, Redis and the proxy images |
| `biramail upgrade-db [--to N]` | Moves the database to a newer PostgreSQL major version (see below) |
| `biramail backup` | Database, mail store and config into `/opt/biramail/backups/<time>` (keeps 7) |
| `biramail restore <folder>` | Puts a backup back |
| `biramail admin-token` | Prints the token for the panel at `https://<api host>/console` |

`setup`, `dns` and `doctor` take `--json`: one JSON document on stdout for scripts and agents.

## Install folder

```
/opt/biramail
├── .env                 compose settings: image, host names, proxy (COMPOSE_FILE)
├── app.env              service settings (see .env.example in the repository)
├── db.env               PostgreSQL password
├── docker-compose.yml   app, PostgreSQL, Rspamd + Unbound + Redis
├── compose.caddy.yml    built-in HTTPS (default)
├── compose.traefik.yml  an existing Traefik instead
├── compose.none.yml     your own proxy instead
└── Caddyfile
```

Your own compose changes go into `compose.override.yml`; the next `biramail setup` adds it to
`COMPOSE_FILE`. `update` replaces the shipped compose files and keeps changed ones as `.bak`.

## PostgreSQL major versions

PostgreSQL cannot open the data of another major version, so `.env` pins the version and its
volume (`POSTGRES_MAJOR`, `POSTGRES_VOLUME`) and `biramail update` never changes them. New installs
start on 19; installs from before the pin stay on 16 until you move them:

```sh
biramail update
biramail backup
biramail upgrade-db
```

It stops the service, copies the database into a new volume, compares the row count of every table
and starts the service on the new version. Sending servers retry mail that arrives meanwhile. If
anything fails, it goes back to the old version. The old volume is kept; the command prints how to
delete it.

`biramail update` does not replace the `biramail` command itself. If it has no `upgrade-db` yet:

```sh
docker run --rm --entrypoint cat ghcr.io/batuyilmazer/biramail:main /app/install/biramail > /tmp/biramail
sudo install -m 755 /tmp/biramail /usr/local/bin/biramail
```

After the upgrade, do not go back to a biramail version from before the pin: its compose file would
start PostgreSQL 16 on the old data.

## Proxy modes

- **caddy** (default): Caddy gets Let's Encrypt certificates for the API host, the mail host and
  `autoconfig`/`autodiscover`/`mta-sts.<domain>`; the mail ports use the same certificate.
- **traefik**: `biramail setup --proxy traefik --traefik-network proxy --traefik-entrypoint websecure
  --traefik-certresolver letsencrypt --traefik-acme-dir /path/to/traefik`. The mail ports reuse
  the certificate from Traefik's `acme.json`.
- **none**: the API listens on `127.0.0.1:3000`; put `cert.pem`/`key.pem` of the mail host into
  the `certs` volume yourself.

The mail ports wait for the certificate, so the first start works before DNS is ready; they open
a minute after the proxy gets the certificate.
