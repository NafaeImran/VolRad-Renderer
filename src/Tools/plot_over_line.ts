import type { Vec3, VolumeStudy } from '../volume/VolumeStudy';
import type { RulerViewId, RulerViewport } from './distance_ruler';
import type { MeasureTool, MeasureToolEvents } from './measurements';
import type { SavedProfile } from '../state/serialization';
import { pointAlong, profilePeak, sampleLineProfile } from '../analysis/lineProfile';
import { createLineProfileChart, formatProfileValue } from '../ui/lineProfileChart';

export interface PlotOverLineElements {
    chartEl: HTMLElement;
    readoutEl: HTMLElement;
    summaryEl: HTMLElement;
}

export interface PlotOverLineTool extends MeasureTool {
    setStudy(study: VolumeStudy): void;
    getLine(): SavedProfile | null;
    setLine(line: SavedProfile | null): void;
}

interface ProfileLine {
    a: Vec3;
    b: Vec3;
    viewId: RulerViewId;
    viewLabel: string;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const HIT_RADIUS_PX = 12;

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
}

const dist = (a: Vec3, b: Vec3) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

/**
 * Plot Over Line: click two points on an MPR slice (or on the 3D volume) to draw a line, and the
 * PET / CT values along it are charted. Endpoints can be dragged; hovering the chart marks the
 * matching point on the line.
 */
export function createPlotOverLineTool(
    viewports: RulerViewport[],
    els: PlotOverLineElements,
    events: MeasureToolEvents
): PlotOverLineTool {
    const { chartEl, readoutEl, summaryEl } = els;
    let study: VolumeStudy | undefined;
    let active = false;
    let line: ProfileLine | null = null;
    let lineVisible = true;
    let draft: ProfileLine | null = null;
    let dragging: { end: 'a' | 'b'; viewId: RulerViewId } | null = null;
    let hoverT: number | null = null;
    let selected = false;
    let redrawQueued = false;
    let profileQueued = false;

    const chart = createLineProfileChart(chartEl, readoutEl, (t) => {
        hoverT = t;
        scheduleRedraw();
    });

    const overlays = new Map<RulerViewId, SVGSVGElement>();
    for (const vp of viewports) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.classList.add('ruler-overlay', 'profile-overlay');
        vp.container.appendChild(svg);
        overlays.set(vp.id, svg);
    }

    const updateHint = () => {
        if (!active) return;
        if (draft) events.onHint(`Click the end point in ${draft.viewLabel} (Esc to cancel)`);
        else if (line) events.onHint('Drag A or B to adjust · click elsewhere to draw a new line');
        else events.onHint('Click two points to plot PET and CT along the line');
    };

    const updateSummary = (profile: ReturnType<typeof sampleLineProfile> | null) => {
        if (!profile) {
            summaryEl.textContent = '';
            return;
        }
        const parts: string[] = [];
        const petPeak = profilePeak(profile.pet, profile.distances);
        if (petPeak) parts.push(`PET max ${formatProfileValue(petPeak.value, profile.petUnits)} at ${petPeak.at.toFixed(1)} mm`);
        else parts.push('Line is outside the PET volume');
        if (profile.ct) {
            const ctPeak = profilePeak(profile.ct, profile.distances);
            if (ctPeak) parts.push(`CT max ${formatProfileValue(ctPeak.value, 'HU')}`);
        }
        summaryEl.textContent = `${parts.join(' · ')} · drawn in ${line?.viewLabel}`;
    };

    const recomputeNow = () => {
        profileQueued = false;
        if (!line || !study) {
            chart.setProfile(null);
            updateSummary(null);
            return;
        }
        const profile = sampleLineProfile(study, line.a, line.b);
        chart.setProfile(profile);
        updateSummary(profile);
    };

    const scheduleProfile = () => {
        if (profileQueued) return;
        profileQueued = true;
        requestAnimationFrame(recomputeNow);
    };

    const drawLine = (svg: SVGSVGElement, vp: RulerViewport, l: ProfileLine, isDraft: boolean, dimmed: boolean) => {
        const p1 = vp.worldToLocal(l.a);
        const p2 = vp.worldToLocal(l.b);
        if (!p1 || !p2) return;
        const g = svgEl('g', {
            class: `profile-item${isDraft ? ' profile-item--draft' : ''}${dimmed ? ' ruler-item--dim' : ''}${selected && !isDraft ? ' profile-item--selected' : ''}`,
        });
        g.appendChild(svgEl('line', { x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], class: 'ruler-line__halo' }));
        g.appendChild(svgEl('line', { x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], class: 'profile-line' }));
        for (const [pt, name] of [[p1, 'A'], [p2, 'B']] as const) {
            g.appendChild(svgEl('circle', { cx: pt[0], cy: pt[1], r: 5, class: 'profile-handle' }));
            const label = svgEl('text', { x: pt[0] + 8, y: pt[1] - 8, class: 'profile-label' });
            label.textContent = name;
            g.appendChild(label);
        }
        if (!isDraft && hoverT !== null) {
            const m = vp.worldToLocal(pointAlong(l.a, l.b, hoverT));
            if (m) g.appendChild(svgEl('circle', { cx: m[0], cy: m[1], r: 4.5, class: 'profile-marker' }));
        }
        svg.appendChild(g);
    };

    const redrawNow = () => {
        redrawQueued = false;
        for (const vp of viewports) {
            const svg = overlays.get(vp.id)!;
            svg.innerHTML = '';
            if (line && lineVisible) {
                // A slice shows only lines drawn on its own plane, dimmed when scrolled off them.
                const show = vp.id === '3d' || line.viewId === vp.id;
                const onSlice = vp.id === '3d' || !vp.isWorldOnSlice ||
                    (vp.isWorldOnSlice(line.a) && vp.isWorldOnSlice(line.b));
                if (show) drawLine(svg, vp, line, false, !onSlice);
            }
            if (draft && draft.viewId === vp.id) drawLine(svg, vp, draft, true, false);
        }
    };

    const scheduleRedraw = () => {
        if (redrawQueued) return;
        redrawQueued = true;
        requestAnimationFrame(redrawNow);
    };

    const hitEndpoint = (vp: RulerViewport, clientX: number, clientY: number): 'a' | 'b' | null => {
        if (!line || (vp.id !== '3d' && line.viewId !== vp.id)) return null;
        const rect = vp.container.getBoundingClientRect();
        for (const end of ['b', 'a'] as const) {
            const pt = vp.worldToLocal(line[end]);
            if (pt && Math.hypot(pt[0] - (clientX - rect.left), pt[1] - (clientY - rect.top)) <= HIT_RADIUS_PX) {
                return end;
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
                const end = hitEndpoint(vp, e.clientX, e.clientY);
                if (end) {
                    dragging = { end, viewId: vp.id };
                    vp.container.setPointerCapture(e.pointerId);
                    events.onSelect(1);
                    return;
                }
            }

            const world = vp.clientToWorld(e.clientX, e.clientY);
            if (!world) return;
            if (draft && draft.viewId === vp.id) {
                if (dist(draft.a, world) > 0.1) {
                    line = { ...draft, b: world };
                    hoverT = null;
                    scheduleProfile();
                    events.onChange();
                    events.onSelect(1);
                }
                draft = null;
            } else {
                draft = { viewId: vp.id, viewLabel: vp.label, a: world, b: world };
            }
            updateHint();
            scheduleRedraw();
        }, { capture: true });

        vp.container.addEventListener('pointermove', (e) => {
            if (!active) return;
            if (dragging && dragging.viewId === vp.id && line) {
                e.preventDefault();
                e.stopPropagation();
                const world = vp.clientToWorld(e.clientX, e.clientY);
                if (!world) return;
                line[dragging.end] = world;
                events.onChange();
                scheduleProfile();
                scheduleRedraw();
                return;
            }
            if (draft && draft.viewId === vp.id) {
                const world = vp.clientToWorld(e.clientX, e.clientY);
                if (world) {
                    draft.b = world;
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

    const clear = () => {
        line = null;
        draft = null;
        dragging = null;
        hoverT = null;
        events.onChange();
        updateHint();
        scheduleProfile();
        scheduleRedraw();
    };

    updateSummary(null);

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
        // There is one profile at a time: drawing a new line replaces it.
        getItems: () => (line
            ? [{ id: 1, name: `Profile · ${line.viewLabel}`, value: `${dist(line.a, line.b).toFixed(1)} mm`, visible: lineVisible }]
            : []),
        getLine: () => (line ? { a: [...line.a], b: [...line.b], viewId: line.viewId } : null),
        setLine(next) {
            clear();
            if (!next) return;
            line = { ...next, viewLabel: viewports.find((vp) => vp.id === next.viewId)?.label ?? '' };
            lineVisible = true;
            events.onChange();
            updateHint();
        },
        select(id) {
            selected = id !== null;
            scheduleRedraw();
        },
        setVisible(_id, visible) {
            lineVisible = visible;
            events.onChange();
            scheduleRedraw();
        },
        remove: clear,
        setStudy(next) {
            study = next;
            clear();
        },
        clear,
    };
}
