# 기본발차기 영상 한 편 실험

[Colab에서 MediaPipe + IK 열기](https://colab.research.google.com/github/byh-playground/bloom-taekwondo/blob/main/training/narae/mediapipe_ik.ipynb)에서 사용 권한이 있는 영상 하나를 선택한다. 이 경로는 CPU에서 동작한다. 별도의 인체 모델 파일은 필요 없다. [관절 피팅 실험](narae.ipynb)에서는 자체 골격, GNM, SMPL-X 중 하나를 고른다. GNM과 SMPL-X에는 별도의 모델 파일이 필요하다.

## 재현

Node.js 24, Python 3.12 가상환경에서 저장소 루트를 기준으로 실행한다. `pose_landmarker_heavy.task`는 [Google Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/python)의 [heavy float16 버전 1](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task)이다. 노트북은 이 파일의 SHA-256을 검사한다. 원본, 검출기와 결과를 저장소 밖에 둔다.

```sh
npm ci --ignore-scripts --no-audit --no-fund
python -m pip install -r training/narae/requirements.txt
python -B -m unittest discover -s training/narae -p test_ik.py
python -B training/narae/run_ik.py --video /data/narae.webm --task /data/pose_landmarker_heavy.task --recipe narae --out /data/trials/narae
```

[recipes.json](recipes.json)은 삼성스포츠 기본발차기 영상 9편의 전체 원본을 기준으로 한다. 영상 ID와 구간을 대조한 뒤 실행한다. 클립을 미리 잘랐다면 시작을 0으로 바꾼다. 임의의 영상은 `--recipes /data/my.json --recipe example`처럼 직접 지정한다.

```json
{
    "example": {
        "start": 0,
        "duration": 3,
        "fps": 30,
        "side": "right",
        "person": "single"
    }
}
```

- `start`, `duration`의 단위는 초다. 길이는 0.5~10초이며 샘플 수는 길이와 fps의 곱을 반올림한다. `fps`는 24, 30, 60 중 고른다.
- `side`는 선수 본인의 마무리 발이다. 선택값은 left 또는 right다. `person`은 매 프레임 **화면 기준**으로 분석할 사람이다. single은 여러 명이 보이면 중단하며 left, right, center는 해당 위치에 가까운 골반을 고른다. 두 사람이 교차하면 좌우 지정만으로 동일인을 보장할 수 없다.
- `mask`는 사람을 검출할 때만 제외하는 영역이다. 예를 들어 [0.6, 1]은 정사각형으로 맞춘 화면의 오른쪽 40%를 가린다. `ignore`는 가림이나 좌우 오인 때문에 보간할 프레임 범위의 목록이다. [[5, 8]]이면 0부터 센 표본 5, 6, 7을 제외한다.
- `impact_s`는 **구간 내** 마무리 시점(초)이다. 생략하면 마무리 발이 가장 높은 자세를 목표로 삼는다. 실제 접촉 시점을 측정한 것은 아니다.

## 검수

결과 폴더가 이미 존재하면 중단한다. 검출이 불안정하면 사람 선택, 가림, 촬영 각도, 길이를 먼저 확인한다.

| 파일                  | 의미                                                                                            |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| input.mp4             | 같은 프레임 수로 자른 원본 구간. 마스크 미적용, 무음                                            |
| ik.npz                | 시간, 양팔·양다리 IK 적용 후 22개 관절, 카메라 관측, 신뢰도, 바닥 높이 보정 자료                |
| motion.clip.json      | 마무리 발을 오른쪽으로 정규화한 15강체 × 101자세                                                |
| study-model.json      | 원본 한 동작만 학습한 실험용 모델. 게임의 controller.json과 용도가 다르다                       |
| frames.json           | IK 변환본(source), 학습 모델(network), 상대 없는 Rapier 재생(physics)의 동일 시점 101개 자세    |
| results.json          | 실행 조건, 신뢰도와 각 후보의 재현 오차. 좌우 수치는 마무리 발을 오른발로 맞춘 학습 좌표계 기준 |
| trial.mp4, trial.html | 화면은 선수의 실제 좌우로 되돌린 원본·학습·물리 동시 비교. HTML에 영상이 포함된다               |

평균 오차는 각 강체 중심에서 IK 변환본까지의 거리다. 보고서에는 101개 시점에서 측정한 값을, 영상에는 재생 프레임별 값을 표시한다. 단일 영상의 깊이 오차, 발이 바뀌는 순간, 착지 위치는 눈으로도 확인한다. 이 값으로 다른 영상에서의 정확도나 실제 대전 성능을 예측할 수 없다. 영상이 포함된 결과는 비공개로 관리한다.
