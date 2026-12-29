"""Replay the six fixed Poomsae windows with local videos and external weights."""

import argparse
import json
from pathlib import Path
import subprocess


from capture import KickCapture
from gamekit import CapsuleRig, MotionVideo


class Benchmark:
    WINDOWS = [
        ("1st_Frontal", 479, "right"),
        ("1st_Frontal", 578, "left"),
        ("2nd_Lateral", 648, "right"),
        ("2nd_Lateral", 707, "left"),
        ("2nd_Lateral", 764, "right"),
        ("3rd_Frontal", 593, "right"),
    ]

    @classmethod
    def run(cls, data, out, task, gnm):
        out.mkdir(parents=True, exist_ok=False)
        for i, (stem, peak, side) in enumerate(cls.WINDOWS):
            frames, times = KickCapture.decode(
                str(data / (stem + ".mp4")), (peak - 16) / 30, 1.1, 30
            )
            if len(frames) != 33:
                raise ValueError("33개 프레임이 필요합니다")
            obs = MotionVideo.detect(frames, times, task)
            for backend in ("custom", "gnm"):
                result, _, _ = KickCapture.solve(
                    *(a.copy() for a in obs),
                    times,
                    "cpu",
                    backend,
                    gnm,
                    backend == "gnm",
                )
                for key, method in (
                    [("joints", "A")]
                    if backend == "custom"
                    else [("joints", "B"), ("playback", "S")]
                ):
                    clip = CapsuleRig().make_clip(result[key], times, side, clip_id=f"kick{i}")
                    (out / f"{method}{i}.json").write_text(
                        json.dumps(clip, allow_nan=False)
                    )
        for method in "ABS":
            print(method, flush=True)
            subprocess.run(
                [
                    "node",
                    str(Path(__file__).resolve().parents[1] / "train.mjs"),
                    "300",
                    "32",
                    str(out / f"{method}.json"),
                    *[str(out / f"{method}{i}.json") for i in range(len(cls.WINDOWS))],
                ],
                check=True,
            )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("data", "out", "task", "gnm"):
        parser.add_argument("--" + name, required=True, type=Path)
    Benchmark.run(**vars(parser.parse_args()))
