# OpenF1 race capture pilot

The Pi checks the OpenF1 calendar every five minutes and starts capture 90 minutes before each scheduled F1 race. It caches the schedule for up to 12 hours so a temporary API outage does not stop an already known race from starting. The capture uses the upstream real-time ingestor pinned to `upstream.ref`.

MongoDB 4.4.18 stores the normalized records persistently in `data/mongo`; this Pi uses an ARMv8.0 CPU, while current MongoDB images require ARMv8.2. The local read API is bound only to the Pi's Docker bridge at `172.17.0.1:8001`; the Pitwall backend uses it for the captured session and falls back to the public API for other sessions. No F1TV token is configured, so optional car telemetry is not collected.

The persistent timer is `openf1-race-scheduler.timer`. Logs are available with `journalctl -u openf1-race-scheduler.service` and `journalctl -u openf1-race-capture.service`. The collector runs until the upstream feed has been quiet for 90 minutes; records remain on the Pi afterward.
