// Tool 27: ParaView-style Pipeline / Layer Inspector tree panel

import type { PipelineNode, PipelineNodeKind, SceneStore } from '../state/sceneStore';
import { icon } from '../ui/controls';

export interface PipelineInspector {
    refresh(): void;
    dispose(): void;
}

const NODE_ICON: Partial<Record<PipelineNodeKind, string>> = {
    clip: 'clip',
    crop: 'crop',
    isosurface: 'isosurface',
    distance: 'distance',
    angle: 'angle',
    voi: 'voi',
    profile: 'profile',
};

export function createPipelineInspector(
    container: HTMLElement,
    store: SceneStore
): PipelineInspector {
    const collapsed = new Set<string>();

    const renderNode = (node: PipelineNode, depth: number, selectedId: string | null): HTMLElement => {
        const branch = document.createElement('div');
        branch.className = 'pipe-branch';
        branch.setAttribute('role', 'treeitem');

        const hasChildren = node.children.length > 0;
        const isCollapsed = collapsed.has(node.id);
        if (hasChildren) branch.setAttribute('aria-expanded', String(!isCollapsed));

        const isSelected = selectedId === node.id;
        const row = document.createElement('div');
        row.className = `pipe-row${isSelected ? ' pipe-row--selected' : ''}${node.visible === false ? ' pipe-row--hidden' : ''}`;
        row.style.setProperty('--pipe-depth', String(depth));

        // collapse/expand twisty for parent nodes, or spacer for leaves
        if (hasChildren) {
            const twisty = document.createElement('button');
            twisty.type = 'button';
            twisty.className = `pipe-twisty${isCollapsed ? '' : ' pipe-twisty--open'}`;
            twisty.setAttribute('aria-label', `${isCollapsed ? 'Expand' : 'Collapse'} ${node.label}`);
            twisty.append(icon('chevron'));
            twisty.addEventListener('click', (e) => {
                e.stopPropagation();
                if (collapsed.has(node.id)) collapsed.delete(node.id);
                else collapsed.add(node.id);
                render();
            });
            row.append(twisty);
        } else {
            const spacer = document.createElement('span');
            spacer.className = 'pipe-twisty pipe-twisty--leaf';
            spacer.setAttribute('aria-hidden', 'true');
            row.append(spacer);
        }

        // eye visibility toggle (only for nodes that support visibility)
        if (node.visible !== undefined && node.onToggleVisible) {
            const eye = document.createElement('button');
            eye.type = 'button';
            eye.className = `pipe-eye${node.visible ? '' : ' pipe-eye--off'}`;
            eye.setAttribute('aria-pressed', String(node.visible));
            eye.setAttribute('aria-label', `${node.visible ? 'Hide' : 'Show'} ${node.label}`);
            eye.title = node.visible ? `Hide ${node.label}` : `Show ${node.label}`;
            eye.append(icon(node.visible ? 'eye' : 'eye-off'));
            eye.addEventListener('click', (e) => {
                e.stopPropagation();
                node.onToggleVisible?.();
            });
            row.append(eye);
        }

        // clickable node label (selects node and focuses its properties card)
        const pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'pipe-pick';
        pick.setAttribute('aria-current', isSelected ? 'true' : 'false');

        if (node.color) {
            const swatch = document.createElement('span');
            swatch.className = 'pipe-swatch';
            swatch.style.background = node.color;
            swatch.setAttribute('aria-hidden', 'true');
            pick.append(swatch);
        } else if (NODE_ICON[node.kind]) {
            pick.append(icon(NODE_ICON[node.kind]!));
        }

        const textWrap = document.createElement('span');
        textWrap.className = 'pipe-text';

        const nameEl = document.createElement('span');
        nameEl.className = 'pipe-label';
        nameEl.textContent = node.label;
        textWrap.append(nameEl);

        if (node.detail) {
            const detailEl = document.createElement('span');
            detailEl.className = 'pipe-detail';
            detailEl.textContent = node.detail;
            detailEl.title = node.detail;
            textWrap.append(detailEl);
        }

        pick.append(textWrap);
        pick.addEventListener('click', () => store.select(node.id, true));
        row.append(pick);

        // remove button for derived objects / filters / annotations
        if (node.removable && node.onRemove) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'icon-btn pipe-del';
            del.setAttribute('aria-label', `Remove ${node.label}`);
            del.title = `Remove ${node.label}`;
            del.append(icon('close'));
            del.addEventListener('click', (e) => {
                e.stopPropagation();
                node.onRemove?.();
            });
            row.append(del);
        }

        branch.append(row);

        if (hasChildren && !isCollapsed) {
            const childrenWrap = document.createElement('div');
            childrenWrap.className = 'pipe-children';
            childrenWrap.setAttribute('role', 'group');
            for (const child of node.children) {
                childrenWrap.append(renderNode(child, depth + 1, selectedId));
            }
            branch.append(childrenWrap);
        }

        return branch;
    };

    const render = () => {
        const root = store.getRoot();
        container.replaceChildren();
        if (!root) {
            const empty = document.createElement('p');
            empty.className = 'note';
            empty.textContent = 'No study loaded';
            container.append(empty);
            return;
        }
        container.append(renderNode(root, 0, store.getSelectedId()));
    };

    const unsubscribe = store.subscribe(render);
    render();

    return {
        refresh: render,
        dispose: unsubscribe,
    };
}
