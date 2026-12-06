# P4-4B 어전회의 재현 감사

버전 1.49.0, 코드 기준 `54540dc0d85e60c894834a958749503fe5010d4f`, 시나리오 `scen_guandu_realm_200`, 세력 `fac_cao`, 시드 809로 세 달을 진행했다. 실제 합법 명령으로 낙양 접경 태수와 수춘 후방 태수를 배치하고, 원소 세력 보호 방침을 설정했다.

## 분기 안건

- **낙양 방비 검토** (intelligence-response, open, 1 choices, expires 2404)
- **진류 방비 검토** (intelligence-response, open, 2 choices, expires 2404)

안건은 최대 2건이고, 실제 접경·후방 태수와 책사·고지력 장수의 의견을 담는다. 두 가지 합법 선택지가 있는 안건을 열어 진언 무시를 적용했으며 충성도 변화가 없었다.

## 리플레이

| 시점 | 명령 | 리플레이 SHA-256 | 감사 | 파일 |
| --- | ---: | --- | --- | --- |
| 회의 열기 전 | 224 | `0689265d7f7a754e6255787895f5b72f793a353b097079adae8c1355268e87f7` | 통과 | [gzip JSON](replays/guandu-fac_cao-seed-809-agenda-open.json.gz) |
| 진언 무시 후 | 226 | `eb5b4b5b8a74344b361f490dc63a90c575f021726503bea8dfa6512e7d39a178` | 통과 | [gzip JSON](replays/guandu-fac_cao-seed-809-agenda-ignored.json.gz) |

각 저장 리플레이는 MCP audit_replay로 재생해 명령·이벤트·체크포인트 일치를 확인했다. 같은 시드 반복 감사 결과는 report.json의 deterministicRepeat에 있다.

## 재현

~~~sh
npm run audit:p4b-council -- --seed=809 --verify-replay
~~~

이 표본은 고정 Guandu 판의 계약과 리플레이 재현을 확인하며 장기 밸런스나 자연 안건 빈도를 측정하지 않는다. 첩보 정밀도와 군주 개입의 효용은 P5 통합 감사에서 별도 판정한다.
