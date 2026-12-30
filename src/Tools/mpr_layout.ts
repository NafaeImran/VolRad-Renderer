import { icon, type Choice } from '../ui/controls';

export type StageLayout = '3d' | 'quad';
export type PaneName = '3d' | 'axial' | 'coronal' | 'sagittal';

export interface MprLayoutControl {
    getLayout(): StageLayout;
    setLayout(layout: StageLayout): void;
    /** Go back to the grid if one pane is expanded; false if none was. */
    collapse(): boolean;
}

//wire up the layout buttons, per-pane expand buttons and double-click to expand
export function createMprLayoutControl(
    grid: HTMLElement,
    layoutChoice: Choice<StageLayout>,
    onLayoutChange: (layout: StageLayout) => void,
    initialLayout: StageLayout = '3d'
): MprLayoutControl {
    const panes = Array.from(grid.querySelectorAll<HTMLElement>('[data-pane]'));
    let layout = initialLayout;
    let expanded: PaneName | null = null;

    const apply = () => {
        // In "3D only" nothing else can be expanded.
        if (layout === '3d') expanded = null;
        const single = layout === '3d' || expanded !== null;
        grid.dataset.layout = single ? 'single' : 'quad';
        grid.dataset.stage = layout;

        for (const pane of panes) {
            const name = pane.dataset.pane as PaneName;
            pane.hidden = expanded !== null ? name !== expanded : layout === '3d' && name !== '3d';
            const btn = pane.querySelector<HTMLButtonElement>('[data-expand]');
            if (btn) {
                btn.hidden = layout === '3d';
                const isExpanded = expanded === name;
                const action = isExpanded ? 'Back to grid (Esc)' : `Expand ${name === '3d' ? '3D' : name} view`;
                btn.replaceChildren(icon(isExpanded ? 'collapse' : 'expand'));
                btn.title = action;
                btn.setAttribute('aria-label', action);
            }
        }
        layoutChoice.value = layout;
    };

    const toggle = (name: PaneName) => {
        if (layout === '3d') return;
        expanded = expanded === name ? null : name;
        apply();
    };

    for (const pane of panes) {
        const name = pane.dataset.pane as PaneName;
        pane.querySelector<HTMLButtonElement>('[data-expand]')?.addEventListener('click', () => toggle(name));
        pane.querySelector<HTMLElement>('.pane__head')?.addEventListener('dblclick', () => toggle(name));
    }

    const setLayout = (next: StageLayout) => {
        layout = next;
        expanded = null;
        apply();
        onLayoutChange(layout);
    };
    layoutChoice.onChange(setLayout);

    apply();

    return {
        getLayout: () => layout,
        setLayout,
        collapse() {
            if (expanded === null) return false;
            expanded = null;
            apply();
            return true;
        },
    };
}
