# 태권도 공개 1대1

홈의 **온라인 1대1**에서 기본 겨루기나 장외전을 고른다. 공개 대기열은 GameKit `connectOneToOneMatch`에 종목과 버전을 보낸다. 기본은 `sparring`, 장외전은 `ring`이다. 두 브라우저는 WebRTC로 입력을 주고받는다. 방 코드가 필요 없으며 같은 버전과 종목을 선택한 상대를 찾는 중에 취소할 수 있다.

## 같은 상대와 한 판 더

경기가 끝나면 연결을 유지한다. 한쪽이 **한 판 더**를 누르면 상대 화면에 **재대전 수락**이 나타난다. 기다리는 쪽은 신청을 취소할 수 있다. 옆 버튼으로는 다른 종목을 제안한다. 두 사람이 서로 다른 종목을 신청하면 상대의 제안이 표시된다. 한 사람이 상대의 종목을 수락하면 좌석을 유지한 채 합의한 종목으로 새 물리 월드를 시작한다. 새 대기열을 거치지 않는다. 결과 화면에서 상대가 나가면 재대전이 비활성화된다. **새 상대 찾기**는 기존 연결을 닫고 같은 종목으로 다시 매칭한다.

장외전은 양쪽이 직접 조작하며 로컬 장외전과 같은 절벽, 충격량, 추락 판정을 사용한다. 홍 선수의 시점은 두 선수의 경계 경고와 추락 상태, 패자, 낙하 지점을 함께 변환한다.

전적은 온라인 연결 단위로 관리한다. 각 기기에서 확정된 승패를 내 좌석 기준으로 바꾼 뒤 첫 결과 전환에서만 한 번 더한다. 같은 결과가 물리 프레임과 확정 이벤트 양쪽으로 와도 중복 집계하지 않는다. 무승부는 승수와 따로 센다. 종목을 바꿔도 누적되며, 상대가 나가도 결과 창에서는 유지된다. 대기열에 새로 들어가거나 홈으로 나가면 초기화한다.

신청, 취소, 준비 완료는 순서를 보장하는 앱 채널을 쓴다. 종목을 변경할 때는 이전 제안을 취소한 다음 새 제안을 전송한다. 준비 완료는 상대의 신청 번호와 양측이 동의한 종목이 모두 일치해야 한다. 한 연결에서 다음 판을 시작할 때는 기존 세션과 다음 세션의 패킷을 구분한다. GameKit 독립 세션이 0으로 두는 16비트 태그를 연결 구간에서만 회차 번호로 쓰고, 수신 시 현재 회차인지 확인한 뒤 0으로 복원한다. 새 경기의 첫 물리 프레임을 받기 전까지 결과 창을 유지한다. SDK를 갱신할 때는 이 태그의 위치와 사용 여부를 확인한다.

## 어느 쪽 기계가 경기를 결정하는가

두 브라우저 모두 Worker에서 **동일한 대련**을 실행한다. 호스트가 승자를 보내거나 게스트가 원격 관절 영상을 재생하는 구조가 아니다. GameKit rollback session(20TPS)이 양쪽 입력을 교환하고 예측이 틀린 틱 앞의 체크포인트로 되돌아간다. 120Hz 물리·히트·피격·기상·기력·HP·KO·타임아웃은 자유연습 및 AI 경기와 같은 시뮬레이션이다. 온라인에는 상대 AI가 없다. 이동만 예측하고, 점프·공격은 한 번만 적용하는 명령이다. Worker가 소비하는 순간까지 150ms 미만인 최신 공격 하나만 전송한다. 나중에 도착한 패킷은 원래 틱의 정정이지 지금 새로 넣는 공격이 아니다.

- 체크포인트: Rapier 월드와 실제 몸체·콜라이더 핸들, 두 선수의 동작·모션모델 내부상태·회복·강인도·입력버퍼, 경기 타이머와 종결 상태. 전체 경기 이력을 처음부터 재생하지 않는다.
- 자유 연습·AI·온라인은 같은 ESM 런타임과 고정 GameKit 결정론 수학을 사용한다. GameKit SimulationHost가 SAB → Transferable → inline 순으로 실행 장소를 고른다. 온라인 시작 시 이전 로컬 권위 및 시범을 해제하며, 실시간 RTC는 창의 GameKit 패킷 브리지와 Worker 쪽 Transport로 연결된다.
- 자세는 15개 강체의 원본 Float64 좌표·회전과 상대/카메라 앵커를 고정 크기 포즈 레인으로 전송한다. 메타데이터는 순서 있는 이벤트와 sequence로 결합하며, 새로운 세대는 명시적 frame boundary로 구분한다. 화면 표본을 건너뛰더라도 확정 체력·접촉·종결 이벤트는 신뢰 레인에서 전달한다. 처음/마지막 물리 표본이 게시되기 전에는 로딩 입력 또는 결과를 새 표본으로 오인하지 않는다.
- 입력에 대한 자세는 로컬 시뮬레이션에서 예측하고 보간한다. 타격 알림·체력·최종 승패는 확인된 입력까지만 표시한다. 조작받은 상대의 Rapier 메모리 덤프는 로드하지 않는다. 불일치/연결 종료는 경기를 중단한다.
- 통신은 무료 공용 시그널링과 WebRTC/STUN에 의존한다. TURN 보장, 랭크용 부정행위 방지, 경기 재입장은 제공하지 않는다.

## 검수

`node tests/online-rematch.browser.mjs`는 두 브라우저에서 매칭과 중계 서버만 로컬로 대체한다. 실제 WebRTC 채널과 Worker로 종목별 대기, 절벽 추락, 신청 취소와 수락, 재대전, 상대 이탈, 다른 상대 검색, 기본 겨루기 복귀와 양방향 종목 전환을 확인한다. `tests/online-ring.mjs`는 지연과 롤백 후 두 좌석의 판정이 일치하는지 확인한다.

`npm test`: 양쪽 모두 독립 물리 월드를 가진 실제 GameKit 세션. RTT 40/100/160/200ms에서 지연된 상대 입력으로 실제 재시뮬레이션을 일으키고, 2번의 좌석 교대로 KO·HP·전체 최종 프레임과 해시 일치를 검사한다. 늦은 로컬 입력·최신 단일 입력·입력 중단·시간승도 별도 검사한다. 이 수치는 합성 지연 테스트이며 실 WAN 측정이 아니다. `node tests/rollback-ci.mjs`는 Node/Chromium/Firefox의 매 틱 전체 체크포인트를 비교한다. `node tests/online.browser.mjs`는 실제 공용 대기열에서 키보드/터치 2개 브라우저의 대련과 종료·재매칭·연결 끊김을 점검한다.

### 모바일 첫 프레임 입력 (0.4.2)

- 연결 준비 신호만으로 겨루기 화면을 열지 않는다. 첫 확정 물리 프레임을 받아 화면 전환, HUD, 보간 시계의 첫 표본 및 카메라 조준을 같은 이벤트에서 준비하고, 그 뒤부터 정상 RAF 보간을 유지한다. 첫 렌더 콜백이 늦는 경우에도 이미 보이는 겨루기 화면의 터치 입력이 폐기되지 않는다. 150ms 입력 만료, 롤백 및 물리 판정은 변경하지 않는다.
- 실제 공개 매칭 검수: DUEL_ANDROID_ROLE=host 또는 guest로 tests/online.browser.mjs를 실행하면 지정한 청/홍 좌석의 Android형 터치 화면에서 평타·강타·스틱과 동시 터치 및 입력 해제를 확인한다. DUEL_FIRST_FRAME=1은 첫 RAF만 보류해 실제 첫 강타 터치가 시작되는지 확인하며, DUEL_ANDROID_LANDSCAPE=1은 가로 화면을 사용한다. 이는 Android 실기기 검증이 아니라 Chromium 터치 에뮬레이션이다.

- 이동 상태와 단발 입력(평타·강타·점프·취소)은 같은 Worker 포트에서 각각 최대 한 개의 처리 중 메시지로 관리한다. 이동 ACK가 늦어도 새 단발 입력은 즉시 게시하며, 동일 단발 채널에서 추가 입력은 가장 최근 하나만 유지한다. 모든 게시 메시지는 그 순간의 최신 이동 상태를 함께 보내며, 150ms 유효시간과 입력 나이는 유지한다. 실제 Worker 처리 자체가 늦어 만료된 공격은 재생하지 않는다. DUEL_STATE_ACK_WITNESS=1은 Worker가 이동을 처리한 뒤 Main의 ACK 전달만 지연시켜, 스틱을 잡은 상태에서 새 실제 터치가 ACK보다 먼저 시뮬레이션에 도달하는지 검증한다. DUEL_ACK_KIND=heavy를 지정하면 같은 지연 조건에서 상대 위치를 길게 누르는 터치와 실제 상대 체력 동기화를 확인한다.

## Local and online authority boundary

Practice, AI sparring and lobby scenarios share the GameKit SimulationHost runtime with online sparring. Local physics advances at a worker-owned fixed 60 TPS (two 120 Hz substeps), online at 20 TPS (six substeps). Local gameplay admits once after its first coherent physical pose is actually presented; subsequent Window rendering interpolates samples and never paces authority. Both routes share the bounded latest-state/edge input mailbox, original input timestamps, 150 ms attack lifetime, and generation-scoped pause/clear/close semantics.
