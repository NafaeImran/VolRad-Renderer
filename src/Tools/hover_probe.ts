import {
    sampleChannelAtWorld,
    worldBounds,
    type Vec3,
    type VolumeStudy,
} from '../volume/VolumeStudy';

export interface ProbeHit {
    world: Vec3;
    ijk: Vec3;
    pet?: { value: number; units: string };
    ct?: { value: number; units: string };
    source: '2d' | '3d';
}

export interface HoverProbeControl {
    setEnabled(enabled: boolean): void;
    isEnabled(): boolean;
    update(study: VolumeStudy | undefined, world: Vec3 | null, source: '2d' | '3d'): void;
    clear(): void;
}

//sample both PET and CT channels at a world-space point (mm)
export function probeStudyAtWorld(
    study: VolumeStudy,
    world: Vec3,
    source: '2d' | '3d'
): ProbeHit | null {
    const petSample = sampleChannelAtWorld(study.pet, world);
    const ctSample = study.ct ? sampleChannelAtWorld(study.ct, world) : null;
    if (!petSample && !ctSample) return null;

    //prefer CT voxel indices when available in 2D, otherwise PET voxel indices
    const ijk = (petSample ?? ctSample)!.ijk;
    return {
        world,
        ijk,
        pet: petSample ? { value: petSample.value, units: study.pet.units } : undefined,
        ct: ctSample && study.ct ? { value: ctSample.value, units: study.ct.units } : undefined,
        source,
    };
}

//slab-method ray vs AABB intersection; returns [tMin, tMax] in [0, 1] or null
export function intersectRayBox(p0: Vec3, p1: Vec3, b: number[]): [number, number] | null {
    let tMin = 0;
    let tMax = 1;
    for (let a = 0; a < 3; a++) {
        const dir = p1[a] - p0[a];
        const lo = b[2 * a];
        const hi = b[2 * a + 1];
        if (Math.abs(dir) < 1e-8) {
            if (p0[a] < lo || p0[a] > hi) return null;
        } else {
            let t0 = (lo - p0[a]) / dir;
            let t1 = (hi - p0[a]) / dir;
            if (t0 > t1) [t0, t1] = [t1, t0];
            tMin = Math.max(tMin, t0);
            tMax = Math.min(tMax, t1);
            if (tMin > tMax) return null;
        }
    }
    return [tMin, tMax];
}

//march along a 3D camera ray through the volume and pick the peak PET (or CT tissue) voxel
export function pickVolumeRay(
    study: VolumeStudy,
    rayStart: Vec3,
    rayEnd: Vec3,
    petVisible: boolean,
    ctVisible: boolean
): Vec3 | null {
    const bounds = worldBounds(study.pet.geometry);
    const hit = intersectRayBox(rayStart, rayEnd, bounds);
    if (!hit) return null;

    const [t0, t1] = hit;
    const steps = 160;
    const dx = rayEnd[0] - rayStart[0];
    const dy = rayEnd[1] - rayStart[1];
    const dz = rayEnd[2] - rayStart[2];

    let bestPetVal = 0;
    let bestPetWorld: Vec3 | null = null;
    let bestCtVal = -850;
    let bestCtWorld: Vec3 | null = null;

    for (let s = 0; s <= steps; s++) {
        const t = t0 + ((t1 - t0) * s) / steps;
        const w: Vec3 = [rayStart[0] + dx * t, rayStart[1] + dy * t, rayStart[2] + dz * t];

        if (petVisible) {
            const ps = sampleChannelAtWorld(study.pet, w);
            if (ps && ps.value > bestPetVal) {
                bestPetVal = ps.value;
                bestPetWorld = w;
            }
        }
        if (ctVisible && study.ct) {
            const cs = sampleChannelAtWorld(study.ct, w);
            if (cs && cs.value > bestCtVal) {
                bestCtVal = cs.value;
                bestCtWorld = w;
            }
        }
    }

    if (petVisible && bestPetWorld) return bestPetWorld;
    if (ctVisible && bestCtWorld) return bestCtWorld;
    return null;
}

function formatVal(v: number, units: string): string {
    if (units === 'HU' || units === 'Bq/ml') return `${Math.round(v)} ${units}`;
    return `${v.toFixed(2)} ${units}`;
}

export function formatProbeReadout(hit: ProbeHit | null): string {
    if (!hit) return 'Hover over a slice or volume to inspect';
    const [wx, wy, wz] = hit.world;
    const [i, j, k] = hit.ijk;
    // Values first: the end of the line is what gets cut off on narrow windows.
    const parts: string[] = [];
    if (hit.pet) parts.push(`PET ${formatVal(hit.pet.value, hit.pet.units)}`);
    if (hit.ct) parts.push(`CT ${formatVal(hit.ct.value, hit.ct.units)}`);
    parts.push(
        `XYZ (${wx.toFixed(1)}, ${wy.toFixed(1)}, ${wz.toFixed(1)}) mm`,
        `IJK (${i}, ${j}, ${k})`
    );
    return parts.join(' · ');
}

//wire up the live probe HUD readout in the stage bar
export function createHoverProbeControl(readoutEl: HTMLElement): HoverProbeControl {
    let enabled = true;
    readoutEl.textContent = formatProbeReadout(null);

    return {
        setEnabled(next: boolean) {
            enabled = next;
            readoutEl.hidden = !next;
            if (!next) readoutEl.textContent = formatProbeReadout(null);
        },
        isEnabled: () => enabled,
        update(study, world, source) {
            if (!enabled || !study || !world) {
                readoutEl.textContent = formatProbeReadout(null);
                return;
            }
            const hit = probeStudyAtWorld(study, world, source);
            readoutEl.textContent = formatProbeReadout(hit);
        },
        clear() {
            readoutEl.textContent = formatProbeReadout(null);
        },
    };
}
