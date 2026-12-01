# Backend

Node.js + [Express](https://expressjs.com/) REST API using [MongoDB](https://www.mongodb.com/)
through [Mongoose](https://mongoosejs.com/). Requires **Node.js 18+**.

## Setup

```powershell
cd backend
npm install
npm run db:init    # organization, demo users, sample data (safe to run again)
npm start          # http://localhost:3000
```

There is no manual database setup anymore: the old `create_hash.js` utility and the hand-made
`org` / `users` documents are replaced by `npm run db:init`. Configuration lives in `backend/.env`,
which is **not committed** (the repo is public and it holds secrets): use the file submitted on
Canvas, or copy `.env.example` to `.env` and fill it in. Every variable is explained in the
[root README](../README.md#environment-files).

## Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Start the API (`node app.js`) |
| `npm run dev` | Start with nodemon, restarting on file changes |
| `npm run db:init` | Check `.env`, create indexes, the `ORG_ID` organization, the viewer/editor accounts (bcrypt hashed) and sample data. Never deletes anything; running it again creates no duplicates. Exit code 1 on any configuration or connection problem. |
| `npm run db:reset` | **Destructive.** Deletes the clients, events, services and users of `ORG_ID` and the isolation test org, then runs `db:init`. |
| `npm run db:status` | **Read-only.** Connects to `MONGO_URL` and reports whether the database is ready: connection time, the organization, both demo logins (account, role and password), record counts, the isolation test org and the unique username index. Changes nothing. Exit code 1 if anything is missing. |
| `npm run verify` | With the API running: checks the auth, role, organization isolation, registration, error shape, health and CORS rules over HTTP and prints PASS/FAIL. Use `API_URL=...` for a deployed API. |
| `npm run lint` | ESLint + Prettier |

## How a request is protected

```text
request -> CORS (CORS_ORIGIN only) -> requireAuth (401) -> requireRole('editor') (403, writes only)
        -> route handler -> Mongoose query wrapped in withOrg(filter, req) -> errorHandler ({ error })
```

- `middleware/auth.js`: `requireAuth`, `requireRole(...roles)`
- `utils/withOrg.js`: adds `{ orgId: req.user.orgId }` (from the verified token) to every query
- `utils/http.js`: `HttpError`, `asyncHandler` (forwards async errors), `isValidId`,
  `escapeRegex` (safe search), `pickFields` (stops a request from setting `_id` / `orgId`)
- `middleware/errorHandler.js`: unknown routes -> 404; every error -> `{ "error": "..." }` with
  400 / 401 / 403 / 404 / 409 / 500, never a stack trace

## Endpoints

| Method | Path | Access |
| --- | --- | --- |
| GET | `/health` | public |
| GET | `/org` | public (organization name for the nav bar) |
| POST | `/users/login` | public |
| GET | `/clients`, `/clients/id/:id`, `/clients/search`, `/clients/byzip` | logged in |
| POST | `/clients` | editor |
| PUT | `/clients/update/:id` | editor |
| DELETE | `/clients/:id` (409 if registered for events) | editor |
| GET | `/events`, `/events/id/:id`, `/events/search`, `/events/client/:id`, `/events/client/:id/not-registered`, `/events/attendees/:id`, `/events/service/:id`, `/events/attendance` | logged in |
| POST | `/events` | editor |
| PUT | `/events/update/:id` | editor |
| PUT | `/events/register?event=&client=`, `/events/deregister?event=&client=` | editor |
| DELETE | `/events/:id` (409 if it has attendees) | editor |
| GET | `/services`, `/services/id/:id`, `/services/search` | logged in |
| POST | `/services` | editor |
| PUT | `/services/update/:id` | editor |
| DELETE | `/services/:id` (409 if used by an event) | editor |

Search parameters: clients `searchBy=name&firstName=&lastName=` or `searchBy=number&phoneNumber=`;
events `searchBy=name&name=` or `searchBy=date&eventDate=YYYY-MM-DD`; services
`searchBy=name&name=` or `searchBy=description&description=`.

## Data model notes

Every client, event, service and user has a single `orgId` field (the template mixed `org` and an
`orgs` array). An event's registrations are the client ids in its `attendees` array; the register
route adds them with `$addToSet`, so the same client can't appear twice.





# Data Platform (CIS 3339)

A MEVN stack app (MongoDB, Express, Vue 3, Node.js) that lets Community Health Workers of a
nonprofit manage clients, events and services, register clients for events, and see a dashboard.
One database holds many organizations; each running backend serves one organization (`ORG_ID`),
and no organization can see another one's data.

This iteration builds on work by earlier CIS 4339 students (Jeremy Griffith and Edwin Charly,
Spring 2023; Elliot Farmer Garcia, Agatha Molski and Chris Blanco, Fall 2022).

The assignment itself is in [Project-README.md](Project-README.md).

## Contents

- [Prerequisites](#prerequisites)
- [Quick start (5 commands)](#quick-start)
- [Environment files](#environment-files)
- [Database initialization](#database-initialization)
- [Demo users and roles](#demo-users-and-roles)
- [Build and serve the production frontend](#build-and-serve-the-production-frontend)
- [Checking the security rules](#checking-the-security-rules)
- [API and security rules](#api-and-security-rules)
- [Deployment](#deployment)
- [Project structure](#project-structure)
- [Known limitations](#known-limitations)

## Prerequisites

| Tool | Version |
| --- | --- |
| Node.js | **18 or newer** (tested with 20 LTS and 22). `node -v` to check |
| npm | comes with Node.js |
| MongoDB | a dedicated MongoDB Atlas cluster for this course (free tier is fine), or MongoDB Community Server 6+ installed locally |

## Quick start

First put the two `.env` files in place (they are not in the repository; see
[Environment files](#environment-files)):

- `backend/.env`: the file submitted on Canvas, or a copy of `backend/.env.example` filled in
- `frontend/.env`: the file submitted on Canvas, or a copy of `frontend/.env.example`

Then, from the repository root, in two terminals:

```powershell
# terminal 1 - backend
cd backend
npm install
npm run db:init      # creates the organization, demo users and sample data
npm start            # http://localhost:3000  (check http://localhost:3000/health)

# terminal 2 - frontend
cd frontend
npm install
npm run dev          # http://localhost:5173
```

Open http://localhost:5173 and log in as `admin` / `admin` (editor) or `user` / `user` (viewer).

`npm run dev` in the backend restarts automatically on file changes (nodemon); `npm start` is the
plain production start.

## Environment files

This repository is public, so the real `.env` files are **not committed**: `backend/.env` holds
the database password and the JWT secret. Both are listed in `.gitignore`.

- **Graders:** the team's working `backend/.env` and `frontend/.env` were submitted separately on
  Canvas. Save them as `backend/.env` and `frontend/.env`, then follow the quick start.
- **Teammates:** get the files from the team privately (never through GitHub or a public channel).
- **Anyone else:** copy `backend/.env.example` to `backend/.env` and `frontend/.env.example` to
  `frontend/.env`, then fill in your own MongoDB connection string and a long random `JWT_SECRET`.

The `.env.example` templates are committed and list every variable. If `backend/.env` is missing
or still has a `<placeholder>`, the backend and `db:init` say so and stop.

Every real value is dedicated to this course project (a dedicated database and least-privilege
database user, a JWT secret used nowhere else, demo passwords) and is rotated after grading.

### `backend/.env`

| Variable | What it does |
| --- | --- |
| `MONGO_URL` | MongoDB connection string. The Canvas file points at the team's dedicated MongoDB Atlas cluster, database `dataplatform`, which allows connections from any IP so graders can reach it. To use a local MongoDB instead: `mongodb://127.0.0.1:27017/dataplatform`. |
| `PORT` | Port the API listens on (default `3000`). |
| `ORG_ID` | `_id` (24 hex characters) of the organization this backend serves. Users can only log in to this organization, and `db:init` creates it. |
| `JWT_SECRET` | Secret used to sign and verify login tokens. Changing it logs everyone out. |
| `JWT_EXPIRES_IN` | How long a login lasts (default `8h`). |
| `CORS_ORIGIN` | The one browser origin allowed to call the API: `http://localhost:5173` locally, the frontend URL when deployed. A comma-separated list is accepted if you really need two. |
| `SEED_ORG_NAME` | Name given to the organization when `db:init` creates it. |
| `SEED_VIEWER_USERNAME` / `SEED_VIEWER_PASSWORD` | Viewer account created by `db:init` (`user` / `user`). |
| `SEED_EDITOR_USERNAME` / `SEED_EDITOR_PASSWORD` | Editor account created by `db:init` (`admin` / `admin`). |

The backend checks this file when it starts and when `db:init` runs. If something is missing or
malformed it prints exactly what and exits with code 1.

### `frontend/.env`

| Variable | What it does |
| --- | --- |
| `VITE_ROOT_API` | Base URL of the backend API, `http://localhost:3000` locally. Vite writes it into the bundle **at build time**, so run `npm run build` again after changing it. On a hosting service, set it as an environment variable of the build instead of editing the file. |

## Database initialization

```powershell
cd backend
npm run db:init
```

The script:

1. checks `backend/.env` and stops with a list of problems (exit code 1) if anything is wrong
2. connects to `MONGO_URL` (exit code 1 with a hint if it can't, e.g. your IP isn't allowed in Atlas)
3. creates the indexes from `models/models.js`, including a unique username per organization
4. creates the organization `ORG_ID`, and the viewer and editor accounts with **bcrypt-hashed**
   passwords (no plaintext password is ever stored)
5. creates 16 services, 16 clients and 16 events (dated from 7 weeks ago to 8 weeks ahead, so the
   dashboard has data) with 4 registrations per event
6. creates a second "Isolation Test Org" with one client, service and event, used to show that
   another organization's records are invisible
7. prints a summary: demo accounts, created vs. existing records, totals, and the ids of the
   isolation test records

It is **safe to run again**: records are matched by a natural key (organization id, username,
client email, service name, event name) and only inserted when missing, so nothing is duplicated
and nothing you changed in the app is overwritten. The only exception is the two demo accounts:
if their password or role no longer matches `.env`, they are reset so the documented logins
always work.

### Starting over (destructive)

```powershell
npm run db:reset
```

Runs the same script with `--reset`: it first **deletes all clients, events, services and users of
`ORG_ID` and of the isolation test org**, then seeds again. Other organizations in the database are
not touched. It never runs unless you type this command.

## Demo users and roles

| Role | Username | Password | Can do |
| --- | --- | --- | --- |
| Viewer | `user` | `user` | Read clients, events, services and the dashboard |
| Editor | `admin` | `admin` | Everything a viewer can, plus create, update, delete, register and deregister |

The frontend hides editor-only buttons and pages for viewers, and the backend enforces the same
rule on every request (see below), so a viewer calling the API directly gets `403`.

## Build and serve the production frontend

```powershell
cd frontend
npm install
npm run build      # writes frontend/dist, exit code 0
npm run serve      # serves dist at http://localhost:5173 (same as npm run preview)
```

`npm run serve` serves the real production build (not the dev server) on the same port as
`npm run dev`, so the backend's `CORS_ORIGIN=http://localhost:5173` works for both. It also
answers unknown paths with `index.html`, so refreshing `/clientdetails/<id>` works locally.
Use this for the final demo.

## Checking the security rules

With the backend running (and `db:init` done), in another terminal:

```powershell
cd backend
npm run verify
```

It logs in as both demo users and checks over real HTTP: `401` without a token, `403` for a viewer
on every kind of write, the identical failed-login message, `404` when the editor reads, updates,
deletes or registers records of the isolation test org, the B1 duplicate / not-registered rules,
the `{ error }` shape for 400/404, `GET /health`, and that CORS only allows `CORS_ORIGIN`. It
prints a PASS/FAIL table and exits with code 1 if anything fails. The registration check removes
its own test registration, so the data ends up unchanged.

Against a deployed backend: `$env:API_URL="https://your-api.onrender.com"; npm run verify`
(PowerShell) or `API_URL=https://your-api.onrender.com npm run verify` (macOS/Linux).

To show organization isolation by hand (e.g. in Postman), log in as `admin`, then call
`GET /clients/id/<isolation client id>` with the id `db:init` printed: the answer is `404`.

## API and security rules

| Operation | Requires |
| --- | --- |
| `POST /users/login`, `GET /org`, `GET /health` | nothing |
| Read clients, events, services (incl. dashboard `/clients/byzip`, `/events/attendance`) | `requireAuth` |
| Create, update, delete, register, deregister | `requireAuth` + `requireRole('editor')` |

- **`requireAuth`** (`backend/middleware/auth.js`) answers `401` unless the request has a valid,
  unexpired JWT. **`requireRole('editor')`** answers `403` for anyone else.
- **Organization isolation**: the login token carries the user's `orgId`. Every query on clients,
  events and services goes through `withOrg(filter, req)` (`backend/utils/withOrg.js`), which
  adds `{ orgId: req.user.orgId }`. The organization never comes from the request body or URL, so
  a record of another organization behaves exactly like one that doesn't exist (`404`).
- A failed login always answers `400 { "error": "Invalid username or password" }`.
- **Registration** (`PUT /events/register?event=&client=` and `/events/deregister`): both records
  must exist in the user's organization or `404`; registering twice answers
  `{ "message": "Already registered" }` and still leaves one record; deregistering someone who
  isn't registered answers `{ "message": "Not registered" }`; the first successful call answers
  `{ "eventId", "clientId" }`.
- **Errors** always come back as `{ "error": "Human readable message" }`: `400` validation,
  `401`/`403` auth, `404` not found, `409` conflicts (e.g. deleting a client who is registered for
  events), `500` unexpected. No stack traces or database details are ever sent.
- `GET /health` answers `{ "status": "ok", "db": "connected" }` (or `"disconnected"`).

## Deployment

The project is set up for [Render](https://render.com) (free tier) with the `render.yaml`
Blueprint in the repository root, which creates two services: the API (a Node web service) and
the frontend (a static site).

1. **Database**: in MongoDB Atlas, create a dedicated cluster and database user. Under
   *Network Access* allow `0.0.0.0/0` (Render's free tier has no fixed outgoing IP) or your
   host's IPs. Run `npm run db:init` once from your machine with `MONGO_URL` pointing at it.
2. **Render**: *New > Blueprint*, select this repository. When asked for values:
   - `dataplatform-api`: `MONGO_URL`, `ORG_ID`, `JWT_SECRET` (same as `backend/.env`), and
     `CORS_ORIGIN` = the frontend URL, e.g. `https://dataplatform-frontend.onrender.com`
     (no trailing slash).
   - `dataplatform-frontend`: `VITE_ROOT_API` = the API URL, e.g.
     `https://dataplatform-api.onrender.com`.
   The service URLs are shown on each service page; if you only know them after the first
   deploy, set the two URL variables then and redeploy (the frontend must be **rebuilt** after
   changing `VITE_ROOT_API`).
3. **Check**: open `https://<api>/health` (expect `"db": "connected"`), then open the frontend,
   log in, and refresh a nested page such as `/clientdetails/<id>`.

**SPA fallback.** The router uses HTML5 history mode (no `#` in URLs), so the static host must
answer every path that isn't a real file with `index.html`. This is configured in `render.yaml`
(`routes: rewrite /* -> /index.html`) and in `frontend/public/_redirects` (Netlify format, copied
into `dist`). On another host, add the equivalent rewrite rule. Asset URLs are absolute
(`base: '/'` in `vite.config.js`), so they load correctly from nested routes.

**CORS.** The API only sends CORS headers for the origin(s) in `CORS_ORIGIN`. If the deployed
frontend shows "Unable to reach the server" while `/health` works, `CORS_ORIGIN` doesn't exactly
match the frontend URL (scheme, host, port; no trailing slash).

## Project structure

```text
backend/
  app.js                  Express setup: CORS, routes, health, error handler, DB connection
  config/env.js           reads and validates backend/.env
  middleware/auth.js      requireAuth, requireRole
  middleware/errorHandler.js  404 for unknown routes, central { error } handler
  utils/withOrg.js        organization scoping for every query
  utils/http.js           HttpError, asyncHandler, input helpers
  models/models.js        Mongoose schemas (org, users, clients, events, services)
  routes/                 clients, events, services, users (login), org, health
  scripts/db-init.js      npm run db:init / db:reset
  scripts/seedData.js     sample data
  scripts/verify.js       npm run verify
frontend/
  src/api/api.js          Axios client + the one response interceptor
  src/composables/useApi.js  { data, loading, error, execute }
  src/components/DataTable.vue  shared sortable, paginated table
  src/router/index.js     routes + global auth/editor guard
  src/store/loggedInUser.js  Pinia login state, session restore
  src/views/              dashboard, CRUD views, login
  public/_redirects       SPA fallback for static hosts
render.yaml               deployment blueprint
```

## Known limitations

- The JWT is stored in `localStorage`, which a cross-site scripting bug could read. An httpOnly
  cookie would be safer but needs CSRF protection and same-site hosting.
- There is no user management screen; accounts are created by `db:init` only.
- A client can belong to one organization only (the template allowed a list). Two organizations
  serving the same person each keep their own client record.
- Sorting and paging in the tables are client-side, which is fine for hundreds of records but
  not for very large organizations.
- There is no rate limiting on `POST /users/login`.
- Render's free tier sleeps after inactivity, so the first request after a while takes ~30-60 s.
- Automated tests (bonus) were not added; `npm run verify` is a scripted end-to-end check that
  needs a running backend and the seeded database.
