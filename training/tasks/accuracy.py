import json, sys
from motion_trainer import np, fit
rows = np.array([r[:3] for r in json.load(sys.stdin) if r[2] is not None])
net = fit(rows[:, :2], np.clip(rows[:, 2:], -.2, .2), 24, 3200, np.random.default_rng(420))
print(json.dumps(net, separators=(',', ':')))
