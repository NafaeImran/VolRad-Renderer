import {
    hasCT,
    worldBounds,
    type ScalarUnits,
    type Vec3,
    type VolumeGeometry,
    type VolumeStudy,
} from '../volume/VolumeStudy.ts';
import { COLOR_MAPS } from '../render/transferFunctions.ts';
import { CT_WL_PRESETS } from '../Tools/ct_window_level.ts';
import {
    CLINICAL_PRESETS,
    CLINICAL_PRESET_NAMES,
    findClinicalPreset,
    type ClinicalPreset,
} from './presets.ts';

import type { RenderMode } from '../render/VolumeRenderer.ts';
import type { MprOrientation } from '../render/MprView.ts';
import type { PartialSceneState, SavedIsosurface, SceneState } from '../state/serialization.ts';
import type { TurntableDirection, TurntableState } from '../Tools/cine_turntable.ts';
import type { SnapAxis } from '../Tools/clipping_plane.ts';
import type { GradientOpacityState, GradientTarget } from '../Tools/gradient_opacity.ts';
import type { IsoChannel, IsoContour, IsoRepresentation } from '../Tools/isosurface.ts';
import type { LightingState } from '../Tools/lighting_quality.ts';
import type { StageLayout } from '../Tools/mpr_layout.ts';
import type { CameraView } from '../Tools/orientation_cube.ts';
import type { ThresholdMode } from '../Tools/suv_threshold.ts';
import type { SlabMode } from '../Tools/thick_slab.ts';

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type CommandName =
    // Display & fusion
    | 'setRenderMode'
    | 'setSuvWindow'
    | 'setSuvThreshold'
    | 'applyCtPreset'
    | 'setCtWindow'
    | 'setFusion'
    | 'showModality'
    | 'setPetColormap'
    // Camera, layout & slices
    | 'setCameraView'
    | 'setLayout'
    | 'goToSlice'
    | 'setTurntable'
    | 'setQuality'
    // Geometry & 3D filters
    | 'cropToBox'
    | 'clipAlongAxis'
    | 'addIsosurface'
    | 'removeIsosurface'
    | 'setGradientOpacity'
    | 'setThickSlab'
    // Session & inspection
    | 'applySavedPreset'
    | 'undo'
    | 'describeScene';

export type CropRegionName =
    | 'full'
    | 'upper_half'
    | 'lower_half'
    | 'anterior_half'
    | 'posterior_half'
    | 'left_half'
    | 'right_half'
    | 'center'
    | 'upper_third'
    | 'middle_third'
    | 'lower_third';

export interface CommandCall {
    command: CommandName | 'startTurntable';
    args?: Record<string, unknown>;
}

export interface CommandResult<T = unknown> {
    ok: boolean;
    command: CommandName;
    summary: string;
    warnings: string[];
    error?: string;
    data?: T;
}

export interface BatchResult {
    ok: boolean;
    results: CommandResult[];
    warnings: string[];
    error?: string;
    undoLabel?: string;
}

export interface BatchOptions {
    /** Stop executing remaining commands on the first failure (default: true). */
    stopOnError?: boolean;
    /** Optional label stored on the single batch undo snapshot. */
    label?: string;
}

export interface UndoSnapshot {
    scene: SceneState;
    turntablePlaying: boolean;
    petMipCine: boolean;
    label: string;
    timestamp: number;
}

export interface CommandSchema {
    name: CommandName;
    description: string;
    mutates: boolean;
    parameters: {
        type: 'object';
        properties: Record<string, Record<string, unknown>>;
        required?: string[];
        additionalProperties?: boolean;
    };
}

export interface SceneDescription {
    study: {
        format: string;
        pet: {
            dimensions: Vec3;
            spacingMm: Vec3;
            units: ScalarUnits;
            range: [number, number];
            worldBoundsMm: number[];
        };
        ct: {
            dimensions: Vec3;
            spacingMm: Vec3;
            units: ScalarUnits;
            range: [number, number];
            worldBoundsMm: number[];
        } | null;
        combinedWorldBoundsMm: number[];
    };
    view: {
        renderMode: RenderMode;
        shading: boolean;
        parallelProjection: boolean;
        airThreshold: number;
        turntable: TurntableState;
        petMipCine: boolean;
        lighting: LightingState;
        quality: { sampleDistanceFactor: number; jittering: boolean; autoAdjust: boolean };
    };
    layout: {
        mode: StageLayout;
        slicePointMm: Vec3;
        slices: Record<MprOrientation, { count: number; stepMm: number; minMm: number; maxMm: number; currentIndex: number; currentMm: number }>;
        slab: { thicknessMm: number; mode: SlabMode };
    };
    channels: { showPet: boolean; showCt: boolean; petBlend: number };
    pet: {
        fullRange: boolean;
        displayRange: [number, number];
        units: ScalarUnits;
        colorMap: string;
        invert: boolean;
        logScale: boolean;
        flatOpacity: boolean;
        threshold: { enabled: boolean; mode: ThresholdMode; value: number };
    };
    ct: {
        preset: string;
        window: number;
        level: number;
        colorMap: string;
    } | null;
    filters: {
        gradientOpacity: GradientOpacityState;
        clip: SceneState['clip'];
        crop: SceneState['crop'];
    };
    isosurfaces: Array<{
        id: number;
        channel: IsoChannel;
        value: number;
        units: string;
        color: string;
        opacity: number;
        representation: IsoRepresentation;
        visible: boolean;
        triangles: number;
    }>;
    overlays: SceneState['overlays'];
    undoDepth: number;
    availablePresets: readonly string[];
}

/**
 * Narrow interface connecting the pure, testable Command API to the app UI/renderer.
 * Implemented in `src/main.ts` to keep panels, 2D MPR views, and Pipeline Inspector in sync,
 * and mocked in pure Node unit tests (`src/copilot/commandApiTest.ts`).
 */
export interface CommandHost {
    getStudy(): VolumeStudy | undefined;
    captureSceneState(study: VolumeStudy): SceneState;
    applySceneState(state: PartialSceneState, study: VolumeStudy): string[];
    applyIsosurfaces(surfaces: SavedIsosurface[], study: VolumeStudy, sameUnits: boolean): Promise<string[]>;
    isTurntablePlaying(): boolean;
    setTurntable(state: Partial<TurntableState>): void;
    isPetMipCineActive(): boolean;
    setPetMipCine(active: boolean): void;
    setRenderMode(mode: RenderMode, opts?: { shading?: boolean; airThreshold?: number }): void;
    setSuvWindow(opts: { fullRange?: boolean; range?: [number, number] }): void;
    setSuvThreshold(opts: { enabled: boolean; mode?: ThresholdMode; value?: number }): void;
    applyCtPreset(presetName: string): void;
    setCtWindow(window: number, level: number): void;
    setFusion(petBlend: number): void;
    showModality(opts: { pet?: boolean; ct?: boolean }): void;
    setPetColormap(name: string, opts?: { invert?: boolean; logScale?: boolean }): void;
    setCameraView(opts: { view?: CameraView | 'reset'; rollDeg?: number; parallelProjection?: boolean }): void;
    setLayout(layout: StageLayout, crosshairs?: boolean): void;
    getSlicePoint(): Vec3;
    goToSlicePoint(point: Vec3): void;
    setQuality(opts: {
        sampleDistanceFactor?: number;
        jittering?: boolean;
        autoAdjust?: boolean;
        shading?: boolean;
        lighting?: Partial<LightingState>;
    }): void;
    setCropBox(opts: { enabled?: boolean; corners?: [Vec3, Vec3]; showHandles?: boolean; reset?: boolean }): boolean;
    setClipPlane(opts: {
        enabled?: boolean;
        origin?: Vec3;
        normal?: Vec3;
        flipped?: boolean;
        showHandle?: boolean;
        reset?: boolean;
    }): void;
    listIsosurfaces(): readonly IsoContour[];
    addIsosurface(
        channel: IsoChannel,
        value: number,
        style?: { color?: string; opacity?: number; representation?: IsoRepresentation; visible?: boolean }
    ): Promise<IsoContour | null>;
    removeIsosurface(id: number): void;
    clearIsosurfaces(): void;
    setGradientOpacity(opts: Partial<GradientOpacityState>): void;
    setThickSlab(opts: { thickness: number; mode?: SlabMode }): void;
    syncUI(): void;
    batchRender(fn: () => void): void;
}

export interface CommandApi {
    execute(command: CommandName | 'startTurntable', args?: Record<string, unknown>): Promise<CommandResult>;
    executeBatch(calls: CommandCall[], options?: BatchOptions): Promise<BatchResult>;
    undo(): Promise<CommandResult>;
    describeScene(): Promise<CommandResult<SceneDescription>>;
    getUndoStack(): readonly Pick<UndoSnapshot, 'label' | 'timestamp'>[];
    clearHistory(): void;
    readonly schemas: readonly CommandSchema[];
}

// ---------------------------------------------------------------------------
// Constants & Limits
// ---------------------------------------------------------------------------

const VALID_RENDER_MODES: readonly RenderMode[] = ['Composite', 'MIP', 'MinIP', 'Average', 'Additive'];
const AIR_SKIPPING_MODES = new Set<RenderMode>(['MinIP', 'Average', 'Additive']);
const VALID_CAMERA_VIEWS: readonly CameraView[] = ['A', 'P', 'L', 'R', 'S', 'I'];
const VALID_SLAB_MODES: readonly SlabMode[] = ['MIP', 'MinIP', 'Mean'];
const VALID_ORIENTATIONS: readonly MprOrientation[] = ['axial', 'coronal', 'sagittal'];
const VALID_AXES: readonly SnapAxis[] = ['X', 'Y', 'Z'];
const VALID_GRADIENT_TARGETS: readonly GradientTarget[] = ['both', 'ct', 'pet'];
const VALID_ISO_CHANNELS: readonly IsoChannel[] = ['PET', 'CT'];
const VALID_ISO_REPS: readonly IsoRepresentation[] = ['surface', 'wireframe'];
const VALID_CROP_REGIONS: readonly CropRegionName[] = [
    'full',
    'upper_half',
    'lower_half',
    'anterior_half',
    'posterior_half',
    'left_half',
    'right_half',
    'center',
    'upper_third',
    'middle_third',
    'lower_third',
];

const PET_COLORMAP_NAMES: readonly string[] = COLOR_MAPS.map((c) => c.name);
const CT_PRESET_NAMES: readonly string[] = CT_WL_PRESETS.map((p) => p.name);

const SAMPLE_DISTANCE_RANGE: readonly [number, number] = [0.25, 2];
const TURNTABLE_SPEED_RANGE: readonly [number, number] = [5, 180];
const MAX_SLAB_MM = 50;
const CT_WINDOW_RANGE: readonly [number, number] = [1, 4000];
const CT_LEVEL_RANGE: readonly [number, number] = [-1024, 3071];
const MAX_UNDO_DEPTH = 50;

const ORIENTATION_AXIS: Record<MprOrientation, 0 | 1 | 2> = {
    axial: 2,
    coronal: 1,
    sagittal: 0,
};

const AXIS_NORMALS: Record<SnapAxis, Vec3> = {
    X: [1, 0, 0],
    Y: [0, 1, 0],
    Z: [0, 0, 1],
};

const AXIS_INDEX: Record<SnapAxis, 0 | 1 | 2> = { X: 0, Y: 1, Z: 2 };

const CAMERA_ALIASES: Record<string, CameraView | 'reset'> = {
    a: 'A',
    anterior: 'A',
    front: 'A',
    p: 'P',
    posterior: 'P',
    back: 'P',
    l: 'L',
    left: 'L',
    r: 'R',
    right: 'R',
    s: 'S',
    superior: 'S',
    top: 'S',
    head: 'S',
    i: 'I',
    inferior: 'I',
    bottom: 'I',
    feet: 'I',
    reset: 'reset',
    default: 'reset',
};

const CT_PRESET_ALIASES: Record<string, string> = {
    default: 'Default (Full)',
    full: 'Default (Full)',
    'default (full)': 'Default (Full)',
    lung: 'Lung',
    lungs: 'Lung',
    pulmonary: 'Lung',
    'soft tissue': 'Soft Tissue',
    soft_tissue: 'Soft Tissue',
    mediastinum: 'Soft Tissue',
    bone: 'Bone',
    skeleton: 'Bone',
    skeletal: 'Bone',
    brain: 'Brain',
    neuro: 'Brain',
    liver: 'Liver',
    abdomen: 'Liver',
    hepatic: 'Liver',
};

const COLORMAP_ALIASES: Record<string, string> = {
    hot: 'Hot Iron',
    'hot iron': 'Hot Iron',
    hot_iron: 'Hot Iron',
    gray: 'GrayScale',
    grey: 'GrayScale',
    grayscale: 'GrayScale',
    greyscale: 'GrayScale',
    inverted: 'Inverted Grayscale',
    'inverted grayscale': 'Inverted Grayscale',
    'inverted greyscale': 'Inverted Grayscale',
    inverse: 'Inverted Grayscale',
    rainbow: 'Rainbow',
    viridis: 'Viridis',
    plasma: 'Plasma',
    inferno: 'Inferno',
    nih: 'NIH / PET-20',
    'pet-20': 'NIH / PET-20',
    'nih / pet-20': 'NIH / PET-20',
    'cool-to-warm': 'Cool-to-Warm',
    'cool to warm': 'Cool-to-Warm',
    coolwarm: 'Cool-to-Warm',
};

const CROP_REGION_FRACTIONS: Record<CropRegionName, [Vec3, Vec3]> = {
    full: [
        [0, 0, 0],
        [1, 1, 1],
    ],
    upper_half: [
        [0, 0, 0.5],
        [1, 1, 1],
    ],
    lower_half: [
        [0, 0, 0],
        [1, 1, 0.5],
    ],
    anterior_half: [
        [0, 0, 0],
        [1, 0.5, 1],
    ],
    posterior_half: [
        [0, 0.5, 0],
        [1, 1, 1],
    ],
    left_half: [
        [0.5, 0, 0],
        [1, 1, 1],
    ],
    right_half: [
        [0, 0, 0],
        [0.5, 1, 1],
    ],
    center: [
        [0.25, 0.25, 0.25],
        [0.75, 0.75, 0.75],
    ],
    upper_third: [
        [0, 0, 2 / 3],
        [1, 1, 1],
    ],
    middle_third: [
        [0, 0, 1 / 3],
        [1, 1, 2 / 3],
    ],
    lower_third: [
        [0, 0, 0],
        [1, 1, 1 / 3],
    ],
};

// ---------------------------------------------------------------------------
// JSON Schema Function Declarations (for Phase 2 LLM tool calling)
// ---------------------------------------------------------------------------

export const COMMAND_SCHEMAS: readonly CommandSchema[] = [
    {
        name: 'setRenderMode',
        description: 'Set the 3D volume ray-casting blend mode, optional shading (Composite only), and optional air threshold (MinIP/Average/Additive).',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                mode: { type: 'string', enum: [...VALID_RENDER_MODES], description: '3D volume render mode.' },
                shading: { type: 'boolean', description: 'Enable surface shading (Composite mode only).' },
                airThreshold: { type: 'number', description: 'Minimum PET value treated as non-air in MinIP, Average, or Additive mode.' },
            },
            required: ['mode'],
            additionalProperties: false,
        },
    },
    {
        name: 'setSuvWindow',
        description: 'Set the PET display window [min, max] in clinical units (SUVbw when available) or reset to the full scan range.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                min: { type: 'number', description: 'Lower display bound in PET units.' },
                max: { type: 'number', description: 'Upper display bound in PET units (must be greater than min).' },
                fullRange: { type: 'boolean', description: 'If true, reset PET display window to the scan full scalar range.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'setSuvThreshold',
        description: 'Enable or disable PET hotspot thresholding in absolute SUVbw or relative % of SUVmax.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                enabled: { type: 'boolean', description: 'Whether PET thresholding is active.' },
                mode: { type: 'string', enum: ['absolute', 'relative'], description: 'Absolute PET units (SUVbw) or relative % of scan max.' },
                value: { type: 'number', description: 'Cutoff value (SUVbw for absolute, 0–100% for relative).' },
                allowNonSuv: { type: 'boolean', description: 'Allow absolute thresholding on non-SUV scans (e.g. Bq/ml or counts).' },
            },
            required: ['enabled'],
            additionalProperties: false,
        },
    },
    {
        name: 'applyCtPreset',
        description: 'Apply a named clinical CT window/level preset and its tailored 3D HU opacity curve.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                preset: { type: 'string', enum: [...CT_PRESET_NAMES], description: 'Radiology CT window/level preset name.' },
            },
            required: ['preset'],
            additionalProperties: false,
        },
    },
    {
        name: 'setCtWindow',
        description: 'Set custom CT Window width and Level center in Hounsfield Units (HU).',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                window: { type: 'number', minimum: 1, maximum: 4000, description: 'CT window width in HU.' },
                level: { type: 'number', minimum: -1024, maximum: 3071, description: 'CT window level (center) in HU.' },
            },
            required: ['window', 'level'],
            additionalProperties: false,
        },
    },
    {
        name: 'setFusion',
        description: 'Set the PET/CT fusion blend ratio (0 = CT only, 0.5 = 50/50, 1 = PET only).',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                petBlend: { type: 'number', minimum: 0, maximum: 1, description: 'PET weight from 0 to 1.' },
            },
            required: ['petBlend'],
            additionalProperties: false,
        },
    },
    {
        name: 'showModality',
        description: 'Show or hide the PET and/or CT volume channels across both 3D and 2D MPR views.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                pet: { type: 'boolean', description: 'Show or hide PET channel.' },
                ct: { type: 'boolean', description: 'Show or hide CT channel (requires CT).' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'setPetColormap',
        description: 'Select the PET color map preset and optional invert / log scale flags.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                colormap: { type: 'string', enum: [...PET_COLORMAP_NAMES], description: 'PET color map name.' },
                invert: { type: 'boolean', description: 'Invert the color map.' },
                logScale: { type: 'boolean', description: 'Use logarithmic color scaling.' },
            },
            required: ['colormap'],
            additionalProperties: false,
        },
    },
    {
        name: 'setCameraView',
        description: 'Snap the 3D camera to an anatomical side (A/P/L/R/S/I) or reset it, optionally rolling or toggling orthographic projection.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                view: { type: 'string', enum: [...VALID_CAMERA_VIEWS, 'reset'], description: 'Anatomical view side in LPS space or reset.' },
                rollDeg: { type: 'number', minimum: -180, maximum: 180, description: 'Optional camera roll in degrees.' },
                parallelProjection: { type: 'boolean', description: 'Enable (true) or disable (false) orthographic projection.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'setLayout',
        description: 'Switch between 3D-only view ("3d") and 2x2 linked MPR + 3D view ("quad"), optionally toggling crosshairs.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                layout: { type: 'string', enum: ['3d', 'quad'], description: 'Viewport layout.' },
                crosshairs: { type: 'boolean', description: 'Enable or disable linked MPR/3D crosshairs (visible in quad layout).' },
            },
            required: ['layout'],
            additionalProperties: false,
        },
    },
    {
        name: 'goToSlice',
        description: 'Move a single 2D MPR slice plane (axial, coronal, or sagittal) to a world position in mm, 0-based sliceIndex, or normalized fraction [0, 1].',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                orientation: { type: 'string', enum: [...VALID_ORIENTATIONS], description: 'MPR slice plane orientation.' },
                mm: { type: 'number', description: 'Target coordinate along that axis in LPS mm.' },
                sliceIndex: { type: 'integer', minimum: 0, description: '0-based slice index along that orientation.' },
                fraction: { type: 'number', minimum: 0, maximum: 1, description: 'Normalized position from 0 (min) to 1 (max) along that axis.' },
            },
            required: ['orientation'],
            additionalProperties: false,
        },
    },
    {
        name: 'setTurntable',
        description: 'Start or stop 3D cine turntable rotation about the head–foot (+Z) axis, adjust speed/direction, or toggle the PET MIP cine preset.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                playing: { type: 'boolean', description: 'Start (true) or stop (false) turntable rotation.' },
                speed: { type: 'number', minimum: 5, maximum: 180, description: 'Rotation speed in degrees per second.' },
                direction: { type: 'integer', enum: [1, -1], description: '1 = clockwise seen from head, -1 = anticlockwise.' },
                petMipCine: { type: 'boolean', description: 'Enter (true) or exit (false) the PET MIP cine preset.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'setQuality',
        description: 'Adjust 3D ray-casting quality (sample distance factor, jittering, auto-adjust) and optionally shading / lighting coefficients.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                sampleDistanceFactor: { type: 'number', minimum: 0.25, maximum: 2, description: 'Ray step multiplier relative to smallest voxel spacing (lower = finer).' },
                jittering: { type: 'boolean', description: 'Enable per-pixel ray start jittering.' },
                autoAdjust: { type: 'boolean', description: 'Reduce resolution during interactive camera moves.' },
                shading: { type: 'boolean', description: 'Enable or disable 3D shading (Composite mode only).' },
                lighting: {
                    type: 'object',
                    properties: {
                        ambient: { type: 'number', minimum: 0, maximum: 1 },
                        diffuse: { type: 'number', minimum: 0, maximum: 1 },
                        specular: { type: 'number', minimum: 0, maximum: 1 },
                        specularPower: { type: 'number', minimum: 1, maximum: 100 },
                    },
                    additionalProperties: false,
                },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'cropToBox',
        description: 'Enable/disable 3D cropping box using explicit LPS world-mm corners or a geometric volume-bounds region heuristic.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                enabled: { type: 'boolean', description: 'Enable or disable the 3D cropping box.' },
                corners: {
                    type: 'array',
                    minItems: 2,
                    maxItems: 2,
                    items: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'number' } },
                    description: 'Two opposite corners [[x1, y1, z1], [x2, y2, z2]] in LPS mm.',
                },
                region: {
                    type: 'string',
                    enum: [...VALID_CROP_REGIONS],
                    description: 'Geometric fraction of the loaded volume bounds (not anatomical segmentation).',
                },
                showHandles: { type: 'boolean', description: 'Show or hide interactive 3D crop handles.' },
                reset: { type: 'boolean', description: 'Reset cropping box to the full study bounds.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'clipAlongAxis',
        description: 'Enable/disable the 3D clipping plane along the X (sagittal), Y (coronal), or Z (axial) LPS axis at a given mm position or fraction.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                enabled: { type: 'boolean', description: 'Enable or disable the 3D clipping plane.' },
                axis: { type: 'string', enum: [...VALID_AXES], description: 'LPS axis normal: X (L/R), Y (A/P), or Z (S/I).' },
                positionMm: { type: 'number', description: 'Plane position along the chosen axis in LPS mm.' },
                fraction: { type: 'number', minimum: 0, maximum: 1, description: 'Normalized plane position from 0 to 1 along the axis.' },
                flipped: { type: 'boolean', description: 'Flip which side of the plane is clipped away.' },
                showHandle: { type: 'boolean', description: 'Show or hide the interactive clipping plane handle.' },
                reset: { type: 'boolean', description: 'Reset the clipping plane to the volume center.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'addIsosurface',
        description: 'Extract and add a 3D marching-cubes isosurface shell on the PET or CT channel at a scalar iso-value.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                channel: { type: 'string', enum: [...VALID_ISO_CHANNELS], description: 'Volume channel to contour.' },
                value: { type: 'number', description: 'Iso-value in clinical units (SUVbw for PET, HU for CT).' },
                color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Optional #rrggbb surface color.' },
                opacity: { type: 'number', minimum: 0.05, maximum: 1, description: 'Optional surface opacity (0.05–1).' },
                representation: { type: 'string', enum: [...VALID_ISO_REPS], description: 'Solid surface or wireframe.' },
                visible: { type: 'boolean', description: 'Initial visibility (default: true).' },
                allowNonSuv: { type: 'boolean', description: 'Suppress error when contouring non-SUV PET volumes.' },
            },
            required: ['channel', 'value'],
            additionalProperties: false,
        },
    },
    {
        name: 'removeIsosurface',
        description: 'Remove one or all 3D isosurfaces by id (from describeScene), by channel + value, or all: true.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                id: { type: 'integer', minimum: 1, description: 'Surface ID returned by addIsosurface or describeScene.' },
                all: { type: 'boolean', description: 'If true, remove all isosurfaces.' },
                channel: { type: 'string', enum: [...VALID_ISO_CHANNELS], description: 'Optional channel filter.' },
                value: { type: 'number', description: 'Optional iso-value to match when id is omitted.' },
            },
            additionalProperties: false,
        },
    },
    {
        name: 'setGradientOpacity',
        description: 'Enable/disable gradient-magnitude opacity modulation to suppress homogeneous interiors and emphasize boundaries.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                enabled: { type: 'boolean', description: 'Enable or disable gradient opacity modulation.' },
                target: { type: 'string', enum: [...VALID_GRADIENT_TARGETS], description: 'Which channel(s) to modulate.' },
                minGradPct: { type: 'number', minimum: 0, maximum: 100, description: 'Lower gradient threshold (% of scalar span).' },
                maxGradPct: { type: 'number', minimum: 0, maximum: 100, description: 'Upper gradient threshold (% of scalar span).' },
                minOpacity: { type: 'number', minimum: 0, maximum: 1, description: 'Opacity multiplier for low-gradient interiors (0–1).' },
            },
            required: ['enabled'],
            additionalProperties: false,
        },
    },
    {
        name: 'setThickSlab',
        description: 'Configure 2D MPR thick-slab projection thickness (0–50 mm; 0 = thin slice) and projection mode (MIP, MinIP, Mean).',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                thicknessMm: { type: 'number', minimum: 0, maximum: 50, description: 'Slab thickness in mm (0 = thin slice).' },
                mode: { type: 'string', enum: [...VALID_SLAB_MODES], description: 'Slab projection mode.' },
            },
            required: ['thicknessMm'],
            additionalProperties: false,
        },
    },
    {
        name: 'applySavedPreset',
        description: 'Apply one of the curated clinical presets (e.g. Lesion Survey MIP, Lung + PET Hotspots, Bone Context, Soft Tissue Fusion, Brain Metabolism, Liver Survey, 2x2 Diagnostic Review).',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                preset: { type: 'string', enum: [...CLINICAL_PRESET_NAMES], description: 'Curated clinical preset name or alias.' },
            },
            required: ['preset'],
            additionalProperties: false,
        },
    },
    {
        name: 'undo',
        description: 'Restore the scene to the snapshot captured before the previous mutating command or command batch.',
        mutates: false,
        parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
        },
    },
    {
        name: 'describeScene',
        description: 'Inspect the loaded study geometry, units, scalar ranges, active filters, isosurface IDs, layout, and undo depth.',
        mutates: false,
        parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
        },
    },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(n: number, digits = 2): string {
    return Number(n.toFixed(digits)).toString();
}

function isFiniteNumber(v: unknown): v is number {
    return typeof v === 'number' && Number.isFinite(v);
}

function isVec3(v: unknown): v is Vec3 {
    return Array.isArray(v) && v.length === 3 && v.every(isFiniteNumber);
}

function clampWithWarning(
    value: number,
    min: number,
    max: number,
    label: string,
    unit: string,
    warnings: string[]
): number {
    if (value < min) {
        warnings.push(`${label} (${fmt(value)}${unit}) was below minimum; clamped to ${fmt(min)}${unit}.`);
        return min;
    }
    if (value > max) {
        warnings.push(`${label} (${fmt(value)}${unit}) exceeded maximum; clamped to ${fmt(max)}${unit}.`);
        return max;
    }
    return value;
}

function stepAlongAxis(g: VolumeGeometry, axis: number): number {
    let best = 0;
    let step = g.spacing[0];
    for (let k = 0; k < 3; k++) {
        const c = Math.abs(g.direction[k * 3 + axis]);
        if (c > best) {
            best = c;
            step = g.spacing[k];
        }
    }
    return step;
}

function combinedBounds(study: VolumeStudy): number[] {
    const b = worldBounds(study.pet.geometry);
    if (study.ct) {
        const cb = worldBounds(study.ct.geometry);
        for (let a = 0; a < 3; a++) {
            b[2 * a] = Math.min(b[2 * a], cb[2 * a]);
            b[2 * a + 1] = Math.max(b[2 * a + 1], cb[2 * a + 1]);
        }
    }
    return b;
}

function sliceAxisInfo(study: VolumeStudy, orientation: MprOrientation) {
    const axis = ORIENTATION_AXIS[orientation];
    const b = combinedBounds(study);
    let step = stepAlongAxis(study.pet.geometry, axis);
    if (study.ct) step = Math.min(step, stepAlongAxis(study.ct.geometry, axis));
    const minMm = b[2 * axis];
    const maxMm = b[2 * axis + 1];
    const count = Math.max(1, Math.round((maxMm - minMm) / step) + 1);
    return { axis, step, minMm, maxMm, count };
}

function sameIsosurfaces(a: readonly SavedIsosurface[], b: readonly SavedIsosurface[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const x = a[i];
        const y = b[i];
        if (
            x.channel !== y.channel ||
            Math.abs(x.value - y.value) > 1e-6 ||
            x.color.toLowerCase() !== y.color.toLowerCase() ||
            Math.abs(x.opacity - y.opacity) > 1e-4 ||
            x.representation !== y.representation ||
            x.visible !== y.visible
        ) {
            return false;
        }
    }
    return true;
}

function cloneSceneState(state: SceneState): SceneState {
    return JSON.parse(JSON.stringify(state)) as SceneState;
}

function resolveRenderMode(raw: unknown): RenderMode | undefined {
    if (typeof raw !== 'string') return undefined;
    const key = raw.trim().toLowerCase();
    return VALID_RENDER_MODES.find((m) => m.toLowerCase() === key);
}

function resolveCtPreset(raw: unknown): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    return CT_PRESET_ALIASES[key] ?? CT_PRESET_NAMES.find((p) => p.toLowerCase() === key);
}

function resolvePetColormap(raw: unknown): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    return COLORMAP_ALIASES[key] ?? PET_COLORMAP_NAMES.find((c) => c.toLowerCase() === key);
}

function resolveCameraView(raw: unknown): CameraView | 'reset' | undefined {
    if (typeof raw !== 'string') return undefined;
    return CAMERA_ALIASES[raw.trim().toLowerCase()];
}

function resolveLayout(raw: unknown): StageLayout | undefined {
    if (typeof raw !== 'string') return undefined;
    const key = raw.trim().toLowerCase();
    if (key === '3d' || key === 'single') return '3d';
    if (key === 'quad' || key === '2x2' || key === 'mpr') return 'quad';
    return undefined;
}

function resolveSlabMode(raw: unknown): SlabMode | undefined {
    if (typeof raw !== 'string') return undefined;
    const key = raw.trim().toLowerCase();
    return VALID_SLAB_MODES.find((m) => m.toLowerCase() === key);
}

function resolveOrientation(raw: unknown): MprOrientation | undefined {
    if (typeof raw !== 'string') return undefined;
    const key = raw.trim().toLowerCase();
    if (key === 'axial' || key === 'z' || key === 'transverse') return 'axial';
    if (key === 'coronal' || key === 'y') return 'coronal';
    if (key === 'sagittal' || key === 'x') return 'sagittal';
    return undefined;
}

function resolveAxis(raw: unknown): SnapAxis | undefined {
    if (typeof raw !== 'string') return undefined;
    const key = raw.trim().toUpperCase();
    if (key === 'X' || key === 'SAGITTAL') return 'X';
    if (key === 'Y' || key === 'CORONAL') return 'Y';
    if (key === 'Z' || key === 'AXIAL') return 'Z';
    return undefined;
}

function resolveCropRegion(raw: unknown): CropRegionName | undefined {
    if (typeof raw !== 'string') return undefined;
    const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
    return VALID_CROP_REGIONS.find((r) => r === key);
}

function normalizeCommandName(raw: CommandName | 'startTurntable'): CommandName {
    if (raw === 'startTurntable') return 'setTurntable';
    return raw;
}

function fail(command: CommandName, error: string, warnings: string[] = []): CommandResult {
    return { ok: false, command, summary: error, warnings, error };
}

function succeed<T>(command: CommandName, summary: string, warnings: string[] = [], data?: T): CommandResult<T> {
    return { ok: true, command, summary, warnings, ...(data !== undefined && { data }) };
}

function adaptPresetForStudy(
    preset: ClinicalPreset,
    study: VolumeStudy,
    warnings: string[]
): { state: PartialSceneState; applyCtPresetName?: string } {
    const state = JSON.parse(JSON.stringify(preset.state)) as PartialSceneState;
    const ctPresent = hasCT(study);
    let applyCtPresetName = preset.ctPreset;

    if (!ctPresent) {
        if (preset.requiresCt) {
            warnings.push(`Preset "${preset.name}" is designed for PET/CT, but this study has no CT; applied PET settings only.`);
        }
        delete state.ct;
        applyCtPresetName = undefined;
        if (state.channels) {
            delete state.channels.showCt;
            if (state.channels.showPet === false) state.channels.showPet = true;
        }
    }

    const [petLo, petHi] = study.pet.range;
    if (preset.usesSuvScale && study.pet.units !== 'SUVbw') {
        warnings.push(
            `Preset "${preset.name}" specifies SUVbw levels, but this scan is in ${study.pet.units}; used full PET range and skipped absolute SUV cutoffs.`
        );
        if (state.pet) {
            state.pet.fullRange = true;
            delete state.pet.range;
        }
        if (state.threshold?.enabled && state.threshold.mode === 'absolute') {
            state.threshold = { enabled: true, mode: 'relative', value: 35 };
            warnings.push('Substituted relative 35% of max PET threshold in place of absolute SUV cutoff.');
        }
    } else if (state.pet?.range) {
        const [reqLo, reqHi] = state.pet.range;
        const clampedLo = clampWithWarning(reqLo, petLo, Math.max(petLo, petHi - 0.01), 'Preset PET min', ` ${study.pet.units}`, warnings);
        const clampedHi = clampWithWarning(reqHi, Math.min(petHi, clampedLo + 0.01), petHi, 'Preset PET max', ` ${study.pet.units}`, warnings);
        state.pet.range = [clampedLo, clampedHi];
    }

    if (state.threshold?.enabled && state.threshold.mode === 'absolute' && state.threshold.value !== undefined) {
        const clamped = clampWithWarning(
            state.threshold.value,
            Math.max(0, petLo),
            petHi,
            'Preset SUV threshold',
            ` ${study.pet.units}`,
            warnings
        );
        state.threshold.value = clamped;
    }

    return { state, applyCtPresetName };
}

// ---------------------------------------------------------------------------
// Main Factory
// ---------------------------------------------------------------------------

export function createCommandApi(host: CommandHost): CommandApi {
    const undoStack: UndoSnapshot[] = [];

    function pushSnapshot(snapshot: UndoSnapshot): void {
        undoStack.push(snapshot);
        if (undoStack.length > MAX_UNDO_DEPTH) undoStack.shift();
    }

    function captureSnapshot(study: VolumeStudy, label: string): UndoSnapshot {
        return {
            scene: cloneSceneState(host.captureSceneState(study)),
            turntablePlaying: host.isTurntablePlaying(),
            petMipCine: host.isPetMipCineActive(),
            label,
            timestamp: Date.now(),
        };
    }

    function buildSceneDescription(study: VolumeStudy): SceneDescription {
        const state = host.captureSceneState(study);
        const ctPresent = hasCT(study);
        const petBounds = worldBounds(study.pet.geometry);
        const ctBounds = ctPresent ? worldBounds(study.ct.geometry) : null;
        const combined = combinedBounds(study);
        const slicePoint = host.getSlicePoint();

        const slices = {} as SceneDescription['layout']['slices'];
        for (const orient of VALID_ORIENTATIONS) {
            const info = sliceAxisInfo(study, orient);
            const currentMm = slicePoint[info.axis];
            const currentIndex = Math.min(
                info.count - 1,
                Math.max(0, Math.round((currentMm - info.minMm) / info.step))
            );
            slices[orient] = {
                count: info.count,
                stepMm: Number(info.step.toFixed(3)),
                minMm: Number(info.minMm.toFixed(2)),
                maxMm: Number(info.maxMm.toFixed(2)),
                currentIndex,
                currentMm: Number(currentMm.toFixed(2)),
            };
        }

        const ctPresetMatch =
            ctPresent && state.ct
                ? CT_WL_PRESETS.find((p) => p.window === state.ct!.window && p.level === state.ct!.level)?.name ?? 'Custom'
                : null;

        return {
            study: {
                format: study.source.format,
                pet: {
                    dimensions: [...study.pet.geometry.dimensions],
                    spacingMm: [...study.pet.geometry.spacing],
                    units: study.pet.units,
                    range: [...study.pet.range],
                    worldBoundsMm: petBounds,
                },
                ct: ctPresent
                    ? {
                          dimensions: [...study.ct.geometry.dimensions],
                          spacingMm: [...study.ct.geometry.spacing],
                          units: study.ct.units,
                          range: [...study.ct.range],
                          worldBoundsMm: ctBounds!,
                      }
                    : null,
                combinedWorldBoundsMm: combined,
            },
            view: {
                renderMode: state.view.renderMode,
                shading: state.view.shading,
                parallelProjection: state.camera.parallelProjection,
                airThreshold: state.view.airThreshold,
                turntable: {
                    playing: host.isTurntablePlaying(),
                    speed: state.view.cineSpeed,
                    direction: state.view.cineDirection,
                },
                petMipCine: host.isPetMipCineActive(),
                lighting: { ...state.lighting },
                quality: { ...state.quality },
            },
            layout: {
                mode: state.layout.layout,
                slicePointMm: [...slicePoint],
                slices,
                slab: { thicknessMm: state.slab.thickness, mode: state.slab.mode },
            },
            channels: {
                showPet: state.channels.showPet,
                showCt: ctPresent ? (state.channels.showCt ?? true) : false,
                petBlend: state.channels.petBlend,
            },
            pet: {
                fullRange: state.pet.fullRange,
                displayRange: [...state.pet.range],
                units: study.pet.units,
                colorMap: state.pet.colorMap.presetName,
                invert: state.pet.colorMap.invert,
                logScale: state.pet.colorMap.logScale,
                flatOpacity: state.pet.flatOpacity,
                threshold: { ...state.threshold },
            },
            ct:
                ctPresent && state.ct
                    ? {
                          preset: ctPresetMatch!,
                          window: state.ct.window,
                          level: state.ct.level,
                          colorMap: state.ct.colorMap,
                      }
                    : null,
            filters: {
                gradientOpacity: { ...state.gradientOpacity },
                clip: { ...state.clip, origin: [...state.clip.origin], normal: [...state.clip.normal] },
                crop: {
                    ...state.crop,
                    corners: [[...state.crop.corners[0]], [...state.crop.corners[1]]],
                },
            },
            isosurfaces: host.listIsosurfaces().map((s) => ({
                id: s.id,
                channel: s.channel,
                value: s.value,
                units: s.units,
                color: s.color,
                opacity: s.opacity,
                representation: s.representation,
                visible: s.visible,
                triangles: s.triangles,
            })),
            overlays: { ...state.overlays },
            undoDepth: undoStack.length,
            availablePresets: CLINICAL_PRESET_NAMES,
        };
    }

    async function runUndo(): Promise<CommandResult> {
        const study = host.getStudy();
        if (!study) return fail('undo', 'No study is loaded.');
        const snapshot = undoStack.pop();
        if (!snapshot) return fail('undo', 'Nothing to undo.');

        const warnings: string[] = [];
        const current = host.captureSceneState(study);
        const surfacesChanged = !sameIsosurfaces(current.isosurfaces, snapshot.scene.isosurfaces);

        host.batchRender(() => {
            warnings.push(...host.applySceneState(snapshot.scene, study));
        });

        if (surfacesChanged) {
            const sameUnits = !snapshot.scene.study?.petUnits || snapshot.scene.study.petUnits === study.pet.units;
            warnings.push(...(await host.applyIsosurfaces(snapshot.scene.isosurfaces, study, sameUnits)));
        }

        // Restore turntable playback & PET MIP cine state omitted by applySceneState.
        if (snapshot.petMipCine) {
            host.setPetMipCine(true);
        } else if (snapshot.turntablePlaying) {
            host.setTurntable({ playing: true });
        }

        host.syncUI();
        return succeed('undo', `Undid "${snapshot.label}".`, warnings, {
            restoredLabel: snapshot.label,
            restoredIsosurfaces: surfacesChanged,
            undoDepth: undoStack.length,
        });
    }

    async function runValidatedCommand(
        command: CommandName,
        args: Record<string, unknown>,
        study: VolumeStudy
    ): Promise<CommandResult> {
        const warnings: string[] = [];
        const ctPresent = hasCT(study);
        const [petLo, petHi] = study.pet.range;

        switch (command) {
            case 'describeScene': {
                const desc = buildSceneDescription(study);
                const summary =
                    `${desc.view.renderMode} (${desc.layout.mode}) · PET ${fmt(desc.pet.displayRange[0], 1)}–${fmt(desc.pet.displayRange[1], 1)} ${desc.pet.units}` +
                    (desc.ct ? ` · CT ${desc.ct.preset} (W ${fmt(desc.ct.window, 0)}/L ${fmt(desc.ct.level, 0)})` : ' · PET only') +
                    ` · ${desc.isosurfaces.length} isosurface(s)`;
                return succeed('describeScene', summary, warnings, desc);
            }

            case 'undo':
                return runUndo();

            case 'setRenderMode': {
                const mode = resolveRenderMode(args.mode);
                if (!mode) {
                    return fail('setRenderMode', `Invalid render mode "${String(args.mode)}". Valid modes: ${VALID_RENDER_MODES.join(', ')}.`);
                }
                const opts: { shading?: boolean; airThreshold?: number } = {};
                if (args.shading !== undefined) {
                    if (typeof args.shading !== 'boolean') return fail('setRenderMode', 'Parameter "shading" must be a boolean.');
                    if (mode !== 'Composite') {
                        warnings.push(`Shading has no effect in ${mode} mode (applies to Composite only).`);
                    }
                    opts.shading = args.shading;
                }
                if (args.airThreshold !== undefined) {
                    if (!isFiniteNumber(args.airThreshold)) return fail('setRenderMode', 'Parameter "airThreshold" must be a finite number.');
                    if (!AIR_SKIPPING_MODES.has(mode)) {
                        warnings.push(`airThreshold is ignored in ${mode} mode (used only in MinIP, Average, and Additive).`);
                    }
                    opts.airThreshold = clampWithWarning(args.airThreshold, petLo, petHi, 'airThreshold', ` ${study.pet.units}`, warnings);
                }
                host.setRenderMode(mode, opts);
                host.syncUI();
                return succeed('setRenderMode', `Set render mode to ${mode}.`, warnings, { mode, ...opts });
            }

            case 'setSuvWindow': {
                if (args.fullRange === true) {
                    host.setSuvWindow({ fullRange: true });
                    host.syncUI();
                    return succeed('setSuvWindow', `Reset PET display window to full range (${fmt(petLo)}–${fmt(petHi)} ${study.pet.units}).`, warnings, {
                        fullRange: true,
                        range: [petLo, petHi],
                    });
                }
                const current = host.captureSceneState(study).pet.range;
                const rawMin = args.min !== undefined ? args.min : current[0];
                const rawMax = args.max !== undefined ? args.max : current[1];
                if (!isFiniteNumber(rawMin) || !isFiniteNumber(rawMax)) {
                    return fail('setSuvWindow', 'Parameters "min" and "max" must be finite numbers (or set fullRange: true).');
                }
                if (rawMin >= rawMax) {
                    return fail('setSuvWindow', `PET window min (${fmt(rawMin)}) must be strictly less than max (${fmt(rawMax)}).`);
                }
                if (study.pet.units !== 'SUVbw') {
                    warnings.push(`This PET scan is in ${study.pet.units} (not SUVbw); window values were applied in ${study.pet.units}.`);
                }
                const minStep = Math.min(0.01, Math.max(1e-4, (petHi - petLo) * 0.001));
                const min = clampWithWarning(rawMin, petLo, Math.max(petLo, petHi - minStep), 'PET min', ` ${study.pet.units}`, warnings);
                const max = clampWithWarning(rawMax, Math.min(petHi, min + minStep), petHi, 'PET max', ` ${study.pet.units}`, warnings);
                host.setSuvWindow({ range: [min, max] });
                host.syncUI();
                return succeed('setSuvWindow', `Set PET display window to ${fmt(min)}–${fmt(max)} ${study.pet.units}.`, warnings, {
                    range: [min, max],
                    units: study.pet.units,
                });
            }

            case 'setSuvThreshold': {
                if (typeof args.enabled !== 'boolean') {
                    return fail('setSuvThreshold', 'Parameter "enabled" must be a boolean.');
                }
                if (!args.enabled) {
                    host.setSuvThreshold({ enabled: false });
                    host.syncUI();
                    return succeed('setSuvThreshold', 'Disabled PET SUV threshold.', warnings, { enabled: false });
                }
                const current = host.captureSceneState(study).threshold;
                const mode: ThresholdMode =
                    args.mode === 'relative' || args.mode === 'absolute'
                        ? args.mode
                        : args.mode !== undefined
                          ? (undefined as unknown as ThresholdMode)
                          : current.mode;
                if (!mode) {
                    return fail('setSuvThreshold', `Invalid threshold mode "${String(args.mode)}". Valid modes: absolute, relative.`);
                }
                if (mode === 'absolute' && study.pet.units !== 'SUVbw' && args.allowNonSuv !== true) {
                    return fail(
                        'setSuvThreshold',
                        `Cannot apply absolute SUV threshold: this PET scan is in ${study.pet.units}, not SUVbw. Use mode: "relative" (% of max) or pass allowNonSuv: true.`
                    );
                }
                const rawValue = args.value !== undefined ? args.value : current.value;
                if (!isFiniteNumber(rawValue)) {
                    return fail('setSuvThreshold', 'Parameter "value" must be a finite number.');
                }
                let value: number;
                if (mode === 'relative') {
                    value = clampWithWarning(rawValue, 0, 100, 'Relative PET threshold', '%', warnings);
                } else {
                    if (study.pet.units !== 'SUVbw') {
                        warnings.push(`Applied absolute threshold in ${study.pet.units} (scan is not in SUVbw).`);
                    }
                    value = clampWithWarning(rawValue, Math.max(0, petLo), petHi, 'PET threshold', ` ${study.pet.units}`, warnings);
                }
                host.setSuvThreshold({ enabled: true, mode, value });
                host.syncUI();
                const desc = mode === 'relative' ? `${fmt(value, 1)}% of max` : `≥ ${fmt(value)} ${study.pet.units}`;
                return succeed('setSuvThreshold', `Enabled PET threshold (${desc}).`, warnings, { enabled: true, mode, value });
            }

            case 'applyCtPreset': {
                if (!ctPresent) return fail('applyCtPreset', 'This study has no CT channel.');
                const presetName = resolveCtPreset(args.preset);
                if (!presetName) {
                    return fail('applyCtPreset', `Unknown CT preset "${String(args.preset)}". Valid presets: ${CT_PRESET_NAMES.join(', ')}.`);
                }
                const preset = CT_WL_PRESETS.find((p) => p.name === presetName)!;
                host.applyCtPreset(presetName);
                host.syncUI();
                return succeed(
                    'applyCtPreset',
                    `Applied CT preset "${presetName}" (W ${preset.window} / L ${preset.level} HU).`,
                    warnings,
                    { preset: presetName, window: preset.window, level: preset.level }
                );
            }

            case 'setCtWindow': {
                if (!ctPresent) return fail('setCtWindow', 'This study has no CT channel.');
                if (!isFiniteNumber(args.window) || !isFiniteNumber(args.level)) {
                    return fail('setCtWindow', 'Parameters "window" and "level" must be finite numbers in HU.');
                }
                const [ctLo, ctHi] = study.ct.range;
                const maxW = Math.max(CT_WINDOW_RANGE[1], Math.ceil(ctHi - ctLo));
                const minL = Math.min(CT_LEVEL_RANGE[0], Math.floor(ctLo));
                const maxL = Math.max(CT_LEVEL_RANGE[1], Math.ceil(ctHi));
                const window = clampWithWarning(args.window, CT_WINDOW_RANGE[0], maxW, 'CT window', ' HU', warnings);
                const level = clampWithWarning(args.level, minL, maxL, 'CT level', ' HU', warnings);
                host.setCtWindow(window, level);
                host.syncUI();
                return succeed('setCtWindow', `Set CT window/level to W ${fmt(window, 0)} / L ${fmt(level, 0)} HU.`, warnings, { window, level });
            }

            case 'setFusion': {
                if (!isFiniteNumber(args.petBlend)) {
                    return fail('setFusion', 'Parameter "petBlend" must be a finite number in [0, 1].');
                }
                if (!ctPresent) {
                    warnings.push('This study has no CT channel, so fusion blend has no visible effect.');
                }
                const petBlend = clampWithWarning(args.petBlend, 0, 1, 'petBlend', '', warnings);
                host.setFusion(petBlend);
                host.syncUI();
                return succeed(
                    'setFusion',
                    `Set fusion blend to ${Math.round((1 - petBlend) * 100)}% CT / ${Math.round(petBlend * 100)}% PET.`,
                    warnings,
                    { petBlend }
                );
            }

            case 'showModality': {
                if (args.pet === undefined && args.ct === undefined) {
                    return fail('showModality', 'Provide at least one of "pet" or "ct" (boolean).');
                }
                if (args.pet !== undefined && typeof args.pet !== 'boolean') {
                    return fail('showModality', 'Parameter "pet" must be a boolean.');
                }
                if (args.ct !== undefined && typeof args.ct !== 'boolean') {
                    return fail('showModality', 'Parameter "ct" must be a boolean.');
                }
                if (args.ct === true && !ctPresent) {
                    return fail('showModality', 'Cannot show CT: this study has no CT channel.');
                }
                const current = host.captureSceneState(study).channels;
                const nextPet = args.pet ?? current.showPet;
                const nextCt = ctPresent ? (args.ct ?? current.showCt ?? true) : false;
                if (!nextPet && !nextCt) {
                    warnings.push('Both PET and CT are now hidden; the viewport will appear blank.');
                }
                host.showModality({
                    ...(args.pet !== undefined && { pet: args.pet }),
                    ...(ctPresent && args.ct !== undefined && { ct: args.ct }),
                });
                host.syncUI();
                return succeed('showModality', `Modalities: PET ${nextPet ? 'shown' : 'hidden'}, CT ${nextCt ? 'shown' : 'hidden'}.`, warnings, {
                    pet: nextPet,
                    ct: nextCt,
                });
            }

            case 'setPetColormap': {
                const name = resolvePetColormap(args.colormap);
                if (!name) {
                    return fail('setPetColormap', `Unknown PET colormap "${String(args.colormap)}". Valid colormaps: ${PET_COLORMAP_NAMES.join(', ')}.`);
                }
                if (args.invert !== undefined && typeof args.invert !== 'boolean') {
                    return fail('setPetColormap', 'Parameter "invert" must be a boolean.');
                }
                if (args.logScale !== undefined && typeof args.logScale !== 'boolean') {
                    return fail('setPetColormap', 'Parameter "logScale" must be a boolean.');
                }
                host.setPetColormap(name, {
                    ...(args.invert !== undefined && { invert: args.invert }),
                    ...(args.logScale !== undefined && { logScale: args.logScale }),
                });
                host.syncUI();
                return succeed('setPetColormap', `Set PET colormap to "${name}".`, warnings, {
                    colormap: name,
                    invert: args.invert,
                    logScale: args.logScale,
                });
            }

            case 'setCameraView': {
                if (args.view === undefined && args.rollDeg === undefined && args.parallelProjection === undefined) {
                    return fail('setCameraView', 'Provide at least one of "view", "rollDeg", or "parallelProjection".');
                }
                let view: CameraView | 'reset' | undefined;
                if (args.view !== undefined) {
                    view = resolveCameraView(args.view);
                    if (!view) {
                        return fail('setCameraView', `Invalid camera view "${String(args.view)}". Valid views: ${VALID_CAMERA_VIEWS.join(', ')}, reset.`);
                    }
                }
                let rollDeg: number | undefined;
                if (args.rollDeg !== undefined) {
                    if (!isFiniteNumber(args.rollDeg)) return fail('setCameraView', 'Parameter "rollDeg" must be a finite number.');
                    rollDeg = clampWithWarning(args.rollDeg, -180, 180, 'rollDeg', '°', warnings);
                }
                if (args.parallelProjection !== undefined && typeof args.parallelProjection !== 'boolean') {
                    return fail('setCameraView', 'Parameter "parallelProjection" must be a boolean.');
                }
                host.setCameraView({
                    ...(view !== undefined && { view }),
                    ...(rollDeg !== undefined && { rollDeg }),
                    ...(args.parallelProjection !== undefined && { parallelProjection: args.parallelProjection }),
                });
                host.syncUI();
                return succeed('setCameraView', `Updated 3D camera${view ? ` (view: ${view})` : ''}.`, warnings, {
                    view,
                    rollDeg,
                    parallelProjection: args.parallelProjection,
                });
            }

            case 'setLayout': {
                const layout = resolveLayout(args.layout);
                if (!layout) {
                    return fail('setLayout', `Invalid layout "${String(args.layout)}". Valid layouts: 3d, quad.`);
                }
                if (args.crosshairs !== undefined && typeof args.crosshairs !== 'boolean') {
                    return fail('setLayout', 'Parameter "crosshairs" must be a boolean.');
                }
                if (args.crosshairs === true && layout === '3d') {
                    warnings.push('Crosshairs only appear in "quad" (2x2) layout.');
                }
                host.setLayout(layout, args.crosshairs);
                host.syncUI();
                return succeed('setLayout', `Switched layout to ${layout === 'quad' ? '2x2 quad MPR + 3D' : '3D only'}.`, warnings, {
                    layout,
                    crosshairs: args.crosshairs,
                });
            }

            case 'goToSlice': {
                const orientation = resolveOrientation(args.orientation);
                if (!orientation) {
                    return fail('goToSlice', `Invalid orientation "${String(args.orientation)}". Valid orientations: ${VALID_ORIENTATIONS.join(', ')}.`);
                }
                const specified = [args.mm !== undefined, args.sliceIndex !== undefined, args.fraction !== undefined].filter(Boolean).length;
                if (specified !== 1) {
                    return fail('goToSlice', 'Provide exactly one of "mm", "sliceIndex", or "fraction".');
                }
                const info = sliceAxisInfo(study, orientation);
                let targetMm: number;
                if (args.mm !== undefined) {
                    if (!isFiniteNumber(args.mm)) return fail('goToSlice', 'Parameter "mm" must be a finite number.');
                    targetMm = clampWithWarning(args.mm, info.minMm, info.maxMm, `${orientation} position`, ' mm', warnings);
                } else if (args.sliceIndex !== undefined) {
                    if (!isFiniteNumber(args.sliceIndex)) return fail('goToSlice', 'Parameter "sliceIndex" must be an integer.');
                    const clampedIdx = Math.round(clampWithWarning(args.sliceIndex, 0, info.count - 1, `${orientation} sliceIndex`, '', warnings));
                    targetMm = info.minMm + clampedIdx * info.step;
                } else {
                    if (!isFiniteNumber(args.fraction)) return fail('goToSlice', 'Parameter "fraction" must be a finite number in [0, 1].');
                    const frac = clampWithWarning(args.fraction, 0, 1, `${orientation} fraction`, '', warnings);
                    targetMm = info.minMm + frac * (info.maxMm - info.minMm);
                }

                const currentLayout = host.captureSceneState(study).layout.layout;
                if (currentLayout === '3d') {
                    warnings.push('2D MPR views are currently hidden in "3d" layout; call setLayout("quad") to inspect slices.');
                }

                const point = [...host.getSlicePoint()] as Vec3;
                point[info.axis] = targetMm;
                host.goToSlicePoint(point);
                host.syncUI();
                const resolvedIndex = Math.min(
                    info.count - 1,
                    Math.max(0, Math.round((targetMm - info.minMm) / info.step))
                );
                return succeed(
                    'goToSlice',
                    `Moved ${orientation} slice to ${fmt(targetMm, 1)} mm (slice ${resolvedIndex + 1}/${info.count}).`,
                    warnings,
                    { orientation, mm: targetMm, sliceIndex: resolvedIndex, count: info.count, slicePointMm: point }
                );
            }

            case 'setTurntable': {
                if (
                    args.playing === undefined &&
                    args.speed === undefined &&
                    args.direction === undefined &&
                    args.petMipCine === undefined
                ) {
                    return fail('setTurntable', 'Provide at least one of "playing", "speed", "direction", or "petMipCine".');
                }
                if (args.petMipCine !== undefined) {
                    if (typeof args.petMipCine !== 'boolean') return fail('setTurntable', 'Parameter "petMipCine" must be a boolean.');
                    host.setPetMipCine(args.petMipCine);
                }
                const patch: Partial<TurntableState> = {};
                if (args.speed !== undefined) {
                    if (!isFiniteNumber(args.speed)) return fail('setTurntable', 'Parameter "speed" must be a finite number.');
                    patch.speed = clampWithWarning(args.speed, TURNTABLE_SPEED_RANGE[0], TURNTABLE_SPEED_RANGE[1], 'Turntable speed', ' deg/s', warnings);
                }
                if (args.direction !== undefined) {
                    if (args.direction !== 1 && args.direction !== -1) {
                        return fail('setTurntable', 'Parameter "direction" must be 1 (clockwise) or -1 (anticlockwise).');
                    }
                    patch.direction = args.direction as TurntableDirection;
                }
                if (args.playing !== undefined) {
                    if (typeof args.playing !== 'boolean') return fail('setTurntable', 'Parameter "playing" must be a boolean.');
                    patch.playing = args.playing;
                }
                if (Object.keys(patch).length > 0) host.setTurntable(patch);
                host.syncUI();
                const playing = host.isTurntablePlaying();
                return succeed('setTurntable', `Turntable ${playing ? 'playing' : 'paused'}.`, warnings, {
                    playing,
                    ...patch,
                    petMipCine: host.isPetMipCineActive(),
                });
            }

            case 'setQuality': {
                if (
                    args.sampleDistanceFactor === undefined &&
                    args.jittering === undefined &&
                    args.autoAdjust === undefined &&
                    args.shading === undefined &&
                    args.lighting === undefined
                ) {
                    return fail('setQuality', 'Provide at least one quality or lighting setting.');
                }
                const opts: Parameters<CommandHost['setQuality']>[0] = {};
                if (args.sampleDistanceFactor !== undefined) {
                    if (!isFiniteNumber(args.sampleDistanceFactor)) {
                        return fail('setQuality', 'Parameter "sampleDistanceFactor" must be a finite number.');
                    }
                    opts.sampleDistanceFactor = clampWithWarning(
                        args.sampleDistanceFactor,
                        SAMPLE_DISTANCE_RANGE[0],
                        SAMPLE_DISTANCE_RANGE[1],
                        'sampleDistanceFactor',
                        'x',
                        warnings
                    );
                }
                if (args.jittering !== undefined) {
                    if (typeof args.jittering !== 'boolean') return fail('setQuality', 'Parameter "jittering" must be a boolean.');
                    opts.jittering = args.jittering;
                }
                if (args.autoAdjust !== undefined) {
                    if (typeof args.autoAdjust !== 'boolean') return fail('setQuality', 'Parameter "autoAdjust" must be a boolean.');
                    opts.autoAdjust = args.autoAdjust;
                }
                const currentMode = host.captureSceneState(study).view.renderMode;
                if (args.shading !== undefined) {
                    if (typeof args.shading !== 'boolean') return fail('setQuality', 'Parameter "shading" must be a boolean.');
                    if (currentMode !== 'Composite') warnings.push(`Shading has no effect in ${currentMode} mode.`);
                    opts.shading = args.shading;
                }
                if (args.lighting !== undefined) {
                    if (typeof args.lighting !== 'object' || args.lighting === null || Array.isArray(args.lighting)) {
                        return fail('setQuality', 'Parameter "lighting" must be an object.');
                    }
                    if (currentMode !== 'Composite') warnings.push(`Lighting has no effect in ${currentMode} mode.`);
                    const raw = args.lighting as Record<string, unknown>;
                    const lighting: Partial<LightingState> = {};
                    for (const key of ['ambient', 'diffuse', 'specular'] as const) {
                        if (raw[key] !== undefined) {
                            if (!isFiniteNumber(raw[key])) return fail('setQuality', `lighting.${key} must be a finite number.`);
                            lighting[key] = clampWithWarning(raw[key], 0, 1, `lighting.${key}`, '', warnings);
                        }
                    }
                    if (raw.specularPower !== undefined) {
                        if (!isFiniteNumber(raw.specularPower)) return fail('setQuality', 'lighting.specularPower must be a finite number.');
                        lighting.specularPower = clampWithWarning(raw.specularPower, 1, 100, 'lighting.specularPower', '', warnings);
                    }
                    opts.lighting = lighting;
                }
                host.setQuality(opts);
                host.syncUI();
                return succeed('setQuality', 'Updated rendering quality / lighting settings.', warnings, opts);
            }

            case 'cropToBox': {
                if (
                    args.enabled === undefined &&
                    args.corners === undefined &&
                    args.region === undefined &&
                    args.showHandles === undefined &&
                    args.reset === undefined
                ) {
                    return fail('cropToBox', 'Provide at least one of "enabled", "corners", "region", "showHandles", or "reset".');
                }
                const b = combinedBounds(study);
                let corners: [Vec3, Vec3] | undefined;

                if (args.region !== undefined && args.corners !== undefined) {
                    return fail('cropToBox', 'Provide either "corners" or "region", not both.');
                }

                if (args.region !== undefined) {
                    const region = resolveCropRegion(args.region);
                    if (!region) {
                        return fail('cropToBox', `Unknown crop region "${String(args.region)}". Valid regions: ${VALID_CROP_REGIONS.join(', ')}.`);
                    }
                    const [fMin, fMax] = CROP_REGION_FRACTIONS[region];
                    corners = [
                        [
                            b[0] + fMin[0] * (b[1] - b[0]),
                            b[2] + fMin[1] * (b[3] - b[2]),
                            b[4] + fMin[2] * (b[5] - b[4]),
                        ],
                        [
                            b[0] + fMax[0] * (b[1] - b[0]),
                            b[2] + fMax[1] * (b[3] - b[2]),
                            b[4] + fMax[2] * (b[5] - b[4]),
                        ],
                    ];
                    if (region !== 'full') {
                        warnings.push(
                            `Region "${region}" is a geometric fraction of the loaded volume's LPS bounds (not anatomical segmentation) and may not match anatomy on regional scans.`
                        );
                    }
                } else if (args.corners !== undefined) {
                    if (!Array.isArray(args.corners) || args.corners.length !== 2 || !isVec3(args.corners[0]) || !isVec3(args.corners[1])) {
                        return fail('cropToBox', 'Parameter "corners" must be two 3D LPS points [[x1, y1, z1], [x2, y2, z2]].');
                    }
                    const [c0, c1] = args.corners;
                    const lo: Vec3 = [Math.min(c0[0], c1[0]), Math.min(c0[1], c1[1]), Math.min(c0[2], c1[2])];
                    const hi: Vec3 = [Math.max(c0[0], c1[0]), Math.max(c0[1], c1[1]), Math.max(c0[2], c1[2])];
                    // Reject if completely disjoint from study bounds.
                    for (let a = 0; a < 3; a++) {
                        if (hi[a] < b[2 * a] || lo[a] > b[2 * a + 1]) {
                            return fail(
                                'cropToBox',
                                `Crop box lies outside study bounds along ${['X', 'Y', 'Z'][a]} ([${fmt(b[2 * a], 1)}, ${fmt(b[2 * a + 1], 1)}] mm).`
                            );
                        }
                    }
                    const clampedLo: Vec3 = [0, 0, 0];
                    const clampedHi: Vec3 = [0, 0, 0];
                    for (let a = 0; a < 3; a++) {
                        const axisName = ['X', 'Y', 'Z'][a];
                        clampedLo[a] = clampWithWarning(lo[a], b[2 * a], b[2 * a + 1], `Crop ${axisName} min`, ' mm', warnings);
                        clampedHi[a] = clampWithWarning(hi[a], b[2 * a], b[2 * a + 1], `Crop ${axisName} max`, ' mm', warnings);
                        if (clampedHi[a] <= clampedLo[a]) {
                            return fail('cropToBox', `Crop box has zero thickness along ${axisName} after clamping.`);
                        }
                    }
                    corners = [clampedLo, clampedHi];
                }

                if (args.enabled !== undefined && typeof args.enabled !== 'boolean') {
                    return fail('cropToBox', 'Parameter "enabled" must be a boolean.');
                }
                if (args.showHandles !== undefined && typeof args.showHandles !== 'boolean') {
                    return fail('cropToBox', 'Parameter "showHandles" must be a boolean.');
                }
                if (args.reset !== undefined && typeof args.reset !== 'boolean') {
                    return fail('cropToBox', 'Parameter "reset" must be a boolean.');
                }

                const enabled = args.enabled !== undefined ? args.enabled : corners !== undefined ? true : undefined;
                const fits = host.setCropBox({
                    ...(enabled !== undefined && { enabled }),
                    ...(corners !== undefined && { corners }),
                    ...(args.showHandles !== undefined && { showHandles: args.showHandles }),
                    ...(args.reset === true && { reset: true }),
                });
                if (!fits) {
                    return fail('cropToBox', 'Crop box corners did not intersect the active volume.');
                }
                host.syncUI();
                return succeed('cropToBox', enabled === false ? 'Disabled 3D cropping box.' : 'Updated 3D cropping box.', warnings, {
                    enabled,
                    corners,
                });
            }

            case 'clipAlongAxis': {
                if (
                    args.enabled === undefined &&
                    args.axis === undefined &&
                    args.positionMm === undefined &&
                    args.fraction === undefined &&
                    args.flipped === undefined &&
                    args.showHandle === undefined &&
                    args.reset === undefined
                ) {
                    return fail('clipAlongAxis', 'Provide at least one clipping plane parameter.');
                }
                if (args.positionMm !== undefined && args.fraction !== undefined) {
                    return fail('clipAlongAxis', 'Provide either "positionMm" or "fraction", not both.');
                }

                const b = combinedBounds(study);
                const center: Vec3 = [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2];

                let axis: SnapAxis | undefined;
                if (args.axis !== undefined) {
                    axis = resolveAxis(args.axis);
                    if (!axis) return fail('clipAlongAxis', `Invalid axis "${String(args.axis)}". Valid axes: X, Y, Z.`);
                }

                let origin: Vec3 | undefined;
                let normal: Vec3 | undefined;
                if (axis !== undefined || args.positionMm !== undefined || args.fraction !== undefined) {
                    const targetAxis = axis ?? 'Z';
                    const a = AXIS_INDEX[targetAxis];
                    normal = [...AXIS_NORMALS[targetAxis]];
                    origin = [...center];
                    if (args.positionMm !== undefined) {
                        if (!isFiniteNumber(args.positionMm)) return fail('clipAlongAxis', 'Parameter "positionMm" must be a finite number.');
                        origin[a] = clampWithWarning(args.positionMm, b[2 * a], b[2 * a + 1], `Clip ${targetAxis} position`, ' mm', warnings);
                    } else if (args.fraction !== undefined) {
                        if (!isFiniteNumber(args.fraction)) return fail('clipAlongAxis', 'Parameter "fraction" must be a finite number in [0, 1].');
                        const frac = clampWithWarning(args.fraction, 0, 1, `Clip ${targetAxis} fraction`, '', warnings);
                        origin[a] = b[2 * a] + frac * (b[2 * a + 1] - b[2 * a]);
                    }
                }

                if (args.enabled !== undefined && typeof args.enabled !== 'boolean') {
                    return fail('clipAlongAxis', 'Parameter "enabled" must be a boolean.');
                }
                if (args.flipped !== undefined && typeof args.flipped !== 'boolean') {
                    return fail('clipAlongAxis', 'Parameter "flipped" must be a boolean.');
                }
                if (args.showHandle !== undefined && typeof args.showHandle !== 'boolean') {
                    return fail('clipAlongAxis', 'Parameter "showHandle" must be a boolean.');
                }
                if (args.reset !== undefined && typeof args.reset !== 'boolean') {
                    return fail('clipAlongAxis', 'Parameter "reset" must be a boolean.');
                }

                const enabled = args.enabled !== undefined ? args.enabled : origin !== undefined ? true : undefined;
                host.setClipPlane({
                    ...(enabled !== undefined && { enabled }),
                    ...(origin !== undefined && { origin }),
                    ...(normal !== undefined && { normal }),
                    ...(args.flipped !== undefined && { flipped: args.flipped }),
                    ...(args.showHandle !== undefined && { showHandle: args.showHandle }),
                    ...(args.reset === true && { reset: true }),
                });
                host.syncUI();
                return succeed('clipAlongAxis', enabled === false ? 'Disabled 3D clipping plane.' : 'Updated 3D clipping plane.', warnings, {
                    enabled,
                    axis,
                    origin,
                    normal,
                    flipped: args.flipped,
                });
            }

            case 'addIsosurface': {
                const rawChannel = typeof args.channel === 'string' ? args.channel.trim().toUpperCase() : '';
                if (rawChannel !== 'PET' && rawChannel !== 'CT') {
                    return fail('addIsosurface', `Invalid channel "${String(args.channel)}". Valid channels: PET, CT.`);
                }
                const channel = rawChannel as IsoChannel;
                if (channel === 'CT' && !ctPresent) {
                    return fail('addIsosurface', 'Cannot add CT isosurface: this study has no CT channel.');
                }
                if (!isFiniteNumber(args.value)) {
                    return fail('addIsosurface', 'Parameter "value" must be a finite number.');
                }
                if (channel === 'PET' && study.pet.units !== 'SUVbw' && args.allowNonSuv !== true) {
                    return fail(
                        'addIsosurface',
                        `This PET scan is in ${study.pet.units} (not SUVbw). Confirm raw value with allowNonSuv: true (valid range: ${fmt(petLo)}–${fmt(petHi)} ${study.pet.units}).`
                    );
                }
                const data = channel === 'PET' ? study.pet : study.ct!;
                const [lo, hi] = data.range;
                if (args.value <= lo || args.value >= hi) {
                    return fail(
                        'addIsosurface',
                        `Iso-value ${fmt(args.value)} ${data.units} is outside ${channel} range (${fmt(lo)} to ${fmt(hi)} ${data.units}).`
                    );
                }
                let color: string | undefined;
                if (args.color !== undefined) {
                    if (typeof args.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(args.color)) {
                        return fail('addIsosurface', 'Parameter "color" must be a 6-digit hex color like "#00a6d6".');
                    }
                    color = args.color.toLowerCase();
                }
                let opacity: number | undefined;
                if (args.opacity !== undefined) {
                    if (!isFiniteNumber(args.opacity)) return fail('addIsosurface', 'Parameter "opacity" must be a finite number.');
                    opacity = clampWithWarning(args.opacity, 0.05, 1, 'Isosurface opacity', '', warnings);
                }
                let representation: IsoRepresentation | undefined;
                if (args.representation !== undefined) {
                    if (args.representation !== 'surface' && args.representation !== 'wireframe') {
                        return fail('addIsosurface', 'Parameter "representation" must be "surface" or "wireframe".');
                    }
                    representation = args.representation;
                }
                if (args.visible !== undefined && typeof args.visible !== 'boolean') {
                    return fail('addIsosurface', 'Parameter "visible" must be a boolean.');
                }

                const created = await host.addIsosurface(channel, args.value, {
                    ...(color !== undefined && { color }),
                    ...(opacity !== undefined && { opacity }),
                    ...(representation !== undefined && { representation }),
                    ...(args.visible !== undefined && { visible: args.visible }),
                });
                host.syncUI();
                if (!created) {
                    return fail('addIsosurface', `No ${channel} isosurface mesh was produced at ${fmt(args.value)} ${data.units}.`, warnings);
                }
                return succeed(
                    'addIsosurface',
                    `Added ${channel} isosurface #${created.id} at ${fmt(created.value)} ${created.units} (${created.triangles} triangles).`,
                    warnings,
                    created
                );
            }

            case 'removeIsosurface': {
                const existing = host.listIsosurfaces();
                if (args.all === true) {
                    const count = existing.length;
                    host.clearIsosurfaces();
                    host.syncUI();
                    return succeed('removeIsosurface', `Removed all ${count} isosurface(s).`, warnings, { removedCount: count });
                }
                if (args.id !== undefined) {
                    if (!isFiniteNumber(args.id)) return fail('removeIsosurface', 'Parameter "id" must be a number.');
                    const target = existing.find((s) => s.id === args.id);
                    if (!target) {
                        const ids = existing.map((s) => s.id).join(', ') || 'none';
                        return fail('removeIsosurface', `No isosurface with id ${args.id}. Active IDs: ${ids}.`);
                    }
                    host.removeIsosurface(target.id);
                    host.syncUI();
                    return succeed('removeIsosurface', `Removed ${target.channel} isosurface #${target.id}.`, warnings, { removedId: target.id });
                }
                if (args.channel !== undefined) {
                    const ch = typeof args.channel === 'string' ? args.channel.trim().toUpperCase() : '';
                    if (ch !== 'PET' && ch !== 'CT') {
                        return fail('removeIsosurface', `Invalid channel "${String(args.channel)}". Valid channels: PET, CT.`);
                    }
                    const matches = existing.filter((s) => {
                        if (s.channel !== ch) return false;
                        if (isFiniteNumber(args.value)) return Math.abs(s.value - args.value) <= Math.max(0.05, Math.abs(args.value) * 0.01);
                        return true;
                    });
                    if (matches.length === 0) {
                        const desc = existing.map((s) => `#${s.id} (${s.channel} ${fmt(s.value)})`).join(', ') || 'none';
                        return fail('removeIsosurface', `No matching ${ch} isosurface found. Active surfaces: ${desc}.`);
                    }
                    for (const m of matches) host.removeIsosurface(m.id);
                    host.syncUI();
                    return succeed('removeIsosurface', `Removed ${matches.length} ${ch} isosurface(s).`, warnings, {
                        removedIds: matches.map((m) => m.id),
                    });
                }
                return fail('removeIsosurface', 'Specify "id", "channel" (with optional "value"), or all: true.');
            }

            case 'setGradientOpacity': {
                if (typeof args.enabled !== 'boolean') {
                    return fail('setGradientOpacity', 'Parameter "enabled" must be a boolean.');
                }
                const current = host.captureSceneState(study).gradientOpacity;
                const patch: Partial<GradientOpacityState> = { enabled: args.enabled };
                if (args.target !== undefined) {
                    if (typeof args.target !== 'string' || !VALID_GRADIENT_TARGETS.includes(args.target as GradientTarget)) {
                        return fail('setGradientOpacity', `Invalid target "${String(args.target)}". Valid targets: ${VALID_GRADIENT_TARGETS.join(', ')}.`);
                    }
                    let target = args.target as GradientTarget;
                    if (!ctPresent && target !== 'pet') {
                        warnings.push(`No CT channel is loaded; changed gradient opacity target from "${target}" to "pet".`);
                        target = 'pet';
                    }
                    patch.target = target;
                }
                let minGrad = current.minGradPct;
                let maxGrad = current.maxGradPct;
                if (args.minGradPct !== undefined) {
                    if (!isFiniteNumber(args.minGradPct)) return fail('setGradientOpacity', 'Parameter "minGradPct" must be a finite number.');
                    minGrad = clampWithWarning(args.minGradPct, 0, 99, 'minGradPct', '%', warnings);
                    patch.minGradPct = minGrad;
                }
                if (args.maxGradPct !== undefined) {
                    if (!isFiniteNumber(args.maxGradPct)) return fail('setGradientOpacity', 'Parameter "maxGradPct" must be a finite number.');
                    maxGrad = clampWithWarning(args.maxGradPct, 1, 100, 'maxGradPct', '%', warnings);
                    patch.maxGradPct = maxGrad;
                }
                if (minGrad >= maxGrad) {
                    maxGrad = Math.min(100, minGrad + 1);
                    minGrad = Math.max(0, maxGrad - 1);
                    warnings.push(`Adjusted gradient band to ${fmt(minGrad, 0)}–${fmt(maxGrad, 0)}% so minGradPct < maxGradPct.`);
                    patch.minGradPct = minGrad;
                    patch.maxGradPct = maxGrad;
                }
                if (args.minOpacity !== undefined) {
                    if (!isFiniteNumber(args.minOpacity)) return fail('setGradientOpacity', 'Parameter "minOpacity" must be a finite number.');
                    patch.minOpacity = clampWithWarning(args.minOpacity, 0, 1, 'minOpacity', '', warnings);
                }
                host.setGradientOpacity(patch);
                host.syncUI();
                return succeed('setGradientOpacity', args.enabled ? 'Enabled gradient opacity modulation.' : 'Disabled gradient opacity modulation.', warnings, patch);
            }

            case 'setThickSlab': {
                if (!isFiniteNumber(args.thicknessMm)) {
                    return fail('setThickSlab', 'Parameter "thicknessMm" must be a finite number in [0, 50].');
                }
                const thickness = clampWithWarning(args.thicknessMm, 0, MAX_SLAB_MM, 'Slab thickness', ' mm', warnings);
                let mode: SlabMode | undefined;
                if (args.mode !== undefined) {
                    mode = resolveSlabMode(args.mode);
                    if (!mode) {
                        return fail('setThickSlab', `Invalid slab mode "${String(args.mode)}". Valid modes: ${VALID_SLAB_MODES.join(', ')}.`);
                    }
                }
                if (host.captureSceneState(study).layout.layout === '3d' && thickness > 0) {
                    warnings.push('Thick slab only applies to 2D MPR views; switch to "quad" layout to view it.');
                }
                host.setThickSlab({ thickness, ...(mode !== undefined && { mode }) });
                host.syncUI();
                return succeed(
                    'setThickSlab',
                    thickness > 0 ? `Set thick slab to ${mode ?? 'current mode'} ${fmt(thickness, 1)} mm.` : 'Disabled thick slab (thin slices).',
                    warnings,
                    { thicknessMm: thickness, mode }
                );
            }

            case 'applySavedPreset': {
                if (typeof args.preset !== 'string' || !args.preset.trim()) {
                    return fail('applySavedPreset', `Parameter "preset" is required. Available presets: ${CLINICAL_PRESET_NAMES.join(', ')}.`);
                }
                const preset = findClinicalPreset(args.preset);
                if (!preset) {
                    return fail('applySavedPreset', `Unknown preset "${args.preset}". Available presets: ${CLINICAL_PRESET_NAMES.join(', ')}.`);
                }
                const { state, applyCtPresetName } = adaptPresetForStudy(preset, study, warnings);
                host.batchRender(() => {
                    warnings.push(...host.applySceneState(state, study));
                    if (applyCtPresetName) host.applyCtPreset(applyCtPresetName);
                    if (preset.cameraView) host.setCameraView({ view: preset.cameraView });
                    if (preset.turntablePlaying !== undefined) host.setTurntable({ playing: preset.turntablePlaying });
                });
                host.syncUI();
                return succeed('applySavedPreset', `Applied clinical preset "${preset.name}".`, warnings, {
                    presetId: preset.id,
                    presetName: preset.name,
                });
            }
        }
    }

    const MUTATING_COMMANDS = new Set<CommandName>(
        COMMAND_SCHEMAS.filter((s) => s.mutates).map((s) => s.name)
    );

    async function execute(
        rawCommand: CommandName | 'startTurntable',
        rawArgs: Record<string, unknown> = {}
    ): Promise<CommandResult> {
        const command = normalizeCommandName(rawCommand);
        const schema = COMMAND_SCHEMAS.find((s) => s.name === command);
        if (!schema) {
            return fail(
                command,
                `Unknown command "${String(rawCommand)}". Available commands: ${COMMAND_SCHEMAS.map((s) => s.name).join(', ')}.`
            );
        }

        const study = host.getStudy();
        if (!study) return fail(command, 'No study is loaded.');

        const mutates = MUTATING_COMMANDS.has(command);
        const snapshot = mutates ? captureSnapshot(study, command) : null;
        const result = await runValidatedCommand(command, rawArgs ?? {}, study);
        if (result.ok && snapshot) pushSnapshot(snapshot);
        return result;
    }

    async function executeBatch(calls: CommandCall[], options: BatchOptions = {}): Promise<BatchResult> {
        if (!Array.isArray(calls) || calls.length === 0) {
            return { ok: false, results: [], warnings: [], error: 'Batch requires a non-empty list of commands.' };
        }
        const study = host.getStudy();
        if (!study) {
            return { ok: false, results: [], warnings: [], error: 'No study is loaded.' };
        }

        const stopOnError = options.stopOnError ?? true;
        const normalized = calls.map((c) => ({
            command: normalizeCommandName(c.command),
            args: c.args ?? {},
        }));
        const hasMutating = normalized.some((c) => MUTATING_COMMANDS.has(c.command));
        const label =
            options.label ??
            (normalized.length === 1 ? normalized[0].command : `batch (${normalized.map((c) => c.command).join(', ')})`);
        const preSnapshot = hasMutating ? captureSnapshot(study, label) : null;

        const results: CommandResult[] = [];
        const allWarnings: string[] = [];
        let anyMutationSucceeded = false;
        let firstError: string | undefined;

        for (const call of normalized) {
            const schema = COMMAND_SCHEMAS.find((s) => s.name === call.command);
            const result = schema
                ? await runValidatedCommand(call.command, call.args, study)
                : fail(
                      call.command,
                      `Unknown command "${String(call.command)}". Available commands: ${COMMAND_SCHEMAS.map((s) => s.name).join(', ')}.`
                  );
            results.push(result);
            allWarnings.push(...result.warnings);
            if (result.ok && MUTATING_COMMANDS.has(call.command)) {
                anyMutationSucceeded = true;
            }
            if (!result.ok) {
                firstError ??= result.error;
                if (stopOnError) break;
            }
        }

        if (preSnapshot && anyMutationSucceeded) {
            pushSnapshot(preSnapshot);
        }

        return {
            ok: firstError === undefined,
            results,
            warnings: allWarnings,
            ...(firstError !== undefined && { error: firstError }),
            ...(preSnapshot && anyMutationSucceeded && { undoLabel: label }),
        };
    }

    return {
        execute,
        executeBatch,
        undo: () => execute('undo'),
        describeScene: () => execute('describeScene') as Promise<CommandResult<SceneDescription>>,
        getUndoStack: () => undoStack.map(({ label, timestamp }) => ({ label, timestamp })),
        clearHistory: () => {
            undoStack.length = 0;
        },
        schemas: COMMAND_SCHEMAS,
    };
}

export { CLINICAL_PRESETS, CLINICAL_PRESET_NAMES, findClinicalPreset };
