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

The circuit header and timing-table footer show **Ronde X / totaal** for
archived races. X is the lap currently in progress, rather than only the last
completed lap. The total is the maximum recorded race lap in the full dataset;
it represents actual recorded race distance, not a guessed scheduled distance.
An ongoing race without a known total shows `—`; practice and qualifying show
the current lap without implying a fixed session distance.

A purple flag marks the session's fastest completed lap in the timing table.
Its driver, time and lap number also appear below the circuit. The record follows
the replay cursor, disappears before the first completed lap, and updates when
a faster lap is completed. A tie retains the driver who set the time first.

Race order comes from recorded position updates. Practice and qualifying
show the fastest completed laps at the chosen time. Qualifying combines
all phases; this is **not the official Q1/Q2/Q3 classification or starting grid**.
The chart includes pit laps; hollow markers identify pit-out laps.

Below each best lap, **V** shows the gap to the driver immediately ahead and
**K** the gap to the leader, in seconds. Practice and qualifying compare the
best completed laps at the replay cursor. Races use OpenF1's recorded interval
measurements, never differences between fastest laps. A lapped car shows `+1L`
(or the recorded lap count); the leader shows `—`. Missing measurements or
samples older than twelve seconds also show `—`. Interval requests use the
same bounded replay windows as GPS, with a separate four-window buffer, so
unavailable interval data does not stop driver dots or playback.

Click a driver in the timing list or on the circuit to inspect **S1, S2 and
S3**, taken directly from OpenF1's measured lap-sector fields. The inspector
defaults to the last completed lap; its picker also offers earlier laps and
the current lap. Sectors that have not finished at the replay cursor, or whose
measurements are missing, show `—`. The demo labels its synthetic values.
The inspector floats above the dashboard without
moving its panels and closes with its × button or Escape.

During races the inspector identifies the car ahead and its recorded interval.
A pace projection estimates laps to a **one-second gap**, using the median
pace advantage across the last three consecutive lap numbers completed by
both cars. It excludes pit-out laps, observed pit-in laps and laps affected by
caution flags or recent safety-car messages. No estimate is offered without
fresh numeric interval data, comparable recent laps, or a usable lap deficit.
Current caution or safety-car periods suppress the projection. The estimate
assumes unchanged pace, and never promises an overtake. When the archived race
distance is known, a projection beyond the remaining laps is identified.

Flag warnings follow the replay cursor. Yellow and double-yellow warnings paint
the affected **timing sector 1, 2 or 3** solid yellow on the circuit, with a
matching warning and card border. The sector boundaries use the reference
lap's measured S1/S2 completion times and its recorded GPS distances. Source
flag locations are matched geometrically to that lap, then translated into
the affected timing sectors. An incident at a timing boundary can colour both
adjacent sectors. Source flag-zone numbers are never presented as timing
sectors, including in the Race Control messages. The demo uses three explicit
synthetic timing sectors: yellow in S1 at 10:10 and double yellow in S2 at 20:00.

When a timing boundary or the source location cannot be established, the app
shows a general yellow warning with an unknown sector instead of inventing a
location. Track-wide yellow colours the whole circuit. Highlights follow the
same smoothed path as the underlying circuit and do not move any panels.

Red flags colour the whole circuit red and show a prominent session
interruption overlay inside the circuit card, without taking up layout space. A sector clear or general “track clear” message does not
clear red; the banner stays until the recorded green/restart signal. Moving
the replay backwards reconstructs the flags for that earlier time. The demo
includes yellow sector 1 at 10:10, red at 15:00, restart at 18:00 and double
yellow sector 2 at 20:00. These demo events remain explicitly synthetic.

For actual sessions the circuit line comes from location samples in that
session. These are approximate OpenF1 positions, not a surveyed circuit map.
The viewer tries up to three fast non-pit-out laps and requires a complete,
chronologically sampled loop: at least 30 points, samples near both lap
boundaries, no gaps over two seconds, no large coordinate jumps, and endpoints
within six percent of the bounding-box diagonal. If no candidate qualifies,
the map explicitly reports missing geometry rather than joining a broken lap.

The same transform projects the track and driver dots. Subpixel simplification
removes straight-line noise within 0.6 map units. In bends, quadratic pieces
meet at shared midpoints with aligned tangents. Long source edges (over 80 map
units) keep an explicit straight middle, trimming at most 14 units per end.
Corner rounding stays inside the source control triangle; its deviation from
the simplified polygon is capped at six map units, less than half the road
stroke. Start/finish is an approximation from the recorded lap boundary and
is drawn across its local direction, rather than at a fixed angle. The demo
remains explicitly schematic. Driver dots use buffered recorded GPS measurements. The viewer fetches reusable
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

## Screen mode

Choose **Schermmodus** in the header (the fullscreen icon on a phone) to show
only the main dashboard. The timing list, circuit, lap/total, fastest lap,
flag overlays, weather and recent race-control messages fit into the viewport.
The menu, weekend picker, descriptive notice, comparison chart and footer are
hidden. All drivers stay visible: short or narrow screens use two timing columns.
Recent messages are limited to the complete items that fit, without scrolling.

The viewer uses browser fullscreen when available after the button is clicked;
otherwise the same layout fits the browser window. **Esc** or the **×** button
returns to the normal page. Replay and driver selection keep their current state.
The URL parameter `?screen=1` opens this mode directly, also after an offline
reload of the installed shell. A fresh page still starts with the labelled demo;
select a real session before enabling screen mode to keep watching that session.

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
