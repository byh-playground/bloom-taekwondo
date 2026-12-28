# BLOOM 태권도

클릭한 곳에 맞춰 발과 기술을 고르는 3D 래그돌 태권도 게임. 같은 물리·모션 제어로 AI와 겨루거나 자유롭게 연습할 수 있다.

[게임 시작](https://byh-playground.github.io/bloom-taekwondo/)

메인에서 빠른 겨루기를 시작하면 청 선수를 조작해 홍 선수와 대결한다. 체력 100에서 시작하며 실제 발차기 충돌로 체력이 감소한다. KO 또는 30초 종료 시 남은 체력으로 승패가 결정된다. 무게와 관절이 있는 몸은 충돌로 밀리고 쓰러지며 스스로 일어난다. WASD로 이동하고 Space로 점프, 마우스는 좌클릭으로 평타, 우클릭으로 강타를 찬다. 터치 화면에서는 차고 싶은 곳을 짧게 탭하면 평타, 0.22초 동안 누르면 강타가 한 번 나간다. 이동 스틱을 잡은 채 다른 손가락으로 조준할 수 있다. 평타와 강타를 자유롭게 연계할 수 있다. 실제 타격 피해가 강인도에 누적되면 자세가 무너져 래그돌로 넘어지고 기상한다.

자유 연습과 겨루기는 같은 선수 물리를 사용한다. 연습에서는 샌드백을 차거나 Q/E로 몸통에 충격을 줄 수 있다. 기상 후 WASD로 다시 거리를 잡는다. R 초기화와 네 가지 발차기 시범도 지원한다.

- [게임 흐름과 규칙](docs/gameplay.md)

## 도장깨기 · 우리 도장 망하게 생겼다

블룸태권도에 남은 관원은 나 하나다. 해뜰관 민재, 물결관 하람, 솔재관 태산을 이기고 도전장에 인장 세 개를 받으면 천하태권도 본관의 총관장 서진과 생방송에서 겨룬다. 이기면 우리 도장을 홍보할 시간이 30초 주어진다.

처음 도장깨기를 열면 [22초짜리 무성 오프닝](docs/opening-preview.md)이 재생된다. 화면을 누르면 바로 상대 소개로 넘어간다. 상대 소개에서 **첫 장면**을 누르면 다시 볼 수 있다. 동작 줄이기를 사용하거나 WebGL 2가 없는 환경에서는 자동으로 재생되지 않는다.

첫 승리마다 관원이 1명에서 2명, 5명, 9명, 16명으로 늘어난다. 완주 뒤에는 기념사진에서 다시 겨루기를 선택하고 상대의 인장을 누른다. 같은 상대를 다시 이겨도 관원은 중복으로 늘어나지 않는다. 기존 진행 기록은 그대로 이어진다.

## 화면과 조작

첫 화면에서 도장깨기, 빠른 겨루기, 온라인 1대1, 자유 연습을 고른다. 매칭 중에는 온라인 버튼이 같은 자리에서 매칭 취소로 바뀐다. 연습이나 겨루기에 들어가면 게임 화면에 키보드 포커스가 놓인다. P 또는 Esc로 일시 정지하고 다시 누르면 계속한다. 온라인 대전은 일시 정지할 수 없다. 결과 창에서 Esc를 누르면 처음 화면으로 돌아간다.

GameKit [input](https://github.com/byh-playground/bloom-gamekit/tree/main/modules/input)의 `VirtualStick`과 `createDOMInput`이 이동과 탭·길게 누르기를 처리한다. 태권도는 스틱 최대 반경을 지름의 29%로 정하고 길게 누르기를 220ms로 설정한다. [hud](https://github.com/byh-playground/bloom-gamekit/tree/main/modules/hud)의 `resolveLabelInto`는 실제 안내 문구 크기와 조작부 위치를 비교해 위·오른쪽·왼쪽·아래 순으로 배치한다. 빈 공간이 없으면 안내만 숨긴다.

## 실행과 배포

[게임 페이지](https://byh-playground.github.io/bloom-taekwondo/)에서 설치를 지원하는 브라우저는 첫 화면에 **게임 설치** 버튼을 표시한다. iPhone에서는 Safari 공유 메뉴에서 **홈 화면에 추가**를 선택한다. 처음에는 인터넷에 연결한 채 게임을 열어 로딩을 마친다. 오프라인에서는 도장깨기, 자유 연습과 AI 겨루기를 할 수 있고 온라인 1대1은 다시 연결하면 사용할 수 있다.

Node 24에서 npm ci 후 npm run build를 실행한다. 앱 아이콘과 공유 썸네일은 assets의 PNG 원본에서 GameKit으로 생성한다. 빌드에는 Chrome 또는 Playwright Chromium이 필요하다. Chrome이 없으면 npx playwright install chromium을 먼저 실행한다. 브라우저 경로를 직접 지정하려면 CHROMIUM_EXECUTABLE_PATH를 설정한다. portable.html은 파일로 직접 열 수 있다. 루트 index.html은 빌드 입력이다. Pages는 GameKit 공통 빌드와 로더를 거쳐 site에 생성된 파일만 검증 후 게시한다. npm test는 물리 회귀를 검사한다. npx playwright install chromium 후 npm run test:browser로 site의 로딩 실패, 재시도, 데스크톱 및 터치 조작을 검사한다.

## 모델 재생성

Python 3.12에 python -m pip install numpy==2.3.5로 의존성을 설치한다. npm run train을 실행한 후 npm run build로 새 모델을 반영한다. PYTHON 환경변수로 인터프리터를 지정할 수 있다.

- [공통 학습기](https://github.com/byh-playground/bloom-gamekit/pull/420)와 [GameKit 배포본](https://github.com/byh-playground/bloom-gamekit/tree/v0.83.0)을 sdk에 고정했다. 실제 발행된 태그는 v0.83.0이다. 빌드에서 파일 해시를 검사한다.
- [학습 진입점](training/all.mjs)이 기존 가중치 없이 시범·연습용 src/controller.json을 생성한다. 몸 전체의 자세 모델, 연속 목표 매칭, 보행·점프·착지, 발 고정과 전환, 피격·기상·재접근, 타격 오차 보정을 학습한다. 별도 후보 디렉터리에서 물리 검사를 통과한 모델만 교체한다.
- 시범은 15개 강체를 직접 구동한다. 자유 연습은 같은 자세 모델로 상체 회전을 보완하고 연속 목표용 잠재 모델로 기술과 발을 고른다. 태권도 표본과 보상, IK, 물리 및 상태 전환 조건은 게임이 소유한다. GameKit SimulationHost가 동일한 권위 런타임을 Worker(SAB → Transferable)로 실행한다. inline 환경 폴백은 진단에 기록한다. 창에는 입력·카메라·렌더·HUD·WebRTC 연결만 둔다.
- [비교 기록](BENCHMARK.md)

WebGL 2를 사용할 수 없는 환경에서는 같은 3D 장면과 카메라를 Canvas에 투영한다. 이때 모서리와 그림자, 가림 처리가 간소화된다. 물리, 신경망, 클릭 좌표 계산은 동일하다. 브라우저 검사는 WebGL을 끈 상태에서도 실제 클릭 적중과 화면 변화를 확인한다.

## 온라인 1대1

[공개 매칭·입력·판정 구조 및 검증](docs/online-sparring.md)
