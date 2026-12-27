import sys, json
from motion_trainer import train_latent

m = train_latent(json.load(sys.stdin), int(sys.argv[1]), int(sys.argv[2]),
                 query_size=15, condition_size=12, pose_size=10, latent_size=8)
m["policy"] = dict(mean=[0, 0], scale=[.05, 4], hidden=[[1, 0, 0], [0, 1, 0]], weights=[[0, 0, 0]])
print(json.dumps(m, separators=(",", ":")))
