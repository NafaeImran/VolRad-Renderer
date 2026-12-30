import type { MeasureTool, MeasureToolEvents } from '../Tools/measurements';
import type { CardPanel } from './cardPanel';
import { icon, type Choice } from './controls';

export type MeasureKind = 'distance' | 'angle' | 'voi' | 'profile';
export type ActiveTool = 'navigate' | MeasureKind;

const KINDS: MeasureKind[] = ['distance', 'angle', 'voi', 'profile'];
const NAMES: Record<MeasureKind, string> = { distance: 'Distance', angle: 'Angle', voi: 'VOI', profile: 'Profile' };

export interface MeasureCardElements {
    toolbar: Choice<ActiveTool>;
    hint: HTMLElement;
    list: HTMLElement;
    clearButton: HTMLButtonElement;
    /** Settings that only one tool uses. */
    voiFields: HTMLElement;
    profileFields: HTMLElement;
}

export interface MeasureCard {
    /** Pass to the tool when creating it. */
    events(kind: MeasureKind): MeasureToolEvents;
    /** Hand over the tools once they are all created. */
    setTools(tools: Record<MeasureKind, MeasureTool>): void;
    getActive(): ActiveTool;
    activate(tool: ActiveTool): void;
    /** Select a specific measurement and reveal the Measure card. */
    selectItem(kind: MeasureKind, id: number): void;
    /** Drop a half-placed measurement; false if there was none. */
    cancelDraft(): boolean;
}

/**
 * The Measure card: the toolbar picks one tool at a time, and every tool's measurements share one
 * list and one selection. Leaving a tool hides the card but keeps the measurements in the views.
 */
export function createMeasureCard(els: MeasureCardElements, panel: CardPanel): MeasureCard {
    let tools: Record<MeasureKind, MeasureTool> | undefined;
    let active: ActiveTool = 'navigate';
    let selected: { kind: MeasureKind; id: number } | null = null;
    let renderQueued = false;

    const syncFields = () => {
        els.voiFields.hidden = active !== 'voi' && selected?.kind !== 'voi';
        els.profileFields.hidden = active !== 'profile' && selected?.kind !== 'profile';
    };

    const render = () => {
        renderQueued = false;
        if (!tools) return;
        const rows = KINDS.flatMap((kind) => tools![kind].getItems().map((item) => ({ kind, item })));
        if (selected && !rows.some((r) => r.kind === selected!.kind && r.item.id === selected!.id)) select(null);

        // Rebuilding the rows drops focus, so put it back on the same row (or the next one after a delete).
        const focused = els.list.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
        const focusKey = focused?.dataset.key;
        const focusIndex = focused ? Array.from(els.list.querySelectorAll('button')).indexOf(focused as HTMLButtonElement) : -1;

        els.list.replaceChildren();
        for (const { kind, item } of rows) {
            const isSelected = selected?.kind === kind && selected.id === item.id;
            const row = document.createElement('div');
            row.setAttribute('role', 'listitem');
            row.className = `measure-row${isSelected ? ' measure-row--selected' : ''}`;

            const pick = document.createElement('button');
            pick.type = 'button';
            pick.className = 'measure-row__pick';
            pick.dataset.key = `${kind}-${item.id}`;
            pick.setAttribute('aria-pressed', String(isSelected));
            const name = document.createElement('span');
            name.className = 'measure-row__name';
            name.textContent = item.name;
            const value = document.createElement('span');
            value.className = 'measure-row__value';
            value.textContent = item.value;
            pick.append(icon(kind), name, value);
            pick.addEventListener('click', () => select(isSelected ? null : { kind, id: item.id }));

            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'icon-btn';
            del.setAttribute('aria-label', `Delete ${item.name}`);
            del.append(icon('close'));
            del.addEventListener('click', () => tools![kind].remove(item.id));

            row.append(pick, del);
            els.list.append(row);
        }
        if (rows.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'note';
            empty.textContent = 'No measurements yet';
            els.list.append(empty);
        }
        els.clearButton.hidden = rows.length === 0;
        if (focused) {
            const buttons = Array.from(els.list.querySelectorAll('button'));
            (buttons.find((b) => focusKey && b.dataset.key === focusKey) ?? buttons[Math.min(focusIndex, buttons.length - 1)])?.focus();
        }

        const count = rows.length === 0 ? 'no measurements' : rows.length === 1 ? '1 measurement' : `${rows.length} measurements`;
        if (active !== 'navigate') panel.setValue('measure', `${NAMES[active]} · ${count}`);
    };

    // Dragging an endpoint sends a change per mouse move; one list update per frame is enough.
    const scheduleRender = () => {
        if (renderQueued) return;
        renderQueued = true;
        requestAnimationFrame(render);
    };

    const select = (next: typeof selected) => {
        selected = next;
        for (const kind of KINDS) tools?.[kind].select(next?.kind === kind ? next.id : null);
        syncFields();
        scheduleRender();
    };

    els.clearButton.addEventListener('click', () => {
        for (const kind of KINDS) tools?.[kind].clear();
    });

    return {
        events: (kind) => ({
            onHint(text) {
                if (active === kind) els.hint.textContent = text;
            },
            onChange: scheduleRender,
            onSelect: (id) => select({ kind, id }),
        }),
        setTools(next) {
            tools = next;
            render();
        },
        getActive: () => active,
        activate(next) {
            // Turn the others off first: they share the crosshair cursor.
            for (const kind of KINDS) if (kind !== next) tools?.[kind].setActive(false);
            active = next;
            els.toolbar.value = next;
            syncFields();
            if (next === 'navigate') {
                panel.setVisible('measure', false);
                return;
            }
            tools?.[next].setActive(true);
            panel.reveal('measure');
            scheduleRender();
        },
        selectItem(kind, id) {
            select({ kind, id });
            panel.reveal('measure');
        },
        cancelDraft: () => KINDS.some((kind) => tools?.[kind].cancelDraft()),
    };
}
