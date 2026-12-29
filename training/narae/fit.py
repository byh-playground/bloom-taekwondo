"""Neutral SMPL-X body fitting for one fixed-camera take. No face or hand mesh."""
import numpy as np
import torch
from scipy.spatial.transform import Rotation

# SMPL-X pelvis through wrists. Facial joints and fingers are descendants.
PARENTS = (-1, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 12, 13, 14, 16, 17, 18, 19)
BODY = [1, 2, 4, 5, 7, 8, 10, 11, 16, 17, 18, 19, 20, 21, 15]
MP = [23, 24, 25, 26, 27, 28, 31, 32, 11, 12, 13, 14, 15, 16, 0]


def rest_joints(path):
    # Read numeric arrays only. No pickle, executable model or mesh export.
    with np.load(path, allow_pickle=False) as data:
        vertices = data["v_template"]
        regressor = data["J_regressor"]
        parent = data["kintree_table"][0]
        if (vertices.shape != (10475, 3) or regressor.shape != (55, 10475)
                or tuple(parent[1:22]) != PARENTS[1:]):
            raise ValueError("공식 SMPL-X neutral NPZ의 관절 구조와 다릅니다.")
        rest = regressor[:22] @ vertices
    if not np.isfinite(rest).all() or not 0.2 < np.linalg.norm(rest[4]-rest[7]) < 0.7:
        raise ValueError("SMPL-X 관절 단위 또는 값이 올바르지 않습니다.")
    return rest


def rotations(vec):
    # Exponential map with a finite derivative at the zero pose.
    a, b, c = vec.unbind(-1)
    z = torch.zeros_like(a)
    k = torch.stack((z, -c, b, c, z, -a, -b, a, z), -1).reshape(*vec.shape[:-1], 3, 3)
    angle = torch.linalg.vector_norm(vec, dim=-1)[..., None, None]
    return (torch.eye(3, device=vec.device, dtype=vec.dtype) + torch.sinc(angle / torch.pi) * k
            + 0.5 * torch.sinc(angle / (2 * torch.pi)).square() * (k @ k))


def forward(rest, rot):
    # Identical joint-centre kinematics to neutral SMPL-X before surface skinning.
    pos = [torch.zeros_like(rot[:, 0, :, 0])]
    orient = [rot[:, 0]]
    for i, parent in enumerate(PARENTS[1:], 1):
        pos.append(pos[parent] + orient[parent] @ (rest[i] - rest[parent]))
        orient.append(orient[parent] @ rot[:, i])
    return torch.stack(pos, 1)


def unit(v):
    return v / np.maximum(1e-6, np.linalg.norm(v, axis=-1, keepdims=True))


def fit(rest, world, pixels, confidence, times, device, steps=250):
    # Camera frame: +X screen right, +Y up, +Z toward viewer.
    x = unit(world[:, 23] - world[:, 24])
    up = world[:, [11, 12]].mean(1) - world[:, [23, 24]].mean(1)
    z = unit(np.cross(x, up))
    axes = np.stack((x, np.cross(z, x), z), axis=-1)
    valid = np.linalg.det(axes) > .5
    if valid.sum() < 2:
        raise ValueError("골반 방향을 확인할 수 없습니다.")
    axes[~valid] = axes[valid][0]
    tensor = lambda a: torch.as_tensor(a, dtype=torch.float32, device=device)
    orientation = tensor(Rotation.from_matrix(axes).as_rotvec())
    # Optimize small rotation increments so crossing +/- pi has no discontinuity.
    basis = rotations(orientation)
    n = len(times)
    pose = torch.zeros(n, 22, 3, device=device)
    pose[:, 16, 2], pose[:, 17, 2] = -1.1, 1.1
    pose.requires_grad_()
    origin = pixels[:, [23, 24]].mean(1)
    # One scale for the entire take preserves take-off and flight in screen Y.
    spans = []
    for i, j in ((23, 25), (24, 26), (25, 27), (26, 28), (11, 23), (12, 24)):
        length = np.linalg.norm(rest[BODY[MP.index(i)]] - rest[BODY[MP.index(j)]])
        mask = (confidence[:, i] > .5) & (confidence[:, j] > .5)
        spans.extend(np.linalg.norm(pixels[mask, i] - pixels[mask, j], axis=1) / length)
    if not spans or np.median(spans) < 10:
        raise ValueError("선수 크기 추정 실패. 전신이 크게 보이는 구간을 선택하세요.")
    initial = float(np.percentile(spans, 75))
    base = tensor(rest)
    start = tensor(origin[0])
    flip = tensor([1, -1])
    center = tensor(origin)
    offset = torch.zeros(n, 2, device=device, requires_grad=True)
    log_scale = torch.zeros((), device=device, requires_grad=True)
    target = tensor(world[:, MP] - world[:, [23, 24]].mean(1, keepdims=True))
    observed = tensor(pixels[:, MP])
    weights = tensor(confidence[:, MP]).square()
    weights[:, [6, 7, 14]] *= .45  # toe end and nose are proxies for joint centres
    optimizer = torch.optim.Adam([pose, offset, log_scale], lr=.045)
    dt = 1.0 / (30 * np.median(np.diff(times)))

    def evaluate():
        local = rotations(pose)
        rot = torch.cat(((local[:, 0] @ basis)[:, None], local[:, 1:]), dim=1)
        joints = forward(base, rot)
        scale = initial * log_scale.exp()
        root_xy = (center - start) * flip / scale + offset
        projected = start + (joints[:, :, :2] + root_xy[:, None]) * flip * scale
        return rot, joints, root_xy, projected, scale

    for step in range(steps):
        if step == steps * 4 // 5:
            optimizer.param_groups[0]["lr"] *= .2
        optimizer.zero_grad()
        rot, joints, root, projected, scale = evaluate()
        reprojection = (projected[:, BODY] - observed) / initial
        error3 = (joints[:, BODY] - target) * tensor([1, 1, .65])
        loss = (weights * (reprojection.square().sum(-1) + .35 * error3.square().sum(-1)
                           + .0004).sqrt()).mean()
        smooth = (torch.diff(rot, n=2, dim=0) * dt**2).abs().mean()
        loss = (loss + .045 * smooth + .04 * (torch.diff(root, n=2, dim=0) * dt**2).abs().mean()
                + .012 * pose.square().mean() + .03 * log_scale.square()
                + .12 * offset.square().mean())
        loss.backward()
        optimizer.step()

    with torch.no_grad():
        rot, xyz, root, uv, scale = evaluate()
        # Depth of the pelvis is unobservable with a fixed weak-perspective camera.
        xyz[:, :, :2] += root[:, None]
        xyz[:, :, 1] -= torch.quantile(xyz[:, [7, 8, 10, 11], 1], .02)
        if not torch.isfinite(xyz).all():
            raise ValueError("SMPL-X 피팅 결과에 유효하지 않은 값이 있습니다.")
        aa = Rotation.from_matrix(rot.cpu().numpy().reshape(-1, 3, 3)).as_rotvec().reshape(n, 22, 3)
        output = xyz.cpu().numpy()
        return dict(joints=output, pixels=uv.cpu().numpy(), global_orient=aa[:, 0],
                    body_pose=aa[:, 1:].reshape(n, 63), transl=output[:, 0] - rest[0],
                    pixels_per_meter=float(scale))
