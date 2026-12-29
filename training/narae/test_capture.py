"""Small synthetic fixture. No licensed files, real athletes or model training."""

import json
from pathlib import Path
import tempfile
import unittest

import numpy as np
import torch

from capture import KickCapture
from gamekit import BODY, MP, BodyMotion
from test_retarget import sample


class CaptureTest(unittest.TestCase):
    def test_fit_and_export(self):
        pose, _ = sample()
        # Turn synthetic sample's forward direction to camera Z.
        rest = pose[0, :, [2, 1, 0]].T * [-1, 1, 1]
        rest -= rest[0].copy()
        t = np.arange(24) / 24
        rot = torch.zeros(len(t), 22, 3)
        rot[:, 1, 0] = -torch.tensor(np.sin(np.pi * t) ** 4)
        target = BodyMotion.forward(
            torch.tensor(rest, dtype=torch.float32), BodyMotion.rotations(rot)
        ).numpy()
        points = np.zeros((len(t), 33, 3))
        points[:, MP] = target[:, BODY]
        pixels = points[:, :, :2].copy()
        pixels[:, :, 1] += 0.18 * np.sin(t[:, None] * np.pi) ** 2
        pixels = [160, 110] + pixels * [100, -100]
        confidence = np.ones((len(t), 33))
        confidence[4:6, 27] = 0
        BodyMotion.clean(points, pixels, confidence, t)
        result = BodyMotion.fit(rest, points, pixels, confidence, t, "cpu", steps=50)
        self.assertGreater(np.ptp(result["joints"][:, 0, 1]), 0.1)
        self.assertEqual(result["body_pose"].shape, (len(t), 63))
        self.assertTrue(np.isfinite(result["body_pose"]).all())
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "test"
            report = KickCapture.export(
                out,
                [np.zeros((240, 320, 3), np.uint8)] * len(t),
                t,
                result,
                pixels,
                confidence,
                "left",
                0,
            )
            self.assertLess(report["median_error_px"], 10)
            self.assertEqual(report["status"], "review_required")
            data = json.loads((out / "narae.clip.json").read_text())
            self.assertEqual(np.shape(data["frames"]), (101, 105))
            frames, times = KickCapture.decode(out / "comparison.mp4", 0, 1, 24)
            self.assertEqual(len(frames), len(t))
            np.testing.assert_allclose(times, t)

    def test_no_detection(self):
        with self.assertRaises(ValueError):
            BodyMotion.clean(
                np.zeros((30, 33, 3)),
                np.zeros((30, 33, 2)),
                np.zeros((30, 33)),
                np.arange(30) / 30,
            )


if __name__ == "__main__":
    unittest.main()
