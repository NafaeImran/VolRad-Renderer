import { sampleChannelAtWorld, worldBounds, type Vec3, type VolumeChannel, type VolumeStudy } from '../volume/VolumeStudy';
import { intersectRayBox } from './hover_probe';

/** Total opacity below which a line of sight counts as empty. */
const MIN_VISIBLE = 0.05;

export interface RayLayer {
    channel: 'pet' | 'ct';
    /** Opacity (0..1) of one sample step at this value. */
    opacity(value: number): number;
}

export interface RaySurface {
    channel: 'pet' | 'ct';
    value: number;
    opacity: number;
}

export interface RayPlane {
    origin: Vec3;
    /** Points to the side that is kept. */
    normal: Vec3;
}

export interface Ray {
    start: Vec3;
    end: Vec3;
}

const pointAt = ({ start, end }: Ray, t: number): Vec3 => [
    start[0] + (end[0] - start[0]) * t,
    start[1] + (end[1] - start[1]) * t,
    start[2] + (end[2] - start[2]) * t,
];

/**
 * Trilinear value, like the volume on screen; undefined outside the channel. A hot spot can be
 * visible only at its blurred edge, which the nearest voxel would miss.
 */
function interpolate({ geometry: g, scalars }: VolumeChannel, world: Vec3): number | undefined {
    const d = g.direction;
    const [x, y, z] = world.map((v, a) => v - g.origin[a]);
    const base: number[] = [];
    const frac: number[] = [];
    for (let a = 0; a < 3; a++) {
        const last = g.dimensions[a] - 1;
        const at = (d[3 * a] * x + d[3 * a + 1] * y + d[3 * a + 2] * z) / g.spacing[a];
        if (at < -0.5 || at > last + 0.5) return undefined;
        const inside = Math.min(last, Math.max(0, at));
        base.push(Math.min(Math.floor(inside), Math.max(0, last - 1)));
        frac.push(inside - base[a]);
    }
    const [nx, ny] = g.dimensions;
    let sum = 0;
    for (let corner = 0; corner < 8; corner++) {
        let weight = 1;
        let index = 0;
        for (let a = 0, stride = 1; a < 3; stride *= a === 0 ? nx : ny, a++) {
            const up = (corner >> a) & 1;
            weight *= up ? frac[a] : 1 - frac[a];
            index += (base[a] + up) * stride;
        }
        if (weight > 0) sum += weight * scalars[index];
    }
    return sum;
}

/** Spacing of the samples along a ray: half the smallest voxel side, so none is stepped over. */
export const raySampleStep = (study: VolumeStudy): number =>
    Math.min(...study.pet.geometry.spacing, ...(study.ct?.geometry.spacing ?? [])) / 2;

/** Calls `visit` for each sample inside the volume; `kept` is false where clipping hides it. */
function marchRay(
    study: VolumeStudy,
    ray: Ray,
    planes: RayPlane[],
    visit: (t: number, world: Vec3, kept: boolean) => void
): void {
    const range = intersectRayBox(ray.start, ray.end, worldBounds(study.pet.geometry));
    if (!range) return;
    const length = Math.hypot(...ray.end.map((v, a) => v - ray.start[a]));
    const dt = raySampleStep(study) / length;
    for (let t = range[0]; t <= range[1]; t += dt) {
        const w = pointAt(ray, t);
        const kept = planes.every(
            ({ origin: o, normal: n }) => (w[0] - o[0]) * n[0] + (w[1] - o[1]) * n[1] + (w[2] - o[2]) * n[2] >= 0
        );
        visit(t, w, kept);
    }
}

/** The highest value of a channel along the ray, leaving out what is clipped away. */
export function pickPeak(
    study: VolumeStudy,
    ray: Ray,
    planes: RayPlane[],
    channel: 'pet' | 'ct'
): Vec3 | null {
    const data = study[channel];
    if (!data) return null;
    let peak = channel === 'pet' ? 0 : -850;
    // The first and last samples in the peak voxel, to return its middle rather than its edge.
    let from = -1;
    let to = -1;
    let inPeak = false;
    marchRay(study, ray, planes, (t, w, kept) => {
        const value = kept ? sampleChannelAtWorld(data, w)?.value : undefined;
        if (value !== undefined && value > peak) {
            peak = value;
            from = to = t;
            inPeak = true;
        } else if (inPeak && value === peak) {
            to = t;
        } else {
            inPeak = false;
        }
    });
    return from < 0 ? null : pointAt(ray, (from + to) / 2);
}

/**
 * The point that adds most to the pixel in a front-to-back composite, i.e. what the user sees there.
 * Null where the ray meets nothing visible. Surfaces are not clipped, as in the 3D view.
 */
export function pickVisible(
    study: VolumeStudy,
    ray: Ray,
    planes: RayPlane[],
    layers: RayLayer[],
    surfaces: RaySurface[]
): Vec3 | null {
    let light = 1;
    let best = 0;
    let bestWorld: Vec3 | null = null;
    const last = new Map<RaySurface, number>();
    const add = (opacity: number, w: Vec3) => {
        const seen = light * Math.min(1, opacity);
        light -= seen;
        if (seen > best) {
            best = seen;
            bestWorld = w;
        }
    };
    marchRay(study, ray, planes, (_, w, kept) => {
        if (light < 0.01) return;
        const values = {
            pet: interpolate(study.pet, w),
            ct: study.ct && interpolate(study.ct, w),
        };
        for (const s of surfaces) {
            const value = values[s.channel];
            if (value === undefined) continue;
            const before = last.get(s);
            if (before !== undefined && before < s.value !== value < s.value) add(s.opacity, w);
            last.set(s, value);
        }
        if (!kept) return;
        let opacity = 0;
        for (const layer of layers) {
            const value = values[layer.channel];
            if (value !== undefined) opacity += layer.opacity(value);
        }
        if (opacity > 0) add(opacity, w);
    });
    return 1 - light < MIN_VISIBLE ? null : bestWorld;
}
