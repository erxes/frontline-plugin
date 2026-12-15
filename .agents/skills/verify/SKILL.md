---
name: verify
description: Prove a change works before filing it: the gates, then the screen. Use before calling a change done.
---

Use synthetic data only. The gates prove the code works; only the screen proves
it looks and behaves right. CI runs the image, budgets, RLS and every spec, so
the local loop stays on the screen you changed.

1. While you work: `vp run check` after each edit, and `vp run test` when the
   API changed.
2. Start the stack once and leave it up:
   `flock ~/dev/scratchpad/frontline-plugin/e2e-stack.lock pnpm dev:stack`.
   Other agents share it, so check `docker ps` for `frontline-e2e-*` first. It
   serves the API from the last `pnpm image` and the UI from `pnpm dev:ui`: a
   UI edit shows on reload in a few seconds. After an API change, run
   `pnpm image` and start it again. `pnpm e2e --project=setup` makes the owner
   and saves its session in `e2e/test-results/.auth/owner.json`.
3. Open the changed screen on http://localhost:8080 with agent-browser and use
   it as a member would, next to the old app's same screen.
4. Break pass on that screen: 250+ rows, fast wheel bursts, Back after opening
   a row, switching pipeline, channel or filter mid-selection, 390 px wide,
   long names. Fix each bug you find in the change, or file it as an issue.
5. Run Bombadil (https://github.com/antithesishq/bombadil) for 2 minutes on
   that URL, signed in with the owner's `erxes_session` cookie:
   `CHROME=<Playwright's chrome-headless-shell> bombadil browser test --chrome-variant headless-shell --no-sandbox --cookie erxes_session=<value> --time-limit 2m --exit-on-violation --allow-url 'http://localhost:8080/frontline/*' <url>`.
6. Run a spec you added, and only that spec:
   `pnpm e2e --project=light <spec> --repeat-each=3`. After a link, button or
   `page.goBack()` that changes page, wait for the new page with
   `expectPage(page, heading)` or `toHaveURL`, never for text the old page
   shows too. A new screen gets a stop in `e2e/a11y*.spec.ts`.
7. Open the PR once the break pass is clean, with one screenshot of the changed
   screen after the fix. CI's `Screenshot` check fails without it; a change
   nobody can see takes the `no-screen-change` label.
8. When a failure traces to erxes-ui or core, such as an axe contrast hit on
   core's button, file it on erxes/erxes, add a `DECISIONS.md` row with the
   link, and assert only what the plugin draws.
9. Walk by hand what no spec drives, such as a provider webhook or the
   messenger on another site: core from an erxes checkout on branch `postgre`
   with its `verify-feature` skill, core given
   `CORE_PLUGIN_KEYS=frontline:<32+ character secret>`, web given
   `PUBLIC_PLUGINS=frontline_ui@http://localhost:3099/remoteEntry.js`,
   `core$ pnpm db:plugin-role frontline`, its URL in `.env` as `DATA_URL` with
   the same secret as `PLUGIN_SECRET`, then `pnpm dev:api` and `pnpm dev:ui`.
10. If the same failure happens twice, stop and report it with the output.
11. Merge only when CI on the PR's own last commit is green. A green rerun of an
    older commit, or main's run, proves nothing about this one.

Done when the break pass and Bombadil find nothing new. The handoff names the
gates that ran and any issue filed.
