"""No video, model files or GPU required. Run with python -m unittest training.narae.test_retarget."""
import json
import unittest

import numpy as np
from scipy.spatial.transform import Rotation

if __package__:
    from .gamekit import CapsuleRig
else:
    from gamekit import CapsuleRig


def make_clip(*args):
    return CapsuleRig().make_clip(*args, clip_id="narae")


def sample():
    times = np.array([0, 0.1, 0.35, 0.5, 0.65, 0.8, 1])
    joints = np.zeros((len(times), 22, 3))
    joints[:, 12] = [0, 0.48, 0]
    joints[:, 15] = [0, 0.75, 0]
    for index, sign in ((1, -1), (2, 1)):
        joints[:, index] = [0, 0, sign * 0.1]
        joints[:, index + 3] = [0, -0.47, sign * 0.1]
        joints[:, index + 6] = [0, -0.94, sign * 0.1]
        joints[:, index + 9] = [0.18, -0.94, sign * 0.1]
        joints[:, index + 15] = [0, 0.43, sign * 0.19]
        joints[:, index + 17] = [0, 0.14, sign * 0.19]
        joints[:, index + 19] = [0.26, 0.14, sign * 0.19]
    joints[2, [4, 7, 10]] = [[0.47, 0, -0.1], [0.47, -0.47, -0.1], [0.65, -0.47, -0.1]]
    joints[4, [5, 8, 11]] = [[0.47, 0, 0.1], [0.94, 0, 0.1], [1.12, 0, 0.1]]
    joints[:, :, 0] += times[:, None] * 0.4
    joints[:, :, 1] += 1
    joints[2:5, :, 1] += 0.25
    return joints, times


class RetargetTest(unittest.TestCase):
    def test_bodies_and_timing(self):
        joints, times = sample()
        data = make_clip(joints, times, "right")
        json.dumps(data, allow_nan=False)
        self.assertEqual(data["id"], "narae")
        self.assertEqual(data["durationMs"], 1000)
        frames = np.array(data["frames"])
        self.assertEqual(frames.shape, (101, 105))
        parts = frames.reshape(101, 15, 7)
        pos, rot = parts[:, :, :3], parts[:, :, 3:]
        np.testing.assert_allclose(np.linalg.norm(rot, axis=2), 1)
        self.assertTrue(np.all((rot[:-1] * rot[1:]).sum(axis=2) >= -1e-12))
        # Flight is still visible; the second foot reaches at 0.65 s, not the
        # ordinal frame index. A purely root-centred conversion fails here.
        np.testing.assert_allclose(pos[50, 0] - pos[0, 0], [0.2, 0.25, 0], atol=1e-8)
        np.testing.assert_allclose(pos[65, 5] - pos[65, 0], [1.03, 0, 0.1], atol=1e-8)
        self.assertGreater(pos[35, 8, 1], pos[35, 5, 1])
        np.testing.assert_allclose(data["goal"], pos[65, 5] - [0, 0.96, 0])
        # Adjacent segments meet at their named anchors for every sample.
        axes = Rotation.from_quat(rot.reshape(-1, 4)).as_matrix().reshape(101, 15, 3, 3)
        lengths = [0.16, 0.48, 0.27] + [0.47, 0.47, 0.18] * 2 + [0.29, 0.26, np.hypot(0.065, 0.062)] * 2
        half = axes[:, :, :, 1] * np.array(lengths)[None, :, None] / 2
        a, b = pos - half, pos + half
        np.testing.assert_allclose(a[:, 1], pos[:, 0], atol=1e-8)
        np.testing.assert_allclose(a[:, 2], b[:, 1], atol=1e-8)
        for i in [3, 6, 9, 12]:
            np.testing.assert_allclose(a[:, i + 1:i + 3], b[:, i:i + 2], atol=1e-8)

    def test_camera_turn_and_left_strike(self):
        joints, times = sample()
        turn = Rotation.from_euler("y", 93, degrees=True).as_matrix()
        moved = (joints @ turn.T) * 1.25 + [2.0, -2.0, 5.0]
        expected = np.asarray(make_clip(joints, times, "right")["frames"]).reshape(101, 15, 7)
        observed = np.asarray(make_clip(moved, times, "right")["frames"]).reshape(101, 15, 7)
        np.testing.assert_allclose(observed[:, :, :3], expected[:, :, :3], atol=1e-7)
        mirrored = np.asarray(make_clip(joints, times, "left")["frames"]).reshape(101, 15, 7)
        np.testing.assert_allclose(mirrored[:, 5, :3], expected[:, 8, :3] * [1, 1, -1], atol=1e-7)

    def test_manual_strike_time(self):
        joints, times = sample()
        data = make_clip(joints, times, "right", .52)
        pos = np.asarray(data["frames"]).reshape(101, 15, 7)
        np.testing.assert_allclose(data["goal"], pos[52, 5, :3] - [0, .96, 0])
        with self.assertRaises(ValueError):
            make_clip(joints, times, "right", 1.5)

    def test_reject_bad_data(self):
        joints, times = sample()
        for xyz, t, side in [
            (joints, times, "unknown"),
            (joints, times[::-1], "left"),
            (joints, times * 0, "right"),
            (joints[:, :15], times, "right"),
            (joints * np.nan, times, "right"),
            (joints * 0, times, "right"),
        ]:
            with self.assertRaises(ValueError):
                make_clip(xyz, t, side)


if __name__ == "__main__":
    unittest.main()
