"""Import the pinned offline SDK when running Python directly from training/narae."""
from pathlib import Path
import sys

SDK = Path(__file__).resolve().parents[2] / "sdk"
sys.path.insert(0, str(SDK))
from body_motion import BODY, MP, BodyMotion, PoseBridge
from motion_video import MotionVideo
from motion_compare import MotionComparison
from motion_retarget import CapsuleRig
