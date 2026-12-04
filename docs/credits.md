# 삼국지 라이트 크레딧

## 음악과 효과음

기본 배경 음악(8슬롯)과 효과음(18슬롯)은 `CC-BY-4.0` 또는 `CC0` 음원이며, 결재와 전투 결과 효과음 7종은 이 프로젝트에서 합성했다. 단일 출처 메타데이터는 [audio-manifest.json](../packages/web/public/audio/audio-manifest.json)에서 관리하며, 게임 내 음향·연출 설정 모달에서도 현재 재생 중인 트랙 정보를 확인할 수 있다.

### 배경 음악 (BGM)

삼국지 5의 상황별 무드를 참고해 8개 슬롯으로 구성했으며, 전체 번들은 128 kbps 스테레오 MP3(`44.1 kHz`, `-18 LUFS`) 기준으로 `12.68 MB`다.

| 슬롯 | 트랙명 | 저작자 | 라이선스 | 편집 여부 | 출처 |
| --- | --- | --- | --- | --- | --- |
| `title` | Wuxia (Loop) | PeriTune (Sakuya2) | CC-BY-4.0 | 루프 구간 128 kbps MP3 변환 및 `-18 LUFS` 정규화 | [PeriTune](https://peritune.com/blog/2018/06/24/wuxia/) |
| `strategy-peace` | Taohua (Loop) | PeriTune (Sakuya2) | CC-BY-4.0 | 루프 구간 128 kbps MP3 변환 및 `-18 LUFS` 정규화 | [PeriTune](https://peritune.com/blog/2021/03/03/taohua/) |
| `strategy-tension` | Big Mojo | Kevin MacLeod (Incompetech) | CC-BY-4.0 | 앞뒤 무음 제거, 128 kbps MP3 변환 및 `-18 LUFS` 정규화 | [Incompetech](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100306) |
| `diplomacy` | Shenxian (Loop) | PeriTune (Sakuya2) | CC-BY-4.0 | 루프 구간 128 kbps MP3 변환 및 `-18 LUFS` 정규화 | [PeriTune](https://peritune.com/blog/2020/06/05/shenxian/) |
| `battle-field` | Wuxia2 (Loop) | PeriTune (Sakuya2) | CC-BY-4.0 | 루프 구간 128 kbps MP3 변환 및 `-18 LUFS` 정규화 | [PeriTune](https://peritune.com/blog/2018/10/13/wuxia2/) |
| `battle-siege` | Wuxia3 (Loop) | PeriTune (Sakuya2) | CC-BY-4.0 | 루프 구간 128 kbps MP3 변환 및 `-18 LUFS` 정규화 | [PeriTune](https://peritune.com/blog/2021/05/22/wuxia3/) |
| `victory` | The Curtain Rises | Kevin MacLeod (Incompetech) | CC-BY-4.0 | 앞뒤 무음 제거, 128 kbps MP3 변환 및 `-18 LUFS` 정규화 | [Incompetech](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100370) |
| `defeat` | News of Sorrow | Kevin MacLeod (Incompetech) | CC-BY-4.0 | 앞뒤 무음 제거, 128 kbps MP3 변환 및 `-18 LUFS` 정규화 | [Incompetech](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100740) |

### 효과음 (SFX)

모든 효과음은 `44.1 kHz` 모노 128 kbps MP3로 통일하고 앞뒤 무음 제거(`select`는 시작 지점 0 ms 트리밍)와 `-16 LUFS` 정규화를 적용했다.

| 슬롯 | 트랙명 | 저작자 | 라이선스 | 편집 여부 | 출처 |
| --- | --- | --- | --- | --- | --- |
| `select` | UI Click 1 (`click1.wav`) | Kenney | CC0 | 0 ms 시작 무음 제거, 피크 안전 `-16 dBFS` 정규화 | [Kenney UI Audio](https://kenney.nl/assets/ui-audio) |
| `confirm` | Interface Confirmation 002 | Kenney | CC0 | 무음 제거 및 `-16 LUFS` 정규화 | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) |
| `reject` | Interface Error 004 | Kenney | CC0 | 무음 제거 및 피크 안전 `-16 dBFS` 정규화 | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) |
| `move` | Horde War Drums (March Excerpt) | William Hector | CC0 | 앞 `0.65s` 추출·페이드아웃 및 `-16 LUFS` 정규화 | [OpenGameArt](https://opengameart.org/content/horde-war-drums-loop) |
| `attack-melee` | Sword Clash 1 (`sword.1.ogg`) | StarNinjas | CC0 | 무음 제거 및 `-16 LUFS` 정규화 | [OpenGameArt](https://opengameart.org/content/20-sword-sound-effects-attacks-and-clashes) |
| `attack-ranged` | Battle Bow Shot (`Bow.wav`) | artisticdude | CC0 | 무음 제거 및 피크 안전 `-16 dBFS` 정규화 | [OpenGameArt](https://opengameart.org/content/battle-sound-effects) |
| `attack-fire` | Fire Spell Impact 1 | lentikula | CC0 | `1.35s` 트리밍·페이드아웃 및 `-16 LUFS` 정규화 | [OpenGameArt](https://opengameart.org/content/150-combat-sound-effects) |
| `status-debuff` | RPG Spell 02 | rubberduck | CC0 | 무음 제거 및 `-16 LUFS` 정규화 | [OpenGameArt](https://opengameart.org/content/80-cc0-rpg-sfx) |
| `status-buff` | Attack Buff 04 | leohpaz | CC-BY-4.0 | `1.30s` 트리밍·페이드아웃 및 `-16 LUFS` 정규화 | [OpenGameArt](https://opengameart.org/content/8-heals-and-buffs-sfx) |
| `event` | Scroll / Book 01 | rubberduck | CC0 | 무음 제거 및 `-16 LUFS` 정규화 | [OpenGameArt](https://opengameart.org/content/80-cc0-rpg-sfx) |
| `diplomacy` | Interface Confirmation 004 | Kenney | CC0 | 무음 제거 및 `-16 LUFS` 정규화 | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) |

결과 효과음과 결재 요청음의 소스는 [합성 스크립트](../scripts/generate-audio.py)에 있다. 18개 효과음은 44.1 kHz 모노 MP3이며 평균 레벨 `−19 ± 3 dBFS RMS`와 최대 `−1 dBTP`를 [검증 스크립트](../scripts/normalize-sfx.py)로 확인한다.

### 전처리 및 사용자 지정 음원(BYOM)

신규 효과음이나 배경 음악을 교체할 때는 [음향 전처리 스크립트](../scripts/prepare-audio.py)(Python 3 + FFmpeg 필요)로 동일한 무음 제거와 음압 기준을 유지할 수 있다.

```bash
python3 scripts/prepare-audio.py single --input raw.wav --output packages/web/public/audio/sfx/select.mp3 --mode sfx --start-threshold -40
```

개인 소장 음원(`.mp3`, `.ogg`, `.wav`)을 8개 BGM 슬롯별로 지정·교체·복원하려면 커서키 기반 TUI 매니저를 실행한다.

```bash
npm run music:tui
```

- TUI에서 `↑`/`↓`로 슬롯을 고르고 `Enter`로 로컬 음원 디렉토리를 탐색해 선택하면 `packages/web/public/audio/custom/`에 복사되고 `custom-audio-manifest.json`이 자동 갱신된다. 이 디렉토리는 `.gitignore`에 등록되어 저장소에 커밋되지 않는다.
- `.ogg` 파일 선택 시 macOS Safari/Tauri(WKWebView) 호환성 안내를 표시하며, 시스템에 `ffmpeg`가 설치되어 있으면 `.mp3`로 자동 변환해 복사하는 옵션을 제공한다.
- `r`로 개별 슬롯을, `a`로 전체 슬롯을 기본 CC-BY 트랙으로 복원할 수 있으며, 커스텀 파일이 누락·손상·미지원 포맷일 경우 런타임이 자동으로 기본 CC-BY 트랙으로 폴백한다.
- 기존 Pixabay 보조 흐름도 TUI 메뉴(`p`) 또는 CLI 플래그(`npm run music:setup -- --battle <파일> --non-battle <파일>`)로 계속 사용할 수 있다.

| 장면 | 외부 보조 트랙 |
| --- | --- |
| 전투 | [Battle Cinematic Heroic Orchestra · echoes_of_lumen](https://pixabay.com/music/orchestral-battle-cinematic-heroic-orchestra-586988/) |
| 비전투 | [Asian - Asian China Chinese Music · NastelBom](https://pixabay.com/music/china-asian-asian-china-chinese-music-452940/) |

## 시각 자료

타이틀의 강변 성문 삽화는 OpenAI ImageGen 기본 도구로 새로 만들었다. 브라우저에는 JPEG로 번들한다. 시나리오 카드의 미니 지도는 실제 초기 세력 색과 공용 도시 좌표를 사용한다. [삽화 파일](../packages/web/public/art/han-river-gate.jpg) · [지도 데이터](../packages/data/campaigns/han-map-v1.json)

삽화 제작 프롬프트

> Use case: historical-scene; asset type: a single panoramic title illustration for SanGuo Lite, an original Korean browser strategy game about the late Eastern Han. Render ONE coherent original wide 3:2 ink-and-mineral pigment landscape painting, with an unlettered field of dark blue charcoal mist on its left half (legible overlay UI goes here). On the middle and right, a late Han gray brick walled river town with low tiled gate roofs, broad waters curving towards layered mountains, a distant few muted ochre pennants, bare winter trees and a faint stone road. Dark ink wash with restrained mineral greens, very subtle aged-paper grain, a small area of copper-orange light on horizon. Historical Chinese landscape design, commanding quiet compositional clarity, atmospheric depth, prominent right-hand landscape, no portraits, text, calligraphy, logos, decorative borders, or watermarks. Original compositions and assets only.

## 역사 자료

캠페인과 인물은 역사 자료의 인물·관계를 바탕으로 게임의 초기 배치와 사건을 다시 구성했다. [게임과 제작 기록](campaign-production-plan.md) · [《삼국지》 위서·촉서·오서](https://zh.wikisource.org/wiki/三國志) · [《자치통감》](https://zh.wikisource.org/wiki/資治通鑑)
