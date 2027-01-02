// Offline mock LLM emitting real M1 CommandCalls (English + Roman Urdu) for testing before M3

import type { ChatTurn, CommandCall, CopilotContext, LlmProvider, LlmResponse } from './types';

/**
 * Deterministic offline fake LLM for M2 testing (handles English + Roman Urdu prompts).
 * Emits real M1 CommandApi calls; replaced by Gemini / local LLM in M3 without changing CopilotChat.
 */
export function createMockLlm(): LlmProvider {
    return {
        name: 'Mock LLM (offline)',
        async send(prompt: string, context: CopilotContext, _history: readonly ChatTurn[]): Promise<LlmResponse> {
            const q = prompt.trim().toLowerCase();
            await new Promise((r) => window.setTimeout(r, 140));

            const calls: CommandCall[] = [];
            const notes: string[] = [];
            const isUrdu = /\b(karo|kar do|dikhao|dekho|lagao|hatao|mein|ko|aur|pe|chalao)\b/.test(q);

            if (/\b(cine|turntable|rotate)\b/.test(q)) {
                if (/\b(stop|off|band|exit)\b/.test(q)) {
                    calls.push({ command: 'setTurntable', args: { playing: false, petMipCine: false } });
                    notes.push('Stopped cine');
                } else {
                    calls.push({ command: 'setTurntable', args: { petMipCine: true } });
                    notes.push('PET MIP cine');
                }
            }

            if (/\b(lung|lungs|phephre)\b/.test(q)) {
                calls.push({ command: 'applyCtPreset', args: { preset: 'Lung' } });
                notes.push('CT Lung window');
            } else if (/\b(bone|bones|haddi|skeleton)\b/.test(q)) {
                calls.push({ command: 'applyCtPreset', args: { preset: 'Bone' } });
                notes.push('CT Bone window');
            } else if (/\b(liver|jigar)\b/.test(q)) {
                calls.push({ command: 'applyCtPreset', args: { preset: 'Liver' } });
                notes.push('CT Liver window');
            } else if (/\b(brain|dimagh)\b/.test(q)) {
                calls.push({ command: 'applyCtPreset', args: { preset: 'Brain' } });
                notes.push('CT Brain window');
            } else if (/\b(soft tissue)\b/.test(q)) {
                calls.push({ command: 'applyCtPreset', args: { preset: 'Soft Tissue' } });
                notes.push('CT Soft Tissue window');
            }

            if (/\b(mip|lesion survey)\b/.test(q) && !/\b(cine)\b/.test(q)) {
                calls.push({ command: 'setRenderMode', args: { mode: 'MIP' } });
                notes.push('MIP mode');
            } else if (/\b(composite)\b/.test(q)) {
                calls.push({ command: 'setRenderMode', args: { mode: 'Composite' } });
                notes.push('Composite mode');
            }

            const threshMatch = q.match(/(?:threshold|above|upar|cutoff)\s*(?:of|at|pe)?\s*(\d+(?:\.\d+)?)/);
            if (threshMatch) {
                const value = Number(threshMatch[1]);
                calls.push({ command: 'setSuvThreshold', args: { enabled: true, mode: 'absolute', value } });
                notes.push(`SUV threshold ≥ ${value}`);
            } else if (/\b(clear threshold|threshold off|threshold hatao)\b/.test(q)) {
                calls.push({ command: 'setSuvThreshold', args: { enabled: false } });
                notes.push('SUV threshold off');
            }

            const blendMatch = q.match(/(\d{1,3})\s*%\s*pet|blend\s*(?:to|at|pe)?\s*(\d{1,3})/);
            if (blendMatch) {
                const pct = Number(blendMatch[1] ?? blendMatch[2]);
                calls.push({ command: 'setFusion', args: { petBlend: pct / 100 } });
                notes.push(`${pct}% PET blend`);
            }

            const isoMatch = q.match(/iso(?:surface)?\s*(?:at|pe|of)?\s*(\d+(?:\.\d+)?)/);
            if (isoMatch) {
                const val = Number(isoMatch[1]);
                calls.push({ command: 'addIsosurface', args: { channel: 'PET', value: val } });
                notes.push(`PET isosurface at ${val} ${context.study.pet.units}`);
            }

            if (/\b(2x2|2×2|quad|slices|mpr)\b/.test(q)) {
                calls.push({ command: 'setLayout', args: { layout: 'quad' } });
                notes.push('2×2 MPR layout');
            } else if (/\b(3d only|single)\b/.test(q)) {
                calls.push({ command: 'setLayout', args: { layout: '3d' } });
                notes.push('3D-only layout');
            }

            if (/\b(front|anterior|samne)\b/.test(q)) {
                calls.push({ command: 'setCameraView', args: { view: 'A' } });
                notes.push('Anterior view');
            } else if (/\b(back|posterior|peeche)\b/.test(q)) {
                calls.push({ command: 'setCameraView', args: { view: 'P' } });
                notes.push('Posterior view');
            } else if (/\b(reset camera|reset view)\b/.test(q)) {
                calls.push({ command: 'setCameraView', args: { view: 'reset' } });
                notes.push('Camera reset');
            }

            if (calls.length === 0) {
                return {
                    calls: [],
                    reply: isUrdu
                        ? 'Mock mode mein samajh nahi aaya — try karein: "CT ko lung window pe karo aur threshold 2.5 lagao", "PET MIP cine chalao", ya "2x2 slices dikhao".'
                        : 'Mock LLM didn\'t match a canned command — try "Show the lungs with threshold 2.5", "PET MIP cine", "Bone window", or "Switch to 2x2 slices".',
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
