import type { AngleMeasurement } from '../Tools/angle_measure';
import type { ColorMapEditorState } from '../Tools/colormap_editor';
import type { RulerMeasurement, RulerViewId } from '../Tools/distance_ruler';
import type { GradientOpacityState } from '../Tools/gradient_opacity';
import type { IsoContour } from '../Tools/isosurface';
import type { LightingState, QualityState } from '../Tools/lighting_quality';
import type { StageLayout } from '../Tools/mpr_layout';
import type { SlabSettings } from '../Tools/thick_slab';
import type { ThresholdMode } from '../Tools/suv_threshold';
import type { VoiItem } from '../Tools/voi_stats';
import type { RenderMode } from '../render/VolumeRenderer';
import type { ScalarUnits, Vec3, VolumeStudy } from '../volume/VolumeStudy';

/**
 * Scene state file (.json): how a study is shown, not the study itself.
 *
 * Every section and field is optional when reading. What is missing or invalid is left as it is in
 * the app, so partial files and files from older versions still load. Positions are world mm (LPS).
 * No patient details are written.
 *
 * Adding a field doesn't need a new version. Raise SCENE_STATE_VERSION when an existing field changes
 * meaning, and convert older files at the top of parseSceneState.
 */
export const SCENE_STATE_VERSION = 1;
const KIND = 'volrad-scene-state';

/** One hump of an opacity curve; position and width are fractions of the channel's range. */
export interface Gaussian {
    position: number;
    height: number;
    width: number;
    xBias: number;
    yBias: number;
}

/** Enough to notice that a file was saved on a different scan. */
export interface StudyFingerprint {
    petUnits: ScalarUnits;
    petDimensions: Vec3;
    petSpacing: Vec3;
    petOrigin: Vec3;
}

export interface CameraState {
    position: Vec3;
    focalPoint: Vec3;
    viewUp: Vec3;
    parallelProjection: boolean;
    /** Half the visible height in mm; only used by the parallel projection. */
    parallelScale: number;
}

export interface ClipState {
    enabled: boolean;
    origin: Vec3;
    normal: Vec3;
    flipped: boolean;
    showHandle: boolean;
}

export interface CropState {
    enabled: boolean;
    /** Two opposite corners of the box. */
    corners: [Vec3, Vec3];
    showHandles: boolean;
}

export type SavedDistance = Omit<RulerMeasurement, 'viewLabel'>;
export type SavedAngle = Omit<AngleMeasurement, 'viewLabel'>;
export type SavedVoi = Omit<VoiItem, 'name'>;
export interface SavedProfile {
    a: Vec3;
    b: Vec3;
    viewId: RulerViewId;
}
export type SavedIsosurface = Pick<IsoContour, 'channel' | 'value' | 'color' | 'opacity' | 'representation' | 'visible'>;

export interface SceneSections {
    study: StudyFingerprint;
    camera: CameraState;
    view: { renderMode: RenderMode; shading: boolean; airThreshold: number; cineSpeed: number; cineDirection: 1 | -1 };
    lighting: LightingState;
    quality: QualityState;
    /** slicePoint: x of the sagittal, y of the coronal and z of the axial slice. */
    layout: { layout: StageLayout; slicePoint: Vec3 };
    slab: SlabSettings;
    /** showCt is left out when the study had no CT. */
    channels: { showPet: boolean; showCt?: boolean; petBlend: number };
    pet: {
        /** Follow the scan's own range; `range` is then ignored. */
        fullRange: boolean;
        range: [number, number];
        colorMap: ColorMapEditorState;
        opacity: Gaussian[];
        /** Full opacity everywhere (PET MIP cine); `opacity` is the curve to go back to. */
        flatOpacity: boolean;
    };
    /** Left out when the study had no CT. */
    ct: {
        colorMap: string;
        /** Edited colour stops, invert and log scale. */
        colorEditor?: ColorMapEditorState;
        window: number;
        level: number;
        /** null = the curve that comes with the window/level. */
        opacity: Gaussian[] | null;
        /** HU range that the `opacity` fractions refer to. */
        opacityRange: [number, number];
    };
    threshold: { enabled: boolean; mode: ThresholdMode; value: number };
    gradientOpacity: GradientOpacityState;
    clip: ClipState;
    crop: CropState;
    overlays: { legend: boolean; orientationCube: boolean; hoverProbe: boolean; crosshairs: boolean };
    measurements: {
        distances: SavedDistance[];
        angles: SavedAngle[];
        vois: SavedVoi[];
        profile: SavedProfile | null;
    };
}

/** What the app writes. */
export type SceneState = Omit<SceneSections, 'ct'> & { ct?: SceneSections['ct']; isosurfaces: SavedIsosurface[] };

/** What can be read back: any part may be missing. */
export type PartialSceneState = { [K in keyof SceneSections]?: Partial<SceneSections[K]> } & {
    isosurfaces?: SavedIsosurface[];
};

export function studyFingerprint(study: VolumeStudy): StudyFingerprint {
    const { geometry, units } = study.pet;
    return {
        petUnits: units,
        petDimensions: [...geometry.dimensions],
        petSpacing: [...geometry.spacing],
        petOrigin: [...geometry.origin],
    };
}

/** True when both scans sit on the same PET grid, so positions in mm mean the same place. */
export function sameGrid(a: Partial<StudyFingerprint>, b: StudyFingerprint): boolean {
    const close = (p: Vec3 | undefined, q: Vec3, tolerance: number) =>
        !p || p.every((v, i) => Math.abs(v - q[i]) <= tolerance);
    return close(a.petDimensions, b.petDimensions, 0) && close(a.petSpacing, b.petSpacing, 1e-3) && close(a.petOrigin, b.petOrigin, 0.1);
}

export function serializeSceneState(state: SceneState, savedAt = new Date()): string {
    return JSON.stringify({ kind: KIND, version: SCENE_STATE_VERSION, savedAt: savedAt.toISOString(), ...state }, null, 2);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Returns the cleaned value, or undefined if it is unusable. */
type Check<T> = (raw: unknown) => T | undefined;
type Shape<T> = { [K in keyof Required<T>]: Check<Required<T>[K]> };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const bool: Check<boolean> = (v) => (typeof v === 'boolean' ? v : undefined);
/** Out-of-range numbers are moved to the nearest limit. */
const num = (min = -Infinity, max = Infinity): Check<number> => (v) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined;
const oneOf = <T extends string | number>(...options: T[]): Check<T> => (v) => options.find((o) => o === v);
const text: Check<string> = (v) => (typeof v === 'string' ? v : undefined);
const hexColor: Check<string> = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined);
const nullable = <T>(check: Check<T>): Check<T | null> => (v) => (v === null ? null : check(v));
const withDefault = <T>(check: Check<T>, fallback: T): Check<T> => (v) => (v === undefined ? fallback : check(v));

const numbers = (count: number) => (v: unknown): number[] | undefined =>
    Array.isArray(v) && v.length === count && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [...v] : undefined;
const vec3 = numbers(3) as Check<Vec3>;
/** A direction: any length but zero. */
const direction: Check<Vec3> = (v) => {
    const d = vec3(v);
    const length = d ? Math.hypot(...d) : 0;
    return d && length > 1e-9 ? (d.map((c) => c / length) as Vec3) : undefined;
};
const range: Check<[number, number]> = (v) => {
    const r = numbers(2)(v) as [number, number] | undefined;
    return r && r[1] > r[0] ? r : undefined;
};
const corners: Check<[Vec3, Vec3]> = (v) => {
    if (!Array.isArray(v) || v.length !== 2) return undefined;
    const [a, b] = [vec3(v[0]), vec3(v[1])];
    return a && b ? [a, b] : undefined;
};

/** An object that is only usable with all of its fields. */
const whole = <T>(shape: Shape<T>): Check<T> => (v) => {
    if (!isObject(v)) return undefined;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(shape) as Array<keyof T & string>) {
        const value = shape[key](v[key]);
        if (value === undefined) return undefined;
        out[key] = value;
    }
    return out as T;
};

const viewId = withDefault(oneOf<RulerViewId>('3d', 'axial', 'coronal', 'sagittal'), '3d');
const itemId = withDefault(num(0), 0);

const gaussian = whole<Gaussian>({
    position: num(-1, 2),
    height: num(0, 1),
    width: num(0.001, 2),
    xBias: withDefault(num(-2, 2), 0),
    yBias: withDefault(num(0, 2), 0),
});
const colorStop = whole<ColorMapEditorState['stops'][number]>({ t: num(0, 1), r: num(0, 1), g: num(0, 1), b: num(0, 1) });

/** Reads an untrusted scene file. Throws if it isn't one; anything else wrong with it ends up in `warnings`. */
export function parseSceneState(json: string): { state: PartialSceneState; warnings: string[] } {
    let raw: unknown;
    try {
        raw = JSON.parse(json);
    } catch {
        throw new Error('This file is not valid JSON.');
    }
    if (!isObject(raw) || raw.kind !== KIND) throw new Error('This is not a VolRad state file.');

    const root = raw;
    const warnings: string[] = [];
    if (typeof root.version === 'number' && root.version > SCENE_STATE_VERSION) {
        warnings.push('This file is from a newer version of VolRad, so some settings may be missing.');
    }

    const skip = (path: string) => warnings.push(`Skipped "${path}": the value is not valid.`);

    /** Keep the good items of a list. */
    const list = <T>(check: Check<T>, path: string): Check<T[]> => (v) => {
        if (!Array.isArray(v)) return undefined;
        const good = v.map(check).filter((item): item is T => item !== undefined);
        const bad = v.length - good.length;
        if (bad > 0) warnings.push(`Skipped ${bad} invalid ${bad === 1 ? 'item' : 'items'} in "${path}".`);
        return good;
    };

    const section = <K extends keyof SceneSections>(name: K, shape: Shape<SceneSections[K]>): Partial<SceneSections[K]> | undefined => {
        const source = root[name];
        if (source === undefined) return undefined;
        if (!isObject(source)) {
            skip(name);
            return undefined;
        }
        const out: Record<string, unknown> = {};
        for (const key of Object.keys(shape)) {
            if (source[key] === undefined) continue;
            const value = shape[key as keyof typeof shape](source[key]);
            if (value === undefined) skip(`${name}.${key}`);
            else out[key] = value;
        }
        return out as Partial<SceneSections[K]>;
    };

    const colorEditor = (path: string): Check<ColorMapEditorState> => (v) => {
        const editor = whole<ColorMapEditorState>({
            presetName: withDefault(text, ''),
            stops: list(colorStop, `${path}.stops`),
            invert: withDefault(bool, false),
            logScale: withDefault(bool, false),
        })(v);
        if (!editor || editor.stops.length < 2) return undefined;
        editor.stops.sort((a, b) => a.t - b.t);
        return editor;
    };

    const state: PartialSceneState = {
        study: section('study', {
            petUnits: oneOf<ScalarUnits>('SUVbw', 'Bq/ml', 'HU', 'counts', 'unknown'),
            petDimensions: vec3,
            petSpacing: vec3,
            petOrigin: vec3,
        }),
        camera: section('camera', {
            position: vec3,
            focalPoint: vec3,
            viewUp: direction,
            parallelProjection: bool,
            parallelScale: num(0.001),
        }),
        view: section('view', {
            renderMode: oneOf<RenderMode>('Composite', 'MIP', 'MinIP', 'Average', 'Additive'),
            shading: bool,
            airThreshold: num(),
            cineSpeed: num(0),
            cineDirection: oneOf<1 | -1>(1, -1),
        }),
        lighting: section('lighting', { ambient: num(0, 1), diffuse: num(0, 1), specular: num(0, 1), specularPower: num(1, 100) }),
        quality: section('quality', { sampleDistanceFactor: num(0), jittering: bool, autoAdjust: bool }),
        layout: section('layout', { layout: oneOf<StageLayout>('3d', 'quad'), slicePoint: vec3 }),
        slab: section('slab', { thickness: num(0), mode: oneOf<SlabSettings['mode']>('MIP', 'MinIP', 'Mean') }),
        channels: section('channels', { showPet: bool, showCt: bool, petBlend: num(0, 1) }),
        pet: section('pet', { fullRange: bool, range, colorMap: colorEditor('pet.colorMap'), opacity: list(gaussian, 'pet.opacity'), flatOpacity: bool }),
        ct: section('ct', {
            colorMap: text,
            colorEditor: colorEditor('ct.colorEditor'),
            window: num(1),
            level: num(),
            opacity: nullable(list(gaussian, 'ct.opacity')),
            opacityRange: range,
        }),
        threshold: section('threshold', { enabled: bool, mode: oneOf<ThresholdMode>('absolute', 'relative'), value: num(0) }),
        gradientOpacity: section('gradientOpacity', {
            enabled: bool,
            target: oneOf<GradientOpacityState['target']>('both', 'ct', 'pet'),
            minGradPct: num(0, 100),
            maxGradPct: num(0, 100),
            minOpacity: num(0, 1),
        }),
        clip: section('clip', { enabled: bool, origin: vec3, normal: direction, flipped: bool, showHandle: bool }),
        crop: section('crop', { enabled: bool, corners, showHandles: bool }),
        overlays: section('overlays', { legend: bool, orientationCube: bool, hoverProbe: bool, crosshairs: bool }),
        measurements: section('measurements', {
            distances: list(whole<SavedDistance>({ id: itemId, a: vec3, b: vec3, viewId }), 'measurements.distances'),
            angles: list(whole<SavedAngle>({ id: itemId, a: vec3, v: vec3, c: vec3, viewId }), 'measurements.angles'),
            vois: list(
                whole<SavedVoi>({
                    id: itemId,
                    shape: withDefault(oneOf<VoiItem['shape']>('sphere', 'box'), 'sphere'),
                    center: vec3,
                    radiusMm: num(5, 80),
                }),
                'measurements.vois'
            ),
            profile: nullable(whole<SavedProfile>({ a: vec3, b: vec3, viewId })),
        }),
    };

    if (root.isosurfaces !== undefined) {
        const surfaces = list(
            whole<SavedIsosurface>({
                channel: oneOf<IsoContour['channel']>('PET', 'CT'),
                value: num(),
                color: withDefault(hexColor, '#00a6d6'),
                opacity: withDefault(num(0.05, 1), 1),
                representation: withDefault(oneOf<IsoContour['representation']>('surface', 'wireframe'), 'surface'),
                visible: withDefault(bool, true),
            }),
            'isosurfaces'
        )(root.isosurfaces);
        if (surfaces) state.isosurfaces = surfaces;
        else skip('isosurfaces');
    }

    return { state, warnings };
}

/** Moves curve humps from fractions of one range to fractions of another, so they stay on the same values. */
export function remapGaussians(gaussians: Gaussian[], from: [number, number], to: [number, number]): Gaussian[] {
    const scale = (from[1] - from[0]) / (to[1] - to[0] || 1);
    const offset = (from[0] - to[0]) / (to[1] - to[0] || 1);
    return gaussians.map((g) => ({
        ...g,
        position: offset + g.position * scale,
        width: g.width * scale,
        xBias: g.xBias * scale,
    }));
}

/** Gives every item its own whole-number id, keeping the saved ones where they are usable. */
export function uniqueIds<T extends { id: number }>(items: T[]): T[] {
    const used = new Set<number>();
    let next = Math.max(0, ...items.map((i) => (Number.isSafeInteger(i.id) ? i.id : 0))) + 1;
    return items.map((item) => {
        const id = Number.isSafeInteger(item.id) && item.id > 0 && !used.has(item.id) ? item.id : next++;
        used.add(id);
        return { ...item, id };
    });
}
