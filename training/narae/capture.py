"""One fixed-camera narae take -> review package. Does not register a game move."""

import argparse
import json
import os
from pathlib import Path
import subprocess

import cv2
import numpy as np
import torch

from compare import render
from fit import BODY, MP, BodyMotion, PoseBridge
from retarget import make_clip


class KickCapture:
    REQUIRED = tuple(j for j in MP if j not in (13, 14, 15, 16))

    @staticmethod
    def rest():
        # T pose, m, +Y up. Split the game's torso for the common optimizer.
        a = np.zeros((22, 3), np.float32)
        a[[3, 6, 9, 12, 15], 1] = [0.12, 0.24, 0.36, 0.48, 0.615]
        for i, s in enumerate([1, -1]):
            a[[1 + i, 4 + i, 7 + i, 10 + i]] = [
                [0.10 * s, 0, 0],
                [0.10 * s, -0.47, 0],
                [0.10 * s, -0.94, 0],
                [0.10 * s, -0.94, 0.18],
            ]
            a[[13 + i, 16 + i, 18 + i, 20 + i]] = [
                [0.025 * s, 0.43, 0],
                [0.19 * s, 0.43, 0],
                [0.48 * s, 0.43, 0],
                [0.74 * s, 0.43, 0],
            ]
        return a

    @classmethod
    def solve(cls, world, pixels, scores, times, device, backend, model=None, ik=False):
        BodyMotion.clean(world, pixels, scores, times, cls.REQUIRED)
        if backend == "gnm":
            with np.load(model, allow_pickle=False) as z:
                rest = cls.rest()
                result, native = PoseBridge(z, rest).fit_gnm(
                    z, world, pixels, scores, times, device
                )
                bridge = PoseBridge(z, rest, native["identity"])
                exchange = bridge.to_smpl(native)
                recovered = bridge.to_gnm(exchange)
                if not np.allclose(
                    bridge.forward_gnm(recovered),
                    bridge.forward_gnm(native),
                    atol=1e-6,
                    rtol=0,
                ):
                    raise ValueError("GNM 자세 왕복 오류")
                if ik:
                    result["playback"] = bridge.retarget(native)
                return (
                    result,
                    native,
                    dict(**exchange, identity=native["identity"], rest=rest),
                )
        rest = cls.rest() if backend == "custom" else BodyMotion.rest_joints(model)
        return BodyMotion.fit(rest, world, pixels, scores, times, device), None, None

    @staticmethod
    def decode(video, start, duration, fps):
        # One timebase for VFR input, the tracker and both sides of the review movie.
        width = 960
        args = [
            os.environ.get("FFMPEG_BINARY", "ffmpeg"),
            "-v",
            "error",
            "-nostdin",
            "-ss",
            str(start),
            "-i",
            str(video),
            "-t",
            str(duration),
            "-map",
            "0:v:0",
            "-vf",
            f"fps={fps},scale={width}:{width}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{width}:(ow-iw)/2:(oh-ih)/2,setsar=1",
            "-an",
            "-pix_fmt",
            "bgr24",
            "-f",
            "rawvideo",
            "pipe:1",
        ]
        frames = []
        with subprocess.Popen(args, stdout=subprocess.PIPE) as proc:
            while True:
                buf = proc.stdout.read(width * width * 3)
                if not buf:
                    break
                frames.append(np.frombuffer(buf, np.uint8).reshape(width, width, 3))
            if proc.wait() or len(frames) < fps * 0.5:
                raise ValueError("영상을 읽을 수 없거나 구간이 0.5초 미만입니다.")
        return frames, np.arange(len(frames), dtype=float) / fps

    @staticmethod
    def detect(frames, times, task):
        import mediapipe as mp
        from mediapipe.tasks.python import vision

        options = vision.PoseLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=str(task)),
            running_mode=vision.RunningMode.VIDEO,
            num_poses=2,
        )
        world = np.zeros((len(times), 33, 3))
        pixels = np.zeros((len(times), 33, 2))
        scores = np.zeros((len(times), 33))
        with vision.PoseLandmarker.create_from_options(options) as tracker:
            for i, (frame, t) in enumerate(zip(frames, times)):
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                result = tracker.detect_for_video(
                    mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb),
                    round(t * 1000),
                )
                if len(result.pose_landmarks) > 1:
                    raise ValueError(
                        f"{t:.2f}초에 여러 사람이 보입니다. 발차기하는 한 명만 남도록 잘라 주세요."
                    )
                if not result.pose_landmarks:
                    continue
                for j, (pt, pt3) in enumerate(
                    zip(result.pose_landmarks[0], result.pose_world_landmarks[0])
                ):
                    world[i, j] = [pt3.x, -pt3.y, -pt3.z]
                    pixels[i, j] = [pt.x * frame.shape[1], pt.y * frame.shape[0]]
                    scores[i, j] = min(pt.visibility, pt.presence)
        return world, pixels, scores

    @staticmethod
    def export(
        out,
        frames,
        times,
        result,
        observations,
        scores,
        side,
        start,
        impact_s=None,
        backend="smplx",
        action_id="narae",
    ):
        out.mkdir(parents=True, exist_ok=False)
        joints = result["joints"]
        clip = make_clip(result.get("playback", joints), times, side, impact_s)
        clip["id"] = action_id
        dist = np.linalg.norm(result["pixels"][:, BODY] - observations[:, MP], axis=-1)
        trusted = scores[:, MP] >= 0.5
        if not trusted.any():
            raise ValueError("신뢰할 수 있는 관절 관측치가 없습니다.")
        feet = joints[:, [7, 8, 10, 11], 1]
        lift = feet - np.percentile(feet, 5, axis=0)
        hip = joints[:, 0, 1]
        air = lift.min(axis=1) > 0.05
        run = longest = 0
        for flag in air:
            run = run + 1 if flag else 0
            longest = max(run, longest)
        report = dict(
            status="review_required",
            clip_start_s=start,
            fps=1 / float(times[1] - times[0]),
            samples=len(times),
            finishing_side=side,
            median_error_px=float(np.median(dist[trusted])),
            p95_error_px=float(np.percentile(dist[trusted], 95)),
            tracked_fraction=float((scores[:, MP] > 0).mean()),
            hip_rise_m=float(hip.max() - np.median(hip[: max(1, len(hip) // 10)])),
            longest_both_feet_raised_s=float(longest * (times[1] - times[0])),
            peak_left_s=float(times[np.argmax(joints[:, 10, 1])]),
            peak_right_s=float(times[np.argmax(joints[:, 11, 1])]),
            coordinate_system="m, screen right +X, up +Y, towards viewer +Z; constant pelvis depth",
            model=backend,
            leg_ik="playback" in result,
            impact_s=impact_s,
            goal=(
                "manual"
                if impact_s is not None
                else "estimated at finishing foot peak, not a measured impact"
            ),
        )
        warnings = []
        if longest < 2:
            warnings.append("양발이 함께 뜨는 구간을 확인하지 못했습니다.")
        if (
            report["peak_" + side + "_s"]
            <= report["peak_" + ("left" if side == "right" else "right") + "_s"]
        ):
            warnings.append(
                "입력한 마무리 발의 최고점이 먼저 옵니다. 좌우와 영상 구간을 확인하세요."
            )
        if report["p95_error_px"] > frames[0].shape[1] * 0.05:
            warnings.append("원본과 관절 투영 차이가 큽니다. 발과 몸통을 확인하세요.")
        report["warnings"] = warnings
        np.savez_compressed(
            out / "motion.npz",
            times=times,
            confidence=scores,
            observed_pixels=observations,
            **({"betas": np.zeros(10)} if backend == "smplx" else {}),
            **result,
        )
        (out / "narae.clip.json").write_text(
            json.dumps(clip, allow_nan=False), encoding="utf8"
        )
        (out / "review.json").write_text(
            json.dumps(report, allow_nan=False, ensure_ascii=False, indent=2),
            encoding="utf8",
        )
        render(frames, times, joints, result["pixels"], out, side)
        return report


def main():
    p = argparse.ArgumentParser()
    for key in ("video", "task", "out"):
        p.add_argument("--" + key, required=True, type=Path)
    p.add_argument("--model", type=Path)
    p.add_argument("--id", default="narae")
    p.add_argument("--backend", choices=("custom", "gnm", "smplx"), default="smplx")
    p.add_argument("--ik", action="store_true")
    p.add_argument("--side", choices=["left", "right"], required=True)
    p.add_argument("--start", type=float, default=0)
    p.add_argument("--duration", type=float, default=3)
    p.add_argument("--impact", type=float)
    p.add_argument("--fps", type=int, choices=[24, 30, 60], default=30)
    p.add_argument("--device", choices=["cpu", "cuda"], default="cuda")
    a = p.parse_args()
    if not a.start >= 0 or not 0.5 <= a.duration <= 6:
        p.error("시작은 0초 이상, 구간 길이는 0.5~6초입니다.")
    if a.device == "cuda" and not torch.cuda.is_available():
        p.error("GPU 런타임을 선택하거나 CPU 모드로 변경하세요.")
    if a.backend != "custom" and not a.model:
        p.error("해당 골격 파일을 --model로 지정하세요")
    if a.ik and a.backend != "gnm":
        p.error("--ik는 GNM에서 자체 골격으로 옮길 때 사용합니다")
    frames, times = KickCapture.decode(a.video, a.start, a.duration, a.fps)
    print("1/3  영상 관절 검출", len(frames), flush=True)
    world, pixels, scores = KickCapture.detect(frames, times, a.task)
    print("2/3  전신 관절 피팅", a.backend, a.device, flush=True)
    result, native, exchange = KickCapture.solve(
        world, pixels, scores, times, a.device, a.backend, a.model, a.ik
    )
    print("3/3  BLOOM 15개 강체 변환과 영상 렌더링", flush=True)
    report = KickCapture.export(
        a.out,
        frames,
        times,
        result,
        pixels,
        scores,
        a.side,
        a.start,
        a.impact,
        a.backend,
        a.id,
    )
    if native is not None:
        np.savez_compressed(a.out / "gnm.npz", **native)
        np.savez_compressed(a.out / "exchange.npz", **exchange)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
