// Offline mock LLM + stub CommandLayer so M2's full UI loop works before M1 & M3 land

import type {
    BatchResult,
    ChatTurn,
    CommandCall,
    CommandLayer,
    CommandResult,
    CommandSchema,
    CopilotContext,
    HistoryEntry,
    LlmProvider,
    LlmResponse,
} from './types';

// Draft schemas matching Phase 2 Plan Table 2 (replaced by M1's real schemas once merged)
const STUB_SCHEMAS: readonly CommandSchema[] = [
    {
        name: 'setRenderMode',
        description: 'Set 3D render mode (Composite, MIP, MinIP, Average, Additive).',
        parameters: { type: 'object', properties: { mode: { type: 'string' } }, required: ['mode'] },
    },
    {
        name: 'setSuvWindow',
        description: 'Set PET display range [min, max] in SUV.',
        parameters: { type: 'object', properties: { min: { type: 'number' }, max: { type: 'number' } }, required: ['min', 'max'] },
    },
    {
        name: 'setSuvThreshold',
        description: 'Isolate PET uptake above a cutoff or turn thresholding off.',
        parameters: { type: 'object', properties: { enabled: { type: 'boolean' }, value: { type: 'number' } }, required: ['enabled'] },
    },
    {
        name: 'applyCtPreset',
        description: 'Apply a CT window/level preset (Lung, Soft Tissue, Bone, Brain, Liver, Default).',
        parameters: { type: 'object', properties: { preset: { type: 'string' } }, required: ['preset'] },
    },
    {
        name: 'setFusion',
        description: 'Set PET/CT fusion share (0–100% PET).',
        parameters: { type: 'object', properties: { petPercent: { type: 'number' } }, required: ['petPercent'] },
    },
    {
        name: 'setCameraView',
        description: 'Snap camera to A, P, L, R, S, I or reset.',
        parameters: { type: 'object', properties: { view: { type: 'string' } }, required: ['view'] },
    },
    {
        name: 'setLayout',
        description: 'Switch between 3d and quad (2×2) layout.',
        parameters: { type: 'object', properties: { layout: { type: 'string' } }, required: ['layout'] },
    },
    {
        name: 'addIsosurface',
        description: 'Extract a 3D contour surface on PET or CT.',
        parameters: { type: 'object', properties: { channel: { type: 'string' }, value: { type: 'number' } }, required: ['channel', 'value'] },
    },
    {
        name: 'undo',
        description: 'Restore the scene to the snapshot before the last command.',
        parameters: { type: 'object', properties: {} },
    },
];

const STUB_PRESETS = [
    'lesion survey MIP',
    'lung + PET hotspots',
    'bone context',
    'soft tissue fusion',
];

function summarizeStubCall(call: CommandCall): string {
    const a = call.args ?? {};
    switch (call.name) {
        case 'setRenderMode': return `Render mode → ${a.mode}`;
        case 'setSuvWindow': return `SUV range ${a.min}–${a.max}`;
        case 'setSuvThreshold': return a.enabled ? `SUV threshold ≥ ${a.value ?? 2.5}` : 'SUV threshold off';
        case 'applyCtPreset': return `CT preset → ${a.preset}`;
        case 'setFusion': return `Fusion → ${a.petPercent}% PET`;
        case 'setCameraView': return a.view === 'reset' ? 'Camera reset' : `Camera → ${a.view}`;
        case 'setLayout': return `Layout → ${a.layout === 'quad' ? '2×2' : '3D'}`;
        case 'addIsosurface': return `Isosurface ${a.channel} @ ${a.value}`;
        default: return `${call.name}(${JSON.stringify(a)})`;
    }
}

/**
 * Placeholder CommandLayer used while M1 is being built in parallel.
 * Logs calls, simulates validation/undo history, and is swapped 1-for-1 when M1 merges.
 */
export function createStubCommandLayer(): CommandLayer {
    const history: HistoryEntry[] = [];
    let nextId = 1;

    const runOne = (call: CommandCall): CommandResult => ({
        ok: true,
        command: call.name,
        summary: summarizeStubCall(call),
        warnings: ['Mock mode: connect M1 CommandLayer to apply changes to the renderer.'],
    });

    return {
        async execute(name, args = {}) {
            const call = { name, args };
            const res = runOne(call);
            history.push({ id: nextId++, timestamp: Date.now(), label: res.summary, calls: [call] });
            return res;
        },

        async runBatch(calls, label) {
            const results = calls.map(runOne);
            const summary = label || results.map((r) => r.summary).join(' · ');
            const entry: HistoryEntry = { id: nextId++, timestamp: Date.now(), label: summary, calls };
            history.push(entry);
            return { ok: true, summary, results, undoId: entry.id };
        },

        async undo(entryId) {
            if (history.length === 0) {
                return { ok: false, command: 'undo', summary: 'Nothing to undo.', warnings: [], error: 'Nothing to undo.' };
            }
            const idx = entryId !== undefined ? history.findIndex((h) => h.id === entryId) : history.length - 1;
            const [removed] = idx >= 0 ? history.splice(idx, 1) : [history.pop()!];
            return { ok: true, command: 'undo', summary: `Undid: ${removed.label}`, warnings: [] };
        },

        canUndo: () => history.length > 0,
        getHistory: () => history,
        describeScene: () => null,
        getSchemas: () => STUB_SCHEMAS,
        getPresetNames: () => [...STUB_PRESETS],
    };
}

/**
 * Deterministic offline fake LLM for M2 testing (handles English + Roman Urdu prompts).
 * Replaced by Gemini / local LLM in M3 without changing CopilotChat.
 */
export function createMockLlm(): LlmProvider {
    return {
        name: 'Mock LLM (offline)',
        async send(prompt: string, context: CopilotContext, _history: readonly ChatTurn[]): Promise<LlmResponse> {
            const q = prompt.trim().toLowerCase();
            // small delay so the loading state is visible while testing
            await new Promise((r) => window.setTimeout(r, 180));

            const calls: CommandCall[] = [];
            const notes: string[] = [];

            // detect Roman Urdu cues so replies mirror the user's style
            const isUrdu = /\b(karo|kar do|dikhao|dekho|lagao|hatao|mein|ko|aur|pe)\b/.test(q);

            if (/\b(lung|lungs|phephre)\b/.test(q)) {
                calls.push({ name: 'applyCtPreset', args: { preset: 'Lung' } });
                notes.push('CT Lung window');
            } else if (/\b(bone|bones|haddi|skeleton)\b/.test(q)) {
                calls.push({ name: 'applyCtPreset', args: { preset: 'Bone' } });
                notes.push('CT Bone window');
            } else if (/\b(liver|jigar)\b/.test(q)) {
                calls.push({ name: 'applyCtPreset', args: { preset: 'Liver' } });
                notes.push('CT Liver window');
            } else if (/\b(brain|dimagh)\b/.test(q)) {
                calls.push({ name: 'applyCtPreset', args: { preset: 'Brain' } });
                notes.push('CT Brain window');
            } else if (/\b(soft tissue)\b/.test(q)) {
                calls.push({ name: 'applyCtPreset', args: { preset: 'Soft Tissue' } });
                notes.push('CT Soft Tissue window');
            }

            if (/\b(mip|lesion survey)\b/.test(q)) {
                calls.push({ name: 'setRenderMode', args: { mode: 'MIP' } });
                notes.push('MIP mode');
            } else if (/\b(composite)\b/.test(q)) {
                calls.push({ name: 'setRenderMode', args: { mode: 'Composite' } });
                notes.push('Composite mode');
            }

            const threshMatch = q.match(/(?:threshold|above|upar|cutoff)\s*(?:of|at|pe)?\s*(\d+(?:\.\d+)?)/);
            if (threshMatch) {
                const value = Number(threshMatch[1]);
                calls.push({ name: 'setSuvThreshold', args: { enabled: true, value } });
                notes.push(`SUV threshold ≥ ${value}`);
            } else if (/\b(clear threshold|threshold off|threshold hatao)\b/.test(q)) {
                calls.push({ name: 'setSuvThreshold', args: { enabled: false } });
                notes.push('SUV threshold off');
            }

            const blendMatch = q.match(/(\d{1,3})\s*%\s*pet|blend\s*(?:to|at|pe)?\s*(\d{1,3})/);
            if (blendMatch) {
                const pct = Number(blendMatch[1] ?? blendMatch[2]);
                calls.push({ name: 'setFusion', args: { petPercent: pct } });
                notes.push(`${pct}% PET blend`);
            }

            const isoMatch = q.match(/iso(?:surface)?\s*(?:at|pe|of)?\s*(\d+(?:\.\d+)?)/);
            if (isoMatch) {
                const val = Number(isoMatch[1]);
                calls.push({ name: 'addIsosurface', args: { channel: 'PET', value: val } });
                notes.push(`PET isosurface at ${val} ${context.study.petUnits}`);
            }

            if (/\b(2x2|2×2|quad|slices|mpr)\b/.test(q)) {
                calls.push({ name: 'setLayout', args: { layout: 'quad' } });
                notes.push('2×2 MPR layout');
            } else if (/\b(3d only|single)\b/.test(q)) {
                calls.push({ name: 'setLayout', args: { layout: '3d' } });
                notes.push('3D-only layout');
            }

            if (/\b(front|anterior|samne)\b/.test(q)) {
                calls.push({ name: 'setCameraView', args: { view: 'A' } });
                notes.push('Anterior view');
            } else if (/\b(back|posterior|peeche)\b/.test(q)) {
                calls.push({ name: 'setCameraView', args: { view: 'P' } });
                notes.push('Posterior view');
            } else if (/\b(reset camera|reset view)\b/.test(q)) {
                calls.push({ name: 'setCameraView', args: { view: 'reset' } });
                notes.push('Camera reset');
            }

            if (calls.length === 0) {
                return {
                    calls: [],
                    reply: isUrdu
                        ? 'Mock mode mein samajh nahi aaya — try karein: "CT ko lung window pe karo aur threshold 2.5 lagao", "MIP front view", ya "2x2 slices dikhao".'
                        : 'Mock LLM didn\'t match a canned command — try "Show the lungs with threshold 2.5", "MIP from the front", "Bone window", or "Switch to 2x2 slices".',
                };
            }

            return {
                calls,
                reply: isUrdu
                    ? `Done — ${notes.join(', ')} set kar diya hai.`
                    : `Applied ${notes.join(', ')}.`,
            };
        },
    };
}
