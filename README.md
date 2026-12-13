# pvs-project-management
PVS Project Management (PPM): a local desktop app for tickets across your GitHub repos, with
[worca](https://github.com/worca-org/worca) as the agent runner. Plans live in `opusPlans/`.

## worca contract spike (plan 1)

- `npm run probe:worca`: starts a throwaway worca UI (isolated home, mock mode, port 4399), drives runs through it and
  records fixtures in `test/fixtures/worca/`. Needs `@worca/app` 1.22.x installed globally, or
  `WORCA_BIN=<path to @worca/app/src/cli/worca-cc.mjs>`. Takes about 2–3 minutes.
- `npm run check:fixtures`: checks the recorded fixtures (no worca needed).
- `docs/worca-contract.md`: what was observed, and what it means for the bridge (plan 7).
