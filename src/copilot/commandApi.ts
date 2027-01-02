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
import type { CommandHost, PetMipCineSavedState, UndoSnapshot } from './commandHost.ts';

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
    // Read / inspection
    | 'describeStudy'
    | 'describeScene'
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
    // Session
    | 'applySavedPreset'
    | 'undo';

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

/** Compact post-mutation scene snapshot returned on every CommandResult for LLM self-verification. */
export interface SceneSummary {
    renderMode: RenderMode;
    layout: StageLayout;
    showPet: boolean;
    showCt: boolean;
    petBlend: number;
    petRange: [number, number];
    petUnits: ScalarUnits;
    petColormap: string;
    ctPreset: string | null;
    ctWindow: number | null;
    ctLevel: number | null;
    thresholdEnabled: boolean;
    isosurfaceCount: number;
    turntablePlaying: boolean;
    petMipCine: boolean;
    undoDepth: number;
}

export interface CommandResult<T = unknown> {
    ok: boolean;
    command: CommandName;
    /** Exact clamped/applied values (or read payload for describeStudy / describeScene). */
    applied?: T;
    warnings: string[];
    error?: string;
    /** Compact post-command scene state summary so an LLM can verify without an extra round-trip. */
    sceneSummary?: SceneSummary;
    /** Concise human-readable summary line. */
    summary: string;
}

export interface BatchResult {
    ok: boolean;
    results: CommandResult[];
    warnings: string[];
    error?: string;
    /** 0-based index of the command that failed (present when ok is false). */
    failedIndex?: number;
    /** True when earlier mutations in the batch were atomically rolled back. */
    rolledBack?: boolean;
    undoLabel?: string;
    sceneSummary?: SceneSummary;
}

export interface BatchOptions {
    /** Optional label stored on the single batch undo snapshot. */
    label?: string;
}

export interface CommandSchema {
    name: CommandName;
    description: string;
    mutates: boolean;
    parameters: {
        type: 'object';
        properties: Record<string, Record<string, unknown>>;
        required?: string[];
        additionalProperties: false;
    };
}

/** Static loaded-study context returned by `describeStudy`. */
export interface StudyDescription {
    format: string;
    modalities: Array<'PT' | 'CT'>;
    hasCt: boolean;
    pet: {
        dimensions: Vec3;
        spacingMm: Vec3;
        originMm: Vec3;
        units: ScalarUnits;
        isSuv: boolean;
        range: [number, number];
        worldBoundsMm: number[];
    };
    ct: {
        dimensions: Vec3;
        spacingMm: Vec3;
        originMm: Vec3;
        units: ScalarUnits;
        range: [number, number];
        worldBoundsMm: number[];
    } | null;
    combinedWorldBoundsMm: number[];
    sliceAxes: Record<MprOrientation, { count: number; stepMm: number; minMm: number; maxMm: number }>;
    availablePresetIds: readonly string[];
    availablePresets: readonly string[];
}

/** Current mutable visualization state returned by `describeScene`. */
export interface SceneDescription {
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
}

export interface CommandApi {
    execute(command: CommandName | 'startTurntable', args?: Record<string, unknown>): Promise<CommandResult>;
    executeCommand(command: CommandName | 'startTurntable', args?: Record<string, unknown>): Promise<CommandResult>;
    executeBatch(calls: CommandCall[], options?: BatchOptions): Promise<BatchResult>;
    undo(): Promise<CommandResult>;
    describeStudy(): Promise<CommandResult<StudyDescription>>;
    describeScene(): Promise<CommandResult<SceneDescription>>;
    getUndoStack(): readonly Pick<UndoSnapshot, 'label' | 'timestamp'>[];
    getUndoDepth(): number;
    clearHistory(): void;
    readonly schemas: readonly CommandSchema[];
}

// ---------------------------------------------------------------------------
// Constants & Limits (kept strictly aligned with UI sliders in index.html)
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
// Match index.html sliders (#ct-window 1..4000, #ct-level -1000..1000, #grad-op-min 0..50, #grad-op-max 1..100)
const CT_WINDOW_RANGE: readonly [number, number] = [1, 4000];
const CT_LEVEL_RANGE: readonly [number, number] = [-1000, 1000];
const GRAD_MIN_PCT_RANGE: readonly [number, number] = [0, 50];
const GRAD_MAX_PCT_RANGE: readonly [number, number] = [1, 100];
const LIGHTING_KEYS = new Set(['ambient', 'diffuse', 'specular', 'specularPower']);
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
        name: 'describeStudy',
        description:
            'Inspect static loaded-study metadata: present modalities (PET, optional CT), PET scalar range and units (SUVbw vs fallback), CT HU range, LPS volume bounds in mm, voxel spacing, slice axis counts, and available preset IDs.',
        mutates: false,
        parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
        },
    },
    {
        name: 'describeScene',
        description:
            'Inspect current mutable visualization state: render mode, layout, camera projection, SUV window/threshold, CT window/preset, fusion weight, active crops/clips/isosurface IDs, current slice indices (A/C/S), turntable/cine state, and undo depth.',
        mutates: false,
        parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
        },
    },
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
        description: 'Set the PET display window [min, max] in clinical units (SUVbw when available, or actual PET units with a warning) or reset to the full scan range.',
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
        description: 'Enable or disable PET hotspot thresholding in absolute PET units (SUVbw, or fallback units with warning) or relative % of scan max.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                enabled: { type: 'boolean', description: 'Whether PET thresholding is active.' },
                mode: { type: 'string', enum: ['absolute', 'relative'], description: 'Absolute PET units or relative % of scan max.' },
                value: { type: 'number', description: 'Cutoff value (PET units for absolute, 0–100% for relative).' },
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
        description: 'Set custom CT Window width (1–4000 HU) and Level center (-1000–1000 HU).',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                window: { type: 'number', minimum: 1, maximum: 4000, description: 'CT window width in HU.' },
                level: { type: 'number', minimum: -1000, maximum: 1000, description: 'CT window level (center) in HU.' },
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
                value: { type: 'number', description: 'Iso-value in clinical units (PET units or HU for CT).' },
                color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$', description: 'Optional #rrggbb surface color.' },
                opacity: { type: 'number', minimum: 0.05, maximum: 1, description: 'Optional surface opacity (0.05–1).' },
                representation: { type: 'string', enum: [...VALID_ISO_REPS], description: 'Solid surface or wireframe.' },
                visible: { type: 'boolean', description: 'Initial visibility (default: true).' },
            },
            required: ['channel', 'value'],
            additionalProperties: false,
        },
    },
    {
        name: 'removeIsosurface',
        description: 'Remove one or all 3D isosurfaces by id (from describeScene), by channel + optional value, or all: true.',
        mutates: true,
        parameters: {
            type: 'object',
            properties: {
                id: { type: 'integer', minimum: 1, description: 'Surface ID returned by addIsosurface or describeScene.' },
                all: { type: 'boolean', description: 'If true, remove all isosurfaces.' },
                channel: { type: 'string', enum: [...VALID_ISO_CHANNELS], description: 'Optional channel filter.' },
                value: { type: 'number', description: 'Optional iso-value to match when removing by channel.' },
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
                minGradPct: { type: 'number', minimum: 0, maximum: 50, description: 'Lower gradient threshold (0–50% of scalar span).' },
                maxGradPct: { type: 'number', minimum: 1, maximum: 100, description: 'Upper gradient threshold (1–100% of scalar span).' },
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
                preset: { type: 'string', enum: [...CLINICAL_PRESET_NAMES], description: 'Curated clinical preset name, id, or alias.' },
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
];

const SCHEMA_MAP = new Map<CommandName, CommandSchema>(COMMAND_SCHEMAS.map((s) => [s.name, s]));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(n: number, digits = 2): string {
    return Number(n.toFixed(digits)).toString();
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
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

function validateAllowedKeys(schema: CommandSchema, args: Record<string, unknown>): string | null {
    const allowed = Object.keys(schema.parameters.properties);
    const allowedSet = new Set(allowed);
    const unknown = Object.keys(args).filter((k) => !allowedSet.has(k));
    if (unknown.length === 0) return null;
    const validMsg = allowed.length > 0 ? `Valid parameters: ${allowed.join(', ')}.` : 'This command takes no parameters.';
    return `Unknown parameter(s) for ${schema.name}: ${unknown.join(', ')}. ${validMsg}`;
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

function cloneCineState(saved: PetMipCineSavedState | null): PetMipCineSavedState | null {
    if (!saved) return null;
    return JSON.parse(JSON.stringify(saved)) as PetMipCineSavedState;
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
            `Preset "${preset.name}" specifies SUVbw levels, but this scan is in ${study.pet.units}; used full PET range and adapted threshold.`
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
            petMipCineState: cloneCineState(host.getPetMipCineState()),
            label,
            timestamp: Date.now(),
        };
    }

    function buildSceneSummary(study: VolumeStudy): SceneSummary {
        const state = host.captureSceneState(study);
        const ctPresent = hasCT(study);
        const ctPresetMatch =
            ctPresent && state.ct
                ? CT_WL_PRESETS.find((p) => p.window === state.ct!.window && p.level === state.ct!.level)?.name ?? 'Custom'
                : null;
        return {
            renderMode: state.view.renderMode,
            layout: state.layout.layout,
            showPet: state.channels.showPet,
            showCt: ctPresent ? (state.channels.showCt ?? true) : false,
            petBlend: state.channels.petBlend,
            petRange: [...state.pet.range],
            petUnits: study.pet.units,
            petColormap: state.pet.colorMap.presetName,
            ctPreset: ctPresetMatch,
            ctWindow: ctPresent && state.ct ? state.ct.window : null,
            ctLevel: ctPresent && state.ct ? state.ct.level : null,
            thresholdEnabled: state.threshold.enabled,
            isosurfaceCount: host.listIsosurfaces().length,
            turntablePlaying: host.isTurntablePlaying(),
            petMipCine: host.getPetMipCineState() !== null,
            undoDepth: undoStack.length,
        };
    }

    function fail(command: CommandName, error: string, warnings: string[] = [], study?: VolumeStudy): CommandResult {
        return {
            ok: false,
            command,
            warnings,
            error,
            summary: error,
            ...(study && { sceneSummary: buildSceneSummary(study) }),
        };
    }

    function succeed<T>(
        command: CommandName,
        summary: string,
        applied: T,
        warnings: string[],
        study: VolumeStudy
    ): CommandResult<T> {
        return {
            ok: true,
            command,
            applied,
            warnings,
            sceneSummary: buildSceneSummary(study),
            summary,
        };
    }

    function buildStudyDescription(study: VolumeStudy): StudyDescription {
        const ctPresent = hasCT(study);
        const petBounds = worldBounds(study.pet.geometry);
        const ctBounds = ctPresent ? worldBounds(study.ct.geometry) : null;
        const combined = combinedBounds(study);

        const sliceAxes = {} as StudyDescription['sliceAxes'];
        for (const orient of VALID_ORIENTATIONS) {
            const info = sliceAxisInfo(study, orient);
            sliceAxes[orient] = {
                count: info.count,
                stepMm: Number(info.step.toFixed(3)),
                minMm: Number(info.minMm.toFixed(2)),
                maxMm: Number(info.maxMm.toFixed(2)),
            };
        }

        return {
            format: study.source.format,
            modalities: ctPresent ? ['PT', 'CT'] : ['PT'],
            hasCt: ctPresent,
            pet: {
                dimensions: [...study.pet.geometry.dimensions],
                spacingMm: [...study.pet.geometry.spacing],
                originMm: [...study.pet.geometry.origin],
                units: study.pet.units,
                isSuv: study.pet.units === 'SUVbw',
                range: [...study.pet.range],
                worldBoundsMm: petBounds,
            },
            ct: ctPresent
                ? {
                      dimensions: [...study.ct.geometry.dimensions],
                      spacingMm: [...study.ct.geometry.spacing],
                      originMm: [...study.ct.geometry.origin],
                      units: study.ct.units,
                      range: [...study.ct.range],
                      worldBoundsMm: ctBounds!,
                  }
                : null,
            combinedWorldBoundsMm: combined,
            sliceAxes,
            availablePresetIds: CLINICAL_PRESETS.map((p) => p.id),
            availablePresets: CLINICAL_PRESET_NAMES,
        };
    }

    function buildSceneDescription(study: VolumeStudy): SceneDescription {
        const state = host.captureSceneState(study);
        const ctPresent = hasCT(study);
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
                petMipCine: host.getPetMipCineState() !== null,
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
        };
    }

    /**
     * Restore a captured UndoSnapshot faithfully (used by both `undo` and atomic batch rollback).
     * Rebuilds isosurfaces only when the list changed, restores PET MIP cine bookmark without
     * overwriting `beforeCine` or restarting paused playback, and restores exact turntable playing state.
     */
    async function restoreSnapshot(snapshot: UndoSnapshot, study: VolumeStudy): Promise<{ warnings: string[]; restoredIsosurfaces: boolean }> {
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

        // Restore exact PET MIP cine bookmark (beforeCine) and turntable playing flag independently.
        host.restorePetMipCineState(cloneCineState(snapshot.petMipCineState));
        host.setTurntable({ playing: snapshot.turntablePlaying });

        host.syncUI();
        return { warnings, restoredIsosurfaces: surfacesChanged };
    }

    async function runUndo(study: VolumeStudy): Promise<CommandResult> {
        const snapshot = undoStack.pop();
        if (!snapshot) return fail('undo', 'Nothing to undo.', [], study);

        const { warnings, restoredIsosurfaces } = await restoreSnapshot(snapshot, study);
        return succeed(
            'undo',
            `Undid "${snapshot.label}".`,
            {
                restoredLabel: snapshot.label,
                restoredIsosurfaces,
                undoDepth: undoStack.length,
            },
            warnings,
            study
        );
    }

    /**
     * Validate → Clamp → Apply for a single command.
     * Invariant: NO host mutation may happen before ALL parameter validation succeeds.
     */
    async function runValidatedCommand(
        command: CommandName,
        rawArgs: unknown,
        study: VolumeStudy
    ): Promise<CommandResult> {
        const schema = SCHEMA_MAP.get(command)!;
        if (!isPlainObject(rawArgs)) {
            return fail(command, 'Command arguments must be a JSON object.', [], study);
        }
        const keyErr = validateAllowedKeys(schema, rawArgs);
        if (keyErr) return fail(command, keyErr, [], study);

        const args = rawArgs;
        const warnings: string[] = [];
        const ctPresent = hasCT(study);
        const [petLo, petHi] = study.pet.range;

        switch (command) {
            case 'describeStudy': {
                const desc = buildStudyDescription(study);
                const summary =
                    `PET ${desc.pet.dimensions.join('×')} (${fmt(desc.pet.range[0], 1)}–${fmt(desc.pet.range[1], 1)} ${desc.pet.units})` +
                    (desc.ct ? ` + CT ${desc.ct.dimensions.join('×')} (${fmt(desc.ct.range[0], 0)}–${fmt(desc.ct.range[1], 0)} ${desc.ct.units})` : ' (PET only)');
                return succeed('describeStudy', summary, desc, warnings, study);
            }

            case 'describeScene': {
                const desc = buildSceneDescription(study);
                const summary =
                    `${desc.view.renderMode} (${desc.layout.mode}) · PET ${fmt(desc.pet.displayRange[0], 1)}–${fmt(desc.pet.displayRange[1], 1)} ${desc.pet.units}` +
                    (desc.ct ? ` · CT ${desc.ct.preset} (W ${fmt(desc.ct.window, 0)}/L ${fmt(desc.ct.level, 0)})` : ' · PET only') +
                    ` · ${desc.isosurfaces.length} isosurface(s)`;
                return succeed('describeScene', summary, desc, warnings, study);
            }

            case 'undo':
                return runUndo(study);

            case 'setRenderMode': {
                const mode = resolveRenderMode(args.mode);
                if (!mode) {
                    return fail('setRenderMode', `Invalid render mode "${String(args.mode)}". Valid modes: ${VALID_RENDER_MODES.join(', ')}.`, [], study);
                }
                const opts: { shading?: boolean; airThreshold?: number } = {};
                if (args.shading !== undefined) {
                    if (typeof args.shading !== 'boolean') return fail('setRenderMode', 'Parameter "shading" must be a boolean.', [], study);
                    if (mode !== 'Composite') {
                        warnings.push(`Shading has no effect in ${mode} mode (applies to Composite only).`);
                    }
                    opts.shading = args.shading;
                }
                if (args.airThreshold !== undefined) {
                    if (!isFiniteNumber(args.airThreshold)) return fail('setRenderMode', 'Parameter "airThreshold" must be a finite number.', [], study);
                    if (!AIR_SKIPPING_MODES.has(mode)) {
                        warnings.push(`airThreshold is ignored in ${mode} mode (used only in MinIP, Average, and Additive).`);
                    }
                    opts.airThreshold = clampWithWarning(args.airThreshold, petLo, petHi, 'airThreshold', ` ${study.pet.units}`, warnings);
                }
                host.setRenderMode(mode, opts);
                host.syncUI();
                return succeed('setRenderMode', `Set render mode to ${mode}.`, { mode, ...opts }, warnings, study);
            }

            case 'setSuvWindow': {
                if (args.fullRange !== undefined && typeof args.fullRange !== 'boolean') {
                    return fail('setSuvWindow', 'Parameter "fullRange" must be a boolean.', [], study);
                }
                if (args.fullRange === true) {
                    host.setSuvWindow({ fullRange: true });
                    host.syncUI();
                    return succeed(
                        'setSuvWindow',
                        `Reset PET display window to full range (${fmt(petLo)}–${fmt(petHi)} ${study.pet.units}).`,
                        { fullRange: true, range: [petLo, petHi] as [number, number], units: study.pet.units },
                        warnings,
                        study
                    );
                }
                if (args.min === undefined && args.max === undefined) {
                    return fail('setSuvWindow', 'Provide "min" and/or "max", or set fullRange: true.', [], study);
                }
                const current = host.captureSceneState(study).pet.range;
                const rawMin = args.min !== undefined ? args.min : current[0];
                const rawMax = args.max !== undefined ? args.max : current[1];
                if (!isFiniteNumber(rawMin) || !isFiniteNumber(rawMax)) {
                    return fail('setSuvWindow', 'Parameters "min" and "max" must be finite numbers (or set fullRange: true).', [], study);
                }
                if (rawMin >= rawMax) {
                    return fail('setSuvWindow', `PET window min (${fmt(rawMin)}) must be strictly less than max (${fmt(rawMax)}).`, [], study);
                }
                if (study.pet.units !== 'SUVbw') {
                    warnings.push(`This PET scan is in ${study.pet.units} (not SUVbw); applied display window in ${study.pet.units}.`);
                }
                const minStep = Math.min(0.01, Math.max(1e-4, (petHi - petLo) * 0.001));
                const min = clampWithWarning(rawMin, petLo, Math.max(petLo, petHi - minStep), 'PET min', ` ${study.pet.units}`, warnings);
                const max = clampWithWarning(rawMax, Math.min(petHi, min + minStep), petHi, 'PET max', ` ${study.pet.units}`, warnings);
                host.setSuvWindow({ range: [min, max] });
                host.syncUI();
                return succeed(
                    'setSuvWindow',
                    `Set PET display window to ${fmt(min)}–${fmt(max)} ${study.pet.units}.`,
                    { fullRange: false, range: [min, max] as [number, number], units: study.pet.units },
                    warnings,
                    study
                );
            }

            case 'setSuvThreshold': {
                if (typeof args.enabled !== 'boolean') {
                    return fail('setSuvThreshold', 'Parameter "enabled" must be a boolean.', [], study);
                }
                if (args.mode !== undefined && args.mode !== 'absolute' && args.mode !== 'relative') {
                    return fail('setSuvThreshold', `Invalid threshold mode "${String(args.mode)}". Valid modes: absolute, relative.`, [], study);
                }
                if (args.value !== undefined && !isFiniteNumber(args.value)) {
                    return fail('setSuvThreshold', 'Parameter "value" must be a finite number.', [], study);
                }
                if (!args.enabled) {
                    host.setSuvThreshold({ enabled: false });
                    host.syncUI();
                    return succeed('setSuvThreshold', 'Disabled PET SUV threshold.', { enabled: false }, warnings, study);
                }
                const current = host.captureSceneState(study).threshold;
                const mode: ThresholdMode = (args.mode as ThresholdMode | undefined) ?? current.mode;
                const rawValue = (args.value as number | undefined) ?? current.value;
                let value: number;
                if (mode === 'relative') {
                    value = clampWithWarning(rawValue, 0, 100, 'Relative PET threshold', '%', warnings);
                } else {
                    if (study.pet.units !== 'SUVbw') {
                        warnings.push(
                            `This PET scan is in ${study.pet.units} (not SUVbw); applied absolute threshold against the scan's ${study.pet.units} range (consider mode: "relative" for % of max).`
                        );
                    }
                    value = clampWithWarning(rawValue, Math.max(0, petLo), petHi, 'PET threshold', ` ${study.pet.units}`, warnings);
                }
                host.setSuvThreshold({ enabled: true, mode, value });
                host.syncUI();
                const desc = mode === 'relative' ? `${fmt(value, 1)}% of max` : `≥ ${fmt(value)} ${study.pet.units}`;
                return succeed(
                    'setSuvThreshold',
                    `Enabled PET threshold (${desc}).`,
                    { enabled: true, mode, value, units: mode === 'relative' ? '%' : study.pet.units },
                    warnings,
                    study
                );
            }

            case 'applyCtPreset': {
                if (!ctPresent) return fail('applyCtPreset', 'This study has no CT channel.', [], study);
                const presetName = resolveCtPreset(args.preset);
                if (!presetName) {
                    return fail('applyCtPreset', `Unknown CT preset "${String(args.preset)}". Valid presets: ${CT_PRESET_NAMES.join(', ')}.`, [], study);
                }
                const preset = CT_WL_PRESETS.find((p) => p.name === presetName)!;
                host.applyCtPreset(presetName);
                host.syncUI();
                return succeed(
                    'applyCtPreset',
                    `Applied CT preset "${presetName}" (W ${preset.window} / L ${preset.level} HU).`,
                    { preset: presetName, window: preset.window, level: preset.level },
                    warnings,
                    study
                );
            }

            case 'setCtWindow': {
                if (!ctPresent) return fail('setCtWindow', 'This study has no CT channel.', [], study);
                if (!isFiniteNumber(args.window) || !isFiniteNumber(args.level)) {
                    return fail('setCtWindow', 'Parameters "window" and "level" must be finite numbers in HU.', [], study);
                }
                const window = clampWithWarning(args.window, CT_WINDOW_RANGE[0], CT_WINDOW_RANGE[1], 'CT window', ' HU', warnings);
                const level = clampWithWarning(args.level, CT_LEVEL_RANGE[0], CT_LEVEL_RANGE[1], 'CT level', ' HU', warnings);
                host.setCtWindow(window, level);
                host.syncUI();
                return succeed(
                    'setCtWindow',
                    `Set CT window/level to W ${fmt(window, 0)} / L ${fmt(level, 0)} HU.`,
                    { window, level },
                    warnings,
                    study
                );
            }

            case 'setFusion': {
                if (!isFiniteNumber(args.petBlend)) {
                    return fail('setFusion', 'Parameter "petBlend" must be a finite number in [0, 1].', [], study);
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
                    { petBlend },
                    warnings,
                    study
                );
            }

            case 'showModality': {
                if (args.pet === undefined && args.ct === undefined) {
                    return fail('showModality', 'Provide at least one of "pet" or "ct" (boolean).', [], study);
                }
                if (args.pet !== undefined && typeof args.pet !== 'boolean') {
                    return fail('showModality', 'Parameter "pet" must be a boolean.', [], study);
                }
                if (args.ct !== undefined && typeof args.ct !== 'boolean') {
                    return fail('showModality', 'Parameter "ct" must be a boolean.', [], study);
                }
                if (args.ct === true && !ctPresent) {
                    return fail('showModality', 'Cannot show CT: this study has no CT channel.', [], study);
                }
                const current = host.captureSceneState(study).channels;
                const nextPet = (args.pet as boolean | undefined) ?? current.showPet;
                const nextCt = ctPresent ? ((args.ct as boolean | undefined) ?? current.showCt ?? true) : false;
                if (!nextPet && !nextCt) {
                    warnings.push('Both PET and CT are now hidden; the viewport will appear blank.');
                }
                host.showModality({
                    ...(args.pet !== undefined && { pet: args.pet as boolean }),
                    ...(ctPresent && args.ct !== undefined && { ct: args.ct as boolean }),
                });
                host.syncUI();
                return succeed(
                    'showModality',
                    `Modalities: PET ${nextPet ? 'shown' : 'hidden'}, CT ${nextCt ? 'shown' : 'hidden'}.`,
                    { pet: nextPet, ct: nextCt },
                    warnings,
                    study
                );
            }

            case 'setPetColormap': {
                const name = resolvePetColormap(args.colormap);
                if (!name) {
                    return fail('setPetColormap', `Unknown PET colormap "${String(args.colormap)}". Valid colormaps: ${PET_COLORMAP_NAMES.join(', ')}.`, [], study);
                }
                if (args.invert !== undefined && typeof args.invert !== 'boolean') {
                    return fail('setPetColormap', 'Parameter "invert" must be a boolean.', [], study);
                }
                if (args.logScale !== undefined && typeof args.logScale !== 'boolean') {
                    return fail('setPetColormap', 'Parameter "logScale" must be a boolean.', [], study);
                }
                const prev = host.captureSceneState(study).pet.colorMap;
                const invert = (args.invert as boolean | undefined) ?? prev.invert;
                const logScale = (args.logScale as boolean | undefined) ?? prev.logScale;
                host.setPetColormap(name, { invert, logScale });
                host.syncUI();
                return succeed(
                    'setPetColormap',
                    `Set PET colormap to "${name}".`,
                    { colormap: name, invert, logScale },
                    warnings,
                    study
                );
            }

            case 'setCameraView': {
                if (args.view === undefined && args.rollDeg === undefined && args.parallelProjection === undefined) {
                    return fail('setCameraView', 'Provide at least one of "view", "rollDeg", or "parallelProjection".', [], study);
                }
                let view: CameraView | 'reset' | undefined;
                if (args.view !== undefined) {
                    view = resolveCameraView(args.view);
                    if (!view) {
                        return fail('setCameraView', `Invalid camera view "${String(args.view)}". Valid views: ${VALID_CAMERA_VIEWS.join(', ')}, reset.`, [], study);
                    }
                }
                let rollDeg: number | undefined;
                if (args.rollDeg !== undefined) {
                    if (!isFiniteNumber(args.rollDeg)) return fail('setCameraView', 'Parameter "rollDeg" must be a finite number.', [], study);
                    rollDeg = clampWithWarning(args.rollDeg, -180, 180, 'rollDeg', '°', warnings);
                }
                if (args.parallelProjection !== undefined && typeof args.parallelProjection !== 'boolean') {
                    return fail('setCameraView', 'Parameter "parallelProjection" must be a boolean.', [], study);
                }
                host.setCameraView({
                    ...(view !== undefined && { view }),
                    ...(rollDeg !== undefined && { rollDeg }),
                    ...(args.parallelProjection !== undefined && { parallelProjection: args.parallelProjection as boolean }),
                });
                host.syncUI();
                return succeed(
                    'setCameraView',
                    `Updated 3D camera${view ? ` (view: ${view})` : ''}.`,
                    {
                        ...(view !== undefined && { view }),
                        ...(rollDeg !== undefined && { rollDeg }),
                        ...(args.parallelProjection !== undefined && { parallelProjection: args.parallelProjection as boolean }),
                    },
                    warnings,
                    study
                );
            }

            case 'setLayout': {
                const layout = resolveLayout(args.layout);
                if (!layout) {
                    return fail('setLayout', `Invalid layout "${String(args.layout)}". Valid layouts: 3d, quad.`, [], study);
                }
                if (args.crosshairs !== undefined && typeof args.crosshairs !== 'boolean') {
                    return fail('setLayout', 'Parameter "crosshairs" must be a boolean.', [], study);
                }
                if (args.crosshairs === true && layout === '3d') {
                    warnings.push('Crosshairs only appear in "quad" (2x2) layout.');
                }
                host.setLayout(layout, args.crosshairs as boolean | undefined);
                host.syncUI();
                return succeed(
                    'setLayout',
                    `Switched layout to ${layout === 'quad' ? '2x2 quad MPR + 3D' : '3D only'}.`,
                    { layout, ...(args.crosshairs !== undefined && { crosshairs: args.crosshairs as boolean }) },
                    warnings,
                    study
                );
            }

            case 'goToSlice': {
                const orientation = resolveOrientation(args.orientation);
                if (!orientation) {
                    return fail('goToSlice', `Invalid orientation "${String(args.orientation)}". Valid orientations: ${VALID_ORIENTATIONS.join(', ')}.`, [], study);
                }
                const specified = [args.mm !== undefined, args.sliceIndex !== undefined, args.fraction !== undefined].filter(Boolean).length;
                if (specified !== 1) {
                    return fail('goToSlice', 'Provide exactly one of "mm", "sliceIndex", or "fraction".', [], study);
                }
                const info = sliceAxisInfo(study, orientation);
                let targetMm: number;
                if (args.mm !== undefined) {
                    if (!isFiniteNumber(args.mm)) return fail('goToSlice', 'Parameter "mm" must be a finite number.', [], study);
                    targetMm = clampWithWarning(args.mm, info.minMm, info.maxMm, `${orientation} position`, ' mm', warnings);
                } else if (args.sliceIndex !== undefined) {
                    if (!isFiniteNumber(args.sliceIndex) || !Number.isInteger(args.sliceIndex)) return fail('goToSlice', 'Parameter "sliceIndex" must be an integer.', [], study);
                    const clampedIdx = Math.round(clampWithWarning(args.sliceIndex, 0, info.count - 1, `${orientation} sliceIndex`, '', warnings));
                    targetMm = info.minMm + clampedIdx * info.step;
                } else {
                    if (!isFiniteNumber(args.fraction)) return fail('goToSlice', 'Parameter "fraction" must be a finite number in [0, 1].', [], study);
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
                    { orientation, mm: targetMm, sliceIndex: resolvedIndex, count: info.count, slicePointMm: point },
                    warnings,
                    study
                );
            }

            case 'setTurntable': {
                if (
                    args.playing === undefined &&
                    args.speed === undefined &&
                    args.direction === undefined &&
                    args.petMipCine === undefined
                ) {
                    return fail('setTurntable', 'Provide at least one of "playing", "speed", "direction", or "petMipCine".', [], study);
                }
                // Validate ALL parameters before any host mutation!
                if (args.petMipCine !== undefined && typeof args.petMipCine !== 'boolean') {
                    return fail('setTurntable', 'Parameter "petMipCine" must be a boolean.', [], study);
                }
                const patch: Partial<TurntableState> = {};
                if (args.speed !== undefined) {
                    if (!isFiniteNumber(args.speed)) return fail('setTurntable', 'Parameter "speed" must be a finite number.', [], study);
                    patch.speed = clampWithWarning(args.speed, TURNTABLE_SPEED_RANGE[0], TURNTABLE_SPEED_RANGE[1], 'Turntable speed', ' deg/s', warnings);
                }
                if (args.direction !== undefined) {
                    if (args.direction !== 1 && args.direction !== -1) {
                        return fail('setTurntable', 'Parameter "direction" must be 1 (clockwise) or -1 (anticlockwise).', [], study);
                    }
                    patch.direction = args.direction as TurntableDirection;
                }
                if (args.playing !== undefined) {
                    if (typeof args.playing !== 'boolean') return fail('setTurntable', 'Parameter "playing" must be a boolean.', [], study);
                    patch.playing = args.playing;
                }

                // All inputs validated — now apply mutations.
                if (args.petMipCine !== undefined) {
                    host.setPetMipCine(args.petMipCine);
                }
                if (Object.keys(patch).length > 0) host.setTurntable(patch);
                host.syncUI();
                const playing = host.isTurntablePlaying();
                const petMipCine = host.getPetMipCineState() !== null;
                return succeed(
                    'setTurntable',
                    `Turntable ${playing ? 'playing' : 'paused'}.`,
                    { playing, ...patch, petMipCine },
                    warnings,
                    study
                );
            }

            case 'setQuality': {
                if (
                    args.sampleDistanceFactor === undefined &&
                    args.jittering === undefined &&
                    args.autoAdjust === undefined &&
                    args.shading === undefined &&
                    args.lighting === undefined
                ) {
                    return fail('setQuality', 'Provide at least one quality or lighting setting.', [], study);
                }
                const opts: Parameters<CommandHost['setQuality']>[0] = {};
                if (args.sampleDistanceFactor !== undefined) {
                    if (!isFiniteNumber(args.sampleDistanceFactor)) {
                        return fail('setQuality', 'Parameter "sampleDistanceFactor" must be a finite number.', [], study);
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
                    if (typeof args.jittering !== 'boolean') return fail('setQuality', 'Parameter "jittering" must be a boolean.', [], study);
                    opts.jittering = args.jittering;
                }
                if (args.autoAdjust !== undefined) {
                    if (typeof args.autoAdjust !== 'boolean') return fail('setQuality', 'Parameter "autoAdjust" must be a boolean.', [], study);
                    opts.autoAdjust = args.autoAdjust;
                }
                const currentMode = host.captureSceneState(study).view.renderMode;
                if (args.shading !== undefined) {
                    if (typeof args.shading !== 'boolean') return fail('setQuality', 'Parameter "shading" must be a boolean.', [], study);
                    if (currentMode !== 'Composite') warnings.push(`Shading has no effect in ${currentMode} mode.`);
                    opts.shading = args.shading;
                }
                if (args.lighting !== undefined) {
                    if (!isPlainObject(args.lighting)) {
                        return fail('setQuality', 'Parameter "lighting" must be an object.', [], study);
                    }
                    const badLightKeys = Object.keys(args.lighting).filter((k) => !LIGHTING_KEYS.has(k));
                    if (badLightKeys.length > 0) {
                        return fail(
                            'setQuality',
                            `Unknown lighting parameter(s): ${badLightKeys.join(', ')}. Valid lighting parameters: ambient, diffuse, specular, specularPower.`,
                            [],
                            study
                        );
                    }
                    if (currentMode !== 'Composite') warnings.push(`Lighting has no effect in ${currentMode} mode.`);
                    const raw = args.lighting;
                    const lighting: Partial<LightingState> = {};
                    for (const key of ['ambient', 'diffuse', 'specular'] as const) {
                        if (raw[key] !== undefined) {
                            if (!isFiniteNumber(raw[key])) return fail('setQuality', `lighting.${key} must be a finite number.`, [], study);
                            lighting[key] = clampWithWarning(raw[key], 0, 1, `lighting.${key}`, '', warnings);
                        }
                    }
                    if (raw.specularPower !== undefined) {
                        if (!isFiniteNumber(raw.specularPower)) return fail('setQuality', 'lighting.specularPower must be a finite number.', [], study);
                        lighting.specularPower = clampWithWarning(raw.specularPower, 1, 100, 'lighting.specularPower', '', warnings);
                    }
                    opts.lighting = lighting;
                }
                host.setQuality(opts);
                host.syncUI();
                return succeed('setQuality', 'Updated rendering quality / lighting settings.', opts, warnings, study);
            }

            case 'cropToBox': {
                if (
                    args.enabled === undefined &&
                    args.corners === undefined &&
                    args.region === undefined &&
                    args.showHandles === undefined &&
                    args.reset === undefined
                ) {
                    return fail('cropToBox', 'Provide at least one of "enabled", "corners", "region", "showHandles", or "reset".', [], study);
                }
                if (args.enabled !== undefined && typeof args.enabled !== 'boolean') {
                    return fail('cropToBox', 'Parameter "enabled" must be a boolean.', [], study);
                }
                if (args.showHandles !== undefined && typeof args.showHandles !== 'boolean') {
                    return fail('cropToBox', 'Parameter "showHandles" must be a boolean.', [], study);
                }
                if (args.reset !== undefined && typeof args.reset !== 'boolean') {
                    return fail('cropToBox', 'Parameter "reset" must be a boolean.', [], study);
                }
                if (args.region !== undefined && args.corners !== undefined) {
                    return fail('cropToBox', 'Provide either "corners" or "region", not both.', [], study);
                }

                const b = combinedBounds(study);
                let corners: [Vec3, Vec3] | undefined;

                if (args.region !== undefined) {
                    const region = resolveCropRegion(args.region);
                    if (!region) {
                        return fail('cropToBox', `Unknown crop region "${String(args.region)}". Valid regions: ${VALID_CROP_REGIONS.join(', ')}.`, [], study);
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
                        return fail('cropToBox', 'Parameter "corners" must be two 3D LPS points [[x1, y1, z1], [x2, y2, z2]].', [], study);
                    }
                    const [c0, c1] = args.corners;
                    const lo: Vec3 = [Math.min(c0[0], c1[0]), Math.min(c0[1], c1[1]), Math.min(c0[2], c1[2])];
                    const hi: Vec3 = [Math.max(c0[0], c1[0]), Math.max(c0[1], c1[1]), Math.max(c0[2], c1[2])];
                    for (let a = 0; a < 3; a++) {
                        if (hi[a] < b[2 * a] || lo[a] > b[2 * a + 1]) {
                            return fail(
                                'cropToBox',
                                `Crop box lies outside study bounds along ${['X', 'Y', 'Z'][a]} ([${fmt(b[2 * a], 1)}, ${fmt(b[2 * a + 1], 1)}] mm).`,
                                [],
                                study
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
                            return fail('cropToBox', `Crop box has zero thickness along ${axisName} after clamping.`, [], study);
                        }
                    }
                    corners = [clampedLo, clampedHi];
                }

                const enabled = args.enabled !== undefined ? (args.enabled as boolean) : corners !== undefined ? true : undefined;
                const fits = host.setCropBox({
                    ...(enabled !== undefined && { enabled }),
                    ...(corners !== undefined && { corners }),
                    ...(args.showHandles !== undefined && { showHandles: args.showHandles as boolean }),
                    ...(args.reset === true && { reset: true }),
                });
                if (!fits) {
                    return fail('cropToBox', 'Crop box corners did not intersect the active volume.', warnings, study);
                }
                host.syncUI();
                const cropState = host.captureSceneState(study).crop;
                return succeed(
                    'cropToBox',
                    cropState.enabled ? 'Updated 3D cropping box.' : 'Disabled 3D cropping box.',
                    { enabled: cropState.enabled, corners: cropState.corners, showHandles: cropState.showHandles },
                    warnings,
                    study
                );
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
                    return fail('clipAlongAxis', 'Provide at least one clipping plane parameter.', [], study);
                }
                if (args.enabled !== undefined && typeof args.enabled !== 'boolean') {
                    return fail('clipAlongAxis', 'Parameter "enabled" must be a boolean.', [], study);
                }
                if (args.flipped !== undefined && typeof args.flipped !== 'boolean') {
                    return fail('clipAlongAxis', 'Parameter "flipped" must be a boolean.', [], study);
                }
                if (args.showHandle !== undefined && typeof args.showHandle !== 'boolean') {
                    return fail('clipAlongAxis', 'Parameter "showHandle" must be a boolean.', [], study);
                }
                if (args.reset !== undefined && typeof args.reset !== 'boolean') {
                    return fail('clipAlongAxis', 'Parameter "reset" must be a boolean.', [], study);
                }
                if (args.positionMm !== undefined && args.fraction !== undefined) {
                    return fail('clipAlongAxis', 'Provide either "positionMm" or "fraction", not both.', [], study);
                }

                const b = combinedBounds(study);
                const center: Vec3 = [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2];

                let axis: SnapAxis | undefined;
                if (args.axis !== undefined) {
                    axis = resolveAxis(args.axis);
                    if (!axis) return fail('clipAlongAxis', `Invalid axis "${String(args.axis)}". Valid axes: X, Y, Z.`, [], study);
                }

                let origin: Vec3 | undefined;
                let normal: Vec3 | undefined;
                if (axis !== undefined || args.positionMm !== undefined || args.fraction !== undefined) {
                    const targetAxis = axis ?? 'Z';
                    const a = AXIS_INDEX[targetAxis];
                    normal = [...AXIS_NORMALS[targetAxis]];
                    origin = [...center];
                    if (args.positionMm !== undefined) {
                        if (!isFiniteNumber(args.positionMm)) return fail('clipAlongAxis', 'Parameter "positionMm" must be a finite number.', [], study);
                        origin[a] = clampWithWarning(args.positionMm, b[2 * a], b[2 * a + 1], `Clip ${targetAxis} position`, ' mm', warnings);
                    } else if (args.fraction !== undefined) {
                        if (!isFiniteNumber(args.fraction)) return fail('clipAlongAxis', 'Parameter "fraction" must be a finite number in [0, 1].', [], study);
                        const frac = clampWithWarning(args.fraction, 0, 1, `Clip ${targetAxis} fraction`, '', warnings);
                        origin[a] = b[2 * a] + frac * (b[2 * a + 1] - b[2 * a]);
                    }
                }

                const enabled = args.enabled !== undefined ? (args.enabled as boolean) : origin !== undefined ? true : undefined;
                host.setClipPlane({
                    ...(enabled !== undefined && { enabled }),
                    ...(origin !== undefined && { origin }),
                    ...(normal !== undefined && { normal }),
                    ...(args.flipped !== undefined && { flipped: args.flipped as boolean }),
                    ...(args.showHandle !== undefined && { showHandle: args.showHandle as boolean }),
                    ...(args.reset === true && { reset: true }),
                });
                host.syncUI();
                const clipState = host.captureSceneState(study).clip;
                return succeed(
                    'clipAlongAxis',
                    clipState.enabled ? 'Updated 3D clipping plane.' : 'Disabled 3D clipping plane.',
                    { enabled: clipState.enabled, axis, origin: clipState.origin, normal: clipState.normal, flipped: clipState.flipped },
                    warnings,
                    study
                );
            }

            case 'addIsosurface': {
                const rawChannel = typeof args.channel === 'string' ? args.channel.trim().toUpperCase() : '';
                if (rawChannel !== 'PET' && rawChannel !== 'CT') {
                    return fail('addIsosurface', `Invalid channel "${String(args.channel)}". Valid channels: PET, CT.`, [], study);
                }
                const channel = rawChannel as IsoChannel;
                if (channel === 'CT' && !ctPresent) {
                    return fail('addIsosurface', 'Cannot add CT isosurface: this study has no CT channel.', [], study);
                }
                if (!isFiniteNumber(args.value)) {
                    return fail('addIsosurface', 'Parameter "value" must be a finite number.', [], study);
                }
                if (channel === 'PET' && study.pet.units !== 'SUVbw') {
                    warnings.push(`This PET scan is in ${study.pet.units} (not SUVbw); contoured iso-value in ${study.pet.units}.`);
                }
                const data = channel === 'PET' ? study.pet : study.ct!;
                const [lo, hi] = data.range;
                if (args.value <= lo || args.value >= hi) {
                    return fail(
                        'addIsosurface',
                        `Iso-value ${fmt(args.value)} ${data.units} is outside ${channel} range (${fmt(lo)} to ${fmt(hi)} ${data.units}).`,
                        warnings,
                        study
                    );
                }
                let color: string | undefined;
                if (args.color !== undefined) {
                    if (typeof args.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(args.color)) {
                        return fail('addIsosurface', 'Parameter "color" must be a 6-digit hex color like "#00a6d6".', [], study);
                    }
                    color = args.color.toLowerCase();
                }
                let opacity: number | undefined;
                if (args.opacity !== undefined) {
                    if (!isFiniteNumber(args.opacity)) return fail('addIsosurface', 'Parameter "opacity" must be a finite number.', [], study);
                    opacity = clampWithWarning(args.opacity, 0.05, 1, 'Isosurface opacity', '', warnings);
                }
                let representation: IsoRepresentation | undefined;
                if (args.representation !== undefined) {
                    if (args.representation !== 'surface' && args.representation !== 'wireframe') {
                        return fail('addIsosurface', 'Parameter "representation" must be "surface" or "wireframe".', [], study);
                    }
                    representation = args.representation;
                }
                if (args.visible !== undefined && typeof args.visible !== 'boolean') {
                    return fail('addIsosurface', 'Parameter "visible" must be a boolean.', [], study);
                }

                const created = await host.addIsosurface(channel, args.value, {
                    ...(color !== undefined && { color }),
                    ...(opacity !== undefined && { opacity }),
                    ...(representation !== undefined && { representation }),
                    ...(args.visible !== undefined && { visible: args.visible as boolean }),
                });
                host.syncUI();
                if (!created) {
                    return fail('addIsosurface', `No ${channel} isosurface mesh was produced at ${fmt(args.value)} ${data.units}.`, warnings, study);
                }
                return succeed(
                    'addIsosurface',
                    `Added ${channel} isosurface #${created.id} at ${fmt(created.value)} ${created.units} (${created.triangles} triangles).`,
                    created,
                    warnings,
                    study
                );
            }

            case 'removeIsosurface': {
                // Strictly validate all parameter types BEFORE deciding what to remove!
                if (args.all !== undefined && typeof args.all !== 'boolean') {
                    return fail('removeIsosurface', 'Parameter "all" must be a boolean.', [], study);
                }
                if (args.id !== undefined && (!isFiniteNumber(args.id) || !Number.isInteger(args.id) || args.id < 1)) {
                    return fail('removeIsosurface', 'Parameter "id" must be a positive integer.', [], study);
                }
                if (args.value !== undefined && !isFiniteNumber(args.value)) {
                    return fail('removeIsosurface', 'Parameter "value" must be a finite number.', [], study);
                }
                let channel: IsoChannel | undefined;
                if (args.channel !== undefined) {
                    const ch = typeof args.channel === 'string' ? args.channel.trim().toUpperCase() : '';
                    if (ch !== 'PET' && ch !== 'CT') {
                        return fail('removeIsosurface', `Invalid channel "${String(args.channel)}". Valid channels: PET, CT.`, [], study);
                    }
                    channel = ch;
                }
                if (args.value !== undefined && channel === undefined) {
                    return fail('removeIsosurface', 'Parameter "value" requires "channel" ("PET" or "CT").', [], study);
                }

                if ([args.all === true, args.id !== undefined, channel !== undefined].filter(Boolean).length > 1) {
                    return fail('removeIsosurface', 'Use only one of "id", "channel" (with optional "value"), or all: true.', [], study);
                }

                const existing = host.listIsosurfaces();
                if (args.all === true) {
                    const count = existing.length;
                    host.clearIsosurfaces();
                    host.syncUI();
                    return succeed('removeIsosurface', `Removed all ${count} isosurface(s).`, { removedCount: count }, warnings, study);
                }
                if (args.id !== undefined) {
                    const target = existing.find((s) => s.id === args.id);
                    if (!target) {
                        const ids = existing.map((s) => s.id).join(', ') || 'none';
                        return fail('removeIsosurface', `No isosurface with id ${args.id}. Active IDs: ${ids}.`, [], study);
                    }
                    host.removeIsosurface(target.id);
                    host.syncUI();
                    return succeed('removeIsosurface', `Removed ${target.channel} isosurface #${target.id}.`, { removedId: target.id }, warnings, study);
                }
                if (channel !== undefined) {
                    const targetValue = args.value as number | undefined;
                    const matches = existing.filter((s) => {
                        if (s.channel !== channel) return false;
                        if (targetValue !== undefined) {
                            return Math.abs(s.value - targetValue) <= Math.max(0.05, Math.abs(targetValue) * 0.01);
                        }
                        return true;
                    });
                    if (matches.length === 0) {
                        const desc = existing.map((s) => `#${s.id} (${s.channel} ${fmt(s.value)})`).join(', ') || 'none';
                        return fail('removeIsosurface', `No matching ${channel} isosurface found. Active surfaces: ${desc}.`, [], study);
                    }
                    for (const m of matches) host.removeIsosurface(m.id);
                    host.syncUI();
                    return succeed(
                        'removeIsosurface',
                        `Removed ${matches.length} ${channel} isosurface(s).`,
                        { removedIds: matches.map((m) => m.id) },
                        warnings,
                        study
                    );
                }
                return fail('removeIsosurface', 'Specify "id", "channel" (with optional "value"), or all: true.', [], study);
            }

            case 'setGradientOpacity': {
                if (typeof args.enabled !== 'boolean') {
                    return fail('setGradientOpacity', 'Parameter "enabled" must be a boolean.', [], study);
                }
                if (args.target !== undefined && (typeof args.target !== 'string' || !VALID_GRADIENT_TARGETS.includes(args.target as GradientTarget))) {
                    return fail('setGradientOpacity', `Invalid target "${String(args.target)}". Valid targets: ${VALID_GRADIENT_TARGETS.join(', ')}.`, [], study);
                }
                if (args.minGradPct !== undefined && !isFiniteNumber(args.minGradPct)) {
                    return fail('setGradientOpacity', 'Parameter "minGradPct" must be a finite number.', [], study);
                }
                if (args.maxGradPct !== undefined && !isFiniteNumber(args.maxGradPct)) {
                    return fail('setGradientOpacity', 'Parameter "maxGradPct" must be a finite number.', [], study);
                }
                if (args.minOpacity !== undefined && !isFiniteNumber(args.minOpacity)) {
                    return fail('setGradientOpacity', 'Parameter "minOpacity" must be a finite number.', [], study);
                }

                const current = host.captureSceneState(study).gradientOpacity;
                const patch: Partial<GradientOpacityState> = { enabled: args.enabled };
                if (args.target !== undefined) {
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
                    minGrad = clampWithWarning(args.minGradPct, GRAD_MIN_PCT_RANGE[0], GRAD_MIN_PCT_RANGE[1], 'minGradPct', '%', warnings);
                    patch.minGradPct = minGrad;
                }
                if (args.maxGradPct !== undefined) {
                    maxGrad = clampWithWarning(args.maxGradPct, GRAD_MAX_PCT_RANGE[0], GRAD_MAX_PCT_RANGE[1], 'maxGradPct', '%', warnings);
                    patch.maxGradPct = maxGrad;
                }
                if (minGrad >= maxGrad) {
                    maxGrad = Math.min(GRAD_MAX_PCT_RANGE[1], minGrad + 1);
                    minGrad = Math.min(GRAD_MIN_PCT_RANGE[1], Math.max(GRAD_MIN_PCT_RANGE[0], maxGrad - 1));
                    warnings.push(`Adjusted gradient band to ${fmt(minGrad, 1)}–${fmt(maxGrad, 1)}% so minGradPct < maxGradPct.`);
                    patch.minGradPct = minGrad;
                    patch.maxGradPct = maxGrad;
                }
                if (args.minOpacity !== undefined) {
                    patch.minOpacity = clampWithWarning(args.minOpacity, 0, 1, 'minOpacity', '', warnings);
                }
                host.setGradientOpacity(patch);
                host.syncUI();
                const appliedState = host.captureSceneState(study).gradientOpacity;
                return succeed(
                    'setGradientOpacity',
                    args.enabled ? 'Enabled gradient opacity modulation.' : 'Disabled gradient opacity modulation.',
                    appliedState,
                    warnings,
                    study
                );
            }

            case 'setThickSlab': {
                if (!isFiniteNumber(args.thicknessMm)) {
                    return fail('setThickSlab', 'Parameter "thicknessMm" must be a finite number in [0, 50].', [], study);
                }
                let mode: SlabMode | undefined;
                if (args.mode !== undefined) {
                    mode = resolveSlabMode(args.mode);
                    if (!mode) {
                        return fail('setThickSlab', `Invalid slab mode "${String(args.mode)}". Valid modes: ${VALID_SLAB_MODES.join(', ')}.`, [], study);
                    }
                }
                const thickness = clampWithWarning(args.thicknessMm, 0, MAX_SLAB_MM, 'Slab thickness', ' mm', warnings);
                if (host.captureSceneState(study).layout.layout === '3d' && thickness > 0) {
                    warnings.push('Thick slab only applies to 2D MPR views; switch to "quad" layout to view it.');
                }
                host.setThickSlab({ thickness, ...(mode !== undefined && { mode }) });
                host.syncUI();
                const slabState = host.captureSceneState(study).slab;
                return succeed(
                    'setThickSlab',
                    slabState.thickness > 0 ? `Set thick slab to ${slabState.mode} ${fmt(slabState.thickness, 1)} mm.` : 'Disabled thick slab (thin slices).',
                    { thicknessMm: slabState.thickness, mode: slabState.mode },
                    warnings,
                    study
                );
            }

            case 'applySavedPreset': {
                if (typeof args.preset !== 'string' || !args.preset.trim()) {
                    return fail('applySavedPreset', `Parameter "preset" is required. Available presets: ${CLINICAL_PRESET_NAMES.join(', ')}.`, [], study);
                }
                const preset = findClinicalPreset(args.preset);
                if (!preset) {
                    return fail('applySavedPreset', `Unknown preset "${args.preset}". Available presets: ${CLINICAL_PRESET_NAMES.join(', ')}.`, [], study);
                }
                const { state, applyCtPresetName } = adaptPresetForStudy(preset, study, warnings);
                host.batchRender(() => {
                    warnings.push(...host.applySceneState(state, study));
                    if (applyCtPresetName) host.applyCtPreset(applyCtPresetName);
                    if (preset.cameraView) host.setCameraView({ view: preset.cameraView });
                    if (preset.turntablePlaying !== undefined) host.setTurntable({ playing: preset.turntablePlaying });
                });
                host.syncUI();
                return succeed(
                    'applySavedPreset',
                    `Applied clinical preset "${preset.name}".`,
                    {
                        presetId: preset.id,
                        presetName: preset.name,
                        petRange: host.captureSceneState(study).pet.range,
                        threshold: host.captureSceneState(study).threshold,
                        ctPreset: applyCtPresetName ?? null,
                    },
                    warnings,
                    study
                );
            }
        }
    }

    const MUTATING_COMMANDS = new Set<CommandName>(
        COMMAND_SCHEMAS.filter((s) => s.mutates).map((s) => s.name)
    );

    const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

    const unknownCommand = (command: CommandName, study?: VolumeStudy) =>
        fail(
            command,
            `Unknown command "${String(command)}". Available commands: ${COMMAND_SCHEMAS.map((s) => s.name).join(', ')}.`,
            [],
            study
        );

    /** Run one command, turning a host exception or a study swapped mid-command into a failed result. */
    async function runGuarded(command: CommandName, args: unknown, study: VolumeStudy): Promise<{ result: CommandResult; threw: boolean }> {
        try {
            const result = await runValidatedCommand(command, args, study);
            if (host.getStudy() !== study) {
                return { result: fail(command, 'Another study was opened while the command was running.'), threw: false };
            }
            return { result, threw: false };
        } catch (err) {
            return { result: fail(command, `${command} failed unexpectedly: ${errorText(err)}`), threw: true };
        }
    }

    /** Put the scene back after a failure. Returns false (with a warning) if that did not work either. */
    async function rollBack(snapshot: UndoSnapshot, study: VolumeStudy, warnings: string[]): Promise<boolean> {
        if (host.getStudy() !== study) return false; // the snapshot belongs to a study that is no longer open
        try {
            warnings.push(...(await restoreSnapshot(snapshot, study)).warnings);
            return true;
        } catch (err) {
            warnings.push(`The previous view could not be fully restored: ${errorText(err)}`);
            return false;
        }
    }

    // Commands can be async (isosurfaces), so they run one at a time: overlapping calls would mix up their snapshots.
    let queue: Promise<unknown> = Promise.resolve();
    function enqueue<T>(job: () => Promise<T>): Promise<T> {
        const run = queue.then(job);
        queue = run.catch(() => undefined);
        return run;
    }

    async function executeNow(rawCommand: CommandName | 'startTurntable', rawArgs: Record<string, unknown>): Promise<CommandResult> {
        const command = normalizeCommandName(rawCommand);
        const study = host.getStudy();
        if (!SCHEMA_MAP.has(command)) return unknownCommand(command, study);
        if (!study) return fail(command, 'No study is loaded.');

        const snapshot = MUTATING_COMMANDS.has(command) ? captureSnapshot(study, command) : null;
        const { result, threw } = await runGuarded(command, rawArgs ?? {}, study);
        if (snapshot && threw) await rollBack(snapshot, study, result.warnings);
        if (snapshot && result.ok) {
            pushSnapshot(snapshot);
            result.sceneSummary = buildSceneSummary(study);
        }
        return result;
    }

    async function executeBatchNow(calls: CommandCall[], options: BatchOptions): Promise<BatchResult> {
        const reject = (error: string, failedIndex?: number): BatchResult => ({
            ok: false,
            results: [],
            warnings: [],
            error,
            ...(failedIndex !== undefined && { failedIndex, rolledBack: false }),
        });
        if (!Array.isArray(calls) || calls.length === 0) return reject('Batch requires a non-empty list of commands.');
        const malformed = calls.findIndex((c) => !isPlainObject(c) || typeof c.command !== 'string');
        if (malformed >= 0) return reject(`Command #${malformed} must be an object like { command, args }.`, malformed);
        // A batch is one undo step, so stepping back through the history from inside it has no clear meaning.
        const undoIndex = calls.findIndex((c) => c.command === 'undo');
        if (undoIndex >= 0) return reject('"undo" cannot be part of a batch; call it on its own.', undoIndex);
        const study = host.getStudy();
        if (!study) return reject('No study is loaded.');

        const normalized = calls.map((c) => ({
            command: normalizeCommandName(c.command),
            args: c.args === undefined ? {} : c.args,
        }));
        const label =
            options.label ??
            (normalized.length === 1 ? normalized[0].command : `batch (${normalized.map((c) => c.command).join(', ')})`);
        const hasMutating = normalized.some((c) => MUTATING_COMMANDS.has(c.command));
        const preSnapshot = hasMutating ? captureSnapshot(study, label) : null;

        const results: CommandResult[] = [];
        const warnings: string[] = [];
        let mutated = false;

        for (let i = 0; i < normalized.length; i++) {
            const { command, args } = normalized[i];
            const { result, threw } = SCHEMA_MAP.has(command)
                ? await runGuarded(command, args, study)
                : { result: unknownCommand(command, study), threw: false };
            results.push(result);
            warnings.push(...result.warnings);

            if (!result.ok) {
                const rolledBack = preSnapshot !== null && (mutated || threw) && (await rollBack(preSnapshot, study, warnings));
                return {
                    ok: false,
                    results,
                    warnings,
                    error: `Command #${i} (${command}) failed: ${result.error}`,
                    failedIndex: i,
                    rolledBack,
                    ...(host.getStudy() === study && { sceneSummary: buildSceneSummary(study) }),
                };
            }
            if (MUTATING_COMMANDS.has(command)) mutated = true;
        }

        if (preSnapshot) pushSnapshot(preSnapshot);
        return {
            ok: true,
            results,
            warnings,
            ...(preSnapshot && { undoLabel: label }),
            sceneSummary: buildSceneSummary(study),
        };
    }

    const execute: CommandApi['execute'] = (command, args = {}) => enqueue(() => executeNow(command, args));
    const executeBatch: CommandApi['executeBatch'] = (calls, options = {}) => enqueue(() => executeBatchNow(calls, options));

    return {
        execute,
        executeCommand: execute,
        executeBatch,
        undo: () => execute('undo'),
        describeStudy: () => execute('describeStudy') as Promise<CommandResult<StudyDescription>>,
        describeScene: () => execute('describeScene') as Promise<CommandResult<SceneDescription>>,
        getUndoStack: () => undoStack.map(({ label, timestamp }) => ({ label, timestamp })),
        getUndoDepth: () => undoStack.length,
        clearHistory: () => {
            undoStack.length = 0;
        },
        schemas: COMMAND_SCHEMAS,
    };
}

export { CLINICAL_PRESETS, CLINICAL_PRESET_NAMES, findClinicalPreset };
export type { CommandHost, PetMipCineSavedState, UndoSnapshot };
