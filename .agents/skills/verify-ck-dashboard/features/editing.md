# Editing

Saving metadata, refusing a cycle, creating an issue, and a change that somebody else makes.

## Reach

Preview `rich` only, opened with `tab board`. Never write to the live server. A restart brings the first values back, so every step can be repeated. Install the error probe.

Drive uses `api <issue key>` to show what the server has. Add it to the run:

```sh
cat >> "$RUN/env" <<'EOS'
api() { run curl -s "http://127.0.0.1:$PORT/api/snapshot" | node -pe 'const s=JSON.parse(require("fs").readFileSync(0,"utf8")).result,i=s.issues.find((x)=>x.identifier===process.argv[1]);JSON.stringify({cards:s.issues.length,edges:s.edges.length,phase:i?.phase,badge:i?.badge,title:i?.title})' "$1" | tee -a "$RUN/evidence/run.log"; }
EOS
```

## Drive

1. Change the phase of `DEMO-7`.

   ```sh
   api DEMO-7; page click --selector '[data-key="DEMO-7"]'
   page select --selector 'xpath=//*[@data-part="meta"]//label[normalize-space()="phase"]/following::select[1]' --value reviewing
   page eval --expression 'document.querySelector("[data-key=DEMO-7]").innerText'
   page click --selector '[data-action="save-meta"]'
   page eval --expression 'document.querySelector("#notice p").textContent'
   page wait --timeout 10000 --fn 'document.querySelector("[data-key=DEMO-7] .badge").textContent === "리뷰/최적화"'; api DEMO-7
   ```
2. Try to make `DEMO-5` wait for `DEMO-7`, which already waits for `DEMO-5`.

   ```sh
   page click --selector '[data-key="DEMO-5"]'
   page fill --selector 'xpath=//*[@data-part="dependencies"]//label[normalize-space()="이슈 키"]/following::input[1]' --value DEMO-7
   page eval --expression 'document.querySelector("[data-part=dependencies] form").innerText'
   page click --selector '[data-action="add-dep"]'; page wait --text '추가하면 의존성이 순환합니다' --timeout 10000
   page eval --expression '({ problem: document.querySelector("[data-part=dependencies] .problem").innerText, edges: document.querySelectorAll("[data-edge]").length })'; api DEMO-5
   ```
3. Submit a new issue without a title, then with one.

   ```sh
   page click --selector '[data-action="new-issue"]'; page click --selector '#create-issue [data-action="submit"]'
   page eval --expression 'document.querySelector("#create-issue").innerText.includes("제목을 입력하세요")'
   page fill --selector 'xpath=//*[@id="create-issue"]//label[normalize-space()="제목"]/following::input[1]' --value '검증용 이슈'
   page click --selector '#create-issue [data-action="submit"]'
   page wait --timeout 10000 --fn 'document.querySelector("#drawer-title")?.textContent === "검증용 이슈"'
   page eval --expression '({ address: location.search, cards: document.querySelectorAll("[data-key]").length, notice: document.querySelector("#notice p").textContent })'
   ```

   Then run `api <the new key>`.
4. Change `DEMO-4` from outside the page, then refresh.

   ```sh
   BADGE='document.querySelector("[data-key=DEMO-4] .badge").textContent'; page eval --expression "$BADGE"
   run curl -s -X PATCH -H 'Content-Type: application/json' -d '{"meta":{"phase":"reviewing"}}' "http://127.0.0.1:$PORT/api/issues/DEMO-4/meta"
   page eval --expression "$BADGE"; page click --selector '[data-action="refresh"]'
   page wait --timeout 10000 --fn "$BADGE === '리뷰/최적화'"; page eval --expression "$BADGE"
   page eval --expression 'performance.getEntriesByType("resource").map((e) => e.name).filter((name) => name.includes("/api/snapshot")).slice(-1)'
   ```

## Expected

- Saving: the card says "저장 안 됨" after the selection. After saving, the notice is "DEMO-7의 메타를 저장했습니다.", and both the badge and the API change from `implementing` to `reviewing`.
- Cycle: a warning appears while typing. After submitting, the page says "추가하면 의존성이 순환합니다" with the path, and the number of edges stays the same on the page and in the API.
- New issue: without a title "제목을 입력하세요" appears. With one, there is one more card on the page and in the API, and the drawer of the new issue is open.
- Change from outside: the badge is `spec 리뷰` before and right after the `PATCH`, and `리뷰/최적화` after the refresh. The last request is `/api/snapshot?refresh=1`.

## Gotchas

- The notice comes before the card. When "메타를 저장했습니다" appears, the card still has its old badge until the page has read again. Wait for the badge, not for the notice.
- Use `DEMO-7`, an open issue without a stored `badge`. The Linear state fixes the badge of an issue that is Done or Canceled, whatever its phase.
- Field ids such as `field-21` change with every drawer. Use the label.
