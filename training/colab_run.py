"""Run inside a disposable Colab checkout. Export only a verified candidate."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import shutil
import tempfile
from time import monotonic
import zipfile


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    root = Path(__file__).resolve().parents[1]
    os.chdir(root)
    if len(sys.argv) != 3 or sys.argv[1] not in ("numpy", "cuda"):
        raise SystemExit("Usage: python training/colab_run.py numpy|cuda OUTPUT_DIR")
    backend = sys.argv[1]
    out = Path(sys.argv[2]).resolve()
    out.mkdir(parents=True, exist_ok=False)
    log = out / "training.log"
    env = dict(os.environ, PYTHON=sys.executable, PYTHONPATH=str(root / "sdk"),
               BLOOM_KICK_BACKEND=backend, OPENBLAS_NUM_THREADS="1", PYTHONUNBUFFERED="1")
    timings = {}

    def run(*args, cwd=root):
        start = monotonic()
        label = " ".join(args)
        with log.open("a", encoding="utf8") as stream:
            print("▶", label, flush=True)
            print("▶", label, file=stream, flush=True)
            with subprocess.Popen(args, cwd=cwd, env=env, stdout=subprocess.PIPE,
                                  stderr=subprocess.STDOUT, text=True) as process:
                for line in process.stdout:
                    print(line, end="", flush=True)
                    print(line, file=stream, end="", flush=True)
                if process.wait():
                    raise subprocess.CalledProcessError(process.returncode, args)
        timings[label] = round(monotonic() - start, 2)

    def read(*args):
        return subprocess.check_output(args, env=env, text=True).strip()

    model = root / "src/controller.json"
    revision = read("git", "rev-parse", "HEAD")
    if read("git", "status", "--porcelain", "--untracked-files=no"):
        raise RuntimeError("Use a fresh checkout so the commit identifies the exact training inputs.")
    lock = json.loads(Path("sdk/lock.json").read_text(encoding="utf8"))
    for filename, expected in lock["sha256"].items():
        if digest(Path("sdk") / filename) != expected:
            raise RuntimeError(f"Unexpected SDK file: {filename}")
    info = dict(commit=revision, gamekit=lock["version"], backend=backend,
                python=sys.version, node=read("node", "--version"),
                packages=read(sys.executable, "-m", "pip", "freeze").splitlines(),
                previous_sha256=digest(model))
    if backend == "cuda":
        info["gpu"] = read("nvidia-smi", "--query-gpu=name,driver_version", "--format=csv,noheader")
    run(sys.executable, "-B", "training/tasks/cuda_fit.py", *(["--cuda"] if backend == "cuda" else []))
    # The nested candidate resolves dependencies from the checkout's node_modules.
    with tempfile.TemporaryDirectory(prefix=".training-", dir=root) as tmp:
        work = Path(tmp)
        for folder in ("src", "training", "tests", "sdk", "tools"):
            shutil.copytree(root / folder, work / folder, ignore=shutil.ignore_patterns("controller.json"))
        shutil.copy2(root / "package.json", work)
        model = work / "src/controller.json"
        run("npm", "run", "train", cwd=work)
        run("node", "tests/targets.mjs", cwd=work)
        run("node", "tests/rivals.mjs", cwd=work)
        info.update(seconds=timings, candidate_sha256=digest(model), checks="passed")
        archive = out / f"bloom-{revision[:10]}-{backend}.zip"
        partial = archive.with_suffix(".partial")
        with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED) as bundle:
            bundle.write(model, "src/controller.json")
            bundle.write(log, "training.log")
            bundle.writestr("run.json", json.dumps(info, indent=2, ensure_ascii=False))
        partial.replace(archive)
        print("Validated:", archive, flush=True)


if __name__ == "__main__":
    main()
