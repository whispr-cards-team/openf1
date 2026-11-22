# OpenF1 Pitwall

A race-weekend dashboard for desktop and phone. The Pi pilot runs at
**https://openf1.gkcs.nl**. On the local network it is also available at
http://192.168.1.10:3050.

## Use

1. The first screen is a labelled synthetic Zandvoort demo.
2. Choose a season and select **Laad OpenF1-data**. Select a Grand Prix and
   then a practice, qualifying, sprint or race session.
3. Scrub the timeline or play at 1×, 5×, 20× or 60×. The initial view is 65%
   through the available session; **Naar einde** shows its latest data.
4. Select up to two drivers in the timing table to compare completed laps.
5. Select **Vernieuwen** to retrieve newer data. This pilot does not
   automatically follow an ongoing race.

Race order comes from recorded position updates. Practice and qualifying
show the fastest completed laps at the chosen time. Qualifying combines
all phases; this is **not the official Q1/Q2/Q3 classification or starting grid**.
The chart includes pit laps; hollow markers identify pit-out laps.

For actual sessions the track outline comes from a recorded lap. Its orientation
may rotate to fit the display. Driver dots use buffered recorded GPS measurements. The viewer fetches reusable
176-second blocks, preloads the next block, and interpolates only between nearby
samples (up to two seconds apart). Up to four blocks stay in browser memory;
seeking within them is immediate. The replay clock waits when its next block is
still loading, keeping the dots and timing data together. Missing GPS is never
extrapolated through long gaps. Loading or unavailable data is labelled on the map.

Historical data is available without credentials. Live sessions require
[OpenF1 access](https://openf1.org/); their API window includes the period around
the session. This pilot accepts a bearer token through `OPENF1_TOKEN` or a
self-hosted API through `OPENF1_UPSTREAM`. No live credentials are configured.
The public pilot exposes public historical data only. Before adding paid
credentials, decide who may use that feed and restrict access accordingly.

## Install the phone app

Open **https://openf1.gkcs.nl** in your phone browser.

- Android/Chrome: choose **Installeer app**, or use the browser's install menu.
- iPhone/iPad: Safari → Share → **Add to Home Screen**.

This is an installable Progressive Web App, using the same source as the website.
It is not an App Store or Play Store binary. The shell and synthetic demo work
offline after the first successful HTTPS load. Actual session data requires a
connection; the service worker deliberately does not cache API responses.
Physical-device installation still needs to be performed on the user's phone.

## Local development

Python 3.10+ serves the app without runtime dependencies or MongoDB:

```sh
python3 pilot/server.py
# http://localhost:8080
```

Node 22.13+ is needed only for development checks:

```sh
cd pilot
npm ci
npm run lint
npm test
python3 -m unittest discover -s tests -p 'test_*.py'
npx playwright install chromium
npm run test:browser
```

Browser tests use an existing server on port 8080, or launch one. Set
`PILOT_TEST_URL` to check an already deployed URL. An optional
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` selects an installed Chromium executable.
The workflow in `.github/workflows/pilot.yml` runs the checks and a container build.

## Pi deployment and rollback

The existing ingestion/API/MongoDB/MQTT compose project is independent of this
pilot. Its files and services are not modified.

```sh
pilot/deploy.sh pi@192.168.1.10
```

The script verifies the source, copies the runtime files to
`~/docker/openf1-pilot/releases/<content-hash>`, builds an immutable image tag,
starts a candidate without a published port, checks its health, and promotes
that same image through Docker Compose. The Pi's default bridge is intentional:
its predefined Docker subnet pools are exhausted. Port 3050 binds only to
`192.168.1.10`. A deployment lock serializes promotions.

The container runs as UID 65534, with a read-only filesystem, dropped
capabilities, 192 MiB memory and 0.75 CPU limits. Cache storage is memory-only,
bounded to 48 MiB / 128 entries. Archived location blocks are cached for 15 minutes, and larger API responses
are compressed for delivery. Upstream requests are serialized at least
2.1 seconds apart, shared across clients. HTTP 429 pauses upstream requests for
30 seconds. No new database, persistent session store, queue or scheduler is used.

`current-release`, `previous-release` and image IDs in `receipts/` identify
promotions. A failed post-switch health check restores the previous image when
one exists. A first-ever deployment has no previous release to restore.
Existing release directories and images are retained; they are not pruned by
the deploy script. Compose replacement has a short interruption on this pilot.
To manually restore the previous release:

```sh
ssh pi@192.168.1.10
cd ~/docker/openf1-pilot
PILOT_RELEASE=$(cat previous-release)
export PILOT_RELEASE
docker compose --env-file .env -f "releases/$PILOT_RELEASE/compose.yml" up -d --no-build
# Check /healthz and update current-release after validating the restoration.
```

The optional `~/docker/openf1-pilot/.env` holds upstream settings and is never
synced from the checkout or included in the image. Do not commit tokens.

### HTTPS route

`deploy/nginx.conf` defines the `openf1.gkcs.nl` route. The Pi already has DNS
pointing to it and a valid `*.gkcs.nl` certificate renewed by Nginx Proxy Manager.
The private key remains in its existing mount. The supported custom HTTP
include loads the pilot server; this separate custom route is not listed in
the NPM proxy-host UI.

```sh
pilot/deploy/enable-https.sh pi@192.168.1.10
```

This preserves existing includes, validates the complete Nginx configuration,
and reloads Nginx. To remove only the pilot's public route, remove
`include /data/nginx/custom/openf1-pilot.conf;` from NPM's
`/data/nginx/custom/http.conf`, validate with `nginx -t`, then reload Nginx.
Keep the wildcard certificate in place because other sites use it.

## Verification and design decisions

See [ALCHEMY.md](ALCHEMY.md) for the bounded requirements, route, decisions,
verification mapping and remaining limits. Browser automation covers desktop
and phone layouts, all five demonstration sessions, replay, selection,
upstream failure, offline startup, and automated accessibility checks.
It supplements manual visual review; it does not establish full accessibility
conformance, native iOS behavior, or performance during a real live race.
