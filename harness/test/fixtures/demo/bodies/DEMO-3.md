## 1. Context & Brainstorming

### 1.1 배경

* 대출 규칙이 **세 군데**에 흩어져 있어 연체료 계산이 서로 다르다.

## 2. Spec

규칙은 순수 함수로 두고 날짜는 호출자가 넘긴다. 메타 블록 형식의 예시는 다음과 같다.

````markdown
```roadmap-meta
lane: 예시 레인
code: X9
phase: done
```
````

```js
// - [ ] 코드 안의 체크박스는 수용 기준이 아니다
const dueDate = addDays(loanedAt, 14);
```

- [ ] 이 체크박스는 Spec 섹션에 있으므로 세지 않는다

## 3. Acceptance Criteria

**규칙**

- [ ] 연체 1일마다 연체료가 정해진 만큼 늘어난다
* [x] 예약된 책은 대출을 연장할 수 없다
- [X] 회원 등급마다 대출 한도가 다르다

**경계**

1. [ ] 반납일이 휴관일이면 다음 개관일로 미룬다
   - [ ] 연속 휴관일도 같은 규칙을 따른다

```text
- [ ] 이것도 세지 않는다
```

## 4. Verification & Delivery

* 검증 결과 및 PR 링크 기록 예정

```roadmap-meta
lane: 대출 코어
code: H1
phase: spec-review
badge: spec 리뷰
complexity: high
domain: backend
summary: "흩어진 대출/연체 규칙을 순수 함수 엔진 하나로 모은다."
```
