# WEC public timing pilot

The pilot reads `https://storage.googleapis.com/ecm-prod/live/WEC/data.json`, the JSON feed linked by FIA WEC's public live timing page. It captures the current public snapshot and exposes it on the Pi at `/api/wec/current`; the WEC page is `/wec.html`.

The collector checks the public object every five minutes while no session is in progress, and every ten seconds while the feed reports an active session. It uses lightweight HEAD requests to spot a changed object and only downloads/archives a new snapshot when its ETag or Last-Modified header changes. Snapshots are gzip-compressed and retained for 90 days under `local-data/wec-history/`. The public page shows both the source's Last-Modified time and the Pi's last check, so a finished/stale snapshot cannot look live.

This is a pilot of the public timing feed, not the richer FIAWEC+ Live Timing Pro stream. It does not sign in, access subscriber endpoints, or bypass a paywall. There is no live WEC session at initial setup, so true live updates can only be confirmed during an event.

On the Pi, `openf1-wec-public-feed.service` runs the collector independently from the F1 MongoDB capture. It writes one atomic current snapshot for the dashboard and an append-only, compressed history per WEC session.
