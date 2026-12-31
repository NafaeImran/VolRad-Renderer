import type { Vec3 } from '../volume/VolumeStudy';
import type { RulerViewId, RulerViewport } from './distance_ruler';
import type { MeasureTool, MeasureToolEvents } from './measurements';
import { uniqueIds, type SavedAngle } from '../state/serialization';

export type AnglePointKey = 'a' | 'v' | 'c';

export interface AngleMeasurement {
    id: number;
    /** Start point, vertex, end point (world mm). */
    a: Vec3;
    v: Vec3;
    c: Vec3;
    viewId: RulerViewId;
    viewLabel: string;
}

export interface AngleTool extends MeasureTool {
    getMeasurements(): SavedAngle[];
    /** Replaces all angles. */
    setMeasurements(items: SavedAngle[]): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const HIT_RADIUS_PX = 12;
const POINT_KEYS: AnglePointKey[] = ['a', 'v', 'c'];

/**
 * Angle at vertex v between rays v→a and v→c, in degrees (0–180), from world coordinates:
 * acos(dot(u, w) / (|u||w|)). In 3D this is the true angle, not the one seen on screen.
 * Returns NaN if either arm has zero length.
 */
export function angleDegrees(a: Vec3, v: Vec3, c: Vec3): number {
    const u = [a[0] - v[0], a[1] - v[1], a[2] - v[2]];
    const w = [c[0] - v[0], c[1] - v[1], c[2] - v[2]];
    const lu = Math.hypot(u[0], u[1], u[2]);
    const lw = Math.hypot(w[0], w[1], w[2]);
    if (lu < 1e-9 || lw < 1e-9) return NaN;
    const cos = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (lu * lw);
    return (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
}

export const formatAngle = (deg: number) => (Number.isFinite(deg) ? `${deg.toFixed(1)}°` : '–');

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
}

const dist = (p: Vec3, q: Vec3) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);

type Draft = {
    viewId: RulerViewId;
    viewLabel: string;
    a: Vec3;
    /** Set once the vertex has been clicked; until then the cursor stands in for it. */
    v: Vec3 | null;
    cursor: Vec3;
};

/** 3-point angle protractor across the 3D view and the MPR slices. */
export function createAngleTool(
    viewports: RulerViewport[],
    events: MeasureToolEvents
): AngleTool {
    let active = false;
    let nextId = 1;
    let measurements: AngleMeasurement[] = [];
    const hiddenIds = new Set<number>();
    let draft: Draft | null = null;
    let dragging: { id: number; key: AnglePointKey; viewId: RulerViewId } | null = null;
    let selectedId: number | null = null;
    let redrawQueued = false;

    const overlays = new Map<RulerViewId, SVGSVGElement>();
    for (const vp of viewports) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.classList.add('ruler-overlay', 'angle-overlay');
        vp.container.appendChild(svg);
        overlays.set(vp.id, svg);
    }

    const updateHint = () => {
        if (!active) return;
        if (draft && !draft.v) events.onHint(`Click the vertex in ${draft.viewLabel} (Esc to cancel)`);
        else if (draft) events.onHint(`Click the end of the second arm in ${draft.viewLabel} (Esc to cancel)`);
        else events.onHint('Click three points: arm, vertex, arm · drag any point to adjust');
    };

    /** Both arms, an arc at the vertex on the smaller side, and the angle label beside it. */
    const drawAngle = (
        svg: SVGSVGElement,
        pa: [number, number],
        pv: [number, number],
        pc: [number, number] | null,
        deg: number,
        isDraft: boolean,
        dimmed: boolean,
        selected = false
    ) => {
        const g = svgEl('g', {
            class: `angle-item${isDraft ? ' angle-item--draft' : ''}${dimmed ? ' ruler-item--dim' : ''}${selected ? ' angle-item--selected' : ''}`,
        });
        const arm = (p: [number, number]) => {
            g.appendChild(svgEl('line', { x1: pv[0], y1: pv[1], x2: p[0], y2: p[1], class: 'ruler-line__halo' }));
            g.appendChild(svgEl('line', { x1: pv[0], y1: pv[1], x2: p[0], y2: p[1], class: 'angle-line' }));
        };
        arm(pa);
        if (pc) arm(pc);

        if (pc && Number.isFinite(deg)) {
            const t1 = Math.atan2(pa[1] - pv[1], pa[0] - pv[0]);
            const t2 = Math.atan2(pc[1] - pv[1], pc[0] - pv[0]);
            let delta = t2 - t1;
            while (delta > Math.PI) delta -= 2 * Math.PI;
            while (delta <= -Math.PI) delta += 2 * Math.PI;
            const armLen = Math.min(Math.hypot(pa[0] - pv[0], pa[1] - pv[1]), Math.hypot(pc[0] - pv[0], pc[1] - pv[1]));
            const r = Math.max(8, Math.min(26, armLen * 0.4));
            const start = [pv[0] + r * Math.cos(t1), pv[1] + r * Math.sin(t1)];
            const end = [pv[0] + r * Math.cos(t1 + delta), pv[1] + r * Math.sin(t1 + delta)];
            g.appendChild(svgEl('path', {
                d: `M ${start[0]} ${start[1]} A ${r} ${r} 0 0 ${delta > 0 ? 1 : 0} ${end[0]} ${end[1]}`,
                class: 'angle-arc',
            }));

            // Label on the bisector, just outside the arc.
            const mid = t1 + delta / 2;
            const lr = r + 18;
            const lx = pv[0] + lr * Math.cos(mid);
            const ly = pv[1] + lr * Math.sin(mid);
            const text = formatAngle(deg);
            const w = text.length * 6.5 + 12;
            g.appendChild(svgEl('rect', { x: lx - w / 2, y: ly - 9, width: w, height: 18, rx: 4, class: 'ruler-label__bg' }));
            const txt = svgEl('text', { x: lx, y: ly + 3.5, 'text-anchor': 'middle', class: 'ruler-label__text' });
            txt.textContent = text;
            g.appendChild(txt);
        }

        for (const p of pc ? [pa, pv, pc] : [pa, pv]) {
            g.appendChild(svgEl('circle', { cx: p[0], cy: p[1], r: p === pv ? 5.5 : 5, class: 'angle-handle' }));
        }
        svg.appendChild(g);
    };

    const redrawNow = () => {
        redrawQueued = false;
        for (const vp of viewports) {
            const svg = overlays.get(vp.id)!;
            svg.innerHTML = '';

            for (const m of measurements) {
                if (hiddenIds.has(m.id)) continue;
                // Slices show only angles drawn on their own plane, dimmed when scrolled off them.
                let dimmed = false;
                if (vp.id !== '3d') {
                    if (m.viewId !== vp.id) continue;
                    if (vp.isWorldOnSlice && !POINT_KEYS.every((k) => vp.isWorldOnSlice!(m[k]))) dimmed = true;
                }
                const pa = vp.worldToLocal(m.a);
                const pv = vp.worldToLocal(m.v);
                const pc = vp.worldToLocal(m.c);
                if (!pa || !pv || !pc) continue;
                drawAngle(svg, pa, pv, pc, angleDegrees(m.a, m.v, m.c), false, dimmed, m.id === selectedId);
            }

            if (draft && draft.viewId === vp.id) {
                const pa = vp.worldToLocal(draft.a);
                const pv = vp.worldToLocal(draft.v ?? draft.cursor);
                const pc = draft.v ? vp.worldToLocal(draft.cursor) : null;
                if (pa && pv) {
                    const deg = draft.v ? angleDegrees(draft.a, draft.v, draft.cursor) : NaN;
                    drawAngle(svg, pa, pv, pc, deg, true, false);
                }
            }
        }
    };

    const scheduleRedraw = () => {
        if (redrawQueued) return;
        redrawQueued = true;
        requestAnimationFrame(redrawNow);
    };

    const hitTestPoint = (vp: RulerViewport, clientX: number, clientY: number) => {
        const rect = vp.container.getBoundingClientRect();
        const lx = clientX - rect.left;
        const ly = clientY - rect.top;
        for (let i = measurements.length - 1; i >= 0; i--) {
            const m = measurements[i];
            if (vp.id !== '3d' && m.viewId !== vp.id) continue;
            for (const key of POINT_KEYS) {
                const pt = vp.worldToLocal(m[key]);
                if (pt && Math.hypot(pt[0] - lx, pt[1] - ly) <= HIT_RADIUS_PX) return { id: m.id, key };
            }
        }
        return null;
    };

    for (const vp of viewports) {
        vp.onViewChange(scheduleRedraw);

        vp.container.addEventListener('pointerdown', (e) => {
            if (!active || e.button !== 0 || e.shiftKey || e.altKey) return;
            e.preventDefault();
            e.stopPropagation();

            if (!draft) {
                const hit = hitTestPoint(vp, e.clientX, e.clientY);
                if (hit) {
                    dragging = { ...hit, viewId: vp.id };
                    vp.container.setPointerCapture(e.pointerId);
                    events.onSelect(hit.id);
                    return;
                }
            }

            const world = vp.clientToWorld(e.clientX, e.clientY);
            if (!world) return;

            if (!draft || draft.viewId !== vp.id) {
                // First point (or a click in another view restarts there).
                draft = { viewId: vp.id, viewLabel: vp.label, a: world, v: null, cursor: world };
            } else if (!draft.v) {
                if (dist(draft.a, world) > 0.1) draft.v = world;
            } else if (dist(draft.v, world) > 0.1) {
                const id = nextId++;
                measurements.push({
                    id,
                    a: draft.a,
                    v: draft.v,
                    c: world,
                    viewId: draft.viewId,
                    viewLabel: draft.viewLabel,
                });
                draft = null;
                events.onChange();
                events.onSelect(id);
            }
            updateHint();
            scheduleRedraw();
        }, { capture: true });

        vp.container.addEventListener('pointermove', (e) => {
            if (!active) return;
            if (dragging && dragging.viewId === vp.id) {
                e.preventDefault();
                e.stopPropagation();
                const world = vp.clientToWorld(e.clientX, e.clientY);
                const m = measurements.find((item) => item.id === dragging!.id);
                if (world && m) {
                    m[dragging.key] = world;
                    events.onChange();
                    scheduleRedraw();
                }
                return;
            }
            if (draft && draft.viewId === vp.id) {
                const world = vp.clientToWorld(e.clientX, e.clientY);
                if (world) {
                    draft.cursor = world;
                    scheduleRedraw();
                }
            }
        }, { capture: true });

        vp.container.addEventListener('pointerup', (e) => {
            if (!dragging || dragging.viewId !== vp.id) return;
            e.preventDefault();
            e.stopPropagation();
            if (vp.container.hasPointerCapture(e.pointerId)) vp.container.releasePointerCapture(e.pointerId);
            dragging = null;
        }, { capture: true });
    }

    return {
        setActive(next) {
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
            name: `Angle ${m.id} · ${m.viewLabel}`,
            value: formatAngle(angleDegrees(m.a, m.v, m.c)),
            visible: !hiddenIds.has(m.id),
        })),
        getMeasurements: () => measurements.map(({ id, a, v, c, viewId }) => ({ id, a: [...a], v: [...v], c: [...c], viewId })),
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
