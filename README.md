# BLOOM 태권도

클릭한 지점에 맞춰 발과 기술을 고르는 3D 래그돌 자유 연습장.

WASD로 이동하고 Space로 점프한다. 샌드백을 클릭하거나 터치해서 발차기를 시도한다. Q는 가벼운 충격, E는 넘어질 정도의 충격, R은 초기화다. 동작 시범을 누르면 앞차기, 돌려차기, 옆차기, 내려차기를 차례로 확인할 수 있다.

## 실행

Node.js 24에서 아래 명령을 실행한 후 index.html을 열면 된다. 이미 학습한 모델이 들어 있어 바로 빌드할 수 있다.

```sh
npm install
npm run build
```

## 학습과 검증

```sh
npm run train
npm run build
npm test
npx playwright install chromium
npm run test:browser
```

- [GameKit 0.82.0](https://github.com/byh-playground/bloom-gamekit/pull/419)의 배포 파일 세 개를 sdk에 고정했다. 출처와 체크섬은 [lock.json](sdk/lock.json)에 있다.
- [학습 스크립트](training/train.mjs)는 15개 강체의 3D 자세와 목표 좌표로 모델을 학습하고 Rapier에서 제어 계수를 비교한다. 네 기술의 선택과 실제 발 궤적을 검사한 뒤 src/techniques.json을 갱신한다. 이 검사는 학습 동작의 재현성을 측정한다.
- [동작 시범](src/dojang/showcase.js)은 새 모델을 createMotionActor로 구동한다. [자유 연습](src/dojang/simulation.js)은 같은 SDK의 물리 리그와 추론 API에 기존 태권도 전용 모델을 연결한다. 자유 연습 모델은 위 학습 명령으로 갱신되지 않는다.
- 물리와 추론은 워커에서 돌고 렌더링과 입력은 메인 스레드에서 처리한다. 빌드 시 학습 코드가 포함되면 실패한다.
