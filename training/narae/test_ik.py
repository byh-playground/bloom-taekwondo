"""Bounded CPU-only pipeline check with synthetic pose observations and a mock camera."""
import json
import os
from pathlib import Path
import tempfile
import unittest

import cv2
import imageio_ffmpeg
import numpy as np
from scipy.interpolate import PchipInterpolator

from gamekit import BODY, MP
from run_ik import HERE, DetectionFrames, Recipe, interpolate, study
from test_retarget import sample


class IKTest(unittest.TestCase):
    def test_recipe_boundaries(self):
        rows = json.loads((HERE / "recipes.json").read_text())
        self.assertEqual(len(rows), 9)
        for fields in rows.values():
            self.assertTrue(Recipe(**fields).count > 0)
        for patch in [dict(duration=-1), dict(ignore=[[3, 31]]), dict(mask=[.6, .2]), dict(person="all")]:
            with self.assertRaises(ValueError):
                Recipe(**(dict(side="right", start=0, duration=1) | patch))
        raw = np.ones((10, 10, 3), dtype=np.uint8)
        masked = next(iter(DetectionFrames([raw], [.6, 1])))
        self.assertTrue(raw.all())
        self.assertFalse(masked[:, 6:].any())

    def test_pose_resampling(self):
        data = np.zeros((101, 15, 7))
        data[:, :, 6] = 1
        data[1::2, :, 6] = -1
        data[:, :, 1] = np.arange(101)[:, None]
        poses = interpolate(data, 41).reshape(41, 15, 7)
        np.testing.assert_allclose(poses[:, 0, 1], np.linspace(0, 100, 41))
        np.testing.assert_allclose(np.abs(poses[:, :, 6]), 1)

    def test_single_clip(self):
        os.environ.setdefault("FFMPEG_BINARY", imageio_ffmpeg.get_ffmpeg_exe())
        original, stamps = sample()
        t = np.arange(24) / 24
        xyz = PchipInterpolator(stamps, original, axis=0)(t)
        world = np.zeros((len(t), 33, 3))
        world[:, MP] = xyz[:, BODY]
        world[:, 7:9] = xyz[:, 15:16]
        world[:, 29:31] = xyz[:, 7:9]
        pixels = world[:, :, :2] * [90, -90] + [100, 205]
        scores = np.ones((len(t), 33))
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            camera = out / "camera.mp4"
            writer = cv2.VideoWriter(str(camera), cv2.VideoWriter_fourcc(*"mp4v"), 24, (320, 180))
            try:
                for i in range(len(t)):
                    writer.write(np.full((180, 320, 3), i * 8, np.uint8))
            finally:
                writer.release()
            recipe = Recipe(start=0, duration=1, fps=24, side="left", ignore=[[5, 7]])
            frames, times = recipe.decode(camera, out)
            report = study(out, "sample", recipe, frames, times, world, pixels, scores)
            self.assertEqual(report["samples"], len(t))
            self.assertEqual(report["heldOutClips"], 0)
            self.assertEqual(report["side"], "left")
            with np.load(out / "ik.npz", allow_pickle=False) as ik:
                self.assertFalse(ik["confidence"][5:7].any())
            for path in ("input.mp4", "trial.mp4"):
                self.assertEqual(imageio_ffmpeg.count_frames_and_secs(str(out/path))[0], len(t))
            self.assertTrue((out / "trial.html").is_file())
            tracks = json.loads((out / "frames.json").read_text())
            for key in ("source", "network", "physics"):
                self.assertEqual(np.shape(tracks[key]), (101, 105))
                self.assertTrue(np.isfinite(tracks[key]).all())
            self.assertEqual(json.loads((out / "study-model.json").read_text())["model"]["actions"], ["sample"])


if __name__ == "__main__":
    unittest.main()
