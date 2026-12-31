import type { Vec3 } from '../volume/VolumeStudy';
import type { MeasureTool, MeasureToolEvents } from './measurements';
import { uniqueIds, type SavedDistance } from '../state/serialization';

export type RulerViewId = '3d' | 'axial' | 'coronal' | 'sagittal';

export interface RulerViewport {
    id: RulerViewId;
    label: string;
    container: HTMLElement;
    clientToWorld(clientX: number, clientY: number): Vec3 | null;
    worldToLocal(world: Vec3): [number, number] | null;
    isWorldOnSlice?(world: Vec3): boolean;
    onViewChange(cb: () => void): () => void;
}

export interface RulerMeasurement {
    id: number;
    a: Vec3;
    b: Vec3;
    viewId: RulerViewId;
    viewLabel: string;
}

export interface DistanceRulerTool extends MeasureTool {
    getMeasurements(): SavedDistance[];
    /** Replaces all distances. */
    setMeasurements(items: SavedDistance[]): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const HIT_RADIUS_PX = 12;

//euclidean distance between two world-space points in mm
export function worldDistanceMm(a: Vec3, b: Vec3): number {
    return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

function svgEl<K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Record<string, string | number>
): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
    }
    return el;
}

//create the 2D/3D click-to-measure ruler tool across all viewports
export function createDistanceRulerTool(
    viewports: RulerViewport[],
    events: MeasureToolEvents
): DistanceRulerTool {
    let active = false;
    let nextId = 1;
    let measurements: RulerMeasurement[] = [];
    const hiddenIds = new Set<number>();
    let draft: { viewId: RulerViewId; viewLabel: string; a: Vec3; b: Vec3 } | null = null;
    let dragging: { id: number; end: 'a' | 'b'; viewId: RulerViewId } | null = null;
    let selectedId: number | null = null;
    let redrawQueued = false;

    //mount an SVG overlay onto each viewport container
    const overlays = new Map<RulerViewId, SVGSVGElement>();
    for (const vp of viewports) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.classList.add('ruler-overlay');
        vp.container.appendChild(svg);
        overlays.set(vp.id, svg);
    }

    const updateHint = () => {
        if (!active) return;
        events.onHint(draft
            ? `Click second point in ${draft.viewLabel} (Esc to cancel)`
            : 'Click two points · drag an endpoint to adjust');
    };

    //draw one ruler (solid line + endpoints + midpoint mm pill) onto an SVG
    const drawRuler = (
        svg: SVGSVGElement,
        p1: [number, number],
        p2: [number, number],
        distMm: number,
        isDraft: boolean,
        dimmed: boolean,
        selected = false
    ) => {
        const g = svgEl('g', {
            class: `ruler-item${isDraft ? ' ruler-item--draft' : ''}${dimmed ? ' ruler-item--dim' : ''}${selected ? ' ruler-item--selected' : ''}`,
        });

        //dark halo behind line so it reads cleanly on both white 3D and dark 2D backgrounds
        g.appendChild(
            svgEl('line', {
                x1: p1[0],
                y1: p1[1],
                x2: p2[0],
                y2: p2[1],
                class: 'ruler-line__halo',
            })
        );
        g.appendChild(
            svgEl('line', {
                x1: p1[0],
                y1: p1[1],
                x2: p2[0],
                y2: p2[1],
                class: 'ruler-line',
            })
        );

        for (const pt of [p1, p2]) {
            g.appendChild(svgEl('circle', { cx: pt[0], cy: pt[1], r: 5, class: 'ruler-handle' }));
        }

        //midpoint label pill
        const mx = (p1[0] + p2[0]) / 2;
        const my = (p1[1] + p2[1]) / 2 - 12;
        const text = `${distMm.toFixed(1)} mm`;
        const pillW = text.length * 6.5 + 12;
        const pillH = 18;

        g.appendChild(
            svgEl('rect', {
                x: mx - pillW / 2,
                y: my - pillH / 2,
                width: pillW,
                height: pillH,
                rx: 4,
                class: 'ruler-label__bg',
            })
        );
        const txt = svgEl('text', {
            x: mx,
            y: my + 3.5,
            'text-anchor': 'middle',
            class: 'ruler-label__text',
        });
        txt.textContent = text;
        g.appendChild(txt);

        svg.appendChild(g);
    };

    const redrawNow = () => {
        redrawQueued = false;
        for (const vp of viewports) {
            const svg = overlays.get(vp.id)!;
            svg.innerHTML = '';

            //draw placed measurements
            for (const m of measurements) {
                if (hiddenIds.has(m.id)) continue;
                //on 2D slices only show rulers from that plane (or both endpoints near the current slice)
                let dimmed = false;
                if (vp.id !== '3d') {
                    if (m.viewId !== vp.id) continue;
                    const onSlice = vp.isWorldOnSlice
                        ? vp.isWorldOnSlice(m.a) && vp.isWorldOnSlice(m.b)
                        : true;
                    if (!onSlice) dimmed = true;
                }

                const p1 = vp.worldToLocal(m.a);
                const p2 = vp.worldToLocal(m.b);
                if (!p1 || !p2) continue;
                drawRuler(svg, p1, p2, worldDistanceMm(m.a, m.b), false, dimmed, m.id === selectedId);
            }

            //draw live rubber-band draft on its active viewport
            if (draft && draft.viewId === vp.id) {
                const p1 = vp.worldToLocal(draft.a);
                const p2 = vp.worldToLocal(draft.b);
                if (p1 && p2) {
                    drawRuler(svg, p1, p2, worldDistanceMm(draft.a, draft.b), true, false);
                }
            }
        }
    };

    const scheduleRedraw = () => {
        if (redrawQueued) return;
        redrawQueued = true;
        requestAnimationFrame(redrawNow);
    };

    //check if a pointer click lands near an existing ruler endpoint on this viewport
    const hitTestEndpoint = (
        vp: RulerViewport,
        clientX: number,
        clientY: number
    ): { id: number; end: 'a' | 'b' } | null => {
        const rect = vp.container.getBoundingClientRect();
        const lx = clientX - rect.left;
        const ly = clientY - rect.top;

        for (let i = measurements.length - 1; i >= 0; i--) {
            const m = measurements[i];
            if (vp.id !== '3d' && m.viewId !== vp.id) continue;
            for (const end of ['a', 'b'] as const) {
                const pt = vp.worldToLocal(m[end]);
                if (!pt) continue;
                if (Math.hypot(pt[0] - lx, pt[1] - ly) <= HIT_RADIUS_PX) {
                    return { id: m.id, end };
                }
            }
        }
        return null;
    };

    //attach capture-phase pointer listeners so ruler mode intercepts left-clicks cleanly
    for (const vp of viewports) {
        vp.onViewChange(scheduleRedraw);

        vp.container.addEventListener(
            'pointerdown',
            (e) => {
                if (!active || e.button !== 0 || e.shiftKey || e.altKey) return;
                e.preventDefault();
                e.stopPropagation();

                //first check if user grabbed an existing endpoint to drag
                if (!draft) {
                    const hit = hitTestEndpoint(vp, e.clientX, e.clientY);
                    if (hit) {
                        dragging = { id: hit.id, end: hit.end, viewId: vp.id };
                        vp.container.setPointerCapture(e.pointerId);
                        events.onSelect(hit.id);
                        return;
                    }
                }

                const world = vp.clientToWorld(e.clientX, e.clientY);
                if (!world) return;

                if (!draft) {
                    draft = { viewId: vp.id, viewLabel: vp.label, a: world, b: world };
                } else if (draft.viewId === vp.id) {
                    if (worldDistanceMm(draft.a, world) > 0.1) {
                        const id = nextId++;
                        measurements.push({
                            id,
                            a: draft.a,
                            b: world,
                            viewId: draft.viewId,
                            viewLabel: draft.viewLabel,
                        });
                        events.onChange();
                        events.onSelect(id);
                    }
                    draft = null;
                } else {
                    //clicked a different viewport: start a fresh draft there
                    draft = { viewId: vp.id, viewLabel: vp.label, a: world, b: world };
                }

                updateHint();
                scheduleRedraw();
            },
            { capture: true }
        );

        vp.container.addEventListener(
            'pointermove',
            (e) => {
                if (!active) return;

                if (dragging && dragging.viewId === vp.id) {
                    e.preventDefault();
                    e.stopPropagation();
                    const world = vp.clientToWorld(e.clientX, e.clientY);
                    if (!world) return;
                    const m = measurements.find((item) => item.id === dragging!.id);
                    if (m) {
                        m[dragging.end] = world;
                        events.onChange();
                        scheduleRedraw();
                    }
                    return;
                }

                if (draft && draft.viewId === vp.id) {
                    const world = vp.clientToWorld(e.clientX, e.clientY);
                    if (world) {
                        draft.b = world;
                        scheduleRedraw();
                    }
                }
            },
            { capture: true }
        );

        vp.container.addEventListener(
            'pointerup',
            (e) => {
                if (dragging && dragging.viewId === vp.id) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (vp.container.hasPointerCapture(e.pointerId)) {
                        vp.container.releasePointerCapture(e.pointerId);
                    }
                    dragging = null;
                }
            },
            { capture: true }
        );
    }

    return {
        setActive(next: boolean) {
            active = next;
            if (!next) {
                draft = null;
                dragging = null;
            }
            for (const vp of viewports) vp.container.classList.toggle('ruler-active', next);
            updateHint();
            scheduleRedraw();
        },
        cancelDraft() {
            if (!draft) return false;
            draft = null;
            updateHint();
            scheduleRedraw();
            return true;
        },
        getItems: () => measurements.map((m) => ({
            id: m.id,
            name: `Distance ${m.id} · ${m.viewLabel}`,
            value: `${worldDistanceMm(m.a, m.b).toFixed(1)} mm`,
            visible: !hiddenIds.has(m.id),
        })),
        getMeasurements: () => measurements.map(({ id, a, b, viewId }) => ({ id, a: [...a], b: [...b], viewId })),
        setMeasurements(items) {
            measurements = uniqueIds(items).map((m) => ({ ...m, viewLabel: viewports.find((vp) => vp.id === m.viewId)?.label ?? '' }));
            hiddenIds.clear();
            nextId = Math.max(0, ...measurements.map((m) => m.id)) + 1;
            draft = null;
            dragging = null;
            events.onChange();
            updateHint();
            scheduleRedraw();
        },
        select(id) {
            selectedId = id;
            scheduleRedraw();
        },
        setVisible(id, visible) {
            if (visible) hiddenIds.delete(id);
            else hiddenIds.add(id);
            events.onChange();
            scheduleRedraw();
        },
        remove(id) {
            measurements = measurements.filter((m) => m.id !== id);
            hiddenIds.delete(id);
            events.onChange();
            scheduleRedraw();
        },
        clear() {
            measurements = [];
            hiddenIds.clear();
            draft = null;
            dragging = null;
            nextId = 1;
            events.onChange();
            updateHint();
            scheduleRedraw();
        },
    };
}
