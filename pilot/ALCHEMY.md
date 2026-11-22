# Pitwall pilot decision and verification record

Date: 2026-11-22. Audience: maintainers of this pilot. This is the canonical
record for the new increment; it supersedes no earlier product decisions.
Source: the user's request for visual practice, qualifying and race coverage
through an app and website, using the Pi; their subsequent instruction specifies
`pi@192.168.1.10` and its Docker directory. Existing implementation evidence:
root `README.md`, `docker-compose.yml`, the query API's published routes.
Provider contract: https://openf1.org/docs/ (checked during implementation).

What I found: the repository provides ingestion and an API, with no fan-facing
interface. The designated Pi already has Docker, public DNS and wildcard TLS.
Why it matters: one small deployable can deliver the website and installable
phone app without duplicating the ingestion system or adding MongoDB to the pilot.
Do this first: use the pilot URL, load an archived weekend, select a session,
and compare drivers at a chosen replay time.
What I did not check: a physical phone installation, Safari/WebKit behavior,
paid live access, official qualifying-phase classification, sustained public
traffic or full WCAG conformance. Functional correctness is checked only for
the bounded oracles below, not for every possible OpenF1 session.

## Grounding

Subject: visual F1 weekend pilot. Mode: conversational. Decision: GROUNDED
for explicitly requested outcomes; PROVISIONAL for reversible implementation
choices (PWA, replay controls and the exact screen composition).
Actor: the requesting F1 viewer; operational actor: the Pi owner.
Source confidence: high for app/website/session coverage/Pi; medium for PWA and
visualization choices, communicated before implementation. Priority: must.
No business-impact hypothesis is asserted; this is an explicitly commissioned
pilot. Post-pilot usefulness remains unmeasured, not implied by a successful build.

| Requirement | Basis / completion conditions | Implementation and verification anchor |
| --- | --- | --- |
| `session-selection` | User / choose a season, weekend and available practice, qualifying or race; selected session is visible | `web/app.js:loadCatalog`, `renderSessions`; browser session-selection test; actual 2025 session catalog |
| `session-timing` | User + interpreted visualization / show completed lap times and recorded race positions; replay excludes future observations; compare two drivers | `web/timing.js`, `renderComparison`; seven timing unit tests and browser replay/selection tests |
| `circuit-view` | Interpreted visual representation / real circuit outline and timestamped recorded locations; empty windows do not fabricate positions | `normalizeTrack`, `loadTrack`, `loadSnapshot`; coordinate unit test, provider smoke and visual review |
| `phone-app` | User; PWA interpretation / desktop and phone layout, standalone manifest, local shell/demo available offline after HTTPS load | `index.html`, manifest, icons, `sw.js`; desktop/phone browser tests including offline startup |
| `pilot-host` | User / one container under `~/docker/openf1-pilot`, website reachable, deployment has bounded health checks and rollback input | `compose.yml`, `deploy.sh`, HTTPS custom route; candidate/container/HTTPS health checks |
| `data-integrity` | Interpreted aspect across all five capabilities / distinguish synthetic from real; surface failures; validate bounded read queries; retain no API data on disk | `server.py`, `notice`, `sw.js`; Python HTTP/error/cache tests, browser upstream failure test, architecture lint |

Quality sweep: functional suitability → selection/timing/circuit; interaction
and inclusivity → phone-app + labelled controls/focus/reduced motion; performance
and coexistence → pilot-host resource/cache/quota limits; reliability → explicit
partial/empty/error states and rollback; security → bounded read-only proxy,
fixed upstream, textContent for provider strings, CSP, no client token; maintainability
→ pure timing projections and standard-library transport; flexibility → PWA and
configurable upstream. Safety: not applicable to a non-control fan dashboard.
Unknown audience size and sustained-load behavior are pilot limits owned by the
maintainer, not invented availability promises.

## Decision trail

| Stage | Skill | Decision | Evidence / hand-off | Files/checks | Next action or skip rationale |
| --- | --- | --- | --- | --- | --- |
| Grounding | requirements-grounding | GROUNDED + reversible assumptions | User request and Pi clarification | Requirements above | One coherent viewing pilot |
| M | functionality-complexity-tradeoff | BUILD-minimal | Requested visual outcomes; no existing interface | Worth record below | One PWA, no native clients or new datastore |
| Topology | requirements-topology | STABLE | Six canonical slugs | Typed relationships below | Derive order |
| Readiness | implementation-readiness | PARTLY-READY | Archive API and Pi available; phone installation is user-side | Bounds below | Build reversible pilot; expose exact limits |
| Companion obligation | test-strategy | PARTIAL | Future leakage, wrong order, source failure, mobile overflow, offline behavior | Risk portfolio below | Preserve oracles through implementation |
| Companion | infrastructure-fit | CHOOSE | Existing ARM64 Pi, Docker, TLS; no owned session data | Docker inspection, provider queries | One stateless container |
| A | architecture-guidelines | Proceed | One capability with pure timing core and I/O at edges | `pilot/` | No imports into upstream ingestion internals |
| L | morphogenetic-architecture | PLACE, Rapid | One new cohesive Pitwall capability; no moved boundaries | Declared static edges below | Keep closure acyclic |
| C | structural-simplification | Proceed with explicit cost | One requested new deployable | Structural ledger below | Avoid duplicate native app/backend |
| E | architecture-as-code | Add config | Pure model must not import UI, demo or worker | ESLint config + negative control | Ship boundary check with code |
| Companion portfolio | test-strategy | PARTIAL | Automated critical journeys plus real-provider backstop | Tests below | Physical-device/live gaps remain explicit |
| H | defect-shift-left | Proceed | Syntax/import rules → lint; time semantics → unit; wire semantics → HTTP; screen → browser; Pi → candidate smoke | CI + deployment gates | Fail before promotion when possible |
| Companion | ci-cd-reliability-architecture | Proceed for pilot | Content-addressed image; candidate probe; retained rollback input | `deploy.sh`, `compose.yml` | Final HTTPS and provider smoke |
| Follow-through | requirements-traceability | PARTIAL | Code/test/provider/deployment links | This record and release receipt | Phone installation/live remain unverified |
| Y | system-optimization | Not run | First increment has no representative use baseline | `docker stats`, request logs, release receipts | Reopen after first representative weekend: measure memory, upstream calls, cache hit rate, page/session load latency and build/image storage |
| Data migration | evolutionary-database-design | Not run | No existing schema or payload changes; raw OpenF1 arrays retained; no owned persisted data | API pass-through + ephemeral cache | No migration required |
| Other core/triad work | other Alchemy skills | Not run | No audit, consolidation, removal or named triad request | Scope review | No unrelated expansion |

Scope: Pitwall viewer and Pi pilot only. Mode: Design. Dispatch: ADAPTIVE.
Companions run: frontend-design, sites (local repository/Pi hosting path),
test-strategy, infrastructure-fit, ci-cd-reliability-architecture,
requirements-traceability. Execution: single-agent; the UI, data boundary and
pilot delivery share one unmerged contract; no supervised agent runtime was
available. No independent chats were started. Blocking stage: none for this
bounded pilot. Decision: Proceed. Native-store clients, paid live access and
official qualifying-phase results are outside this increment.

### M: necessity and worth

Subject: one visual viewer. Mode: Prospective. Necessity: Pass; the inspected
repository exposes raw data but cannot provide the user's viewing workflow.
V: U=2 (explicit viewing need), F=2 (repeats per requested session), R=1
(one named pilot viewer), I=1 (raw JSON and existing external viewers are
alternatives). These are estimates from the request, not measured adoption.
Confidence V: Medium. Cost: Maintenance=1 (small independent test surface),
Risk=1 (read-only public historical data), Evolution=1 (provider shape at one
edge); Confidence C: Medium. Structural costs follow C below. Outcome evidence:
none; no product-impact claim. Decision: BUILD-minimal under the user's explicit
build authorization. Revisit when the first full weekend is used: reassess
whether live following, native packaging or phase classification is required.

Forcing answers: a viewer opening a historical session is a concrete reachable
workflow; no current layer renders it; a long-lived read-only server and browser
satisfy the cache/PWA prerequisites. One shared responsive UI is the smallest
alternative covering phone and desktop. New vocabulary is limited to replay
cursor and source mode. The only new runtime edge is the viewer's documented
OpenF1 HTTP contract. A failure leaves a labelled demo or error and affects no
existing ingestion state. Deleting the pilot later removes its container and
route with no data migration; never building it leaves the requested workflow
unavailable. Documentation alone cannot render the session.

### Topology and readiness

Decision: STABLE. Canonical source: six rows above. Typed edges:
`session-timing depends_on session-selection`,
`circuit-view depends_on session-selection`,
`circuit-view depends_on session-timing` (a completed lap supplies its outline),
`phone-app depends_on session-timing` (the admitted phone increment hosts this
viewer), `pilot-host depends_on phone-app` (a deployable viewer must exist).
`data-integrity constrains` each of the other five nodes. The latter two
prerequisites and the aspect edges are explicit implementation-scope inferences,
not universal domain rules. Graph size: 6 nodes / 10 edges. Cycle: Pass by
inspection. Aspect coverage: Pass. Retired: none. Blocking issues: none for the
bounded archive pilot. Repository graph gate: not configured; six-node graph
reviewed here rather than adding a separate requirements toolchain.

Dependency order: data-integrity constraint, session-selection, session-timing,
circuit-view, phone-app, pilot-host. Decision: PARTLY-READY. Prerequisites:
read-only historical HTTP API, known Pi SSH identity, Docker and existing TLS.
Smallest increment: select and replay one weekend from desktop or phone,
deployed as a removable pilot. Revisit on failed API compatibility, failed Pi
probe, or a requirement for paid live or native-store distribution. The single
aspect applies to each capability: validation/source/error handling at the
transport/UI, no invented data in projections, no API cache in the worker,
resource/secret isolation in the container. Physical-device acceptance remains
an explicit validation gap, not an implementation prerequisite.

### A / L / C / E

A — Decision: Proceed. Principles: minimalism, functional core, integration,
concurrency and fail-fast. `timing.js` is pure; `app.js` owns per-tab view state,
request generations and abort handling; `server.py` owns fixed-upstream I/O and
one globally locked bounded cache. Session drivers/laps are hard dependencies;
weather/stints/messages/positions are best-effort and reported if unavailable.
Partial enrichment is allowed, mixed-session responses are rejected by generation.
Enforcement: forbid timing → UI/demo/worker; browser transport crosses only the
public read-only API. No existing subsystem is migrated.

L — Subject: Pitwall capability. Mode: Design. Analysis mode: Rapid. Selection
reason: one new cohesive capability, bounded placement with no restructuring.
Decision: PLACE. Declared topology: racing/viewing / capability / consumer,
with a co-deployed infrastructure adapter for the HTTP transition; inbound
interface is `/` and the manifest, outbound contract is the public OpenF1 API.
Internals: UI → timing, UI → demo; the worker is independent; adapter uses only
Python standard library. Position legality: Pass. Observed fields: static imports
and explicit HTTP calls; no history/pressure claim. Static cycle: Pass.
Runtime cycle: replay interval owned by the tab, stops at session end, user
pause, session switch or document hide; snapshot requests are single-flight.
Boundary evidence: independent viewer lifecycle and one documented API; no
existing boundary changes. Enforcement: the forbidden edges above. Verification:
ESLint including an intentionally forbidden timing → UI import.

C — Decision: Proceed for the externally requested new capability. Baseline:
existing API/ingestion system without a viewing client. Subsystem-kinds Δ=+1
(browser/PWA capability), Dependency-edges Δ=+1 (viewer → public API),
Max-chain-depth Δ=+1 (viewer precedes the existing API path), Subsystem-count
Δ=+1 (one co-deployed viewer). Internal module imports are not counted as
independent deployed subsystems. Cycle: Pass. Trade-off: new user-facing
functionality necessarily adds structure. Non-structural gates: bounded read-only
API, explicit source labels, resource limits and rollback; phone install not
physically verified. No abstraction with a speculative second consumer is added.
Complexity Warning: all four structural deltas increase versus having no viewer.
A simpler alternative is raw API JSON, which does not meet the user's visual
app/website request. Separate native apps plus a new database/backend would
cost more and are deferred. Twelve-month removal needs no schema migration.

E — Scope: `pilot/`. Stack: JavaScript. Input: A/L handoff. Decision: Add config.
Config files: `eslint.architecture.mjs`, `eslint.config.mjs`. Subsystems: model,
demo, UI, worker, web catch-all, tests, exact root config files. Forbidden edges:
model → other modules; demo → other modules; production → tests. Dynamic imports
must be literal, model cannot access browser I/O globals, unclassified files fail.
Verification: normal lint passes across all nine JavaScript files; stdin timing → UI negative control fails on
`boundaries/dependencies`; an unregistered source file fails `no-unknown-files`. `mode: file` is retained despite the plugin's
warning because root/facade classification needs it. Python has no internal
cross-package imports; no Python import-graph assembler is introduced.

## Test portfolio and H hand-off

Obligation pass: PARTIAL before architecture. Portfolio pass: PARTIAL after
accepted boundaries: critical paths have executable evidence; physical iOS,
paid live access and sustained public traffic remain outside the evidence.

| Risk / criterion | Oracle and smallest sufficient technique | Executed source | Residual blind spot / earliest stage |
| --- | --- | --- | --- |
| `session-timing`, `session-replay` | Exact expected ranking, time rounding, completed-lap cutoff, stint bounds; deterministic unit examples | `tests/timing.test.js` | Official Q1/Q2/Q3/deleted-lap adjudication excluded; unit stage |
| `data-integrity` | Concurrent identical queries make one real HTTP call to fixture server; auth/quota failures are errors, provider no-results is empty | `tests/test_server.py` | Actual provider query separately checked; HTTP integration stage |
| `data-integrity` safety | Fixed endpoint/filter allowlist; bounded location windows; directory traversal rejected; CSP and install assets served | Python HTTP tests | Public traffic saturation unmeasured; boundary/static + HTTP stage |
| `session-selection`, `phone-app` | Five session controls, two selected drivers, cursor advances, no horizontal overflow, offline shell/demo, upstream error stays labelled | `tests/browser.spec.mjs`, desktop and 390 px phone | Physical touchscreen/OS installation not tested; browser stage |
| `phone-app` accessibility | Axe checks on both layouts; keyboard focus retained through timing rerenders; reduced-motion CSS and semantic labels | Browser tests + visual review | Full screen-reader/usability audit not claimed; browser stage |
| `circuit-view` real boundary | Actual archived circuit samples normalize into SVG, returned snapshot retains recorded timestamp | Real 2025 session smoke through deployed proxy | Other circuits and every missing-data variant not exhaustively checked; provider integration |
| `pilot-host` | Candidate artifact serves `/healthz`; same image binds pilot port; trusted HTTPS returns health; failed health restores existing release | Deploy script and Pi receipts | Rollback branch is implemented; destructive failure injection not done on shared Pi; candidate/pre-deploy then deployment stage |

CI/CD — Decision: Proceed for pilot. Strategy: one permanent pilot on the Pi.
Artifact: content hash tag and recorded immutable Docker image ID, with pinned
Python multi-architecture base. Build/test/lint/browser checks precede promotion.
Preflight: ARM64, memory, disk, used ports, subnet-pool limitation and TLS/DNS
were inspected. Rollout: candidate without traffic, then in-place Compose replace.
Zero-downtime: no; the pilot has a short replacement interruption. Rollback:
restore previous image on failed bounded health verification; retain previous
release directory. No production environment is implied. Owner handoff: user
owns the Pi and URL; deployment commands and removal are in README. No schema,
auth store, personal data, backup/erasure/tenant-isolation path is introduced.

## Trace and completion boundary

Decision: PARTIAL. Canonical source: the six requirements above. All six have
implementation anchors. Executed proof covers the bounded automated oracles
and Pi/provider smoke; phone installation, paid live and full cross-browser
validation are not marked verified. No stale IDs or replaced criteria.
Representation gap: actual session data is projected from OpenF1 rather than
persisted; this remains intentional until offline real-session replay is admitted
as a new requirement. Reverse-trace rationale: CI, boundary config, health and
release scripts are operations evidence for pilot-host/data-integrity.
No outcome hypothesis is marked supported merely because the software works.

Completion boundary: pilot delivery. Exact source/image/environment identifiers
are recorded in `~/docker/openf1-pilot/current-release` and `receipts/<hash>.image`.
Evidence is current for this source snapshot; later code, upstream contract,
certificate, DNS or Pi changes require the affected checks again. No Git commit,
push, PR, production rollout or independent reviewer is claimed.

Release verification (2026-11-22): content release `7642afca75235def`, image
`sha256:fa30b8b4e69b4a20756de4a8f4bcc59f87fc7a3175e7ae9617ae62a1dbbb0984`,
Pi `192.168.1.10`, container `openf1-pilot-pitwall-1`: healthy.
Seven Node unit tests, five Python HTTP/cache tests and ten desktop/phone browser
tests passed. ESLint, Ruff, Black, shell syntax, whitespace checks and npm audit
passed (zero reported vulnerabilities). HTTPS health returned 200 with normal
certificate verification. The deployed browser confirmed secure context and a
ready service worker. Source shell size: 57,172 bytes before HTTP compression.
Pre-data idle container measurement: 14.55 MiB / 192 MiB, 0.02% CPU; this is
not a sustained-load baseline. GitHub CI is configured but was not triggered
from this uncommitted worktree. Physical device install remains user-side.
Deployed real-provider check: Zandvoort 2025 race, Practice 1 and qualifying
each returned 20 driver rows and 20 recorded location dots. The circuit outline
was sourced from provider coordinates, snapshot timestamps matched the selected
cursor, and no browser page errors occurred. No representative user-outcome
measurement is inferred from these technical checks.


## Replay correction: buffered GPS playback

User-reported defect: dots lagged and disappeared during replay. The four-second
location snapshots were fetched after advancing the clock; at 20×/60× the clock
outran both the snapshot and its 25-second visibility cutoff. The initial
provider smoke only checked a paused cursor and did not exercise continued
playback over a slow network. This section supersedes the snapshot behavior and
its validation claims above. Scope: isolated viewer behavior, no subsystem move.

The viewer now fetches aligned 176-second blocks with two seconds of overlap
on both edges (180 seconds total), indexes per-driver GPS samples, prefetches
one block ahead and keeps at most four blocks. Binary-search lookup and local
interpolation follow the actual replay cursor; interpolation never bridges a
measurement gap over two seconds and samples older than four seconds disappear
as genuinely missing data. A slow next block holds the clock at the current
buffer edge rather than hiding every car while advancing time. Scrubbing back
uses the retained blocks. Requests remain single-flight and session generations
reject late responses. Historical windows cache for 15 minutes under the same
bounded server cache; gzip reduces transfer size. No persistence or endpoint
shape changes were introduced. The shell cache is updated to v2.

Regression oracles: actual API-shaped browser fixtures delay the next block
for 1.6 seconds at 60×; dots must move, stay present through the boundary, the
clock must wait for data then resume, and seeking back must reuse the earlier
block. Pure timing tests cover aligned windows, indexed interpolation and real
measurement gaps. Physical source GPS outages remain explicit missing data.

Replay-fix verification: release `8783d7fcef7967eb`, image
`sha256:7c50c4025aab667e84b718312c3afaca6173c23ba28bf7ac79800941313788e9`,
Pi container healthy. Ten timing/unit tests, twelve desktop/phone browser tests,
and six HTTP/cache tests pass, as do ESLint, Ruff, Black and whitespace checks.
The deployed actual Zandvoort 2025 race replay ran at 60× from 01:06:27 to
01:25:40: 80 samples at 250 ms intervals, zero empty maps, 78 position changes,
two buffer-wait samples, no browser errors. Ten actual location block responses
returned 200 with gzip delivery (about 181–199 kB each). The v2 service worker
was verified over trusted HTTPS. This supersedes the earlier paused-only smoke
as evidence for continuous replay; it does not imply an absence of genuine GPS
outages in other sessions or indefinite performance under concurrent users.
