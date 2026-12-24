# Failure states

What the page says when Orca is down, Linear limits the calls, a write works only in part, the graph has a cycle, or there is nothing yet.

## Reach

One run per scenario, from Launch to Cleanup. Open the page with the view from the table, follow Drive, and take a screenshot with `shot <scenario>`. The runs are independent, so they can go on at the same time.

| Scenario | Open with |
| -- | -- |
| `orca-down` | `tab error` |
| `rate-limited`, `partial-failure`, `cycle` | `tab board` |
| `empty` | `tab empty` |

## Drive

- `orca-down` and `empty`: read the message.

  ```sh
  page eval --expression '({ view: document.documentElement.dataset.view, message: document.querySelector("#message").innerText, buttons: [...document.querySelectorAll("#message button")].map((e) => e.textContent) })'
  ```
- `rate-limited`: refresh once.

  ```sh
  page eval --expression 'document.querySelectorAll("[data-key]").length'
  page click --selector '[data-action="refresh"]'; page wait --text '갱신 실패' --timeout 10000
  page eval --expression '({ cards: document.querySelectorAll("[data-key]").length, status: document.querySelector(".status").innerText })'
  ```
- `partial-failure`: create an issue that waits for `DEMO-7`.

  ```sh
  page click --selector '[data-action="new-issue"]'
  page fill --selector 'xpath=//*[@id="create-issue"]//label[normalize-space()="제목"]/following::input[1]' --value '관계가 빠진 이슈'
  page fill --selector 'xpath=//*[@id="create-issue"]//label[normalize-space()="먼저 끝나야 하는 이슈"]/following::input[1]' --value DEMO-7
  page click --selector '#create-issue [data-action="submit"]'
  page wait --timeout 10000 --fn 'document.querySelector("#drawer-title")?.textContent === "관계가 빠진 이슈"'
  page eval --expression '({ notice: document.querySelector("#notice").innerText, address: location.search, cards: document.querySelectorAll("[data-key]").length })'
  ```
- `cycle`: count the lines of the cycle and read the number of warnings.

  ```sh
  page eval --expression '({ cycleLines: document.querySelectorAll("[data-edge].is-cycle").length, warnings: document.querySelector("[data-kpi=warnings] b").textContent })'
  ```

## Expected

- `orca-down`: the view is `error`, the message is "Orca에 연결할 수 없습니다", and the buttons are `다시 시도` and `샘플로 보기`.
- `rate-limited`: the number of cards stays the same. The top says "갱신 실패", "Linear 호출 한도를 넘었습니다" and when it reads again.
- `partial-failure`: the notice says "일부 관계를 추가하지 못했습니다" with `linear_timeout`, and the issue exists: one more card, and its drawer is open.
- `cycle`: `cycleLines` is at least 1 and `warnings` is at least 1.
- `empty`: the view is `empty` and the message is "아직 이슈가 없습니다".

## Gotchas

- `tab board` never succeeds for `orca-down` and `empty`. The wait fails after 30 seconds although the page is right.
- `rate-limited` fails on every read after the first one. To see the first state again, restart the preview.
