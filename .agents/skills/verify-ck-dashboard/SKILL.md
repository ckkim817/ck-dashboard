---
name: verify-ck-dashboard
description: "Start the roadmap dashboard on its own port, drive it in the Orca browser and prove what it shows. Use when a change touches the dashboard, its API or roadmap-ctl, or when someone asks whether the dashboard really works."
---

# Verify the roadmap dashboard

Run everything from the repo root. `<ROADMAP_KEY>` is the parent issue of a real roadmap, which you only read. Writes go to a preview server.

## Launch

1. Make the run folder. It prints `RUN`. Shell variables do not survive between tool calls, so begin every later block with `. <RUN>/env`.

   ```sh
   RUN=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/verify-ck-dashboard.XXXXXX")" && pwd); mkdir "$RUN/state" "$RUN/evidence"
   cat > "$RUN/env" <<'EOS'
   run() { "$@"; code=$?; printf '%s\t%s\n' "$code" "$(printf '%s ' "$@" | tr '\n' ' ')" >> "$RUN/evidence/run.log"; return $code; }
   page() { run orca "$@" --page "$PAGE" --json | node -e 'const r=JSON.parse(require("fs").readFileSync(0,"utf8")),o=r.result??r.error;
     delete o.effects;const t=typeof o.result==="string"?o.result:JSON.stringify(o);console.log(t);
     require("fs").appendFileSync(process.argv[1],t+"\n");process.exitCode=r.ok?0:1' "$RUN/evidence/run.log"; }
   shot() { cp "$(page screenshot | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).path')" "$RUN/evidence/$1.png"; }
   tab() { PAGE=$(run orca tab create --url "http://127.0.0.1:$PORT/$2" --json | node -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).result.browserPageId')
     echo "PAGE=$PAGE" >> "$RUN/env"; page viewport --width 1600 --height 1000
     page wait --selector "html[data-view=\"$1\"]" --timeout 30000; }
   EOS
   echo "RUN=$RUN" | tee -a "$RUN/env"
   ```
2. Start one server. Every server gets its own run folder, so runs can go on side by side.
   - Live, for reading `<ROADMAP_KEY>`:

     ```sh
     PORT=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
     run env -u ROADMAP_TEAM -u ROADMAP_PROJECT -u ROADMAP_WORKSPACE ROADMAP_PARENT=<ROADMAP_KEY> ROADMAP_HARNESS_STATE_DIR="$RUN/state" \
       node harness/bin/roadmap-ctl.mjs dashboard start --port "$PORT" --json > "$RUN/start.json"
     cat "$RUN/start.json"; echo "PORT=$PORT PID=$(node -p 'require(process.argv[1]).result.pid' "$RUN/start.json")" >> "$RUN/env"
     ```

     `alreadyRunning` must be `false`. If it is `true`, the server belongs to someone else: delete `$RUN/state`, never run `dashboard stop` with it, and repeat Launch from `mktemp`. `logFile` must be below `$RUN/state/`. If not, stop and fix the command.
   - Preview, for writes and failures:

     ```sh
     run sh -c 'nohup node harness/test-support/ui-preview.mjs --scenario "$1" --port 0 > "$2" 2>&1 &' sh <scenario> "$RUN/preview.log"
     for i in $(seq 20); do grep -q pid "$RUN/preview.log" && break; sleep 0.5; done; cat "$RUN/preview.log"
     sed -nE 's/.*:([0-9]+)\/ \(pid ([0-9]+)\)$/PORT=\1 PID=\2/p' "$RUN/preview.log" >> "$RUN/env"
     ```
3. After Doctor, open the page: `tab board`. It opens a tab, sets 1600x1000 and waits for the first argument in `html[data-view]`. Exit code 0 means usable. A second argument is the query, such as `'?issue=DEMO-7'`.

## Doctor

Read only. `run curl -s "http://127.0.0.1:$PORT/api/health" | tee "$RUN/evidence/health.json"` must show the `pid` and `port` that you started (`echo $PID $PORT`), and `defaultScope.parent` must be `<ROADMAP_KEY>` (preview: `DEMO-1`).

## Drive

Pick a feature in [features/README.md](features/README.md) and follow its file.

- `page <orca browser command>` acts on your tab, logs the command and prints the result, such as `page eval --expression '<js>'`.
- Selectors: `[data-key]` cards, `[data-edge]` lines, `[data-kpi]` numbers, `[data-action]` buttons, `[data-part]` drawer sections, `html[data-view]` state.
- Form fields: by label, never by id. `xpath=//*[@data-part="meta"]//label[normalize-space()="phase"]/following::select[1]`

## Helpers

The error probe. Install it right after each page load, and again after `goto` or `reload`. A second install only answers `already`.

```sh
page eval --expression "(() => { if (window.__v) return 'already'; window.__v = { csp: [], err: [] };
  new ReportingObserver((rs) => rs.forEach((r) => __v.csp.push(r.body.effectiveDirective)), { types: ['csp-violation'], buffered: true }).observe();
  addEventListener('error', (e) => __v.err.push(e.message));
  addEventListener('unhandledrejection', (e) => __v.err.push(String(e.reason))); return 'ok'; })()"
```

At the end, save it and then break something on purpose. The first output must be empty lists, the second one entry in each. Otherwise the probe proves nothing.

```sh
page eval --expression 'JSON.stringify(window.__v)' | tee "$RUN/evidence/probe.json"
page eval --expression "document.createElement('i').setAttribute('style', 'color:red'); setTimeout(() => { throw new Error('probe'); }); 1"
page wait --timeout 1000; page eval --expression 'JSON.stringify(window.__v)' | tee "$RUN/evidence/probe-negative.json"
```

## Evidence

Everything is in `$RUN/evidence/`: `shot <name>` saves a screenshot, `run.log` holds each command after its exit code and what `page` read, and the features add their JSON files. Look at every screenshot yourself. The files contain private data: never commit, attach or publish them.

## Cleanup

1. `run orca tab close --page "$PAGE" --json`
2. Stop only your own server.
   - Live, if `alreadyRunning` was `false` and `$RUN/state/dashboard.json` has the `pid` of `start.json`: `run env ROADMAP_HARNESS_STATE_DIR="$RUN/state" node harness/bin/roadmap-ctl.mjs dashboard stop --json`
   - Preview: `run kill -TERM "$PID"`
3. `rm -rf "$RUN/state"`. Keep `$RUN/evidence`.
4. Wait 5 seconds, because the tab list lags. `run kill -0 "$PID"` and `run curl -s "http://127.0.0.1:$PORT/"` must fail, `orca tab list --json` must not contain `$PAGE`, and `ls "$RUN/evidence"` must show the files.
