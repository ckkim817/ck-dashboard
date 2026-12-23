# pager

목록 화면에서 쓰는 작은 module이다.

- `paginate(items, page, size)`: `page`번째 묶음을 `{ items, pages, hasNext }`로 돌려준다. `pages`는 `[1, 2, 3]` 같은 페이지 번호 목록이다.
- `parsePageParam(text)`: URL의 `page` 값을 페이지 번호로 바꾼다.

## 이번 변경

"다음" 버튼을 켜고 끌 수 있도록 `paginate`가 `hasNext`를 함께 돌려준다.

## Acceptance Criteria

1. 모든 페이지의 `items`를 순서대로 이어 붙이면 원래 목록과 같다.
2. `hasNext`는 뒤에 항목이 더 있으면 `true`, 없으면 `false`다.
3. `parsePageParam`은 1 이상의 정수를 돌려준다. 값이 없거나, 숫자가 아니거나, 1보다 작으면 1이다.
