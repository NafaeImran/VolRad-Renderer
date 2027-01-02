// Shared M2/M3 types built directly over M1's CommandApi contract

import type {
    BatchResult,
    CommandApi,
    CommandCall,
    CommandResult,
    CommandSchema,
    SceneDescription,
    StudyDescription,
} from './commandApi';

export type {
    BatchResult,
    CommandApi,
    CommandCall,
    CommandResult,
    CommandSchema,
    SceneDescription,
    StudyDescription,
};

/** Anonymized study + scene context sent to the LLM (no pixel data, no patient identifiers). */
export interface CopilotContext {
    study: StudyDescription;
    scene: SceneDescription;
    activeFilters: string[];
    measurements: {
        distances: number;
        angles: number;
        vois: Array<{ name: string; summary: string }>;
        hasProfile: boolean;
    };
    presets: readonly string[];
    commands: readonly CommandSchema[];
}

export interface ChatTurn {
    role: 'user' | 'assistant';
    text: string;
}

export interface LlmResponse {
    /** Tool calls the model wants to execute via M1 CommandApi */
    calls: CommandCall[];
    /** Assistant message shown to the user */
    reply: string;
}

/** Contract implemented by M2's offline mock LLM and replaced by M3's real Gemini/local client. */
export interface LlmProvider {
    readonly name: string;
    send(prompt: string, context: CopilotContext, history: readonly ChatTurn[]): Promise<LlmResponse>;
}
