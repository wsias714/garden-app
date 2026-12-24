# Garden Journal

A phone PWA (React + Vite + TypeScript) to plan, plant and maintain a small community garden plot: a drawn plot map, plants and care schedule, a Today view with a rain-aware watering nudge, project checklists, and a harvest and season journal. Data lives on the phone and optionally syncs to the user's own Dropbox (no backend).

- Plan and design: `docs/PLAN.md`; design mock: `docs/design-mock.html`
- Run: `npm install`, `npm run dev` (phone on the same wifi: open the printed network URL), `npm run check` (tests, typecheck, build)
- Status: v0.1, first reviewable build. Built since: quick-add plants, needs-weeding/replanting flags, planter size-up planning, device-local plant photos (not synced), journal photos synced as separate files (`photos/`, never in `data.json`), drag-to-stretch drip lines. Not yet built: synced plant photos, date scrubber, undo, club calendar dates.
- The crop catalog (`src/catalog.ts`) is marked unverified: typical coastal Southern California timing, to be checked against UC Master Gardener charts.

No personal data, child names or home address belong in this repo.
