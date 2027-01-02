// Anonymized context builder + active-filter detector (zero pixel data, zero patient PHI)

import type { SceneState } from '../state/serialization';
import { hasCT, worldBounds, type VolumeStudy } from '../volume/VolumeStudy';
import type { CommandLayer, CopilotContext } from './types';

export interface ActiveFilterInput {
    petUnits: string;
    thresholdEnabled: boolean;
    thresholdLabel: string;
    cropEnabled: boolean;
    clipEnabled: boolean;
    clipAxis?: string;
    gradientEnabled: boolean;
    gradientLabel?: string;
    slabThicknessMm?: number;
    slabMode?: string;
}

// Plain-language list of active filters that hide or alter voxels (for the safety banner & LLM context)
export function getActiveFilters(input: ActiveFilterInput): string[] {
    const list: string[] = [];
    if (input.thresholdEnabled) {
        const detail = input.thresholdLabel && input.thresholdLabel !== 'Off'
            ? input.thresholdLabel
            : input.petUnits;
        list.push(`Hiding PET below ${detail.replace(/^≥\s*/, '')}`);
    }
    if (input.cropEnabled) list.push('Cropping box active');
    if (input.clipEnabled) list.push(`Clipped (${input.clipAxis || 'plane'})`);
    if (input.gradientEnabled) list.push(`Gradient opacity${input.gradientLabel ? ` (${input.gradientLabel})` : ''}`);
    if (input.slabThicknessMm && input.slabThicknessMm > 0) {
        list.push(`Thick slab ${input.slabThicknessMm} mm ${input.slabMode ?? 'MIP'}`);
    }
    return list;
}

function combinedBounds(study: VolumeStudy): [[number, number], [number, number], [number, number]] {
    const b = worldBounds(study.pet.geometry);
    if (hasCT(study)) {
        const cb = worldBounds(study.ct.geometry);
        for (let a = 0; a < 3; a++) {
            b[2 * a] = Math.min(b[2 * a], cb[2 * a]);
            b[2 * a + 1] = Math.max(b[2 * a + 1], cb[2 * a + 1]);
        }
    }
    return [
        [Number(b[0].toFixed(1)), Number(b[1].toFixed(1))],
        [Number(b[2].toFixed(1)), Number(b[3].toFixed(1))],
        [Number(b[4].toFixed(1)), Number(b[5].toFixed(1))],
    ];
}

export interface ContextSources {
    getStudy(): VolumeStudy | undefined;
    captureScene(): SceneState;
    getActiveFilters(): string[];
    getVoiSummaries(): Array<{ name: string; summary: string }>;
    getIsosurfaces(): Array<{ id: number; channel: string; value: number; units: string; visible: boolean }>;
}

// Assemble the strictly anonymized JSON payload sent to the LLM (no patient name/ID/DOB, no pixel arrays)
export function buildCopilotContext(
    sources: ContextSources,
    commandLayer: CommandLayer
): CopilotContext | null {
    const study = sources.getStudy();
    if (!study) return null;

    const snap = sources.captureScene();
    const ct = hasCT(study);
    const sceneFromM1 = commandLayer.describeScene();

    const fallbackScene: Record<string, unknown> = {
        renderMode: snap.view.renderMode,
        shading: snap.view.shading,
        layout: snap.layout.layout,
        showPet: snap.channels.showPet,
        showCt: ct ? !!snap.channels.showCt : false,
        fusionPetShare: Math.round(snap.channels.petBlend * 100),
        suvWindow: [Number(snap.pet.range[0].toFixed(2)), Number(snap.pet.range[1].toFixed(2))],
        ...(ct && snap.ct && {
            ctWindow: Math.round(snap.ct.window),
            ctLevel: Math.round(snap.ct.level),
        }),
        threshold: snap.threshold,
        cropEnabled: snap.crop.enabled,
        clipEnabled: snap.clip.enabled,
    };

    return {
        study: {
            petUnits: study.pet.units,
            petRange: [Number(study.pet.range[0].toFixed(2)), Number(study.pet.range[1].toFixed(2))],
            ctLoaded: ct,
            ...(ct && {
                ctRangeHU: [Math.round(study.ct.range[0]), Math.round(study.ct.range[1])],
                sameFrameAsPet: study.ct.metadata.sameFrameAsPet === 'yes',
            }),
            boundsMm: combinedBounds(study),
        },
        scene: sceneFromM1 ?? fallbackScene,
        activeFilters: sources.getActiveFilters(),
        measurements: {
            distances: snap.measurements.distances.length,
            angles: snap.measurements.angles.length,
            vois: sources.getVoiSummaries(),
            hasProfile: snap.measurements.profile !== null,
        },
        isosurfaces: sources.getIsosurfaces(),
        presets: commandLayer.getPresetNames(),
        commands: commandLayer.getSchemas(),
    };
}
