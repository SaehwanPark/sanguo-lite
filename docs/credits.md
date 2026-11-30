# 삼국지 라이트 크레딧

## 음악과 효과음

기본 음악과 효과음은 삼국지 라이트용으로 작곡하고 합성했다. [음향 제작 소스](../scripts/generate-audio.py) · [배포용 음원](../packages/web/public/audio)

| 곡과 음원 | 제작·출처 |
| --- | --- |
| 타이틀 `title.mp3`, 전략 `strategy.mp3`, 외교 `diplomacy.mp3`, 전투 `battle.mp3` | 게임 전용 오음음계 장단과 플루트·현·타악 합성 |
| 승리 `victory.mp3`, 패배 `defeat.mp3` | 게임 전용 선율 두 곡 |
| 선택, 확인, 거절, 사건, 이동, 공격 | 게임 전용 짧은 합성 효과음 |
| 상대 턴 시작, 공세, 전술 반응, 완료 | 게임 전용 짧은 합성 효과음 |

작업 WAV와 번들 MP3는 `python3 scripts/generate-audio.py --masters /tmp/sanguo-wav --assets packages/web/public/audio`로 재생성한다. Python 3와 FFmpeg의 MP3 인코더가 필요하다. 제작 소스와 배포 자산은 저장소에 포함된다.

로컬 빌드에 아래 두 트랙을 넣으면 내정·외교·타이틀과 전투에 각각 사용한다. 저장소 루트에서 `npm run music:setup`을 실행하면 각 Pixabay 곡 페이지를 열고, 내려받은 MP3 경로를 물어본 뒤 `packages/web/src/audio-local/`에 필요한 이름으로 복사한다. 페이지에서 **Free download**를 직접 눌러 파일을 받은 다음 터미널에 파일 경로를 붙여 넣으면 된다. 기존 파일을 바꾸려면 `npm run music:setup -- --force`를 사용한다. 설치 후 `npm run dev` 또는 `npm run build:web`를 실행한다. 공개 소스 체크아웃에서는 기본 합성 음원을 사용한다. 외부 음악에는 [Pixabay 콘텐츠 라이선스](https://pixabay.com/service/terms/#license)가 적용된다.

| 장면 | 외부 트랙 |
| --- | --- |
| 전투 | [Battle Cinematic Heroic Orchestra · echoes_of_lumen](https://pixabay.com/music/orchestral-battle-cinematic-heroic-orchestra-586988/) |
| 비전투 | [Asian - Asian China Chinese Music · NastelBom](https://pixabay.com/music/china-asian-asian-china-chinese-music-452940/) |

## 시각 자료

타이틀의 강변 성문 삽화는 OpenAI ImageGen 기본 도구로 새로 만들었다. 브라우저에는 JPEG로 번들한다. 시나리오 카드의 미니 지도는 실제 초기 세력 색과 공용 도시 좌표를 사용한다. [삽화 파일](../packages/web/public/art/han-river-gate.jpg) · [지도 데이터](../packages/data/campaigns/han-map-v1.json)

삽화 제작 프롬프트

> Use case: historical-scene; asset type: a single panoramic title illustration for SanGuo Lite, an original Korean browser strategy game about the late Eastern Han. Render ONE coherent original wide 3:2 ink-and-mineral pigment landscape painting, with an unlettered field of dark blue charcoal mist on its left half (legible overlay UI goes here). On the middle and right, a late Han gray brick walled river town with low tiled gate roofs, broad waters curving towards layered mountains, a distant few muted ochre pennants, bare winter trees and a faint stone road. Dark ink wash with restrained mineral greens, very subtle aged-paper grain, a small area of copper-orange light on horizon. Historical Chinese landscape design, commanding quiet compositional clarity, atmospheric depth, prominent right-hand landscape, no portraits, text, calligraphy, logos, decorative borders, or watermarks. Original compositions and assets only.

## 역사 자료

캠페인과 인물은 역사 자료의 인물·관계를 바탕으로 게임의 초기 배치와 사건을 다시 구성했다. [게임과 제작 기록](campaign-production-plan.md) · [《삼국지》 위서·촉서·오서](https://zh.wikisource.org/wiki/三國志) · [《자치통감》](https://zh.wikisource.org/wiki/資治通鑑)
