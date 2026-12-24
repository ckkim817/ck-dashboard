# Live roadmap

The board, `/api/snapshot` and `roadmap-ctl status` must agree on a real roadmap. This feature only reads.

## Reach

Start the live server and open it with `tab board`. The address needs no query, because the server has `<ROADMAP_KEY>` as its default scope.

## Drive

1. Begin to record requests, then install the error probe.

   ```sh
   page capture start
   ```
2. Refresh with the button, then with the key. Each time, wait until the time at the top changes.

   ```sh
   reread() { before=$(page eval --expression 'document.querySelector(".status-time").textContent'); echo "$before"; page "$@"
     page wait --timeout 30000 --fn "((t) => t.includes('기준') && t !== '$before')(document.querySelector('.status-time').textContent)"
     page eval --expression 'document.querySelector(".status-time").textContent'; }
   reread click --selector '[data-action="refresh"]'
   reread keypress --key r
   ```
3. Save what the page, the API and the command line show, right after each other, and compare.

   ```sh
   run orca eval --page "$PAGE" --json --expression 'JSON.stringify({
     cards: [...document.querySelectorAll("[data-key]")].map((e) => e.dataset.key),
     edges: [...document.querySelectorAll("[data-edge]")].map((e) => e.dataset.edge),
     lanes: [...document.querySelectorAll(".lane-name")].map((e) => e.textContent),
     badges: Object.fromEntries([...document.querySelectorAll("[data-key]")].map((e) => [e.dataset.key, e.querySelector(".badge").textContent])),
     kpis: Object.fromEntries([...document.querySelectorAll("[data-kpi]")].map((e) => [e.dataset.kpi, e.querySelector("b").textContent])),
   })' > "$RUN/evidence/page.json"
   run curl -s "http://127.0.0.1:$PORT/api/snapshot?refresh=1" -o "$RUN/evidence/api.json"
   run env -u ROADMAP_TEAM -u ROADMAP_PROJECT -u ROADMAP_WORKSPACE \
     node harness/bin/roadmap-ctl.mjs status --parent <ROADMAP_KEY> --json > "$RUN/evidence/cli.json"
   run node .agents/skills/verify-ck-dashboard/scripts/compare.mjs "$RUN/evidence/api.json" "$RUN/evidence/cli.json" "$RUN/evidence/page.json"
   ```
4. After everything else that you do on the live server, list the requests of the page.

   ```sh
   run orca network --page "$PAGE" --limit 500 --json > "$RUN/evidence/network.json"
   node -e 'const { entries, truncated } = require(process.argv[1]).result;
     const bad = entries.filter((e) => e.method !== "GET" || e.status >= 400);
     console.log({ requests: entries.length, refresh: entries.filter((e) => e.url.includes("refresh=1")).length, truncated, bad });' "$RUN/evidence/network.json"
   ```

## Expected

- `compare.mjs` ends with exit code 0 and `match: <n> cards, <m> edges`. Exit code 1 lists what differs, 2 means a wrong file or argument.
- The time at the top changes after the button and after the key, and `refresh` counts at least one request for each.
- `requests` is at least 1, `truncated` is `false` and `bad` is empty: only `GET`, and no status of 400 or more.

## Gotchas

- `roadmap-ctl` on the `PATH` runs the checkout that it was installed from. Use `node harness/bin/roadmap-ctl.mjs` to verify the code in front of you.
- `dashboard start` on a port where a dashboard already runs adopts that server: exit code 0, `alreadyRunning: true`, and its pid in your state folder. `dashboard stop` would then end a server that is not yours. The same state folder keeps returning it, even with a new port.
- `dashboard start --port 0` is refused with exit code 2. Pick a free port first. Only `ui-preview.mjs` takes `--port 0`.
- `orca network` also lists requests from before `capture start`. Use a tab that has seen nothing but this server.
- Somebody may edit an issue between the reads. When `compare.mjs` finds a difference, repeat steps 2 and 3 once. If it differs again, report a failure.
- The drawer shows local paths under "Orca 작업", and the JSON files hold them too. That is why live evidence stays private.
