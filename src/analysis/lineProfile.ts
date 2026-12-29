import type { Vec3, VolumeChannel, VolumeStudy } from '../volume/VolumeStudy';

/** Samples taken along the line, ends included. */
export const DEFAULT_PROFILE_SAMPLES = 200;

export interface LineProfile {
    a: Vec3;
    b: Vec3;
    lengthMm: number;
    /** Distance of each sample from A, in mm. */
    distances: Float64Array;
    /** PET value per sample; NaN where the point is outside the PET volume. */
    pet: Float64Array;
    petUnits: string;
    /** CT value per sample (NaN outside), or undefined when the study has no CT. */
    ct?: Float64Array;
}

/**
 * Value at a world-space point (mm), trilinearly interpolated between the 8 surrounding voxel
 * centres. NaN outside the grid. Same direction convention as sampleChannelAtWorld: row k of
 * `direction` is the world direction of index axis k.
 */
export function sampleTrilinear(channel: VolumeChannel, world: Vec3): number {
    const { origin, spacing, direction: d, dimensions } = channel.geometry;
    const [nx, ny, nz] = dimensions;
    const dx = world[0] - origin[0];
    const dy = world[1] - origin[1];
    const dz = world[2] - origin[2];

    const fi = (d[0] * dx + d[1] * dy + d[2] * dz) / spacing[0];
    const fj = (d[3] * dx + d[4] * dy + d[5] * dz) / spacing[1];
    const fk = (d[6] * dx + d[7] * dy + d[8] * dz) / spacing[2];

    // A little slack so points exactly on the last voxel centre don't drop out to rounding.
    const eps = 1e-6;
    if (fi < -eps || fj < -eps || fk < -eps || fi > nx - 1 + eps || fj > ny - 1 + eps || fk > nz - 1 + eps) {
        return NaN;
    }

    // Lower corner, kept one short of the edge so the +1 neighbour exists (flat axes allowed).
    const i0 = Math.min(Math.max(0, Math.floor(fi)), Math.max(0, nx - 2));
    const j0 = Math.min(Math.max(0, Math.floor(fj)), Math.max(0, ny - 2));
    const k0 = Math.min(Math.max(0, Math.floor(fk)), Math.max(0, nz - 2));
    const i1 = Math.min(i0 + 1, nx - 1);
    const j1 = Math.min(j0 + 1, ny - 1);
    const k1 = Math.min(k0 + 1, nz - 1);
    const tx = Math.min(1, Math.max(0, fi - i0));
    const ty = Math.min(1, Math.max(0, fj - j0));
    const tz = Math.min(1, Math.max(0, fk - k0));

    const s = channel.scalars;
    const slice = nx * ny;
    const at = (i: number, j: number, k: number) => s[k * slice + j * nx + i];

    const c00 = at(i0, j0, k0) * (1 - tx) + at(i1, j0, k0) * tx;
    const c10 = at(i0, j1, k0) * (1 - tx) + at(i1, j1, k0) * tx;
    const c01 = at(i0, j0, k1) * (1 - tx) + at(i1, j0, k1) * tx;
    const c11 = at(i0, j1, k1) * (1 - tx) + at(i1, j1, k1) * tx;
    const c0 = c00 * (1 - ty) + c10 * ty;
    const c1 = c01 * (1 - ty) + c11 * ty;
    return c0 * (1 - tz) + c1 * tz;
}

/** World-space point at fraction t (0 = A, 1 = B) along the segment. */
export function pointAlong(a: Vec3, b: Vec3, t: number): Vec3 {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** PET (and CT, if present) sampled at evenly spaced points from A to B. */
export function sampleLineProfile(
    study: VolumeStudy,
    a: Vec3,
    b: Vec3,
    samples = DEFAULT_PROFILE_SAMPLES
): LineProfile {
    const n = Math.max(2, Math.round(samples));
    const lengthMm = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const distances = new Float64Array(n);
    const pet = new Float64Array(n);
    const ct = study.ct ? new Float64Array(n) : undefined;

    for (let s = 0; s < n; s++) {
        const t = s / (n - 1);
        const p = pointAlong(a, b, t);
        distances[s] = t * lengthMm;
        pet[s] = sampleTrilinear(study.pet, p);
        if (ct && study.ct) ct[s] = sampleTrilinear(study.ct, p);
    }

    return { a, b, lengthMm, distances, pet, petUnits: study.pet.units, ct };
}

/** Largest finite value and where it is, or null if every sample is NaN. */
export function profilePeak(values: Float64Array, distances: Float64Array): { value: number; at: number } | null {
    let best = -Infinity;
    let at = 0;
    for (let i = 0; i < values.length; i++) {
        if (values[i] > best) {
            best = values[i];
            at = distances[i];
        }
    }
    return Number.isFinite(best) ? { value: best, at } : null;
}
