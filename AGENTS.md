# BLOOM 태권도 작업 안내

## 기준 원문

- [BLOOM Reference 진입 문서](https://github.com/byh-playground/bloom-reference/blob/main/AGENTS.md)와 작업 유형별 팩
- [공통 모듈 색인](https://github.com/byh-playground/bloom-gamekit#readme)
- [게임 흐름·권위 상태](docs/gameplay.md)

## 저장소 계약

- 작업 브랜치에서 main 대상 PR을 만들고 공통 검증·승인 정책에 따라 병합한다.
- `index.html`과 `src/`가 제품 원본이다. `npm run build`로 portable 파일과 GameKit 로더 기반 Pages 산출물 `site/`를 만든다.
- Worker가 물리·모션·경기 판정을 소유한다. 메인은 입력, 장면, UI만 담당한다. 자유 연습과 겨루기는 동일한 선수 물리·모션·회복 제어기를 사용한다. 선수 내부에 모드별 물리 분기를 두지 않는다.
- `sdk/`는 외부 고정 배포본이다. `sdk/lock.json`의 원본 체크섬을 변경 없이 검증한다. 학습 모델 생성 절차는 README를 따른다.
- 변경 파일은 `BASE_SHA=<기준 커밋> npm run check:changed`로 검사한다.
- `npm test`와 `npm run test:browser`는 기존 학습/물리 및 사용자 흐름 검증이다. 배포는 검증된 main의 산출물만 게시한다.

- Local authority advances on the GameKit deadline clock (60 TPS, two 120 Hz physics substeps); online uses the existing 20 TPS rollback authority (six substeps). Initial local gameplay admission follows the first coherent presented pose; later Window RAF is presentation only.
