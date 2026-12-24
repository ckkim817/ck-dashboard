---
name: verify-ck-dashboard
description: "Start the roadmap dashboard on its own port, drive it in the Orca browser and prove what it shows. Use when you change or must check the dashboard, its API or roadmap-ctl."
---

# Verify the roadmap dashboard

Run everything from the repo root. `<ROADMAP_KEY>` is the parent issue of a real roadmap: only read it. Writes go to a preview server.

## Launch

**Run folder.** This prints `RUN`. Shell variables end with a tool call, so begin every later block with `. <RUN>/env`. Each server gets its own run folder, so runs can go on side by side.

```sh
RUN=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/verify-ck-dashboard.XXXXXX")" && pwd); mkdir "$RUN/state" "$RUN/evidence"
cat > "$RUN/env" <<'EOS'
run() { "$@"; code=$?; printf '%s\t%s\n' "$code" "$(printf '%s ' "$@" | tr '\n' ' ')" >> "$RUN/evidence/run.log"; return $code; }
page() { run orca "$@" --page "$PAGE" --json | node -e 'const r=JSON.parse(fs.readFileSync(0,"utf8")),o=r.result??r.error;
  delete o.effects;const t=typeof o.result==="string"?o.result:JSON.stringify(o);console.log(t);
  fs.appendFileSync(process.argv[1],t+"\n");process.exitCode=r.ok?0:1' "$RUN/evidence/run.log"; }
json() { node -pe 'JSON.parse(fs.readFileSync(0,"utf8")).'"$1"; }
shot() { cp "$(page screenshot | json path)" "$RUN/evidence/$1.png"; }
tab() { PAGE=$(run orca tab create --url "http://127.0.0.1:$PORT/$2" --json | json result.browserPageId)
  echo "PAGE=$PAGE" >> "$RUN/env"; page viewport --width 1600 --height 1000
  page wait --selector "html[data-view=\"$1\"]" --timeout 30000; }
EOS
echo "RUN=$RUN" | tee -a "$RUN/env"
```

**Live server**, for reading `<ROADMAP_KEY>`:

```sh
PORT=$(node -e 'const s=net.createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
run env -u ROADMAP_TEAM -u ROADMAP_PROJECT -u ROADMAP_WORKSPACE ROADMAP_PARENT=<ROADMAP_KEY> ROADMAP_HARNESS_STATE_DIR="$RUN/state" \
  node harness/bin/roadmap-ctl.mjs dashboard start --port "$PORT" --json > "$RUN/start.json"
cat "$RUN/start.json"; echo "PORT=$PORT PID=$(json result.pid < "$RUN/start.json")" >> "$RUN/env"
```

`alreadyRunning` must be `false`. If it is `true`, the server is not yours: delete `$RUN/state`, never run `dashboard stop` with it, and repeat Launch from `mktemp`. `logFile` must be below `$RUN/state/`, or stop and fix the command.

**Preview server**, for writes and failures. Keep `detached`: some agents end all processes that a tool call leaves behind, even with `nohup`.

```sh
run node -e 'const log=fs.openSync(process.argv[1],"w");
  child_process.spawn("node",process.argv.slice(2),{detached:true,stdio:["ignore",log,log]}).unref()' \
  "$RUN/preview.log" harness/test-support/ui-preview.mjs --scenario <scenario> --port 0
for i in $(seq 20); do grep -q pid "$RUN/preview.log" && break; sleep 0.5; done; cat "$RUN/preview.log"
sed -nE 's/.*:([0-9]+)\/ \(pid ([0-9]+)\)$/PORT=\1 PID=\2/p' "$RUN/preview.log" >> "$RUN/env"
```

**Page.** After Doctor, `tab board` opens the page at 1600x1000 and waits for that view in `html[data-view]`. Exit code 0 means usable. A second argument is the query, such as `'?issue=DEMO-7'`.

## Doctor

Read only. `run curl -s "http://127.0.0.1:$PORT/api/health" | tee "$RUN/evidence/health.json"` must show the values of `echo $PID $PORT`, and `defaultScope.parent` must be `<ROADMAP_KEY>` (preview: `DEMO-1`).

## Drive

Pick a feature in [features/README.md](features/README.md) and follow its file.

- `page <orca browser command>` acts on your tab and prints the result, such as `page eval --expression '<js>'`.
- Selectors: `[data-key]` cards, `[data-edge]` lines, `[data-kpi]` numbers, `[data-action]` buttons, `[data-part]` drawer sections, `html[data-view]` state.
- Form fields: by label, never by id. `xpath=//*[@data-part="meta"]//label[normalize-space()="phase"]/following::select[1]`

## Helpers

The error probe. Install it after each page load, also after `goto` and `reload`. A second install only answers `already`.

```sh
page eval --expression "(() => { if (window.__v) return 'already'; window.__v = { csp: [], err: [] };
  new ReportingObserver((rs) => rs.forEach((r) => __v.csp.push(r.body.effectiveDirective)), { types: ['csp-violation'], buffered: true }).observe();
  addEventListener('error', (e) => __v.err.push(e.message));
  addEventListener('unhandledrejection', (e) => __v.err.push(String(e.reason))); return 'ok'; })()"
```

At the end, save it, then break something on purpose. The lists must be empty first and have one entry each afterwards. Otherwise the probe proves nothing.

```sh
page eval --expression 'JSON.stringify(window.__v)' | tee "$RUN/evidence/probe.json"
page eval --expression "document.createElement('i').setAttribute('style', 'color:red'); setTimeout(() => { throw new Error('probe'); }); 1"
page wait --timeout 1000; page eval --expression 'JSON.stringify(window.__v)' | tee "$RUN/evidence/probe-negative.json"
```

## Evidence

Everything is in `$RUN/evidence/`: `shot <name>` saves a screenshot, `run.log` holds each exit code, command and `page` result, and features add JSON files. Look at every screenshot. The files hold private data: never commit, attach or publish them.

## Cleanup

1. `run orca tab close --page "$PAGE" --json`
2. Stop only your own server.
   - Live, if `alreadyRunning` was `false` and `$RUN/state/dashboard.json` has the `pid` of `start.json`: `run env ROADMAP_HARNESS_STATE_DIR="$RUN/state" node harness/bin/roadmap-ctl.mjs dashboard stop --json`
   - Preview: `run kill -TERM "$PID"`
3. `rm -rf "$RUN/state"`. Keep `$RUN/evidence`.
4. Wait 5 seconds: the tab list lags. `run kill -0 "$PID"` and `run curl -s "http://127.0.0.1:$PORT/"` must fail, `orca tab list --json` must not contain `$PAGE`, and `ls "$RUN/evidence"` must show the files.
