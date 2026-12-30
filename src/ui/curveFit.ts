import type { OpacityPoint } from '../render/transferFunctions';

/** One hump of vtk.js's opacity widget; positions and widths are fractions of the widget's range. */
export interface Hump {
    position: number;
    height: number;
    width: number;
    xBias: number;
    yBias: number;
}

/** Sample a piecewise-linear curve at `count` evenly spaced places across `range`. */
export function sampleCurve(points: OpacityPoint[], range: [number, number], count: number): number[] {
    const [lo, hi] = range;
    return Array.from({ length: count }, (_, i) => {
        const x = lo + ((hi - lo) * i) / (count - 1);
        if (x <= points[0].x) return points[0].a;
        for (let k = 1; k < points.length; k++) {
            const p = points[k - 1];
            const q = points[k];
            if (x <= q.x) return p.a + ((q.a - p.a) * (x - p.x)) / (q.x - p.x || 1);
        }
        return points[points.length - 1].a;
    });
}

/** Height of a hump at x: the same shape vtk.js's PiecewiseGaussianWidget draws, without the x bias. */
function humpAt(h: Hump, x: number): number {
    const u = (x - h.position) / h.width;
    if (Math.abs(u) > 1) return 0;
    const parabola = 1 - u * u;
    const shape = h.yBias < 1
        ? h.yBias * parabola + (1 - h.yBias) * Math.exp(-4 * u * u)
        : (2 - h.yBias) * parabola + (h.yBias - 1);
    return h.height * shape;
}

/**
 * Humps that come close to a sampled curve (the widget draws the highest hump at each x). They are
 * the starting handles for editing a curve that was set by something else, so close is enough.
 */
export function fitHumps(target: number[]): Hump[] {
    const n = target.length;
    const peak = target.indexOf(Math.max(...target));
    const error = (humps: Hump[]) => {
        let sum = 0;
        for (let i = 0; i < n; i++) {
            const x = i / (n - 1);
            let y = 0;
            for (const h of humps) y = Math.max(y, humpAt(h, x));
            sum += (y - target[i]) ** 2;
        }
        return sum;
    };

    const start = peak / (n - 1);
    let best: Hump[] = [
        { position: start, height: Math.max(0.02, target[peak]), width: 0.15, xBias: 0, yBias: 0.5 },
        { position: Math.max(0, start - 0.1), height: Math.max(0.02, target[peak] / 4), width: 0.1, xBias: 0, yBias: 0.5 },
    ];
    let bestError = error(best);
    // Nudge one number at a time, halving the step whenever nothing helps any more.
    for (let step = 0.16; step > 0.002; ) {
        let improved = false;
        for (let g = 0; g < best.length; g++) {
            for (const key of ['position', 'height', 'width', 'yBias'] as const) {
                for (const dir of [-1, 1]) {
                    const next = best.map((h) => ({ ...h }));
                    const [min, max] = key === 'width' ? [0.01, 2] : key === 'yBias' ? [0, 2] : key === 'height' ? [0.02, 1] : [0, 1];
                    next[g][key] = Math.min(max, Math.max(min, next[g][key] + dir * step));
                    const e = error(next);
                    if (e < bestError - 1e-9) {
                        best = next;
                        bestError = e;
                        improved = true;
                    }
                }
            }
        }
        if (!improved) step /= 2;
    }
    return best;
}
