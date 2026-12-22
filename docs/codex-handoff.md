# Tropa Planner handoff for Codex

## Where to start

Tropa Planner is a Russian-language group hiking planner built by two groupmates. The source is in [raiden-62/Tropa-Planner](https://github.com/raiden-62/Tropa-Planner). The main branch contains a FastAPI backend and a React/TypeScript frontend. PostgreSQL is used by the regular Docker stack. The demo stack uses separate SQLite data and fictional trips.

Read [the v0.3 status tracker](v0.3-status.md) for what is implemented, what still needs work, and what the team needs to decide. Use [the v0.3 spec](hike-spec-v0.3.md), especially §§10–12, for interface and acceptance requirements. [The v0.2 spec](hike-spec-v0.2.md) describes the previous baseline.

The v0.3 tracker was refreshed in `2e54251`. The follow-up Docker port fix is `17bf9fa`. That fix was local when this handoff was written, so check `git log -5 --oneline` on the laptop and make sure its checkout includes it. Configure `.env` locally for the regular stack. Docker data volumes are local to each machine.

## How we work

- Keep all user-facing UI text in Russian.
- Make frequent, focused commits. Implement straightforward work autonomously. Keep decisions that depend on the team's workflow easy to revise.
- Keep invite links revocable, single-use, and without an expiration date.
- Leave the version specs as written. Record remaining work and decisions in the status tracker. The team wants to test before broader documentation rewrites.
- For a large dependency download or Docker pull/build that needs to fetch images, pause and give the user the exact command to run. Use the shell, APIs, or extensions for routine work. Use computer mode only when the task requires it.

## Current state

- The v0.3 workspace includes grouped navigation, outing selection, readiness and personal preparation, participant and ticket tabs, route scheduling, calendar, task filters, access settings, and template previews.
- Shared equipment has editable grids, corrected weight calculations, handoff and return actions, autosave, and cell-by-cell conflict handling. There are also repair-kit and shared first-aid grids and a personal checklist. Organizers see personal-kit status, quantity, and weight through a limited API projection.
- Food planning has a short-outing grid, a long-trip menu and packing matrix, daily attendance, assignments, norms, product nutrition, and mixtures. Expenses have editable shares, an atomic batch endpoint, live balances, and cell-by-cell conflict handling.
- Remaining implementation includes the personal first-aid list, a fuller personal-kit template, undo after saving and conflict resolution in more grids, and food-matrix refinements. See the tracker for section-by-section details.
- OpenStreetMap drawing and using stage timing or elevation to suggest meals were discussed as potential extensions. The current route screen supports a map link and stage data. The original requirements list external LLM generation as future work.

## Decisions for the team

1. **«Готов к выходу».** The app already checks preparation items such as menu, packing, and distribution. The team needs to agree on which profile fields and preparation steps must block the organizer from marking the trip ready.
2. **«Медицинская анкета».** The form holds information such as allergies, conditions, and medications. It is currently demo-only and should use fictional answers. The author sees their draft and a designated medic can open submitted answers. Before enabling it for real trips, agree on who can see submissions, what participants are told, how long responses are kept, and how to delete them and their backups.
3. If exact Excel matching is needed, confirm how the team interprets the reserve rows, weight units, portions, lunch variants, expenses with missing shares, day boundaries, and manual overrides. For automatic route classification, confirm the category methodology and thresholds. Public applications and automated invite email are also open product choices.

## Run and verify on the laptop

### Regular app with PostgreSQL

Use the root [Compose file](../compose.yaml) and a local `.env` based on [the example](../.env.example). Set `POSTGRES_PASSWORD` for a new database and retain the existing password when reusing an existing volume. Use a free `APP_PORT`. The default is `8080`. `8090` was chosen on the previous checkout because of a reported `8080` conflict.

Run the initial build with Docker Desktop running and when image and dependency downloads are convenient.

```powershell
docker compose --env-file .env -f compose.yaml up -d --build --wait
```

If the API already runs and only `web` failed on the published port, set `APP_PORT=8090` in `.env` and recreate just `web` with the existing image. A shell `APP_PORT` overrides the file, so the first line makes the intended value explicit for this PowerShell session.

```powershell
$env:APP_PORT = '8090'
(docker compose --env-file .env -f compose.yaml config --format json | ConvertFrom-Json).services.web.ports
docker compose --env-file .env -f compose.yaml up -d --force-recreate --no-deps --no-build --pull never web
```

The expected mapping is `127.0.0.1:8090` to port `80` in the container. `docker compose restart` preserves the old mapping. Recreating `web` leaves the PostgreSQL volume in place. Keep the existing Compose project name when reusing its data.

### Demo accounts and fictional trips

[The demo Compose file](../compose.demo.yaml) enables quick sign-in as **Алексей** (organizer), **Мария** (food lead), or **София** (member). No passwords are needed for these demo buttons. The seeded trips include a longer Хибины trip, its training outing, and a short Ладога outing. The demo web port is `8081` by default and can be changed with `DEMO_APP_PORT` starting in `17bf9fa`.

```powershell
docker compose -p tropa-demo -f compose.demo.yaml up -d --build --wait
```

`-p tropa-demo` uses a separate project so it can run alongside the regular stack on a different port. Use the project name from a previous demo run if you want to keep using its existing volume.

### First acceptance pass

1. Sign in as organizer and as member. Check that participant-only views and restrictions apply, including copied table cells and protected questionnaire data.
2. Edit equipment and expenses, reload, and confirm the values persist. Use two browser sessions to edit the same cell. Test offline retry and verify that it does not duplicate purchases.
3. Check both food layouts and the switch when a short outing reaches four days. The v0.3 fixtures have a short-outing total of `1580 г` with `80 г` unassigned, and a long-trip package that drops the unassigned weight from `455 г` to `0 г` when assigned.
4. Run §12 on desktop and phone at 1440, 1024, 390, and 360 px. Check scrolling within grids, keyboard editing and focus, and archived views. Check the regular PostgreSQL stack separately from the demo.

The last run passed 74 backend tests, 15 frontend logic checks through a local runner, and a source-level TypeScript check using local type declarations. Full Vitest, Vite, browser, and Docker/PostgreSQL acceptance were pending on the previous machine. The Docker fix was verified with `docker compose config`. The Docker daemon was stopped there, which blocked a live restart.

```powershell
python -m pytest backend/tests -q
npm.cmd ci --prefix frontend
npm.cmd test --prefix frontend
npm.cmd run build --prefix frontend
```

## Starting prompt for a new Codex chat

> Read `docs/codex-handoff.md` and `docs/v0.3-status.md`, then check the current branch and test setup. Continue v0.3 from the tracker. Use the demo trips to verify the app when Docker is available. If a browser check is blocked, continue independent implementation and record what still needs testing. Keep UI changes in Russian, make frequent commits, and ask me for the decisions listed in the handoff only when the work depends on them.
