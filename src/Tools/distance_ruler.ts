import type { Vec3 } from '../volume/VolumeStudy';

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

export interface DistanceRulerTool {
    setActive(active: boolean): void;
    isActive(): boolean;
    clear(): void;
    redraw(): void;
    getMeasurements(): readonly RulerMeasurement[];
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
    listEl: HTMLElement,
    clearBtn: HTMLButtonElement,
    hintEl: HTMLElement
): DistanceRulerTool {
    let active = false;
    let nextId = 1;
    let measurements: RulerMeasurement[] = [];
    let draft: { viewId: RulerViewId; viewLabel: string; a: Vec3; b: Vec3 } | null = null;
    let dragging: { id: number; end: 'a' | 'b'; viewId: RulerViewId } | null = null;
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
        if (!active) {
            hintEl.textContent = 'Toggle on to click two points and measure in mm';
        } else if (draft) {
            hintEl.textContent = `Click second point in ${draft.viewLabel} (Esc to cancel)`;
        } else {
            hintEl.textContent = 'Click two points in 2D or 3D · drag endpoints to adjust';
        }
    };

    const renderList = () => {
        clearBtn.disabled = measurements.length === 0;
        listEl.innerHTML = '';
        if (measurements.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'ruler-list__empty';
            empty.textContent = 'No measurements yet';
            listEl.appendChild(empty);
            return;
        }

        for (const m of measurements) {
            const row = document.createElement('div');
            row.className = 'ruler-list__item';

            const label = document.createElement('span');
            label.className = 'ruler-list__text';
            const dist = worldDistanceMm(m.a, m.b).toFixed(1);
            label.textContent = `#${m.id} · ${dist} mm · ${m.viewLabel}`;

            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'ruler-list__del';
            del.title = 'Delete measurement';
            del.textContent = '×';
            del.onclick = () => {
                measurements = measurements.filter((item) => item.id !== m.id);
                renderList();
                scheduleRedraw();
            };

            row.append(label, del);
            listEl.appendChild(row);
        }
    };

    //draw one ruler (solid line + endpoints + midpoint mm pill) onto an SVG
    const drawRuler = (
        svg: SVGSVGElement,
        p1: [number, number],
        p2: [number, number],
        distMm: number,
        isDraft: boolean,
        dimmed: boolean
    ) => {
        const g = svgEl('g', {
            class: `ruler-item${isDraft ? ' ruler-item--draft' : ''}${dimmed ? ' ruler-item--dim' : ''}`,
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
                drawRuler(svg, p1, p2, worldDistanceMm(m.a, m.b), false, dimmed);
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
                if (!active || e.button !== 0 || e.shiftKey) return;
                e.preventDefault();
                e.stopPropagation();

                //first check if user grabbed an existing endpoint to drag
                if (!draft) {
                    const hit = hitTestEndpoint(vp, e.clientX, e.clientY);
                    if (hit) {
                        dragging = { id: hit.id, end: hit.end, viewId: vp.id };
                        vp.container.setPointerCapture(e.pointerId);
                        return;
                    }
                }

                const world = vp.clientToWorld(e.clientX, e.clientY);
                if (!world) return;

                if (!draft) {
                    draft = { viewId: vp.id, viewLabel: vp.label, a: world, b: world };
                } else if (draft.viewId === vp.id) {
                    if (worldDistanceMm(draft.a, world) > 0.1) {
                        measurements.push({
                            id: nextId++,
                            a: draft.a,
                            b: world,
                            viewId: draft.viewId,
                            viewLabel: draft.viewLabel,
                        });
                        renderList();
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
                        renderList();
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

    //escape cancels an in-progress draft ruler
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && draft) {
            draft = null;
            updateHint();
            scheduleRedraw();
        }
    });

    clearBtn.onclick = () => {
        measurements = [];
        draft = null;
        dragging = null;
        renderList();
        updateHint();
        scheduleRedraw();
    };

    renderList();
    updateHint();

    return {
        setActive(next: boolean) {
            active = next;
            if (!next) {
                draft = null;
                dragging = null;
            }
            for (const vp of viewports) {
                vp.container.classList.toggle('ruler-active', next);
            }
            updateHint();
            scheduleRedraw();
        },
        isActive: () => active,
        clear() {
            measurements = [];
            draft = null;
            dragging = null;
            renderList();
            updateHint();
            scheduleRedraw();
        },
        redraw: scheduleRedraw,
        getMeasurements: () => measurements,
    };
}
