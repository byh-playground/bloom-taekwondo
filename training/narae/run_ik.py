"""Train one local MediaPipe clip and render original/network/Rapier on a shared clock."""
import argparse
from dataclasses import asdict, dataclass, field
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile

import imageio_ffmpeg
import numpy as np

from gamekit import MP, CapsuleRig, MotionComparison, MotionVideo, SDK

HERE = Path(__file__).resolve().parent


@dataclass(frozen=True)
class Recipe:
    start: float
    duration: float
    side: str
    fps: int = 30
    person: str = "single"
    source_id: str = ""
    ignore: list = field(default_factory=list)
    mask: list = field(default_factory=list)
    impact_s: float | None = None

    def __post_init__(self):
        if (not math.isfinite(self.start) or self.start < 0 or not .5 <= self.duration <= 10
                or self.fps not in (24, 30, 60) or type(self.fps) is not int):
            raise ValueError("Use a nonnegative start, 0.5–10 seconds and 24, 30 or 60 fps")
        if self.side not in ("left", "right") or self.person not in ("left", "right", "center", "single"):
            raise ValueError("Invalid finishing foot (side) or screen position (person)")
        if self.mask and not (len(self.mask) == 2 and 0 <= self.mask[0] < self.mask[1] <= 1):
            raise ValueError("mask must specify a horizontal interval in [0, 1]")
        for a, b in self.ignore:
            if type(a) is not int or type(b) is not int or not 0 <= a < b <= self.count:
                raise ValueError("ignore must contain half-open sample intervals within the cut")
        if self.impact_s is not None and not 0 <= self.impact_s <= (self.count - 1) / self.fps:
            raise ValueError("impact_s lies outside the sampled interval")

    @property
    def count(self):
        return round(self.duration * self.fps)

    def decode(self, video, out):
        """Preserve the unmasked, non-square clip for the game renderer."""
        sample = out / "input.mp4"
        filters = (f"fps={self.fps},scale=960:960:force_original_aspect_ratio=decrease:"
                   "force_divisible_by=2,setsar=1")
        subprocess.run([os.environ["FFMPEG_BINARY"], "-v", "error", "-nostdin", "-ss", str(self.start),
                        "-i", str(video.resolve()), "-map", "0:v:0", "-an", "-vf", filters,
                        "-frames:v", str(self.count), "-c:v", "libx264", "-pix_fmt", "yuv420p",
                        "-crf", "18", str(sample)], check=True)
        frames, times = MotionVideo.decode(sample, 0, self.count / self.fps, self.fps)
        if len(times) != self.count:
            raise ValueError(f"Source ended early: expected {self.count} frames, received {len(times)}")
        return frames, times


class DetectionFrames:
    """Mask a pad holder in the detector input only. Never alter the review copy."""
    def __init__(self, frames, mask):
        self.frames = frames
        self.mask = mask

    def __len__(self):
        return len(self.frames)

    def __iter__(self):
        for frame in self.frames:
            if self.mask:
                a, b = [round(x * frame.shape[1]) for x in self.mask]
                frame = frame.copy()
                frame[:, a:b] = 0
            yield frame


def node(operation, value):
    result = subprocess.run(["node", str(HERE / "trial.mjs"), operation],
                            input=json.dumps(value, allow_nan=False), stdout=subprocess.PIPE,
                            encoding="utf8", check=True)
    return json.loads(result.stdout)


def interpolate(rows, count):
    """Resample the trial grid without introducing discontinuities for q and -q."""
    data = np.asarray(rows, dtype=float).reshape(101, 15, 7)
    u = np.linspace(0, 100, count)
    i = np.minimum(u.astype(int), 99)
    a, b = data[i], data[i + 1]
    rot = slice(3, 7)
    flip = (a[:, :, rot] * b[:, :, rot]).sum(axis=2) < 0
    b[:, :, rot][flip] *= -1
    result = a + (b - a) * (u - i)[:, None, None]
    result[:, :, rot] /= np.linalg.norm(result[:, :, rot], axis=2, keepdims=True)
    return result.reshape(count, 105)


def write_json(path, value):
    path.write_text(json.dumps(value, allow_nan=False, ensure_ascii=False), encoding="utf8")


def study(out, name, recipe, frames, times, world, pixels, scores):
    valid = scores.copy()
    for first, stop in recipe.ignore:
        valid[first:stop] = 0
    motion = MotionVideo.estimate(world, pixels, valid, times)
    joints = np.asarray(node("solve", motion["joints"].tolist()))
    clip = CapsuleRig().make_clip(joints, times, recipe.side, recipe.impact_s,
                                  clip_id=name, lift=motion["lift"])
    write_json(out / "motion.clip.json", clip)
    np.savez_compressed(out / "ik.npz", times=times, joints=joints, world=world,
                        confidence=motion["confidence"], raw_confidence=scores,
                        observations=pixels, lift=motion["lift"])

    result = node("train", clip)
    write_json(out / "study-model.json", result["study"])
    write_json(out / "frames.json", result["frames"])
    tracks = [interpolate(result["frames"][key], len(times)) for key in ("source", "network", "physics")]
    MotionComparison.trial(*tracks, times, out, frames=frames, strike_side=recipe.side,
                           title="BLOOM / " + name.upper())
    report = result["results"]
    report.update(asdict(recipe), status="review_required", samples=len(times),
                  end=recipe.start + float(times[-1]), interpolated_ranges=recipe.ignore,
                  tracked=float((scores[:, MP] >= .4).mean()),
                  ankle_tracking=(scores[:, 27:29] >= .4).mean(0).tolist(),
                  metrics_side="canonical_right_finish", detector="MediaPipe Pose Landmarker")
    write_json(out / "results.json", report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", type=Path, required=True)
    parser.add_argument("--task", type=Path, required=True)
    parser.add_argument("--recipe", required=True)
    parser.add_argument("--recipes", type=Path, default=HERE / "recipes.json")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    rows = json.loads(args.recipes.read_text(encoding="utf-8-sig"))
    if not re.fullmatch("[a-z0-9_-]{1,24}", args.recipe) or args.recipe not in rows:
        parser.error("Choose a recipe from " + ", ".join(rows))
    recipe = Recipe(**rows[args.recipe])
    if args.out.exists() or not args.video.is_file() or not args.task.is_file():
        parser.error("Supply local video and task files, and a new output directory")
    os.environ.setdefault("FFMPEG_BINARY", imageio_ffmpeg.get_ffmpeg_exe())
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.out.parent) as work:
        out = Path(work)
        frames, times = recipe.decode(args.video, out)
        print("1/2 · MediaPipe", args.recipe, len(times), flush=True)
        observations = MotionVideo.detect(DetectionFrames(frames, recipe.mask), times,
                                          args.task, person=recipe.person)
        print("2/2 · IK / GameKit / Rapier", flush=True)
        report = study(out, args.recipe, recipe, frames, times, *observations)
        report.update(sdk=json.loads((SDK / "lock.json").read_text())["version"],
                      task_sha256=hashlib.sha256(args.task.read_bytes()).hexdigest())
        write_json(out / "results.json", report)
        out.rename(args.out)
    print(args.out, report["selected"], "physics cm", report["physics"]["body_cm"])


if __name__ == "__main__":
    main()
