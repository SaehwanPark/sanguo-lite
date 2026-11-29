# 삼국지 게임 지식베이스

삼국지 라이트의 턴제 규칙과 초기 시나리오를 설계할 때 읽을 자료다. 프로젝트의 확정 규칙은 [시스템 및 시각 명세서](system-and-visual-specification.md)와 구현의 타입·스키마에 기록한다.

## 필요한 정보 찾기

| 필요한 정보 | 읽을 위치와 확인할 내용 | 자료 |
| --- | --- | --- |
| 《삼국지 2》 월간 턴, 내정·인사·외교 | 일본어 Steam 판 매뉴얼에서 `ゲームの進行`, `MAINルール`, `MAINコマンド一覧`을 검색한다. 각 영지에 매달 명령 기회가 오고 행동 자격이 있는 장수에게 명령을 내린다. 등용, 동맹, 내정 등은 명령별 요건을 확인한다. | [코에이 테크모 공식 매뉴얼 PDF](https://cdn.akamai.steamstatic.com/steam/apps/521690/manuals/San2.pdf?t=1720764847) |
| 《삼국지 2》 헥스 전투와 전후 처리 | 영어 NES 매뉴얼의 인쇄 페이지 35쪽 `War`, 39쪽 `HEX Commands`, 42쪽 `War Pointers`를 본다. 일본어 Steam 판의 `HEXコマンド`에서는 지형에 따른 이동력 소모, 인접 시 이동 정지, 공격·화계·퇴각을 확인할 수 있다. | [코에이 NES 매뉴얼 스캔](https://www.digitpress.com/library/manuals/nes/Romance%20of%20the%20Three%20Kingdoms%20II.pdf), [코에이 테크모 Steam 판 매뉴얼](https://cdn.akamai.steamstatic.com/steam/apps/521690/manuals/San2.pdf?t=1720764847) |
| 《삼국지 2》 시나리오, 세력·도시 배치와 한국어 명칭 | 공식 매뉴얼의 `シナリオ`에서 시작 연도와 선택 가능한 군주를 확인한다. 한국어 위키에서 개별 시나리오로 들어가 세력별 지배국을 찾아본다. 위키의 시나리오 명칭은 한국어 DOS판, 지도와 세력색은 윈도우 리메이크판 기준이다. | [Steam 판 매뉴얼](https://cdn.akamai.steamstatic.com/steam/apps/521690/manuals/San2.pdf?t=1720764847), [서리위키 시나리오 색인](https://seore.org/w/%EB%AC%B8%EC%84%9C:%EC%82%BC%EA%B5%AD%EC%A7%80%202/%EC%8B%9C%EB%82%98%EB%A6%AC%EC%98%A4) |
| 《삼국지 2》 장수 능력치·재야 등장, 콘솔판 세부 규칙 | GameFAQs의 SNES 항목에서 `General Statistics`, `Free Generals Guide`를 찾아 장수 이름과 판본을 확인한다. 명령과 전투 동작은 공략의 `The Command Screen`, `War` 절부터 읽는다. 다른 이식판 자료는 Kongming’s Archives의 판본과 매뉴얼 목록에서 찾는다. | [GameFAQs SNES 가이드 색인](https://gamefaqs.gamespot.com/snes/588628-romance-of-the-three-kingdoms-ii/faqs), [Kongming’s Archives 자료 색인](https://kongming.net/2/) |
| 《삼국지 3》 도시 위임 | 일본어 매뉴얼의 인쇄 페이지 58~59쪽 `MAINコマンド一覧`에서 `委任`을 찾는다. 전체 위임·직할과 도시별 생산형·군사형·적응형 위임이 있어 위임 단위와 정책을 비교할 수 있다. 《삼국지 2》에도 위임 영지의 자동 명령이 있다. | [코에이 테크모 《삼국지 3》 매뉴얼](https://cdn.akamai.steamstatic.com/steam/apps/521710/manuals/San3.pdf?t=1500359814), [《삼국지 2》 MAIN 규칙](https://cdn.akamai.steamstatic.com/steam/apps/521690/manuals/San2.pdf?t=1720764847) |
| 《삼국지 11》 장수 특기 | PC판 PK 공식 매뉴얼에서 `特技`를 읽는다. 기본적으로 특기는 장수당 하나이며 특기가 없는 장수도 있다. 공략 위키의 `特技一覧`에서 행군·계략·내정 등 분야별 효과와 PC·콘솔·PK 주석을 찾는다. | [코에이 테크모 《삼국지 11 PK》 매뉴얼](https://cdn.akamai.steamstatic.com/steam/apps/628070/manuals/32sangokushi11wpk_manual.pdf?t=1516151052), [《삼국지 11》 공략 위키 특기 목록](https://w.atwiki.jp/sangokushi11/pages/13.html) |
| 《삼국지 14》 보급 연결성 | 공식 웹 매뉴얼 `Marching`의 `Supply Lines`를 읽는다. 출진 도시와 부대는 아군·동맹 영토를 잇는 경로로 연결된다. 경로가 끊겼을 때의 사기 및 상태 변화는 도시 인접 그래프를 활용하는 간소화된 보급 규칙의 참고가 된다. | [코에이 테크모 《삼국지 14》 웹 매뉴얼](https://www.koeitecmoamerica.com/manual/rtk14/en/5100.html) |
| 관도대전의 연표, 인물과 지명 | 《자치통감》 권63의 건안 5년(200년) 절에서 `官渡`, `白馬`, `曹操`, `袁紹`를 검색한다. 시작 월에 어느 인물과 사건을 배치할지 검토할 때 해당 월의 기사와 앞뒤 맥락을 확인한다. | [위키문헌 《자치통감》 권63](https://zh.wikisource.org/wiki/%E8%B3%87%E6%B2%BB%E9%80%9A%E9%91%91/%E5%8D%B7063) |

## 읽고 기록하는 방법

1. 규칙을 확인할 때는 대상 판본의 공식 매뉴얼부터 읽는다. 위키와 공략은 찾아볼 용어, 데이터 위치, 문서에 없는 관찰 사례를 찾는 데 쓴다. 자료가 엇갈리면 플랫폼, 지역, 기본판·확장판을 확인해 차이를 기록한다.
2. 시나리오 조사에서는 사료에 나오는 인물·시점·지명, 기존 게임의 배치, 삼국지 라이트의 설계 결정을 구분한다. 초기 자원과 능력치 등 밸런스 수치는 프로젝트에서 정한다.
3. 작업에 필요한 항목만 확인한다. 명세나 PR에는 출처 URL, 판본, 절·페이지 또는 검색어, 확인한 사실, 프로젝트에 적용할 결정을 짧게 남긴다. 원본 게임의 자산과 전체 데이터 표를 옮기지 않는다.

## 조사 예시

- **한 달에 누가 행동할 수 있는가?** 《삼국지 2》 매뉴얼의 `MAINルール → ターン`으로 이동한다. Steam 판에서는 그 달에 명령을 실행한 장수가 다음 달까지 다시 행동할 수 없다. 이 규칙을 참고해 삼국지 라이트의 도시별 행동 한도와 장수별 행동 자격을 결정하고 명세에 기록한다. [공식 매뉴얼](https://cdn.akamai.steamstatic.com/steam/apps/521690/manuals/San2.pdf?t=1720764847)
- **관도대전 시나리오의 시작 연도는 어디에서 확인하는가?** 시스템 명세의 JSON 예시는 200년을 사용한다. 《자치통감》 건안 5년 기사에서 관도와 백마를 확인할 수 있다. 《삼국지 2》 Steam 판 매뉴얼의 세 번째 시나리오는 201년에 시작한다. 우리 시나리오에 쓸 월과 장수 소속은 사료의 해당 월을 기준으로 검토하고 설계로 확정한다. [《자치통감》 권63](https://zh.wikisource.org/wiki/%E8%B3%87%E6%B2%BB%E9%80%9A%E9%91%91/%E5%8D%B7063), [《삼국지 2》 공식 매뉴얼](https://cdn.akamai.steamstatic.com/steam/apps/521690/manuals/San2.pdf?t=1720764847)
