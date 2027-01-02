// Anonymized context builder + active-filter detector (zero pixel data, zero patient PHI)

import { COMMAND_SCHEMAS, type CommandApi } from './commandApi';
import { CLINICAL_PRESET_NAMES } from './presets';
import type { CopilotContext } from './types';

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

export interface ContextSources {
    getActiveFilters(): string[];
    getMeasurementSummary(): {
        distances: number;
        angles: number;
        vois: Array<{ name: string; summary: string }>;
        hasProfile: boolean;
    };
}

// Assemble the strictly anonymized JSON payload sent to the LLM using M1's describeStudy & describeScene
export async function buildCopilotContext(
    sources: ContextSources,
    commandApi: CommandApi
): Promise<CopilotContext | null> {
    const [studyRes, sceneRes] = await Promise.all([
        commandApi.describeStudy(),
        commandApi.describeScene(),
    ]);
    if (!studyRes.ok || !studyRes.applied || !sceneRes.ok || !sceneRes.applied) {
        return null;
    }

    return {
        study: studyRes.applied,
        scene: sceneRes.applied,
        activeFilters: sources.getActiveFilters(),
        measurements: sources.getMeasurementSummary(),
        presets: CLINICAL_PRESET_NAMES,
        commands: COMMAND_SCHEMAS,
    };
}
