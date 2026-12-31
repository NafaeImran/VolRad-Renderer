// Lightweight reactive store representing the active scene hierarchy (study -> channels -> derived objects)

export type PipelineNodeKind =
    | 'study'
    | 'pet'
    | 'ct'
    | 'threshold'
    | 'gradient'
    | 'isosurface'
    | 'clip'
    | 'crop'
    | 'distance'
    | 'angle'
    | 'voi'
    | 'profile';

export interface PipelineNode {
    id: string;
    kind: PipelineNodeKind;
    label: string;
    detail?: string;
    color?: string;
    visible?: boolean;
    removable?: boolean;
    children: PipelineNode[];
    onToggleVisible?: () => void;
    onRemove?: () => void;
    onFocus?: () => void;
}

export interface SceneStore {
    getRoot(): PipelineNode | null;
    setRoot(root: PipelineNode | null): void;
    getSelectedId(): string | null;
    select(id: string | null, focus?: boolean): void;
    findNode(id: string): PipelineNode | null;
    describe(): string;
    subscribe(listener: () => void): () => void;
}

function walkFind(node: PipelineNode | null, id: string): PipelineNode | null {
    if (!node) return null;
    if (node.id === id) return node;
    for (const child of node.children) {
        const hit = walkFind(child, id);
        if (hit) return hit;
    }
    return null;
}

function countNodes(node: PipelineNode | null): { channels: number; derived: number } {
    if (!node) return { channels: 0, derived: 0 };
    let channels = 0;
    let derived = 0;
    const visit = (n: PipelineNode) => {
        if (n.kind === 'pet' || n.kind === 'ct') channels++;
        else if (n.kind !== 'study') derived++;
        for (const c of n.children) visit(c);
    };
    visit(node);
    return { channels, derived };
}

export function createSceneStore(): SceneStore {
    let root: PipelineNode | null = null;
    let selectedId: string | null = null;
    const listeners = new Set<() => void>();

    const notify = () => {
        for (const fn of listeners) fn();
    };

    return {
        getRoot: () => root,

        setRoot(next) {
            root = next;
            if (selectedId && !walkFind(root, selectedId)) {
                selectedId = null;
            }
            notify();
        },

        getSelectedId: () => selectedId,

        select(id, focus = true) {
            selectedId = id;
            const node = id ? walkFind(root, id) : null;
            if (focus && node?.onFocus) node.onFocus();
            notify();
        },

        findNode: (id) => walkFind(root, id),

        describe() {
            if (!root) return 'Empty';
            const { channels, derived } = countNodes(root);
            const chLabel = channels === 1 ? '1 channel' : `${channels} channels`;
            if (derived === 0) return chLabel;
            return `${chLabel} · ${derived} active`;
        },

        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
}
