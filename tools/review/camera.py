"""Recover the capture camera from the first stance used in retargeting."""
import json
from pathlib import Path
import sys

import imageio_ffmpeg
import numpy as np

root = Path(sys.argv[1])
fps = float(sys.argv[2])
count, duration = imageio_ffmpeg.count_frames_and_secs(str(root / 'input.mp4'))
if count < 2 or abs(count / fps - duration) > .5 / fps + .01:
    raise ValueError('Video and motion clocks disagree')
with np.load(root / 'ik.npz', allow_pickle=False) as data:
    t, joints = data['times'], data['joints']
    if joints.shape != (count, 22, 3) or not np.allclose(t - t[0], np.arange(count)/fps, atol=1e-5):
        raise ValueError('Check source frame alignment')
    start = joints[t <= t[0] + min(.1, (t[-1]-t[0])/10)]
    x, _, z = np.median(start[:, 2] - start[:, 1], axis=0)
    print(json.dumps(dict(frames=count, angle=float(np.arctan2(-x, z))), allow_nan=False))
