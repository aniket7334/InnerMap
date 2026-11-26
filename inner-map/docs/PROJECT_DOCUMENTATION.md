# Inner Map — Complete Project Documentation

_Last updated: 26 November 2026 · Repository: `github.com/aniket7334/InnerMap` (branch `main`)_

This document describes the whole project from scratch: what it is, every technology it uses, how
the parts fit together, where data comes from, how it is stored, how to run, build and deploy it,
and the known limits. The older [README](../README.md) has extra step-by-step test scenarios.

---

## Contents

1. [What Inner Map is](#1-what-inner-map-is)
2. [Technology stack (everything used)](#2-technology-stack-everything-used)
3. [System architecture](#3-system-architecture)
4. [Folder structure](#4-folder-structure)
5. [Features](#5-features)
6. [Map data: sources, formats and sizes](#6-map-data-sources-formats-and-sizes)
7. [Offline storage on the device (IndexedDB)](#7-offline-storage-on-the-device-indexeddb)
8. [Routing and navigation](#8-routing-and-navigation)
9. [Backend (Express API)](#9-backend-express-api)
10. [Database (MySQL)](#10-database-mysql)
11. [Frontend (React app)](#11-frontend-react-app)
12. [Android app (Capacitor)](#12-android-app-capacitor)
13. [Configuration (environment variables)](#13-configuration-environment-variables)
14. [Running locally](#14-running-locally)
15. [Deployment (Vercel, Render, Aiven)](#15-deployment-vercel-render-aiven)
16. [External services and licences](#16-external-services-and-licences)
17. [Security and privacy](#17-security-and-privacy)
18. [Storage sizes and server capacity](#18-storage-sizes-and-server-capacity)
19. [Known limits](#19-known-limits)
20. [Troubleshooting](#20-troubleshooting)
21. [Project history](#21-project-history)

---

## 1. What Inner Map is

Inner Map is an **offline-first map, GPS and navigation app**, built mainly for **mobile phones**.

- While online, the user downloads map areas (a city or region). Later, with **no internet**, the
  app still shows those maps, the live GPS position, offline search, and **turn-by-turn directions**
  (drive, motorbike, walk, cycle).
- It opens on **InnerMap Earth**, a 3D globe (CesiumJS) with satellite imagery, world names, photos
  of famous places, weather and place cards.
- It runs as:
  - a **website / PWA** — <https://inner-map-mu.vercel.app> (Vercel);
  - an **Android app** (APK built with Capacitor);
  - with a **backend API** — <https://inner-map-backend.onrender.com> (Render) and a **MySQL**
    database (Aiven).

---

## 2. Technology stack (everything used)

### Frontend (website + Android app)

| Technology | Version | Used for |
|---|---|---|
| **React** | 18.3 | User interface |
| **React Router** | 6.28 | Pages / navigation |
| **Vite** | 5.4 | Dev server and production build |
| **@vitejs/plugin-react** | 4.3 | JSX / fast refresh |
| **Axios** | 1.7 | HTTP calls to the API |
| **Leaflet** | 1.9 | 2D interactive map |
| **protomaps-leaflet** | 5.1 | Draws vector map tiles inside Leaflet |
| **@protomaps/basemaps** | 5.7 | Map style (colours, layers, labels) |
| **@mapbox/vector-tile** + **pbf** | 2.0 / 4.0 | Reading vector tiles (offline search index, globe overlays) |
| **CesiumJS** | 1.147 | 3D Earth globe (InnerMap Earth) |
| **three.js** | 0.169 | Animated "Orbit" loading screen |
| **idb** | 8.0 | IndexedDB wrapper (all offline storage) |
| **@tmcw/togeojson** | 7.1 | KML → GeoJSON import |
| **JSZip** | 3.10 | KMZ (zipped KML) import/export |
| **@fontsource** Roboto, Inter, Open Sans, Lato | 5.3 | Bundled fonts (no font CDN, work offline) |
| **@capacitor/core**, **@capacitor/android**, **@capacitor/cli** | 6.2 | Android app wrapper |
| **@capacitor-community/text-to-speech** | 4.1 | Spoken navigation in the Android app |

Browser APIs used: **Service Worker + Cache Storage** (app works offline), **IndexedDB**,
**Geolocation API** (GPS), **Web Workers** (routing, search index, orbit scene),
**OffscreenCanvas**, **CompressionStream / DecompressionStream** (gzip), **StorageManager**
(quota, persistent storage), **Fullscreen API**, **Screen Wake Lock**, **Web Speech API**
(voice on the website), **visualViewport** (keyboard handling).

### Backend

| Technology | Version | Used for |
|---|---|---|
| **Node.js** | ≥ 20 | Runtime |
| **Express** | 4.21 | REST API and tile server |
| **mysql2** | 3.11 | MySQL connection pool |
| **jsonwebtoken** | 9.0 | Login tokens (JWT) |
| **bcryptjs** | 2.4 | Password hashing (12 rounds) |
| **helmet** | 8.0 | Security headers |
| **cors** | 2.8 | Allowed front-end origins |
| **express-rate-limit** | 7.4 | Login / routing rate limits |
| **dotenv** | 16.4 | `.env` configuration |
| **pmtiles** | 4.5 | Reading PMTiles vector map archives |
| **nodemon** (dev) | 3.1 | Auto-restart in development |

### Shared code

`shared/routing/` — plain JavaScript modules (`.mjs`) used by **both** the browser and the
server: road-graph format, compact binary format, travel profiles and the A* router.

### Database

**MySQL** — XAMPP locally (`inner_map_db`), **Aiven MySQL** in production (SSL).

### Tools and hosting

| Tool | Used for |
|---|---|
| **Git + GitHub** | Source code (`aniket7334/InnerMap`) |
| **Vercel** | Website hosting (auto-deploys on push to `main`) |
| **Render** | Backend hosting (Manual Deploy) |
| **Aiven** | Hosted MySQL |
| **Android SDK, JDK 17, Gradle** (on `D:\Android`) | Building the APK |
| **pmtiles CLI** (`D:\InnerMap\tools\pmtiles`) | Inspecting/extracting PMTiles files |
| **XAMPP / phpMyAdmin** | Local MySQL |
| **Headless Chrome (CDP scripts)** | Automated UI testing during development |

---

## 3. System architecture

```
                ┌──────────────── Phone / browser ─────────────────┐
                │  React app (Vite build)                          │
                │   ├─ InnerMap Earth (CesiumJS 3D globe)          │
                │   ├─ 2D map (Leaflet + protomaps-leaflet)        │
                │   ├─ Directions + Navigation (GPS)               │
                │   ├─ Offline search (worker-built index)         │
                │   ├─ Routing worker (A* on road graph)           │
                │   └─ IndexedDB "inner-map" (tiles, road data,    │
                │      places, saved places, outbox ...)           │
                │  Service worker: app shell + Cesium + fonts      │
                └──────────────┬───────────────────────────────────┘
                               │ HTTPS  /api  /tiles  /globe-data
     Website: Vercel rewrites ─┤        Android app: full Render URLs
                               ▼
                ┌────────── Express backend (Render) ──────────────┐
                │ auth · places · layers · preferences · history   │
                │ /tiles/vector  ← PMTiles files (data/, areas/)   │
                │ /api/map-areas ← extracts new cities (Protomaps) │
                │ /api/routing   ← OSRM / GraphHopper / own router │
                │               ← builds road data (Overpass OSM)  │
                └──────────────┬───────────────────────────────────┘
                               ▼
                       MySQL (Aiven / XAMPP)
       users · saved_locations · downloaded_maps · user_preferences
       map_layers · map_features · location_history
```

**Principles:**

- **Offline-first.** The UI reads from IndexedDB, and changes made offline go to an **outbox**
  that syncs when the server is reachable.
- **Map tiles and road data never go into MySQL.** They are files on the server and IndexedDB
  records on the device.
- **Online vs offline is always shown.** Route badges, the Online/Offline pill and "Not
  downloaded" notices make this visible, and the app never silently invents data such as
  straight-line routes.

---

## 4. Folder structure

```
D:\InnerMap\
├── inner-map\                  ← the git project
│   ├── README.md               older full guide + test scenarios
│   ├── docs\
│   │   ├── PROJECT_DOCUMENTATION.md   (this file)
│   │   └── UPGRADE_PLAN.md            staged upgrade plan (GPS, search, views, navigation)
│   ├── database\
│   │   ├── inner_map_db.sql           schema (7 tables)
│   │   └── migrations\ 002, 003, 004 (+ 004 down)
│   ├── shared\routing\
│   │   ├── profiles.mjs   road classes, speeds, access flags per travel mode
│   │   ├── graph.mjs      JSON road graph: build from OSM, cut to area, merge areas
│   │   ├── compact.mjs    compact binary road format "innermap-routing-2"
│   │   └── router.mjs     A* router (browser worker + Node)
│   ├── backend\
│   │   ├── server.js
│   │   ├── config\        env.js (all settings), db.js (MySQL pool, SSL)
│   │   ├── controllers\   auth, location, map, history, preference, layer
│   │   ├── models\        SQL per table (user, location, map, history, preference, layer, feature)
│   │   ├── middleware\    auth.js (JWT), validate.js, errorHandler.js
│   │   ├── routes\        auth, locations, maps, history, preferences, layers, features,
│   │   │                  routing, mapAreas, offline, vectorTiles, globeData
│   │   ├── services\      pmtilesService, areaService, areaExtractService, roadDataService,
│   │   │                  routingService, dataFetchService, googleAuthService, tokenService,
│   │   │                  geojson (validation), initDatabase
│   │   ├── scripts\       build-routing-graph.mjs, extract-area.js
│   │   ├── utils\         typography.js (settings validation)
│   │   ├── data\          map + road files (NOT in git): mumbai.pmtiles, mumbai.routing.json.gz,
│   │   │                  areas\<id>.pmtiles, areas\<id>.routing.json.gz, areas.json, roads.status,
│   │   │                  .osm-cache\ (raw OpenStreetMap downloads, deletable)
│   │   ├── data-render\   copy of hosted maps that IS in git (Render starts from it)
│   │   ├── globe-data\    optional licensed imagery/terrain for the globe
│   │   ├── tiles\         optional self-hosted raster tiles
│   │   └── uploads\       reserved
│   └── frontend\
│       ├── index.html, vite.config.js, vercel.json, capacitor.config.json
│       ├── .env / .env.example / .env.android
│       ├── scripts\       copy-cesium-assets.mjs, build-world-labels/photos/places.mjs
│       ├── public\        manifest.json, service-worker.js, icons\, textures\ (NASA Earth images),
│       │                  data\ (world-labels, world-photos, world-countries, places\ 1,210 tiles ≈13 MB),
│       │                  cesium\ (generated, not in git)
│       ├── android\       Capacitor Android project (Gradle)
│       └── src\           (see section 11)
├── prototypes\            design samples, APK copies (not in git)
├── tools\pmtiles\         pmtiles command-line tool
└── render-data\, backup-*  old copies (safe to delete)

D:\Android\                JDK 17, Android SDK, Gradle cache, build-apk.cmd
```

---

## 5. Features

### 5.1 InnerMap Earth (start screen, `/`)
- A CesiumJS 3D globe in space, with an "Orbit" loading animation (three.js, NASA Blue/Black
  Marble textures).
- **Map types:** satellite (EOX Sentinel‑2 cloudless) or map style. Offline, it falls back to a
  world map drawn on the device from Natural Earth.
- **World names:** countries, states, cities, towns, villages and oceans (Natural Earth +
  GeoNames, bundled). When zoomed in, local names and POI symbols are shown.
- **Photos layer** of famous places (Wikidata / Wikimedia Commons), with a gallery.
- **Explore panel:**
  - place search;
  - live weather (Open‑Meteo);
  - "Search this area" by category (Nominatim);
  - recent places.
- **Place card:**
  - photo, names, region, weather and local time;
  - quick facts (OSM, Wikipedia, Wikidata);
  - actions: directions, save, nearby, share.
- **Settings:** level of detail, gridlines, sky, 3D terrain (AWS Terrain Tiles), transit layer
  (OpenFreeMap), optional traffic (needs a TomTom key).
- **Directions and Start navigation**, online and offline. The walking route is drawn as dots,
  and the part already walked turns grey.
- **Make 3D globe available offline:** stores Cesium's files in Cache Storage.

### 5.2 2D map (`/map`)
- Leaflet map with the **Inner Map Offline** vector basemap (Protomaps/OSM): roads, names,
  water, parks, buildings, house numbers and POIs coloured by category.
- **Views:** Default, Satellite, Terrain (hill shading computed on the device), Transit.
- Live GPS marker with accuracy circle, live vs "last known" state, and a GPS status chip.
- Saved places, KML layers, downloaded-area outlines.
- Measure tool (straight-line distance and area), full screen, sidebar collapse.
- Directions panel and Navigation mode.

### 5.3 Download maps (`/download`)
- **Choose an area:**
  - a server area;
  - the current view;
  - a drawn box;
  - a searched city;
  - a radius around GPS.
- If the server has no data for a city yet, it **prepares** it: extracts it from the Protomaps
  world build, then builds the road data. Progress is shown.
- **Data that can be stored:**
  - map tiles;
  - search index (built on the phone);
  - optional satellite and terrain packs;
  - **road data** for offline directions.
- Pause, resume, cancel, retry. The size estimate and free-space check run before the download.
  Tiles are reference-counted, so overlapping areas share them.

### 5.4 Offline maps (`/my-maps`) and Offline mode screen
- A list of downloaded areas with status, size, road-data status ("Preparing road data X%") and
  "newer data on server".
- Add or remove packs, bulk delete, "Clean up storage".
- **RoadDataSync** automatically fetches missing road data in the background when online.
- **Online / Offline pill:**
  - switches the app between online and offline mode;
  - shows a notice when the connection changes;
  - opens the Offline mode screen (OfflineCenter).

### 5.5 Search
- **Offline, as you type:**
  - places, streets and businesses of downloaded areas (index built by `placeIndex.worker.js`);
  - saved places;
  - coordinates (decimal, N/S/E/W or DMS).
- **Category chips** (restaurants, hospitals, ATMs, petrol pumps …) and a distance filter.
- **Online:** Nominatim, only when you press Enter (its policy forbids autocomplete).
- In the route fields, offline mode searches the downloaded maps.

### 5.6 Directions and navigation
See [section 8](#8-routing-and-navigation).

### 5.7 Saved places, layers, account, settings
- **Saved places:** add them by GPS, map click or coordinates. They work offline and sync later.
  Export as KML or KMZ.
- **Layers & KML:**
  - import KML, KMZ or GeoJSON (up to 10,000 features or 250,000 vertices);
  - draw markers, paths and polygons;
  - export KML or KMZ;
  - "Open in Google Earth".

  This page is hidden from the menus, but its address `/layers` still works.
- **Account:** register, log in, or **Continue with Google** (Google Identity Services). You can
  change your name, email or password, and opt in to location history (off by default).
- **Settings → Text and fonts:**
  - interface font, size, weight and contrast;
  - optional per-section sizes;
  - map label sizes per category.

  Saved on the device and in `user_preferences.typography`.
- **Light / dark theme:** follows the device; can be chosen in the top bar.

### 5.8 Pages (routes)
| Path | Page |
|---|---|
| `/` | InnerMap Earth (GlobePage, loaded on demand) |
| `/welcome`, `/login`, `/register` | Landing, log in, register |
| `/dashboard` | Overview |
| `/map` | 2D map workspace |
| `/download` | Download area |
| `/my-maps` | Offline maps |
| `/saved` | Saved places |
| `/layers` | Layers & KML |
| `/profile` | Account |
| `/settings` | Text and fonts |
| `/home`, `/globe` | redirect to `/` |

---

## 6. Map data: sources, formats and sizes

### 6.1 Vector map tiles (PMTiles)
- **Source:** the free daily **Protomaps basemap** build (`build.protomaps.com`, made from
  OpenStreetMap, © OSM contributors, ODbL).
- **Extraction.** `areaExtractService.js` does what `pmtiles extract --bbox` does. It reads the
  remote archive's directories and downloads only the byte ranges of tiles inside the area, at
  zoom 0–15, merged into large HTTP range requests. This runs once per area; after that, no
  internet is needed.
- **Files:**
  - `backend/data/mumbai.pmtiles` is the main file;
  - `backend/data/areas/<name>-<hash>.pmtiles` holds each extra city;
  - `areas.json` is the registry.
- **Served by** `pmtilesService.js` at `/tiles/vector/{z}/{x}/{y}.mvt`. A 204 response means the
  tile has no data.
- **On the device,** tiles are stored gzip-compressed in IndexedDB `tiles`, under the key
  `layerId/z/x/y`. Above z15, the app overzooms the z15 tiles, so you can zoom to 19 offline.

### 6.2 Road data (offline routing graph)
- **Source:** OpenStreetMap ways from the **Overpass API** (overpass-api.de, with mirrors
  maps.mail.ru and private.coffee). Raw downloads are cached in `data/.osm-cache`.
- **Built** by `scripts/build-routing-graph.mjs` (in a separate process; one build at a time).
  `roadDataService.js` builds it automatically for every new area and at start-up. Status is
  kept in `areas/roads.status`. Areas marked "skipped" (Delhi) are not built automatically.
- **Server format:** `innermap-routing-1`, which is gzipped JSON (`*.routing.json.gz`).
- **Phone format:** `innermap-routing-2` compact binary (`compact.mjs`), about 4–5× smaller.
  Its layout:
  - magic bytes "IMRG", version 2, meta JSON;
  - nodes sorted along a **Hilbert curve**, stored as delta varints (1e‑6°);
  - a table of class/flags/speed combinations;
  - edges sorted by start node;
  - shape points delta-encoded.

  It is gzipped, and stays compressed on the device until a route is calculated.
- **API:**
  - `/api/routing/graph?south&west&north&east&format=compact` returns the gzip bytes;
    `&transport=gzip` is for phones without CompressionStream.
  - `409 road-data-building` (with progress and `retryAfter`) means the data is still being
    prepared, and the app waits.
- **Merging areas:** overlapping areas join at junctions by coordinates (`mergeGraphs`).

### 6.3 Other data
| Data | Source | Where |
|---|---|---|
| World names | Natural Earth (public domain), GeoNames (CC BY 4.0) | `public/data/world-labels.json`, `places/*.json` |
| World countries | Natural Earth 50m | `public/data/world-countries-50m.json` |
| Famous-place photos | Wikidata + Wikimedia Commons | `public/data/world-photos.json` + live lookup |
| Earth textures | NASA Blue Marble / Black Marble (public domain) | `public/textures/` |
| Satellite | EOX Sentinel‑2 cloudless 2025 (CC BY‑NC‑SA 4.0, **non‑commercial**) | online / optional pack |
| Terrain | AWS / Mapzen Terrain Tiles (terrarium PNG) | online / optional pack |
| Transit (globe) | OpenFreeMap vector tiles | online |
| Weather | Open‑Meteo (CC BY 4.0) | online |
| Geocoding | OpenStreetMap Nominatim (1 req/s) | online |

### 6.4 Areas currently on the server
| Area | km² | Map | Road data |
|---|---|---|---|
| Mumbai (main) | 2,049 | 18.8 MB | 3.6 MB |
| Mumbai metro ("Map area") | 6,085 | 25.9 MB | 5.9 MB |
| Delhi | 5,251 | 34.1 MB | not built (on purpose) |
| Pune (pune‑56f717) | 459 | 11.4 MB | 1.9 MB |
| Pune (pune‑508d98) | 382 | 8.2 MB | 1.3 MB |
| Bhopal | 1,166 | 8.4 MB | 2.5 MB |
| Nagpur (centre) | 92 | 2.8 MB | 0.5 MB |

To add a city:
- **in the app:** Download page → search the city → prepare;
- **from the command line:** `node scripts/extract-area.js --name="Pune" --bbox=73.70,18.40,74.05,18.70`.

---

## 7. Offline storage on the device (IndexedDB)

Database **`inner-map`**, version **4** (`src/offline/db.js`, via `idb`):

| Store | Key | Contents |
|---|---|---|
| `tiles` | `layerId/z/x/y` | Map, satellite and terrain tiles (gzip), with the list of regions using each tile |
| `regions` | `id` | Downloaded areas: bounds, zooms, status, size, packs |
| `routing` | `regionId` | Road data per area: `{format:'innermap-routing-2', packed (Blob), profiles, bytes}` |
| `places` | `key` | Offline search index (built on the device from the tiles) |
| `locations` | `localId` | Saved places (synced with MySQL) |
| `layers`, `features` | `localId` | KML layers and drawings (synced) |
| `outbox` | auto id | Changes made offline, replayed in order when online |

- **Robust connection:** `getDB()` checks that the connection is really open, reopens it if the
  browser closed it, and handles `terminated` events. This fixes the "database connection is
  closing" error.
- **Old JSON road data** is converted to the compact format once, at start-up.
- **localStorage** holds the session (JWT + profile), the last GPS fix, the theme and typography.
- **Cache Storage** (service worker) holds the app shell, fonts and Cesium files.

---

## 8. Routing and navigation

### Online routing
- **Engines** (set with `ROUTING_PROVIDER`):
  - **OSRM** (default): the FOSSGIS servers at `routing.openstreetmap.de` for car, bike and foot;
  - **GraphHopper** (needs a key);
  - **local** (Inner Map's own router on the server).
- The backend queues requests to respect FOSSGIS's 1 request/second limit. Each user can make 30
  route requests per minute.
- **Direct OSRM fallback:** `directOsrm.js` calls OSRM straight from the browser.
- **Motorcycle:** uses `OSRM_MOTORCYCLE_URL` if set. Otherwise it uses Inner Map's own router
  with OSM two-wheeler bans (Eastern Freeway, Coastal Road, Atal Setu, Sea Link), or a car route
  that is labelled as one.

### Offline routing
- `routing.worker.js` loads the stored road data from IndexedDB, unpacks it and runs the **A\***
  router (`router.mjs`) in a Web Worker, with no network.
- **Profiles** (`profiles.mjs`): car, bike, foot, motorcycle.
  - It uses 22 OSM road classes, one-way rules and access flags.
  - Speeds are typical Indian city speeds, used when a road has no maxspeed tag. Times are
    estimates, marked ≈.
- **Snapping:** a point must be within 400 m of a road. The router computes **connected
  components** and snaps to the main road network, so isolated road pieces don't cause "No route
  found".
- It never draws a straight line. If no route exists, it explains why.

### Mode choice
- `routingManager.js` uses **Auto**, **Online** or **Offline**, and always shows which one it
  used.
- If online routing fails, it offers to use offline road data instead.

### Navigation (`NavigationView.jsx`, `navProgress.js`, `voice.js`)
- **During the trip:**
  - follows live GPS;
  - shows the next instruction and its distance;
  - shows distance and time left, and the arrival time;
  - shows GPS accuracy.
- **Off the route:** asks you to head to the route first. After 3 fixes off the line (judged
  against GPS accuracy), it recalculates.
- **At the end:** detects arrival and keeps the screen on.
- **Voice:** Android text-to-speech in the APK, Web Speech in browsers. It works offline.
- **Available** on the 2D map and on InnerMap Earth, online and offline.
- **Walking style:** blue dots with a white ring; the walked part turns grey.

---

## 9. Backend (Express API)

**Start-up** (`server.js`):
- helmet;
- CORS: `CORS_ORIGINS` plus the Vercel site, its preview deployments, the Capacitor
  `http://localhost` origin, and any localhost port in development;
- JSON body limits: 200 KB, or 15 MB for layers;
- the routes below;
- error handler;
- `dataFetchService.ensureDataFiles()`, which copies `data-render/` and `DATA_FILES` when the
  disk is empty;
- road-data backfill;
- MySQL connection test.

### Endpoints
Auth = needs `Authorization: Bearer <JWT>`.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | – | Connectivity ping |
| POST | `/api/auth/register`, `/api/auth/login` | – | Create account / log in (rate limited) |
| POST | `/api/auth/google` | – | Continue with Google (ID token verified with Google) |
| GET/PUT | `/api/auth/profile` | ✓ | Profile, password, location-history opt-in |
| GET/POST/PUT/DELETE | `/api/locations[/:id]` | ✓ | Saved places |
| GET/POST/DELETE | `/api/maps[/:id]` | ✓ | Downloaded-area metadata |
| GET/POST/DELETE | `/api/location-history` | ✓ | Opt-in location history |
| GET/PUT | `/api/preferences` | ✓ | Map provider, default view, typography |
| GET/POST/PUT/DELETE | `/api/layers[/:id][/features]` | ✓ | KML layers |
| PUT/DELETE | `/api/features/:id` | ✓ | One feature |
| GET | `/api/auth/google/config` | – | Whether Google sign-in is set up |
| GET | `/api/routing/info` | ✓ | Online provider + offline data available |
| GET | `/api/routing/route?profile=&from=&to=` | ✓ | Online route |
| GET | `/api/routing/graph?south&west&north&east[&format=compact][&transport=gzip]` | ✓ | Road data for an area (409 while building) |
| GET | `/api/routing/areas` | ✓ | Road-data status of each map area |
| POST | `/api/routing/areas/:id/build` | ✓ | Build an area's road data manually |
| GET/POST | `/api/map-areas`, `/api/map-areas/jobs/:id` | – / ✓ | List areas, prepare a new city, job progress |
| GET | `/api/offline/manifest` | – | Areas, update times, road data, globe data |
| GET | `/tiles/vector/metadata`, `/tiles/vector/{z}/{x}/{y}.mvt` | – | Vector map tiles |
| GET | `/globe-data/metadata`, `/globe-data/imagery/…`, `/globe-data/terrain/…` | – | Optional globe datasets |
| GET | `/tiles/{z}/{x}/{y}.png` | – | Optional self-hosted raster tiles |

> All `/api/routing/*` endpoints need login. `/api/map-areas`: listing is public, while
> preparing a city and reading job progress need login.

### Services
| Service | Job |
|---|---|
| `pmtilesService` | Opens all PMTiles files, answers tile requests, coverage metadata |
| `areaService` | Area registry (`areas.json`), one extraction job at a time |
| `areaExtractService` | Extracts a city from the Protomaps world build by HTTP range requests |
| `roadDataService` | Builds road data per area (Overpass → graph), status, `stateForBounds` |
| `routingService` | Online providers, rate-limit queue, local router, graph subsets (JSON or compact) |
| `dataFetchService` | On a fresh disk (Render): copies `data-render/` + `DATA_FILES`, merges `areas.json`, can download from `DATA_BASE_URL` |
| `googleAuthService` | Verifies Google ID tokens (tokeninfo, audience = `GOOGLE_CLIENT_ID`) |
| `tokenService` | Signs/verifies JWTs |
| `geojson` | Validates feature geometry |
| `initDatabase` | `npm run db:init` creates the schema |

---

## 10. Database (MySQL)

Schema file: `database/inner_map_db.sql`. The database is `inner_map_db` locally; Aiven uses its
own database name.

| Table | Contents |
|---|---|
| `users` | name, email (unique), bcrypt password hash, location-history opt-in + consent time |
| `saved_locations` | user's saved places (lat/lng) |
| `downloaded_maps` | metadata of areas a user downloaded (bounds, zooms, size, status) |
| `user_preferences` | map provider, default view, show-areas flag, `typography` JSON |
| `map_layers` | KML/drawn layers |
| `map_features` | features of layers (GeoJSON geometry, style) |
| `location_history` | GPS points, only when the user opted in |

**Migrations** (each is safe to re-run):
- `002_user_preferences`
- `003_map_layers_features`
- `004_typography_preferences`, with a down script

Every user query filters by the `user_id` from the JWT. Never reset the production database.

---

## 11. Frontend (React app)

| Folder | Contents |
|---|---|
| `pages/` | GlobePage (Earth), MapPage, DownloadPage, MyMapsPage, SavedLocationsPage, LayersPage, SettingsPage, ProfilePage, DashboardPage, Landing/Login/Register, NotFound |
| `components/` | RoutePanel (directions), NavigationView, EarthExplore, EarthPlaceCard, EarthPhotos, EarthSettings, OfflineCenter, ConnectionNotice, RoadDataSync, SearchBox, GpsStatus, MeasurePanel, ConfirmDialog, GoogleSignIn, OrbitSplash(+Lite, worker, scene), GlobeLoader, Icon … |
| `maps/` | MapView (Leaflet), VectorTileLayer, OfflineTileLayer, HillshadeLayer, viewOverlays, providers, tileMath, geo |
| `globe/` | Cesium imagery/terrain providers (Vector, Satellite, Terrarium, Transit, WorldMap), labels, POI icons, photos, place info, explore search, offline globe files |
| `offline/` | db (IndexedDB), tileStore, regionStore, routingStore, downloadManager, syncService, connectivity, storage, offlineManifest, service-worker registration |
| `routing/` | routingManager, routing.worker, directOsrm, navProgress, voice |
| `search/` | placeSearch, placeIndex.worker, categories |
| `services/` | api (axios), auth, authStorage, location, map, mapAreaApi, routingApi, feature, history, preference, geocode |
| `hooks/` | Auth, Connectivity, Location, Provider, Typography contexts; useRegions, useSavedLocations, useFeatureLayers, useMapFullscreen, useInitialFit |
| `typography/` | typographyConfig, applyTypography, fonts, mapLabels |
| `styles/` | global.css (design tokens), redesign, earth, explore, directions, offline, connection |
| `layouts/` | AppLayout (toolbar, sidebar, phone bottom nav), PublicLayout |

**Build notes:**
- The 3D globe (Cesium, about 4 MB) is a separate chunk, loaded only when the globe opens.
- Vite copies Cesium's assets into `public/cesium` automatically.
- In development, the Vite dev server proxies `/api`, `/tiles` and `/globe-data` to
  `localhost:5000`.
- The service worker is active only in production builds.

---

## 12. Android app (Capacitor)

- App id `com.innermap.app`, name "Inner Map", version 1.0 (versionCode 1).
- `webDir` is `dist-android`, built with `--mode android`, which uses `.env.android`. The API
  points to the full Render URLs.
- Android scheme `http`, with cleartext and mixed content allowed.
- **Permissions:** INTERNET, ACCESS_FINE_LOCATION, ACCESS_COARSE_LOCATION, ACCESS_NETWORK_STATE,
  WAKE_LOCK.
- `windowSoftInputMode="adjustResize"`, so the keyboard doesn't cover the route fields.
- **Build the APK:**
  ```powershell
  cd D:\InnerMap\inner-map\frontend; npm run build:android
  ```
  ```powershell
  D:\Android\build-apk.cmd
  ```
  The output is `frontend\android\app\build\outputs\apk\debug\app-debug.apk`. The build log is
  `D:\Android\build.log`. Copy the APK to `Downloads\InnerMap-debug.apk` to install it.
- It's a **debug** APK. Publishing on the Play Store needs a signed release build.

---

## 13. Configuration (environment variables)

> Never commit real secrets (`JWT_SECRET`, database password, API keys). They belong in `.env`
> files (git-ignored) and in the Render/Vercel dashboards.

### Backend (`backend/.env`, template `.env.example`)
| Variable | Meaning |
|---|---|
| `PORT`, `NODE_ENV`, `CORS_ORIGINS` | Server port, mode, extra allowed origins |
| `DATABASE_URL` **or** `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | MySQL connection |
| `DB_SSL`, `DB_SSL_CA`, `DB_SSL_REJECT_UNAUTHORIZED` | SSL for hosted MySQL (Aiven) |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Token signing (default 7 days) |
| `GOOGLE_CLIENT_ID` | Continue with Google |
| `VECTOR_TILES_FILE`, `VECTOR_AREAS_DIR` | Main PMTiles file, folder of extra areas |
| `TILES_DIR`, `GLOBE_DATA_DIR` | Optional raster tiles, globe datasets |
| `ROUTING_PROVIDER` | `osrm` / `graphhopper` / `local` |
| `OSRM_CAR_URL`, `OSRM_BIKE_URL`, `OSRM_FOOT_URL`, `OSRM_MOTORCYCLE_URL` | Own OSRM servers (optional) |
| `GRAPHHOPPER_API_KEY` | GraphHopper key (optional) |
| `ROUTING_GRAPH_FILE`, `ROUTING_AUTO_BUILD` | Main road graph, automatic road-data builds |
| `DATA_BASE_URL`, `DATA_FILES` | Where to fetch data files on a fresh disk, and which |

### Frontend (`frontend/.env`, `.env.android`)
| Variable | Meaning |
|---|---|
| `VITE_API_URL` | `/api` (website) or full Render URL (Android) |
| `VITE_VECTOR_TILE_URL`, `VITE_VECTOR_METADATA_URL`, `VITE_GLOBE_DATA_URL` | Tile/metadata/globe endpoints |
| `VITE_DEFAULT_PROVIDER` | `local-vector` |
| `VITE_TILE_*` | Optional custom raster provider |
| `VITE_MAX_TILES_PER_DOWNLOAD` (30000), `VITE_DOWNLOAD_CONCURRENCY` (4) | Download limits |
| `VITE_GEOCODER_URL` | Nominatim |
| `VITE_SATELLITE_*`, `VITE_TERRAIN_URL`, `VITE_TRAFFIC_TILE_URL`, `VITE_LABEL_TILES_URL` | Map views |
| `VITE_GOOGLE_CLIENT_ID` | Google sign-in button |

---

## 14. Running locally

1. Start **MySQL** in XAMPP and import `database/inner_map_db.sql` (or run `npm run db:init`).
2. Start the backend:
   ```powershell
   cd D:\InnerMap\inner-map\backend; npm install; npm run dev
   ```
   It runs at http://localhost:5000. Check http://localhost:5000/api/health.
3. Start the frontend:
   ```powershell
   cd D:\InnerMap\inner-map\frontend; npm install; npm run dev
   ```
   Open http://localhost:5173.
4. **Test offline behaviour** with a production build (the service worker only runs there):
   ```powershell
   cd D:\InnerMap\inner-map\frontend; npm run build; npm run preview
   ```
   It runs at http://localhost:4173.

> On a low-memory PC, close Chrome before `vite build` (the build can run out of memory).

---

## 15. Deployment (Vercel, Render, Aiven)

| Part | Host | How it updates |
|---|---|---|
| Website | **Vercel**: <https://inner-map-mu.vercel.app> | Automatically on every push to GitHub `main` |
| Backend | **Render**: <https://inner-map-backend.onrender.com> | **Manual Deploy** in the Render dashboard (auto-deploy is off) |
| Database | **Aiven MySQL** | Schema via SQL files, never reset |
| Android | APK file | Rebuild and reinstall (section 12) |

- **Vercel** (`vercel.json`):
  - rewrites `/api`, `/tiles` and `/globe-data` to Render, and every other path to `index.html`;
  - `service-worker.js` is never cached, and Cesium files are cached for 7 days.
- **Render:**
  - the free plan has **no permanent disk**, so map and road files are wiped on every deploy;
  - at start-up, `dataFetchService` copies `backend/data-render/` (in git) into `data/`;
  - new city data must therefore be copied into `data-render/` and committed to survive a
    redeploy;
  - the free plan sleeps when idle, so the first request after a pause is slow.
- **Release checklist:**
  1. Commit.
  2. `git push`. Vercel deploys by itself.
  3. If backend files changed, click Manual Deploy on Render.
  4. Rebuild the APK.

---

## 16. External services and licences

| Service | Use | Terms to respect |
|---|---|---|
| OpenStreetMap data | Map, roads, POIs | ODbL — attribution "© OpenStreetMap contributors" |
| Protomaps basemap builds | Vector tile source | Extract once with range requests, don't scrape |
| Overpass API | Raw OSM roads for road data | Light, one-off use per area |
| OSRM (FOSSGIS) | Online routing | 1 request/s, light use; own server for production |
| GraphHopper | Optional online routing | API key and plan limits |
| Nominatim | Place search | 1 request/s, no autocomplete, attribution |
| EOX Sentinel‑2 cloudless | Satellite | CC BY‑NC‑SA 4.0 — **non‑commercial only** |
| AWS Terrain Tiles | Terrain / 3D relief | Attribution |
| OpenFreeMap | Transit layer (globe) | Attribution |
| Open‑Meteo | Weather | CC BY 4.0, credited |
| Wikipedia / Wikidata / Commons | Place facts and photos | Per-file licences, credited |
| Natural Earth, GeoNames | World names/borders | Public domain / CC BY 4.0 |
| NASA Blue/Black Marble | Earth textures | Public domain |
| Google Identity Services | Continue with Google | OAuth client ID |
| TomTom (optional) | Live traffic | Needs own key; off by default |

**Not used, on purpose:**
- Google map tiles or imagery;
- Esri World Imagery for offline use (its terms forbid caching);
- bulk downloads from openstreetmap.org tiles (forbidden by their policy, so the app blocks them).

---

## 17. Security and privacy

- **Passwords and login:**
  - passwords are hashed with bcrypt (12 rounds);
  - login errors don't reveal whether an email exists;
  - login and register are rate-limited.
- **Server checks:**
  - JWTs are signed with `JWT_SECRET`;
  - every query is scoped to the user;
  - SQL uses parameters only;
  - all input is validated on the server.
- **Headers and origins:** helmet sets security headers, and CORS allows only listed origins
  (blocked ones get a 403 with a clear message).
- **Location:**
  - it is used on the device only;
  - it is sent to the server only after an explicit opt-in to location history, which can be
    deleted;
  - the last GPS fix stays on the device and is removed at log-out.
- **Map data:** tiles and road data never go into MySQL. KML descriptions are shown as plain
  text, never as HTML.

---

## 18. Storage sizes and server capacity

Measured on this project:
- `backend/data` is about **160 MB**, including `.osm-cache` (about 34 MB, deletable).
- `data-render` is about 77 MB.
- `frontend/public/data` is about 13 MB.

| Coverage (estimates) | Map | Road data | Total |
|---|---|---|---|
| One city | 3–35 MB | 0.5–6 MB | ~5–40 MB |
| 10 big Indian cities | ~250 MB | ~50 MB | ~300 MB |
| Maharashtra | ~1–2 GB | ~0.3–0.5 GB | ~1.5–2.5 GB |
| All of India | ~7–15 GB | ~2–5 GB | ~10–20 GB |
| Whole world | ~120 GB | very large | 120 GB+ |

**Rule of thumb:** 20–30 KB per km² in dense city centres, and 4–9 KB per km² for wide regions.
Each file also carries about 1 MB of world overview.

**Phone side:**
- Pune is 8.16 MB with the full map.
- With roads and places only, it would be 3.68 MB.
- With roads and places up to zoom 14 (overzoomed), it would be 1.94 MB.
- The road data in compact form adds 1–2 MB.

**Ideas for lighter data (not built yet):**
- a "Light / Full" download choice;
- one master file per region, with areas cut from it on demand;
- large files in object storage (Cloudflare R2 / S3);
- a shared world overview.

---

## 19. Known limits

- **GPS:**
  - laptops without GPS hardware need Wi-Fi/internet to find their position;
  - a web app cannot track in the background.
- **Search and data:**
  - offline search has no street addresses, opening hours or phone numbers;
  - building names aren't in the data;
  - bus routes aren't in the data (only stops) and there are no timetables.
- **Routes:**
  - offline route times are estimates without traffic;
  - routing works only inside downloaded road data.
- **Map content:**
  - satellite imagery is non-commercial only (EOX licence);
  - raster map labels (OSM, satellite) can't be resized.
- **Hosting and builds:**
  - Render's free plan has no permanent disk, sleeps when idle and has small capacity;
  - the APK is a debug build, unsigned for the Play Store.

---

## 20. Troubleshooting

| Problem | Fix |
|---|---|
| `Database is unavailable` | Start MySQL (XAMPP) / check `DATABASE_URL`, `DB_SSL` on Render |
| `Origin … is not allowed` (403) | Add the origin to `CORS_ORIGINS` |
| Map empty / "No vector basemap" | `backend/data/*.pmtiles` missing; on Render check `data-render/` |
| Road data "Preparing…" for long | Server is building it (Overpass); the app retries every few minutes |
| "No route found" offline | Points must be within 400 m of a road inside downloaded road data |
| White page when switching Earth → Offline maps | Fixed (commit 9b2b90d); hard-refresh to get the new version |
| "The database connection is closing" | Fixed (commit 8d0e7af) |
| Globe blank / WebGL error | Enable hardware acceleration; restart Chrome (low GPU memory) |
| Old version keeps showing | DevTools → Application → Service Workers → Unregister, reload |
| `vite build` out of memory | Close Chrome and the dev server, build again |
| APK build fails | Read `D:\Android\build.log`; check `JAVA_HOME`/`ANDROID_HOME` in `build-apk.cmd` |

---

## 21. Project history

| Commit | Change |
|---|---|
| `ac1a1e3` | Initial commit — offline maps, GPS, saved places, KML, 3D globe |
| `0e8921b` | Interface and map-label typography settings |
| … | GPS-first start-up, offline search, map views, packs, measure, motorcycle routing, navigation (see `docs/UPGRADE_PLAN.md`) |
| … | InnerMap Earth start screen, Explore panel, photos, place cards, Orbit loading screen |
| … | Hosting: Vercel + Render + Aiven; Android app with Capacitor |
| … | More cities (Pune, Bhopal, Nagpur, Delhi map) prepared on the server |
| … | Compact road data format (4–5× smaller), automatic road-data sync, 409 "building" handling |
| `24641ca` | Offline routing joins the main road network; route fields stay above the keyboard |
| `acec2b2` | Walking routes as dots (style C) |
| `1cd4a73` | Download page text clean-up |
| `9b2b90d` | Fix white page leaving the Earth globe for Offline maps |
| `8d0e7af` | Reopen the local database when the browser closes the connection |

Full history: `git log` (58 commits as of this document).
