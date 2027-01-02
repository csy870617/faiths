# FAITHS 관리실 안내

FAITHS(이 저장소)는 여러 앱을 모아 보여 주는 홈 화면이다. 각 앱은 `csy870617` 계정의 별도 저장소에 있고 GitHub Pages로 배포된다. 이 저장소에서 시작한 대화는 **FAITHS와 아래 모든 앱을 함께 관리하는 곳**으로 쓴다.

## 앱 목록

| 앱 이름 | 저장소 | 주소 (https://csy870617.github.io 뒤) |
|---|---|---|
| FAITHS (홈) | faiths | /faiths/ |
| 오늘의 말씀카드 | todaybible | /todaybible/ |
| FAITH MBTI | faith-mbti | /faith-mbti/ |
| 신앙일지 | diary | /diary/ |
| 성가대 연습실 | ChurchChoir | /ChurchChoir/ |
| 찬양인도 | worship-leader | /worship-leader/ |
| ENGO 영어회화 | engo | /engo/ |
| Church Tuner | ChurchTuner | /ChurchTuner/ |
| Chord Finder | chordfinder | /chordfinder/ |
| 쳐치 캘린더 | calendar | /calendar/ |
| BINGO | bingo | /bingo/ |
| 소그룹 나누기 | group | /group/ |
| 기도수첩 | prayerdiary | /prayerdiary/ |
| Bible Map | biblemap | /biblemap/ |
| 교인 심방 관리 | timothy | /timothy/ |
| 파일변환 | Converter | /Converter/ |
| Youdown | youdown | /youdown/ |

- Holy Bible과 CCM 플리는 별도 저장소가 없는 FAITHS 안의 기능이다.
- 실제 홈 카드 목록은 `index.html`의 `#main-list`가 기준이다. 앱을 추가·삭제하면 이 표도 함께 고친다.
- 계정의 다른 저장소는 FAITHS 앱이 아니므로, 사용자가 이름을 말할 때만 다룬다.

## 다른 앱을 작업하는 방법

1. 사용자가 말한 앱을 표에서 찾는다. 어느 앱인지 분명하면 되묻지 않는다.
2. 그 앱의 저장소가 대화에 없으면 `add_repo`(access: push)로 붙이고 복제한다. 필요한 앱만 붙인다.
3. 그 저장소의 `CLAUDE.md`·README·배포 설정을 먼저 읽는다. 앱마다 구조, 배포 방식, 버전 올리는 방법이 다르며, 그 저장소의 규칙이 이 문서보다 우선한다.
4. 예전 앱별 대화에서도 작업 중일 수 있다. 시작 전에 최신 `main`을 받고 열린 PR을 확인해, 남의 작업을 덮어쓰지 않는다.
5. "전체 앱"을 말하면 표의 모든 앱이 대상이다. 앱별로 따로 수정·확인·배포하고, 한 앱이 막혀도 나머지는 계속한다.

## 작업 방식

- 사용자는 개발자가 아니다. 한국어로 짧고 쉽게 보고한다.
- 요청한 수정은 테스트 → 커밋 → PR → `main` 병합 → 배포 확인까지 묻지 않고 마친다. 실제 사이트에 반영됐는지 직접 확인한 뒤 완료라고 말한다.
- 느낌이나 취향에 관한 디자인 변경은 전후 비교 이미지를 먼저 보여 주고, 승인받은 뒤 배포한다.
- 삭제, 데이터 초기화, 주소 변경처럼 되돌리기 어려운 일은 먼저 묻는다.
- "점검해줘"는 기존 디자인과 기능을 그대로 두고 오류만 고치라는 뜻이다. 문제를 먼저 재현하고 고친 뒤 다시 확인한다. 보고는 `| # | 파일 | 문제 | 수정 내용 |` 표로 하고, 여러 앱이면 맨 앞에 `앱` 칸을 넣는다.
- 실제 휴대폰이나 구글 로그인처럼 확인하지 못한 것은 못 했다고 분명히 말한다.

## FAITHS 저장소에서 지킬 것

- 빌드 과정이 없는 정적 사이트다. `main`에 병합되면 `.github/workflows/deploy.yml`이 배포한다.
- `style.css`, `script.js`, `playlist.js`를 고치면 `index.html`과 `sw.js`의 `?v=` 번호를 똑같이 올린다. 어떤 파일이든 고치면 `sw.js`의 `CACHE_NAME`도 올린다.
- 모든 앱이 같은 주소(`csy870617.github.io`)를 쓰므로 localStorage와 캐시 저장소를 공유한다. 다른 앱의 값이나 캐시를 지우지 않는다(FAITHS 캐시 이름은 `faiths-`로 시작).
- 앱은 iframe으로 열린다. 마이크 등 권한이 필요한 앱은 카드에 `data-allow`를 지정한다.
- 구글 로그인 토큰은 `SSO_ALLOWED_ORIGINS`에 있는 주소의 앱에만 전달한다.
- FAITH MBTI의 예전 주소 `faiths.life`는 더 이상 열리지 않는다.
