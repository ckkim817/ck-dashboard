# pager

목록 화면에서 쓰는 작은 module이다.

- `paginate(items, page, size)`: `page`번째 묶음을 `{ items, pages }`로 돌려준다. `pages`는 `[1, 2, 3]` 같은 페이지 번호 목록이다.
- `parsePageParam(text)`: URL의 `page` 값을 페이지 번호로 바꾼다.
