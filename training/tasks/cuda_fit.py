"""Optional CuPy solver for the three kick networks. SDK files stay pinned."""
import sys

import numpy as np


def solve(x, y, width, steps, rng, xp):
    # Match motion_trainer.fit's float64 initialization and sampling order.
    # Keep just the minibatch indices on the host until the start of the loop.
    mean = x.mean(0)
    scale = np.maximum(x.std(0), .0001)
    w = rng.normal(0, .35 / np.sqrt(x.shape[1]), (x.shape[1], width))
    b = rng.normal(0, .3, width)
    v = rng.normal(0, .2, (width, y.shape[1]))
    params = [xp.asarray(p) for p in (w, b, v, y.mean(0))]
    w, b, v, a = params
    x, y = xp.asarray((x - mean) / scale), xp.asarray(y)
    batches = xp.asarray(rng.integers(len(x), size=(steps, 192)))
    moment = [xp.zeros_like(p) for p in params]
    variance = [xp.zeros_like(p) for p in params]
    for t in range(1, steps + 1):
        idx = batches[t - 1]
        inputs = x[idx]
        h = xp.tanh(inputs @ w + b)
        d = (h @ v + a - y[idx]) / len(idx)
        g = (d @ v.T) * (1 - h * h)
        lr = .006 * (.04 + .96 * (1 - t / steps)**1.2)
        grads = (inputs.T @ g, g.sum(0), h.T @ d, d.sum(0))
        for p, m, s, grad in zip(params, moment, variance, grads):
            m *= .9
            m += .1 * grad
            s *= .999
            s += .001 * grad**2
            p -= lr * m / (xp.sqrt(s) + 1e-8)
    if xp is not np:
        w, b, v, a = map(xp.asnumpy, params)
    result = dict(mean=mean, scale=scale, hidden=np.c_[w.T, b], weights=np.c_[v.T, a])
    if not all(np.isfinite(value).all() for value in result.values()):
        raise ValueError("Non-finite training result")
    return {k: val.round(7).tolist() for k, val in result.items()}


def fit(x, y, width, steps, rng):
    import cupy as cp
    print(f"CUDA {cp.cuda.Device().id}: {width} units, {steps} steps", file=sys.stderr)
    return solve(x, y, width, steps, rng, cp)


if __name__ == "__main__":
    # Fast compatibility test before any full fit, including the real device
    # when explicitly requested. No runtime model or source data is changed.
    import motion_trainer
    xp = np
    if "--cuda" in sys.argv:
        import cupy as xp
    data = np.random.default_rng(32)
    x = data.normal(size=(256, 15))
    y = data.normal(size=(256, 9))
    expected = motion_trainer.fit(x, y, 24, 25, np.random.default_rng(42))
    actual = solve(x, y, 24, 25, np.random.default_rng(42), xp)
    for name in expected:
        np.testing.assert_allclose(actual[name], expected[name], atol=1e-6, rtol=0)
    print("Kick solver compatibility passed:", xp.__name__)
