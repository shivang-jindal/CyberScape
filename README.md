# CyberScape

> **Network resilience workbench with observed RIPE RIS route data and explicit tabletop models.**

[![CI](https://github.com/shivang-jindal/CyberScape/actions/workflows/ci.yml/badge.svg)](https://github.com/shivang-jindal/CyberScape/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61dafb)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-4-lightgrey)](https://expressjs.com/)
[![Vite](https://img.shields.io/badge/Vite-6-646cff)](https://vite.dev/)

---

## What it is

CyberScape is a deterministic digital twin for internet infrastructure that you
can browse, compare, and stress-test. Every asset is a pure function of its
seed: topology, capacity, latency, peering, redundancy, exposure, and failure
domains all derive from the same 32-bit value. Share the seed and anyone
reconstructs the same network.

The repository is a complete open-source product:

- **Client** — React 18, Vite 6, TypeScript, Tailwind v4, React Router, TanStack Query
- **Server** — Express 4, Zod-validated API, structured logging, security middleware
- **Shared** — one Zod schema and constant catalogue for runtime and types
- **Engine** — pure functions, no database required, fully reproducible

## Sign-in and saved data

Google is the only sign-in method: the browser obtains a Firebase ID token
from a Google popup, and the API verifies it against Google's published keys
(signature, audience, issuer, `google.com` provider, verified email) before
creating or linking an account. Sessions are opaque random tokens in an
HTTP-only cookie; only their SHA-256 hashes are stored.

This is a public simulator, so **the simulator is not gated**. Overview,
catalogue, simulation, network observations, assistant and share links work
anonymously. Only saved studies require an account, and each study belongs to
the account that created it: another account gets a 404, never a peek.
Accounts and sessions live in `.data/auth.json` next to the workspace file
(override with `AUTH_FILE`), which keeps the repo's no-database architecture
intact.

Configure the Firebase project id on the API (`FIREBASE_PROJECT_ID`) and the
public web config for the client (`VITE_FIREBASE_*`). Without them the Google
button is disabled with an honest note instead of failing after a click.

## Resilience studies

CyberScape supports tabletop resilience planning. Create a named study with explicit assumptions and a seed, run an outage or rerouting exercise with that seed, and retain/export the resulting model report. Studies can be edited after creation, individual runs can be inspected, replayed, or removed, and the whole study exports as a Markdown report. The catalogue is a deterministic illustrative topology; it is not a live map of Internet assets or telemetry. Results must be validated against operator data before operational decisions. Studies are stored in `.data/workspaces.json` (override with `WORKSPACE_FILE`) on the server installation. Saving requires sign-in (Google only) and each study is scoped to the account that created it; the storage itself is still single-installation, not cloud collaboration.

---

## Current implementation and limits

The Observed Routes workflow queries the RIPE NCC RIPE RIS BGP State API for one AS and shows the response's route count, sampled routes, prefixes, origins, peers, query timestamp, and provider coverage note. It also groups prefixes by origin AS, so a prefix announced by more than one origin is visible as a triage signal (legitimate for anycast or CDNs, worth checking otherwise). RIPE RIS collector visibility is partial; this view is not a complete global routing table and does not identify hijacks or validate RPKI. The bundled atlas, analytics, assistant, and outage simulations use illustrative data and are not a live Internet infrastructure twin. Saved studies are stored on the local server installation.

Some sections below describe the original product vision and aspirational capabilities. They are not a claim that those functions are implemented. See [SPEC.md](SPEC.md) for the vision and this section for present behavior.

## Features

### Infrastructure atlas
1. **Asset catalogue** — 14 infrastructure assets, from subsea systems and IXPs to data centres and access gateways.
2. **Search and filters** — by free text, category, region, and lifecycle status.
3. **Risk ranking** — deterministic risk score derived from status and seed.
4. **Asset dossier** — summary, six metrics, a 12-point history, and related assets.
5. **Analytics overview** — totals by status and category, average risk, top five exposures.
6. **Shareable views** — encode the current asset and filters into a URL-safe token.

### Deterministic topology
7. **Seeded PRNG** — FNV-1a seed derivation plus Mulberry32, identical on every platform.
8. **Infrastructure archetypes** — backbone, subsea, metro, edge, satellite, exchange, data centre, access, and transit.
9. **Status model** — nominal, degraded, and critical assets with distinct risk behaviour.
10. **History series** — a comparable 12-period resilience trend per asset.
11. **Related-asset graph** — category neighbours plus cross-category discovery.
12. **Seed explanation** — the assistant describes exactly how the seed propagates.

### Simulation lab
13. **Six intervention scenarios** — cable cut, DDoS surge, BGP hijack, IXP outage, data centre failure, and traffic reroute.
14. **Intensity and horizon controls** — 0–1 intensity over 1–72 simulated hours.
15. **Impact scoring** — severity-weighted, bounded 0–100.
16. **Timeline projection** — availability, load, and risk at seven checkpoints.
17. **Cascade analysis** — affected assets with per-entity severity.
18. **Actionable recommendations** — three targeted steps per scenario.

### Assistant and integrations
19. **Intent-aware architect** — focuses assets, opens pages, and queues simulations from natural language.
20. **Structured API** — every capability is available headlessly under `/api/v1`.

### Resilience studies
21. **Editable studies** — rename a study, change its seed, or revise its assumptions after creation.
22. **Saved-run inspection** — expand a saved run for its impact score, timeline, cascade, and recommendations, replay it in the simulator, or remove it.
23. **Portable reports** — export a study as a Markdown report with its assumptions, every run, timeline tables, and recommendations.
24. **Scenario links** — encode a complete simulator scenario (action, target, intensity, horizon) as a shareable, schema-validated link.

### Failure analysis
25. **Dependency graph** — a connected, seeded topology of the whole atlas (backhaul ring plus peering, power, landing, and transit mesh links) with redundancy, capacity, and latency per link, filterable to a neighbourhood.
26. **Blast radius** — remove one asset and measure what each remaining node loses: no path left is critical, a longer detour is high/medium/low, and every impact carries the path that used to serve it.
27. **Resilience scoring** — every asset scored across declared resilience, topology redundancy, path diversity, exposure, and capacity headroom, with a grade, its weakest component, and a targeted recommendation.
28. **Incident drill report** — a downloadable Markdown drill for one failure: summary, impacted assets with paths, topology snapshot, origin resilience, recommended actions, and provenance.
29. **Topology chokepoints** — every asset cut in turn to measure the extra hops the remaining routes absorb and the route pairs that lose connectivity, ranked so the most critical asset is first and one click re-runs its blast radius.

---

## Quick start

Prerequisites: **Node 20.11+**, **npm 10+**.

```bash
git clone https://github.com/shivang-jindal/CyberScape.git
cd CyberScape
npm install
npm run dev
```

- Web: <http://localhost:5173>
- API: <http://localhost:4000/health>

Copy `.env.example` to `.env` to change ports, CORS origins, or logging.

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | API + web with prefixed output |
| `npm run dev:server` | API only (tsx watch) |
| `npm run dev:client` | Vite dev server only |
| `npm run typecheck` | Shared build, then server and client type-checks |
| `npm run lint` | ESLint over the whole workspace |
| `npm test` | Vitest unit + integration suite |
| `npm run build` | Production build for shared, server, and client |
| `npm run verify` | The full gate: typecheck → lint → test → build |
| `npm run smoke` | Post-deployment smoke test against a running API |

---

## API

All endpoints are under `/api/v1` and validate input with Zod.

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Liveness/uptime probe |
| `GET` | `/api/v1/version` | Service name and API version |
| `GET` | `/api/v1/capabilities` | Categories, regions, metrics, actions |
| `GET` | `/api/v1/catalog` | Search and filter assets |
| `GET` | `/api/v1/catalog/:id` | Detail with history and related assets |
| `GET` | `/api/v1/analytics/summary` | Portfolio analytics |
| `GET` | `/api/v1/analytics/resilience` | Per-asset resilience scores, grades, and recommendations |
| `GET` | `/api/v1/analytics/chokepoints` | Assets ranked by route disruption when removed |
| `GET` | `/api/v1/topology/graph` | Dependency graph (optionally a neighbourhood) |
| `POST` | `/api/v1/topology/blast-radius` | What breaks when one asset fails |
| `POST` | `/api/v1/topology/blast-radius/report` | Markdown incident drill report for one failure |
| `POST` | `/api/v1/simulate` | Run a deterministic intervention |
| `POST` | `/api/v1/ai/chat` | Architect reply plus actions |
| `POST` | `/api/v1/share-links` | Encode a shareable view or simulator scenario |
| `GET` | `/api/v1/share-links/:token` | Decode a shareable view |
| `GET` | `/api/v1/workspaces` | List saved studies |
| `POST` | `/api/v1/workspaces` | Create a study |
| `GET` | `/api/v1/workspaces/:id` | One study with its saved runs |
| `PATCH` | `/api/v1/workspaces/:id` | Update study name, seed, or notes |
| `DELETE` | `/api/v1/workspaces/:id` | Delete a study and its runs |
| `POST` | `/api/v1/workspaces/:id/runs` | Run a scenario and save it to the study |
| `DELETE` | `/api/v1/workspaces/:id/runs/:runId` | Remove one saved run |
| `GET` | `/api/v1/workspaces/:id/report` | Render the study as a Markdown report |
| `POST` | `/api/v1/network/bgp-state` | Fetch a RIPE RIS route observation |

Validation failures return `400` with a machine-readable `issues` array.
Unknown routes return a structured `404`, and unexpected failures never leak
internals.

---

## Architecture

```
CyberScape/
├── client/                 # React 18 + Vite 6 + Tailwind v4
│   └── src/
│       ├── components/     # shell, network globe, sparkline, toasts
│       ├── pages/          # overview, atlas, simulator, architect, settings
│       └── store/          # Zustand filters and selection
├── server/
│   └── src/
│       ├── domain/engine.ts  # deterministic topology + simulation
│       ├── http/             # routes and middleware
│       └── app.ts            # testable Express factory
├── shared/                 # Zod schemas, catalogue, derived types
└── scripts/                # dev launcher, verify pipeline, smoke test
```

`createApp({ config, logger })` keeps the HTTP layer testable without binding a
port; the engine has no I/O and can be imported anywhere.

---

## Testing

The suite covers deterministic generation, filtering, pagination, risk scoring,
the dependency topology, blast-radius propagation, resilience scoring, drill
reports, simulation bounds, share-link round-trips (including simulator
scenarios), assistant intents, study lifecycle (create, update, run, remove),
Markdown reports, validation, and every public endpoint:

```bash
npm test
```

---

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and
the [Code of Conduct](CODE_OF_CONDUCT.md). Security reports go through
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Shivang Jindal

## Firebase

- **Project:** `nexhub-github` (all Nex sites share this project).
- **Hosting site:** https://cyberscape-nex.web.app
- **Web app:** none registered for this site; reuse the shared web config below.
- **Web config (public by design - the apiKey is not a secret):**
  ```js
  { apiKey: "AIzaSyARiystwHlevMcBQQRtmhn6ABlLz72Dzos", authDomain: "nexhub-github.firebaseapp.com",
    projectId: "nexhub-github", storageBucket: "nexhub-github.firebasestorage.app", messagingSenderId: "558198861790" }
  ```
- **Deploy:** `npm run build`, then `firebase deploy --only hosting:cyberscape-nex --project nexhub-github`
  (requires `{ "hosting": { "site": "cyberscape-nex", "public": "client/dist" } }` in `firebase.json`).
- **Authorized domains:** Firebase console -> Authentication -> Settings -> Authorized domains -> add `cyberscape-nex.web.app`.
- **Project quota:** new Firebase projects cannot be created (the org is at its 9-project limit), so new products get another Hosting site inside an existing project.
