// Shared contract between M1 (CommandLayer), M2 (Chat UI + Context Builder), and M3 (LLM Client)

import type { SceneState } from '../state/serialization';

export interface CommandCall {
    name: string;
    args?: Record<string, unknown>;
}

export interface CommandResult {
    ok: boolean;
    command: string;
    /** Plain clinical words for the action log, e.g. "CT preset -> Lung" */
    summary: string;
    /** Non-fatal clamping or approximation notices */
    warnings: string[];
    /** Readable error so the LLM can self-correct */
    error?: string;
    data?: unknown;
}

export interface BatchResult {
    ok: boolean;
    summary: string;
    results: CommandResult[];
    /** History entry ID that can be passed to undo() */
    undoId: number | null;
}

export interface CommandSchema {
    name: string;
    description: string;
    parameters: {
        type: 'object';
        properties: Record<string, unknown>;
        required?: string[];
    };
}

export interface HistoryEntry {
    id: number;
    timestamp: number;
    label: string;
    calls: CommandCall[];
    snapshot?: SceneState;
}

/** Anonymized study + scene context sent to the LLM (no pixel data, no patient identifiers). */
export interface CopilotContext {
    study: {
        petUnits: string;
        petRange: [number, number];
        ctLoaded: boolean;
        ctRangeHU?: [number, number];
        sameFrameAsPet?: boolean;
        boundsMm: [[number, number], [number, number], [number, number]];
    };
    scene: Record<string, unknown>;
    activeFilters: string[];
    measurements: {
        distances: number;
        angles: number;
        vois: Array<{ name: string; summary: string }>;
        hasProfile: boolean;
    };
    isosurfaces: Array<{ id: number; channel: string; value: number; units: string; visible: boolean }>;
    presets: string[];
    commands: readonly CommandSchema[];
}

/** Contract implemented by M1 (and stubbed in M2 until M1 merges). */
export interface CommandLayer {
    execute(name: string, args?: Record<string, unknown>): Promise<CommandResult>;
    runBatch(calls: CommandCall[], label?: string): Promise<BatchResult>;
    undo(entryId?: number): Promise<CommandResult>;
    canUndo(): boolean;
    getHistory(): readonly HistoryEntry[];
    describeScene(): Record<string, unknown> | null;
    getSchemas(): readonly CommandSchema[];
    getPresetNames(): string[];
}

export interface ChatTurn {
    role: 'user' | 'assistant';
    text: string;
}

export interface LlmResponse {
    /** Tool calls the model wants to execute */
    calls: CommandCall[];
    /** Assistant message shown to the user */
    reply: string;
}

/** Contract implemented by M2's mock LLM and replaced by M3's real Gemini/local client. */
export interface LlmProvider {
    readonly name: string;
    send(prompt: string, context: CopilotContext, history: readonly ChatTurn[]): Promise<LlmResponse>;
}
