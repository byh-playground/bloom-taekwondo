import sys, json
import numpy as np
from motion_trainer import fit

with open(sys.argv[1], encoding="utf8") as f:
    model = json.load(f)
data = np.asarray(json.load(sys.stdin))
model["impact"] = fit(data[:, :-1], data[:, -1:], 36, 3500, np.random.default_rng(398))
print(json.dumps(model, separators=(",", ":")))
