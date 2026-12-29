"""Run with python -m unittest discover -s training/narae -p test_compare.py."""
import base64
from pathlib import Path
import tempfile
import unittest

import cv2
import numpy as np

from gamekit import MotionComparison


class TestComparison(unittest.TestCase):
    def test_source_clock_and_embedded_video(self):
        n = 12
        times = np.arange(n) / 24
        frames = [np.full((90, 160, 3), i * 20, dtype=np.uint8) for i in range(n)]
        joints = np.zeros((n, 22, 3))
        joints[:, :, 1] = np.linspace(.2, 1.6, 22)
        joints[:, 10, 1] = np.sin(times * 6)
        joints[:, 11, 1] = np.sin(times * 4)
        pixels = np.full((n, 22, 2), 25.)
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)
            MotionComparison.render(frames, times, joints, pixels, out, "right")
            video = out / "comparison.mp4"
            capture = cv2.VideoCapture(str(video))
            try:
                self.assertAlmostEqual(capture.get(cv2.CAP_PROP_FPS), 24)
                for i in range(n):
                    ok, image = capture.read()
                    self.assertTrue(ok)
                    self.assertEqual(image.shape, (720, 1280, 3))
                    self.assertAlmostEqual(image[290, 260].mean(), i * 20, delta=6)
                self.assertFalse(capture.read()[0])
            finally:
                capture.release()
            page = (out / "comparison.html").read_text(encoding="utf8")
            self.assertIn("const fps=24.0, count=12", page)
            payload = page.split("base64,")[1].split('"')[0]
            self.assertEqual(base64.b64decode(payload), video.read_bytes())

    def test_reject_nonuniform_clock(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(ValueError, "uniform"):
                MotionComparison.render([None] * 3, [0., .01, .1], np.zeros((3, 22, 3)),
                       np.zeros((3, 22, 2)), Path(folder), "right")


if __name__ == "__main__":
    unittest.main()

