"""Render one timebase for the input frames and the fitted SMPL-X body."""
import base64
import os
from pathlib import Path
import subprocess

import cv2
import numpy as np


# Colours are BGR. SMPL-X joint numbers 0..21 follow the body kinematic tree.
INK, PANEL, GRID = (30, 21, 13), (52, 37, 24), (85, 67, 49)
WHITE, MUTED, LEFT, RIGHT = (249, 245, 239), (199, 177, 149), (204, 220, 75), (84, 185, 255)
PARENTS = (0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 9, 12, 13, 14, 16, 17, 18, 19)
FEET = ((10, LEFT), (11, RIGHT))


def text(image, label, x, y, colour=WHITE, scale=.54, thickness=1):
    cv2.putText(image, label, (x, y), cv2.FONT_HERSHEY_SIMPLEX, scale,
                colour, thickness, cv2.LINE_AA)


def point(pair):
    return tuple(np.rint(pair).astype(np.int32))


def stage(joints):
    """Use a fixed oblique camera over the entire sequence, preserving root motion."""
    yaw, pitch = np.deg2rad([26, 11])
    right = np.array([np.cos(yaw), 0, -np.sin(yaw)])
    forward = np.array([np.sin(yaw), 0, np.cos(yaw)])
    up = np.array([0, 1, 0])
    axes = np.stack([right, np.sin(pitch) * forward - np.cos(pitch) * up], axis=1)
    projected = joints @ axes
    low, high = projected.min((0, 1)), projected.max((0, 1))
    scale = min(np.array([532, 392]) / np.maximum(high - low, .1))
    shift = np.array([302, 235]) - scale * (high + low) / 2
    depth = joints @ (forward * np.cos(pitch) + up * np.sin(pitch))
    background = np.full((480, 604, 3), PANEL, np.uint8)
    origin = joints[:, 0].mean(0)
    origin[1] = joints[:, 7:12, 1][:, [0, 1, 3, 4]].min()
    for axis in (0, 2):
        for i in range(-12, 13):
            ends = np.tile(origin, (2, 1))
            ends[:, axis] += i * .25
            ends[:, 2 - axis] += [-3, 3]
            a, b = ends @ axes * scale + shift
            cv2.line(background, point(a), point(b), (67, 51, 36), 1, cv2.LINE_AA)
    return background, projected * scale + shift, depth


def skeleton(view, projected, depth, i, times):
    for foot, colour in FEET:
        start = np.searchsorted(times, times[i] - .23)
        trail = np.rint(projected[start:i + 1, foot]).astype(np.int32)
        cv2.polylines(view, [trail], False, colour, 2, cv2.LINE_AA)
    xy = projected[i]
    for idx in np.argsort(depth[i]):
        if not idx:
            continue
        colour = LEFT if idx in (1, 4, 7, 10) else RIGHT if idx in (2, 5, 8, 11) else WHITE
        a, b = point(xy[PARENTS[idx - 1]]), point(xy[idx])
        cv2.line(view, a, b, INK, 13, cv2.LINE_AA)
        cv2.line(view, a, b, colour, 8, cv2.LINE_AA)
        cv2.circle(view, b, 6 if idx != 15 else 16, colour, -1, cv2.LINE_AA)
        cv2.circle(view, b, 3, PANEL, -1, cv2.LINE_AA)


def render(frames, times, joints, pixels, out, strike_side):
    """Write comparison.mp4 and its self-contained viewer, in original frame order."""
    out = Path(out)
    out.mkdir(exist_ok=True, parents=True)
    n = len(frames)
    times, joints, pixels = (np.asarray(v, dtype=float) for v in (times, joints, pixels))
    if (n < 2 or times.shape != (n,) or joints.shape != (n, 22, 3)
            or pixels.shape != (n, 22, 2) or strike_side not in ("left", "right")
            or not all(np.isfinite(v).all() for v in (times, joints, pixels))):
        raise ValueError("Expected finite, aligned frames and SMPL-X joints")
    dt = (times[-1] - times[0]) / (n - 1)
    if dt <= 0 or not np.allclose(np.diff(times), dt, atol=1e-6):
        raise ValueError("Comparison requires a uniform sample clock")
    fps = 1 / dt
    base = np.full((720, 1280, 3), INK, np.uint8)
    text(base, "BLOOM   /   NARAE", 25, 38, WHITE, .8, 2)
    text(base, "01   VIDEO    /    FITTED FOOT MARKERS", 26, 74, MUTED)
    text(base, "02   BODY      /    3D VIEW", 653, 74, MUTED)
    text(base, "LEFT", 1102, 74, LEFT, .52, 2)
    text(base, "RIGHT", 1180, 74, RIGHT, .52, 2)
    text(base, "STRIKE   " + strike_side.upper(), 655, 38, LEFT if strike_side == "left" else RIGHT)
    background, projected, depth = stage(joints)
    h, w = frames[0].shape[:2]
    k = min(604 / w, 480 / h)
    width, height = max(1, round(k * w)), max(1, round(k * h))
    x, y = 25 + (604 - width) // 2, 89 + (480 - height) // 2
    base[89:569, 25:629] = PANEL
    # Vertical displacement chart uses one common scale for both feet and pelvis.
    text(base, "HEIGHT", 25, 610, MUTED, .47)
    xs = np.linspace(128, 1245, n).round().astype(np.int32)
    alt = joints[:, :, 1] - joints[:, [10, 11], 1].min()
    ys = np.rint(682 - 91 * alt / max(.1, alt[:, [0, 10, 11]].max())).astype(np.int32)
    for row in [591, 637, 682]:
        cv2.line(base, (128, row), (1245, row), GRID)
    for j, colour, name, row in [(0, WHITE, "HIP", 634), (10, LEFT, "LEFT", 657), (11, RIGHT, "RIGHT", 680)]:
        text(base, name, 25, row, colour, .48)
        cv2.polylines(base, [np.stack([xs, ys[:, j]], axis=1)], False, colour, 2, cv2.LINE_AA)
    movie = out / "comparison.mp4"
    args = [os.environ.get("FFMPEG_BINARY", "ffmpeg"), "-hide_banner", "-loglevel", "error",
            "-y", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", "1280x720", "-framerate",
            str(fps), "-i", "pipe:0", "-an", "-c:v", "libx264", "-preset", "veryfast",
            "-crf", "17", "-g", str(max(1, round(fps / 2))), "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", str(movie)]
    with subprocess.Popen(args, stdin=subprocess.PIPE) as encoder:
        with encoder.stdin as pipe:
            for i, raw in enumerate(frames):
                if raw.shape != (h, w, 3) or raw.dtype != np.uint8:
                    raise ValueError("Expected consistent uint8 BGR video frames")
                image = base.copy()
                left = image[y:y + height, x:x + width]
                left[:] = cv2.resize(raw, (width, height), interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_LINEAR)
                for foot, colour in FEET:
                    pos = pixels[i, foot] * [width / w, height / h]
                    if 0 <= pos[0] < width and 0 <= pos[1] < height:
                        cv2.circle(left, point(pos), 8, INK, 4, cv2.LINE_AA)
                        cv2.circle(left, point(pos), 8, colour, 2, cv2.LINE_AA)
                right = image[89:569, 652:1256]
                right[:] = background
                skeleton(right, projected, depth, i, times)
                text(image, f"{i+1:04d} / {n:04d}      {times[i]-times[0]:.3f} s", 993, 38)
                cv2.line(image, (xs[i], 583), (xs[i], 696), WHITE, 2)
                pipe.write(image.tobytes())
        if encoder.wait():
            raise RuntimeError("ffmpeg could not write comparison.mp4")
    html = _PLAYER.replace("FPS_VALUE", repr(float(fps))).replace("FRAME_COUNT", str(n))
    (out / "comparison.html").write_text(
        html.replace("VIDEO_DATA", base64.b64encode(movie.read_bytes()).decode("ascii")), encoding="utf-8")


_PLAYER = """<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BLOOM · 나래차기 비교</title>
<style>
body{background:#0d151e;color:#eef4ff;font:16px/1.6 system-ui,sans-serif;margin:2vw auto;padding:0 3%;max-width:1280px;word-break:keep-all}
h1{font-size:1.35rem}video,input{width:100%;accent-color:#ffb954}video{display:block;margin-bottom:14px}
nav{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0}
button,select{background:#20334b;border:1px solid #43566d;border-radius:8px;color:white;font:inherit;padding:6px 12px;cursor:pointer}
#play{background:#ffb954;color:#122031;font-weight:bold}p{color:#b3c6db;font-size:.92rem}b{color:#4bdccc}strong{color:#ffb954}output{margin-left:auto}
</style>
<h1>나래차기 · 영상과 추정 동작</h1>
<video muted playsinline preload="auto" src="data:video/mp4;base64,VIDEO_DATA"></video>
<input type="range" id="seek" min="0" value="0" aria-label="프레임">
<nav><button id="play">재생</button><button id="prev">◀ 이전</button><button id="next">다음 ▶</button>
<select aria-label="재생 속도"><option value=".125">⅛배속</option><option value=".25" selected>¼배속</option>
<option value=".5">½배속</option><option value="1">1배속</option></select><output></output></nav>
<p>영상 속 고리는 추정한 발 위치를 원본 위에 투영한 표시입니다. <b>왼발</b>과 <strong>오른발</strong>은 선수 기준입니다.
아래 선은 골반과 두 발의 추정 높이입니다. 시선이 가려지거나 빠르게 회전하는 구간은 원본과 대조하세요.</p>
<p>Space 재생·정지　← → 한 프레임　·　이 파일에는 선택한 영상 구간이 포함됩니다.</p>
<script>
const fps=FPS_VALUE, count=FRAME_COUNT, video=document.querySelector('video'), seek=document.querySelector('#seek');
const play=document.querySelector('#play'),rate=document.querySelector('select'),output=document.querySelector('output');
seek.max=count-1;
function show(i){seek.value=i;output.value=(i+1)+' / '+count+' F';}
function refresh(){if(!video.seeking)show(Math.min(count-1,Math.floor(video.currentTime*fps+.0001)))}
function go(i){video.pause();i=Math.max(0,Math.min(count-1,i));show(i);video.currentTime=(i+.1)/fps}
function toggle(){if(video.paused){video.playbackRate=Number(rate.value);video.play()}else video.pause()}
play.onclick=toggle;video.onclick=toggle;seek.oninput=()=>go(Number(seek.value));
document.querySelector('#prev').onclick=()=>go(Number(seek.value)-1);
document.querySelector('#next').onclick=()=>go(Number(seek.value)+1);
rate.onchange=()=>video.playbackRate=Number(rate.value);
video.onplay=()=>{play.textContent='정지';loop()};video.onpause=()=>{play.textContent='재생';refresh()};
function loop(){if(!video.paused){refresh();requestAnimationFrame(loop)}}
video.onseeked=refresh;
document.onkeydown=e=>{if(e.target===rate)return;
if(e.code==='Space'){e.preventDefault();toggle()}
if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();go(Number(seek.value)+(e.key==='ArrowLeft'?-1:1))}};
show(0)
</script></html>"""

