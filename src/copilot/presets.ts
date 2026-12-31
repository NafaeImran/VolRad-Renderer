import { COLOR_MAPS, CT_COLOR_MAPS } from '../render/transferFunctions.ts';
import { CT_WL_PRESETS } from '../Tools/ct_window_level.ts';
import type { PartialSceneState } from '../state/serialization.ts';
import type { CameraView } from '../Tools/orientation_cube.ts';

export interface ClinicalPreset {
    id: string;
    name: string;
    aliases: readonly string[];
    description: string;
    /** Whether this preset is designed for a PET/CT study (still applies PET settings if CT is absent). */
    requiresCt: boolean;
    /** Whether the preset's PET display range / threshold numbers are calibrated in SUVbw. */
    usesSuvScale: boolean;
    /** Optional CT window/level preset name from CT_WL_PRESETS (ensures the exact 3D HU opacity curve). */
    ctPreset?: string;
    /** Optional anatomical camera preset to snap to when applying the preset. */
    cameraView?: CameraView;
    /** Optional turntable playback state to apply after restoring the scene state. */
    turntablePlaying?: boolean;
    /** PartialSceneState applied through applySceneState(). */
    state: PartialSceneState;
}

function petColorEditor(presetName: string) {
    const map = COLOR_MAPS.find((c) => c.name === presetName) ?? COLOR_MAPS[0];
    return {
        presetName: map.name,
        stops: map.stops.map((s) => ({ ...s })),
        invert: false,
        logScale: false,
    };
}

function ctColorEditor(presetName: string) {
    const map = CT_COLOR_MAPS.find((c) => c.name === presetName) ?? CT_COLOR_MAPS[0];
    return {
        presetName: map.name,
        stops: map.stops.map((s) => ({ ...s })),
        invert: false,
        logScale: false,
    };
}

function ctPresetWindow(name: string): { window: number; level: number } {
    const preset = CT_WL_PRESETS.find((p) => p.name === name) ?? CT_WL_PRESETS[0];
    return { window: preset.window, level: preset.level };
}

export const CLINICAL_PRESETS: readonly ClinicalPreset[] = [
    {
        id: 'lesion-survey-mip',
        name: 'Lesion Survey MIP',
        aliases: ['lesion survey mip', 'pet mip', 'mip survey', 'whole body mip', 'mip'],
        description:
            'Inverted-grayscale PET Maximum Intensity Projection from an anterior view for rapid whole-body hypermetabolic lesion screening.',
        requiresCt: false,
        usesSuvScale: true,
        cameraView: 'A',
        turntablePlaying: false,
        state: {
            layout: { layout: '3d' },
            view: { renderMode: 'MIP', shading: false },
            channels: { showPet: true, showCt: false, petBlend: 1 },
            pet: {
                fullRange: false,
                range: [0, 10],
                colorMap: petColorEditor('Inverted Grayscale'),
                flatOpacity: true,
            },
            threshold: { enabled: false },
            gradientOpacity: { enabled: false },
            overlays: { legend: true },
        },
    },
    {
        id: 'lung-pet-hotspots',
        name: 'Lung + PET Hotspots',
        aliases: ['lung + pet hotspots', 'lung pet hotspots', 'lung', 'lungs', 'thorax', 'pulmonary'],
        description:
            'Composite PET/CT fusion with CT Lung window (W 1500 / L -600 HU) and PET hotspot isolation above SUV 2.5.',
        requiresCt: true,
        usesSuvScale: true,
        ctPreset: 'Lung',
        state: {
            layout: { layout: '3d' },
            view: { renderMode: 'Composite', shading: true },
            channels: { showPet: true, showCt: true, petBlend: 0.55 },
            pet: {
                fullRange: false,
                range: [0, 10],
                colorMap: petColorEditor('Hot Iron'),
                flatOpacity: false,
            },
            ct: {
                colorMap: 'Grayscale',
                colorEditor: ctColorEditor('Grayscale'),
                ...ctPresetWindow('Lung'),
                opacity: null,
            },
            threshold: { enabled: true, mode: 'absolute', value: 2.5 },
            gradientOpacity: { enabled: false },
            overlays: { legend: true },
        },
    },
    {
        id: 'bone-context',
        name: 'Bone Context',
        aliases: ['bone context', 'bone', 'skeletal', 'skeleton', 'osseous'],
        description:
            'Composite PET/CT fusion emphasizing skeletal CT anatomy (W 2000 / L 500 HU) to localize osseous uptake.',
        requiresCt: true,
        usesSuvScale: true,
        ctPreset: 'Bone',
        state: {
            layout: { layout: '3d' },
            view: { renderMode: 'Composite', shading: true },
            channels: { showPet: true, showCt: true, petBlend: 0.45 },
            pet: {
                fullRange: false,
                range: [0, 12],
                colorMap: petColorEditor('Hot Iron'),
                flatOpacity: false,
            },
            ct: {
                colorMap: 'Bone',
                colorEditor: ctColorEditor('Bone'),
                ...ctPresetWindow('Bone'),
                opacity: null,
            },
            threshold: { enabled: false },
            gradientOpacity: { enabled: false },
            overlays: { legend: true },
        },
    },
    {
        id: 'soft-tissue-fusion',
        name: 'Soft Tissue Fusion',
        aliases: ['soft tissue fusion', 'soft tissue', 'mediastinum', 'standard fusion', 'fusion'],
        description:
            'Balanced 50/50 PET/CT composite fusion using CT Soft Tissue window (W 400 / L 40 HU) and Hot Iron PET.',
        requiresCt: true,
        usesSuvScale: true,
        ctPreset: 'Soft Tissue',
        state: {
            layout: { layout: '3d' },
            view: { renderMode: 'Composite', shading: true },
            channels: { showPet: true, showCt: true, petBlend: 0.5 },
            pet: {
                fullRange: false,
                range: [0, 10],
                colorMap: petColorEditor('Hot Iron'),
                flatOpacity: false,
            },
            ct: {
                colorMap: 'Grayscale',
                colorEditor: ctColorEditor('Grayscale'),
                ...ctPresetWindow('Soft Tissue'),
                opacity: null,
            },
            threshold: { enabled: false },
            gradientOpacity: { enabled: false },
            overlays: { legend: true },
        },
    },
    {
        id: 'brain-metabolism',
        name: 'Brain Metabolism',
        aliases: ['brain metabolism', 'brain', 'neuro', 'cerebral'],
        description:
            'High-contrast NIH / PET-20 metabolic color scale (SUV 0–15) fused over CT Brain window (W 80 / L 40 HU).',
        requiresCt: true,
        usesSuvScale: true,
        ctPreset: 'Brain',
        state: {
            layout: { layout: '3d' },
            view: { renderMode: 'Composite', shading: true },
            channels: { showPet: true, showCt: true, petBlend: 0.65 },
            pet: {
                fullRange: false,
                range: [0, 15],
                colorMap: petColorEditor('NIH / PET-20'),
                flatOpacity: false,
            },
            ct: {
                colorMap: 'Grayscale',
                colorEditor: ctColorEditor('Grayscale'),
                ...ctPresetWindow('Brain'),
                opacity: null,
            },
            threshold: { enabled: false },
            gradientOpacity: { enabled: false },
            overlays: { legend: true },
        },
    },
    {
        id: 'liver-survey',
        name: 'Liver Survey',
        aliases: ['liver survey', 'liver', 'hepatic', 'abdomen'],
        description:
            'Tight PET display range (SUV 0–8) fused with CT Liver window (W 150 / L 30 HU) to highlight hepatic uptake differences.',
        requiresCt: true,
        usesSuvScale: true,
        ctPreset: 'Liver',
        state: {
            layout: { layout: '3d' },
            view: { renderMode: 'Composite', shading: true },
            channels: { showPet: true, showCt: true, petBlend: 0.55 },
            pet: {
                fullRange: false,
                range: [0, 8],
                colorMap: petColorEditor('Hot Iron'),
                flatOpacity: false,
            },
            ct: {
                colorMap: 'Grayscale',
                colorEditor: ctColorEditor('Grayscale'),
                ...ctPresetWindow('Liver'),
                opacity: null,
            },
            threshold: { enabled: false },
            gradientOpacity: { enabled: false },
            overlays: { legend: true },
        },
    },
    {
        id: 'diagnostic-2x2',
        name: '2x2 Diagnostic Review',
        aliases: ['2x2 diagnostic review', '2x2', 'quad', 'quad review', 'mpr review', 'diagnostic review'],
        description:
            '2x2 linked MPR (axial, coronal, sagittal) + 3D layout with crosshairs, hover probe, thin slices, and balanced PET/CT fusion.',
        requiresCt: false,
        usesSuvScale: true,
        ctPreset: 'Soft Tissue',
        state: {
            layout: { layout: 'quad' },
            slab: { thickness: 0, mode: 'MIP' },
            view: { renderMode: 'Composite', shading: true },
            channels: { showPet: true, showCt: true, petBlend: 0.5 },
            pet: {
                fullRange: false,
                range: [0, 10],
                colorMap: petColorEditor('Hot Iron'),
                flatOpacity: false,
            },
            ct: {
                colorMap: 'Grayscale',
                colorEditor: ctColorEditor('Grayscale'),
                ...ctPresetWindow('Soft Tissue'),
                opacity: null,
            },
            threshold: { enabled: false },
            overlays: { legend: true, crosshairs: true, hoverProbe: true },
        },
    },
];

export const CLINICAL_PRESET_NAMES: readonly string[] = CLINICAL_PRESETS.map((p) => p.name);

function normalizeKey(value: string): string {
    return value.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
}

/** Find a curated clinical preset by id, name, or alias (case- and separator-insensitive). */
export function findClinicalPreset(query: string): ClinicalPreset | undefined {
    const target = normalizeKey(query);
    if (!target) return undefined;
    return CLINICAL_PRESETS.find(
        (preset) =>
            normalizeKey(preset.id) === target ||
            normalizeKey(preset.name) === target ||
            preset.aliases.some((alias) => normalizeKey(alias) === target)
    );
}
