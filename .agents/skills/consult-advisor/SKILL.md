---
name: consult-advisor
description: 복잡한 설계, 반복되는 막힘, 고위험 로직을 advisor에게 간결하게 자문하고 답변을 기록할 때 사용한다.
---

# 조언자 자문

등록된 `advisor`를 `fork_turns: none`으로 한 번 호출한다. 전체 파일과 대화 기록 대신 아래 Brief만 전달한다.

```text
문제와 결정할 질문 — <기대 동작, 관찰 결과, 작업자의 전제>
핵심 발췌 — <관련 코드·오류만>
시도와 제약 — <실패 이유, 변경 불가 조건>
요청 — <권고안과 검증 방법>
```

꼭 필요한 누락 정보만 한 번의 보충 질문에 모으고, 그 뒤에는 남은 불확실성을 밝힌 Option A/B로 끝낸다.

작업자만 최종 답변 전문을 `docs/advice/YYYYMMDD-HHMM-<topic-slug>.md` 새 파일에 저장한다. 앞머리에 UTC `date`, Brief 시점의 전체 SHA `git_commit`, 저장소 상대 경로 `related_files`, `topic`을 쓴다. 형식은 `npm test`가, 기존 기록의 수정 금지는 CI가 검사한다.
