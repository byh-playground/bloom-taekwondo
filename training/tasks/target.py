import sys, json
import os
import motion_trainer

# This dedicated subprocess only fits the strike projector, stepper and decoder.
backend = os.environ.get("BLOOM_KICK_BACKEND", "numpy")
if backend == "cuda":
    from cuda_fit import fit
    motion_trainer.fit = fit
elif backend != "numpy":
    raise ValueError("BLOOM_KICK_BACKEND must be numpy or cuda")

m = motion_trainer.train_latent(json.load(sys.stdin), int(sys.argv[1]), int(sys.argv[2]),
                 query_size=15, condition_size=12, pose_size=10, latent_size=8)
m["policy"] = dict(mean=[0, 0], scale=[.05, 4], hidden=[[1, 0, 0], [0, 1, 0]], weights=[[0, 0, 0]])
print(json.dumps(m, separators=(",", ":")))
