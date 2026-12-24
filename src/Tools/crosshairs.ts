import type { Vec3 } from '../volume/VolumeStudy';

export const CROSSHAIR_COLORS = [
    'rgba(255, 152, 0, 0.85)',   // X axis (sagittal plane) — orange
    'rgba(76, 175, 80, 0.85)',   // Y axis (coronal plane) — green
    'rgba(66, 165, 245, 0.85)',  // Z axis (axial plane) — blue
];

export function dominantAxis(v: Vec3): 0 | 1 | 2 {
    const ax = Math.abs(v[0]), ay = Math.abs(v[1]), az = Math.abs(v[2]);
    if (ax >= ay && ax >= az) return 0;
    if (ay >= az) return 1;
    return 2;
}
