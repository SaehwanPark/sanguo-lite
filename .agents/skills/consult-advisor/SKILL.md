---
name: consult-advisor
description: 복잡한 설계, 반복되는 막힘, 고위험 로직을 advisor에게 간결하게 자문하고 답변을 기록할 때 사용한다.
---

# 조언자 자문

## 자문

Brief에 문제, 최소 코드 발췌, 시도와 실패 이유, 고정 제약을 적는다. 전체 파일과 대화 기록은 전달하지 않는다. 등록된 `advisor`를 `fork_turns: none`으로 한 번 호출하고 모델·추론 강도는 역할 설정을 사용한다.

## Brief 템플릿

```text
문제와 결정할 질문 — <기대 동작, 관찰 결과, 작업자의 전제>
핵심 발췌 — <관련 코드·오류만>
시도와 제약 — <실패 이유, 변경 불가 조건>
요청 — <권고안과 검증 방법>
```

## 보충 왕복

꼭 필요한 누락 정보가 있을 때만 한 번의 보충 질문에 모은다. 답변 후 추가 질문 없이, 남은 불확실성을 밝힌 Option A/B로 끝낸다.

## 기록

작업자만 최종 답변을 `docs/advice/YYYYMMDD-HHMM-<topic-slug>.md`의 새 파일에 저장한다. 같은 UTC 시각을 파일명과 `date`에 쓰고 답변 전문을 붙인다. `git_commit`은 Brief 작성 시점의 전체 SHA, `related_files`는 저장소 상대 경로 목록이다.

```yaml
---
date: "<ISO 8601 UTC>"
git_commit: "<Brief 작성 시점의 전체 SHA>"
related_files: []
topic: "<topic-slug>"
---
```

기존 기록은 수정하지 않는다. 이름이 겹치면 사용 가능한 다음 UTC 분으로 새 파일을 만든다.
