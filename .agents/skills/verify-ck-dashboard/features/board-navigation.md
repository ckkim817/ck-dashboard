# Board navigation

Opening cards, filtering, keys, addresses, the sample and dark colors. Nothing here writes.

## Reach

Open the board with `tab board`, on the live server or on preview `rich`. Choose a card for `KEY`, on `rich` for example `DEMO-7`, and note it: `echo KEY=<issue key> >> "$RUN/env"`. Install the error probe.

## Drive

1. Look at the board, then open the card.

   ```sh
   shot board-light
   page click --selector "[data-key=\"$KEY\"]"
   page eval --expression '({ open: !document.querySelector("#drawer").hidden, address: location.search, focus: document.activeElement.id, parts: [...document.querySelectorAll("#drawer [data-part]")].map((e) => e.dataset.part) })'
   shot drawer
   page keypress --key Escape
   ```
2. Filter by a number that is not 0, here `done`, and compare it with the API.

   ```sh
   page click --selector '[data-kpi="done"]'
   page eval --expression '({ pressed: document.querySelector("[data-kpi=done]").getAttribute("aria-pressed"), matches: [...document.querySelectorAll(".card.is-match")].map((e) => e.dataset.key).sort() })'
   run curl -s "http://127.0.0.1:$PORT/api/snapshot" | node -pe 'JSON.stringify(JSON.parse(require("fs").readFileSync(0,"utf8")).result.issues.filter((i) => i.status === "done").map((i) => i.identifier).sort())'
   shot filter
   ```
3. With the filter on, open the card and the dialog for a new issue. Then press Escape three times and read the state each time.

   ```sh
   page click --selector "[data-key=\"$KEY\"]"; page click --selector '[data-action="new-issue"]'
   for step in 0 1 2 3; do
     [ $step = 0 ] || page keypress --key Escape
     page eval --expression '({ dialog: document.querySelector("#create-issue").open, drawer: !document.querySelector("#drawer").hidden, filter: document.querySelector("[data-kpi=done]").getAttribute("aria-pressed"), focus: document.activeElement.dataset.key ?? document.activeElement.id })'
   done
   ```
4. Switch to the sample and go back.

   ```sh
   page click --selector '[data-action="toggle-demo"]'; page wait --selector 'html[data-view="board"]' --timeout 30000
   page eval --expression '({ address: location.search, cards: document.querySelectorAll("[data-key]").length, onlyDemo: [...document.querySelectorAll("[data-key]")].every((e) => e.dataset.key.startsWith("DEMO-")), newIssueDisabled: document.querySelector("[data-action=new-issue]").disabled })'
   shot sample
   page back; page wait --selector "[data-key=\"$KEY\"]" --timeout 30000
   page eval --expression '({ address: location.search, title: document.title, cards: document.querySelectorAll("[data-key]").length })'
   ```
5. Look at the dark colors, then return to the default.

   ```sh
   page set media --color-scheme dark; shot board-dark; page set media
   ```
6. Read the error probe now, because the next step loads the page again. Then open an address with a card, and one with an issue that does not exist.

   ```sh
   page goto --url "http://127.0.0.1:$PORT/?issue=$KEY"; page wait --selector '#drawer:not([hidden])' --timeout 30000
   page eval --expression '({ address: location.search, title: document.querySelector("#drawer-title").textContent })'
   page goto --url "http://127.0.0.1:$PORT/?issue=DEMO-999"; page wait --selector 'html[data-view="board"]' --timeout 30000
   page eval --expression '({ address: location.search, notice: document.querySelector("#notice p").textContent })'
   ```

## Expected

- A click opens `#drawer`, the address becomes `?issue=<KEY>` and the focus is on `drawer-title`. The parts are `head`, `state`, `summary`, `criteria`, `dependencies`, `meta`, `session`, `routing`, `extras`, `body`.
- The number has `aria-pressed="true"`, and the matching cards are the ones the API gives.
- Each Escape closes one layer: the dialog, then the drawer, then the filter. When the drawer closes, the focus is on its card.
- The sample has the address `?demo=1`, only `DEMO-*` cards and a disabled `새 이슈`. Going back shows the first roadmap again.
- An address with a card opens its drawer. For the missing issue the page says "주소에 있는 DEMO-999 이슈가 이 범위에 없습니다." and removes `issue` from the address.
- Screenshots: no text on a card overlaps, no line runs over a card, and all text is readable in dark colors.

## Gotchas

- `orca console` shows neither CSP violations nor uncaught errors. Zero lines there mean nothing. Only the error probe with its negative control counts.
- A screenshot is a temporary file that expires after 24 hours. `shot` copies it at once.
- `page set media` without an option resets the colors. Until then every screenshot of the tab stays dark.
