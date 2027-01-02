// Phase 2 · M2: Copilot Chat Panel + Persistent Active-Filter Transparency Banner (wired to M1 CommandApi)

import { buildCopilotContext, type ContextSources } from '../copilot/contextBuilder';
import type { BatchResult, ChatTurn, CommandApi, LlmProvider } from '../copilot/types';

export interface FilterBanner {
    update(filters: string[]): void;
}

// Persistent viewport banner shown whenever a filter hides or alters voxels (Phase 2 Plan Sec. 8.1)
export function createFilterBanner(el: HTMLElement): FilterBanner {
    let lastKey = '';
    return {
        update(filters) {
            const key = filters.join('|');
            if (key === lastKey) return;
            lastKey = key;
            if (filters.length === 0) {
                el.hidden = true;
                el.replaceChildren();
                return;
            }
            el.replaceChildren();
            const label = document.createElement('span');
            label.className = 'filter-banner__label';
            label.textContent = 'Filtered:';
            el.append(label);
            for (const text of filters) {
                const pill = document.createElement('span');
                pill.className = 'filter-banner__pill';
                pill.textContent = text;
                el.append(pill);
            }
            el.hidden = false;
        },
    };
}

export interface CopilotChatElements {
    providerBadge: HTMLElement;
    log: HTMLElement;
    chips: HTMLElement;
    form: HTMLFormElement;
    input: HTMLInputElement;
    sendButton: HTMLButtonElement;
    clearButton: HTMLButtonElement;
    contextDetails: HTMLDetailsElement;
    contextPre: HTMLElement;
}

export interface CopilotChat {
    setProvider(next: LlmProvider): void;
    refreshContextPreview(): void;
    clear(): void;
}

const QUICK_PROMPTS = [
    'Show the lungs with threshold 2.5',
    'PET MIP cine',
    'CT ko bone window pe karo',
    '2x2 slices dikhao',
];

export function createCopilotChat(
    els: CopilotChatElements,
    sources: ContextSources,
    commandApi: CommandApi,
    initialProvider: LlmProvider,
    onAfterCommand?: () => void
): CopilotChat {
    let provider = initialProvider;
    const turns: ChatTurn[] = [];
    let busy = false;
    // Track undo buttons in LIFO order so only the latest un-undone batch offers Undo
    const undoButtons: HTMLButtonElement[] = [];

    const syncUndoButtons = () => {
        const canUndo = commandApi.getUndoDepth() > 0;
        for (let i = 0; i < undoButtons.length; i++) {
            const isTop = i === undoButtons.length - 1;
            undoButtons[i].disabled = !(isTop && canUndo);
        }
    };

    const syncHeader = () => {
        els.providerBadge.textContent = provider.name;
    };

    const refreshContextPreview = async () => {
        if (!els.contextDetails.open) return;
        const ctx = await buildCopilotContext(sources, commandApi);
        if (!ctx) {
            els.contextPre.textContent = 'No study loaded.';
            return;
        }
        // show study, scene, activeFilters, measurements, presets (omit bulky schema list)
        const preview = {
            study: ctx.study,
            scene: ctx.scene,
            activeFilters: ctx.activeFilters,
            measurements: ctx.measurements,
            presets: ctx.presets,
            commandCount: ctx.commands.length,
        };
        els.contextPre.textContent = JSON.stringify(preview, null, 2);
    };

    els.contextDetails.addEventListener('toggle', () => void refreshContextPreview());

    const renderEmpty = () => {
        els.log.replaceChildren();
        undoButtons.length = 0;
        const intro = document.createElement('p');
        intro.className = 'note copilot-empty';
        intro.textContent =
            'Ask in English or Roman Urdu to adjust render mode, CT windows, SUV thresholds, views, or presets. Visualization aid only — not for diagnosis.';
        els.log.append(intro);
    };

    const appendUserBubble = (text: string) => {
        els.log.querySelector('.copilot-empty')?.remove();
        const msg = document.createElement('div');
        msg.className = 'copilot-msg copilot-msg--user';
        msg.textContent = text;
        els.log.append(msg);
        els.log.scrollTop = els.log.scrollHeight;
    };

    const appendAssistantEntry = (reply: string, batch?: BatchResult, errorText?: string, addedUndo = false) => {
        const msg = document.createElement('div');
        msg.className = `copilot-msg copilot-msg--assistant${errorText || (batch && !batch.ok) ? ' copilot-msg--error' : ''}`;

        const textEl = document.createElement('p');
        textEl.className = 'copilot-msg__text';
        textEl.textContent = errorText ?? (batch && !batch.ok ? (batch.error ?? 'Command failed.') : reply);
        msg.append(textEl);

        if (batch && batch.results.length > 0) {
            const actions = document.createElement('div');
            actions.className = 'copilot-actions';
            for (const r of batch.results) {
                const chip = document.createElement('span');
                chip.className = `copilot-chip${r.ok ? '' : ' copilot-chip--err'}`;
                chip.textContent = `${r.ok ? '✓' : '✕'} ${r.ok ? r.summary : (r.error ?? r.summary)}`;
                actions.append(chip);
            }
            msg.append(actions);

            const warnings = Array.from(new Set(batch.warnings));
            if (batch.rolledBack) warnings.push('Earlier changes in this batch were rolled back.');
            if (warnings.length > 0) {
                const warnEl = document.createElement('p');
                warnEl.className = 'copilot-warn';
                warnEl.textContent = warnings.join(' · ');
                msg.append(warnEl);
            }

            if (batch.ok && addedUndo) {
                const foot = document.createElement('div');
                foot.className = 'copilot-msg__foot';
                const undoBtn = document.createElement('button');
                undoBtn.type = 'button';
                undoBtn.className = 'btn btn--tonal btn--xs';
                undoBtn.textContent = 'Undo';
                undoBtn.addEventListener('click', async () => {
                    undoBtn.disabled = true;
                    const undone = await commandApi.undo();
                    undoBtn.textContent = undone.ok ? 'Undone' : 'Undo failed';
                    const idx = undoButtons.indexOf(undoBtn);
                    if (idx >= 0) undoButtons.splice(idx, 1);
                    syncUndoButtons();
                    onAfterCommand?.();
                    refreshContextPreview();
                });
                undoButtons.push(undoBtn);
                syncUndoButtons();
                foot.append(undoBtn);
                msg.append(foot);
            }
        }

        els.log.append(msg);
        els.log.scrollTop = els.log.scrollHeight;
    };

    const setBusy = (next: boolean) => {
        busy = next;
        els.input.disabled = next;
        els.sendButton.disabled = next;
        els.sendButton.textContent = next ? '…' : 'Send';
    };

    const submitPrompt = async (raw: string) => {
        const prompt = raw.trim();
        if (!prompt || busy) return;

        const context = await buildCopilotContext(sources, commandApi);
        if (!context) {
            appendAssistantEntry('', undefined, 'Load a study first before running copilot commands.');
            return;
        }

        els.input.value = '';
        appendUserBubble(prompt);
        turns.push({ role: 'user', text: prompt });
        setBusy(true);

        try {
            const response = await provider.send(prompt, context, turns);
            let batch: BatchResult | undefined;
            const depthBefore = commandApi.getUndoDepth();
            if (response.calls.length > 0) {
                batch = await commandApi.executeBatch(response.calls, { label: prompt });
                onAfterCommand?.();
            }
            const addedUndo = commandApi.getUndoDepth() > depthBefore;
            turns.push({ role: 'assistant', text: response.reply });
            appendAssistantEntry(response.reply, batch, undefined, addedUndo);
            refreshContextPreview();
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            appendAssistantEntry('', undefined, `Copilot error: ${msg}`);
        } finally {
            setBusy(false);
            els.input.focus();
        }
    };

    // quick-prompt chips for fast demos & testing
    els.chips.replaceChildren();
    for (const text of QUICK_PROMPTS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'copilot-quick';
        btn.textContent = text;
        btn.addEventListener('click', () => void submitPrompt(text));
        els.chips.append(btn);
    }

    els.form.addEventListener('submit', (e) => {
        e.preventDefault();
        void submitPrompt(els.input.value);
    });

    els.clearButton.addEventListener('click', () => {
        turns.length = 0;
        renderEmpty();
    });

    syncHeader();
    renderEmpty();

    return {
        setProvider(next) {
            provider = next;
            syncHeader();
        },
        refreshContextPreview() {
            void refreshContextPreview();
        },
        clear() {
            turns.length = 0;
            renderEmpty();
        },
    };
}
