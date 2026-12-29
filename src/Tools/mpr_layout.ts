export type StageLayout = '3d' | 'quad';
export type PaneName = '3d' | 'axial' | 'coronal' | 'sagittal';

export const STAGE_LAYOUTS: { value: StageLayout; label: string }[] = [
    { value: '3d', label: '3D only' },
    { value: 'quad', label: '2×2 MPR + 3D' },
];

export interface MprLayoutControl {
    getLayout(): StageLayout;
    setLayout(layout: StageLayout): void;
    /** Show one pane alone (null = back to the grid). */
    setExpanded(pane: PaneName | null): void;
}

//wire up the layout dropdown, per-pane expand buttons, double-click to expand and Esc to collapse
export function createMprLayoutControl(
    grid: HTMLElement,
    layoutSelect: HTMLSelectElement,
    initialLayout: StageLayout = '3d'
): MprLayoutControl {
    const panes = Array.from(grid.querySelectorAll<HTMLElement>('[data-pane]'));
    let layout = initialLayout;
    let expanded: PaneName | null = null;

    layoutSelect.innerHTML = '';
    for (const l of STAGE_LAYOUTS) layoutSelect.add(new Option(l.label, l.value));

    const apply = () => {
        // In "3D only" nothing else can be expanded.
        if (layout === '3d') expanded = null;
        const single = layout === '3d' || expanded !== null;
        grid.dataset.layout = single ? 'single' : 'quad';

        for (const pane of panes) {
            const name = pane.dataset.pane as PaneName;
            pane.hidden = expanded !== null ? name !== expanded : layout === '3d' && name !== '3d';
            const btn = pane.querySelector<HTMLButtonElement>('[data-expand]');
            if (btn) {
                btn.hidden = layout === '3d';
                const isExpanded = expanded === name;
                btn.textContent = isExpanded ? '⤡' : '⤢';
                btn.title = isExpanded ? 'Back to grid (Esc)' : 'Expand';
                btn.setAttribute('aria-pressed', String(isExpanded));
            }
        }
        layoutSelect.value = layout;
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

    layoutSelect.addEventListener('change', () => {
        layout = layoutSelect.value as StageLayout;
        expanded = null;
        apply();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && expanded !== null) {
            expanded = null;
            apply();
        }
    });

    apply();

    return {
        getLayout: () => layout,
        setLayout(next: StageLayout) {
            layout = next;
            expanded = null;
            apply();
        },
        setExpanded(pane: PaneName | null) {
            expanded = pane;
            apply();
        },
    };
}
