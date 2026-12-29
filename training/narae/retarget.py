"""Retarget a cropped narae sequence to the 15 capsules of src/rig.js.

Coordinates are in metres with +Y up. Input is the first 22 SMPL-X joints,
including a moving pelvis, in a stationary camera frame. Include both takeoff
and landing. This module produces a candidate clip, never a controller.
"""
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.spatial.transform import Rotation


# src/rig.js RigPose.fromChannels, in order of increasing rigid-body index.
HEIGHT = 0.96
THIGH, SHIN, FOOT = 0.47, 0.47, 0.18
ARM, FOREARM, GLOVE = 0.29, 0.26, np.hypot(0.065, 0.062)
SPINE, HEAD = 0.48, 0.27
UP = np.array([0.0, 1.0, 0.0])


def unit(v):
    length = np.linalg.norm(v, axis=-1, keepdims=True)
    if np.any(length < 1e-7):
        raise ValueError("Degenerate joint direction; inspect the fitted SMPL-X sequence.")
    return v / length


def basis(up, right):
    """Make an orthonormal local frame with +X forward and +Z right."""
    y = unit(up)
    x = unit(np.cross(y, right))
    return np.stack((x, y, np.cross(x, y)), axis=-1)


def limb_rotation(axes):
    # A capsule has no observable roll. Transport the prior transverse axis
    # along the limb so a straight leg pointing down cannot flip at -Y.
    x = np.eye(3)[np.argmin(np.abs(axes[0]))]
    out = np.empty((len(axes), 3, 3))
    for i, y in enumerate(axes):
        if abs(x @ y) > 0.999:
            x = np.eye(3)[np.argmin(np.abs(y))]
        z = unit(np.cross(x, y))
        x = np.cross(y, z)
        out[i] = np.stack((x, y, z), axis=-1)
    return out


def make_clip(joints, times, strike_side, impact_s=None):
    """Return one GameKit motion-training clip. strike_side is the second kick."""
    xyz = np.asarray(joints, dtype=np.float64)
    t = np.asarray(times, dtype=np.float64)
    if strike_side not in ("left", "right"):
        raise ValueError("strike_side must be left or right")
    if t.ndim != 1 or len(t) < 3 or xyz.shape != (len(t), 22, 3):
        raise ValueError("Expected N x 22 x 3 SMPL-X joints and N timestamps, N >= 3")
    if not np.isfinite(xyz).all() or not np.isfinite(t).all() or np.any(np.diff(t) <= 0):
        raise ValueError("Joints must be finite and timestamps strictly increasing")

    # Turn the entire take once, preserving yaw changes and the flight arc.
    # The short initial stance determines the sagittal plane.
    start = xyz[t <= t[0] + min(0.1, (t[-1] - t[0]) / 10)]
    side = np.median(start[:, 2] - start[:, 1], axis=0)
    xyz = (xyz - xyz[0, 0]) @ basis(UP, side)
    right, left = (2, 5, 8, 11, 17, 19, 21), (1, 4, 7, 10, 16, 18, 20)
    if strike_side == "left":
        xyz[:, :, 2] *= -1
        right, left = left, right

    # Match overall translation scale to game legs. Do not root-center each
    # frame: doing so would remove the very jump this sequence is capturing.
    lengths = [np.linalg.norm(xyz[:, hip] - xyz[:, knee], axis=1)
               + np.linalg.norm(xyz[:, knee] - xyz[:, ankle], axis=1)
               for hip, knee, ankle, *_ in (right, left)]
    scale = float(np.median(lengths))
    if scale < 1e-6:
        raise ValueError("Invalid leg length")
    j = PchipInterpolator(t, xyz, axis=0)(np.linspace(t[0], t[-1], 101))
    base = j[:, 0] * ((THIGH + SHIN) / scale)
    turn = basis(np.broadcast_to(UP, base.shape), j[:, right[0]] - j[:, left[0]])
    chest = basis(j[:, 12] - j[:, 0], j[:, right[4]] - j[:, left[4]])
    head = basis(j[:, 15] - j[:, 12], chest[:, :, 2])
    bodies = []

    def add(center, rotation):
        quat = Rotation.from_matrix(rotation).as_quat()
        # Antipodal quaternions encode one orientation but jump in PCA space.
        signs = np.where((quat[1:] * quat[:-1]).sum(axis=1) < 0, -1, 1)
        quat[1:] *= np.cumprod(signs)[:, None]
        bodies.append(np.column_stack((center, quat)))

    def bone(origin, direction, length):
        axis = unit(direction)
        delta = length * axis
        add(origin + delta / 2, limb_rotation(axis))
        return origin + delta

    add(base, turn)
    top = base + SPINE * chest[:, :, 1]
    add((base + top) / 2, chest)
    add(top + HEAD / 2 * head[:, :, 1], head)
    soles = []
    for sign, (hip, knee, ankle, toe, *_) in ((1, right), (-1, left)):
        h = base + sign * 0.1 * turn[:, :, 2]
        k = bone(h, j[:, knee] - j[:, hip], THIGH)
        a = bone(k, j[:, ankle] - j[:, knee], SHIN)
        tip = bone(a, j[:, toe] - j[:, ankle], FOOT)
        soles.append(np.minimum(a[:, 1], tip[:, 1]))
    for sign, (*_, shoulder, elbow, wrist) in ((1, right), (-1, left)):
        s = top - 0.05 * chest[:, :, 1] + sign * 0.19 * chest[:, :, 2]
        e = bone(s, j[:, elbow] - j[:, shoulder], ARM)
        forearm = j[:, wrist] - j[:, elbow]
        w = bone(e, forearm, FOREARM)
        # The 22-joint input ends at the wrists. Extrapolate the glove axis.
        bone(w, forearm, GLOVE)

    frames = np.stack(bodies, axis=1)
    # A single floor offset, using the game's resting ankle height. Avoid
    # pinning either support foot during cross-over or a two-foot flight.
    frames[:, :, 1] += 0.049 - np.min(soles)
    feet = frames[:, 5, :3]
    if impact_s is not None and not t[0] <= impact_s <= t[-1]:
        raise ValueError("타격 시점이 추출 구간을 벗어납니다.")
    index = (np.argmax(feet[:, 1]) if impact_s is None else
             np.argmin(np.abs(np.linspace(t[0], t[-1], 101) - impact_s)))
    goal = feet[index].copy()
    goal[1] -= HEIGHT
    return {
        "id": "narae",
        "durationMs": float((t[-1] - t[0]) * 1000),
        "goal": goal.tolist(),
        "frames": frames.reshape(101, 105).tolist(),
    }
