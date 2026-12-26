import type { LineProfile } from '../analysis/lineProfile';

export interface LineProfileChart {
    setProfile(profile: LineProfile | null): void;
    dispose(): void;
}

const PET_COLOR = '#f28c28';
const CT_COLOR = '#3b6ea8';
const GRID_COLOR = '#e5e5e5';
const AXIS_TEXT = '#606060';
const FONT = '11px Roboto, Arial, sans-serif';

/** Round axis limits outward to a 1/2/5 × 10^n step, giving about `count` ticks. */
export function niceTicks(min: number, max: number, count = 5): { lo: number; hi: number; step: number } {
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { lo: 0, hi: 1, step: 0.2 };
    if (max - min < 1e-9) {
        const pad = Math.abs(max) * 0.1 || 1;
        min -= pad;
        max += pad;
    }
    const raw = (max - min) / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const norm = raw / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
    return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step };
}

function finiteRange(values: Float64Array): [number, number] | null {
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of values) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
    }
    return Number.isFinite(lo) ? [lo, hi] : null;
}

const formatTick = (v: number, step: number) => {
    const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    return v.toFixed(Math.min(decimals, 3));
};

export const formatProfileValue = (v: number, units: string) =>
    !Number.isFinite(v) ? 'outside' : units === 'Bq/ml' || units === 'HU' ? `${Math.round(v)} ${units}` : `${v.toFixed(2)} ${units}`;

/**
 * Dual-axis canvas chart of a line profile: distance (mm) along the bottom, PET on the left
 * axis, CT (HU) on the right. Hovering shows a cursor with both values in `readoutEl`, and
 * reports the hovered position along the line (0 = A, 1 = B) through `onHover`.
 */
export function createLineProfileChart(
    container: HTMLElement,
    readoutEl: HTMLElement,
    onHover?: (fraction: number | null) => void
): LineProfileChart {
    const canvas = document.createElement('canvas');
    canvas.className = 'profile-chart__canvas';
    container.appendChild(canvas);
    const ctx = canvas.getContext('2d')!;

    let profile: LineProfile | null = null;
    let hoverIndex: number | null = null;

    const layout = () => {
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        const hasCt = !!profile?.ct;
        return { w, h, left: 44, right: hasCt ? w - 46 : w - 12, top: 10, bottom: h - 26 };
    };

    const draw = () => {
        const dpr = window.devicePixelRatio || 1;
        const cssW = canvas.clientWidth;
        const cssH = canvas.clientHeight;
        if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
            canvas.width = Math.round(cssW * dpr);
            canvas.height = Math.round(cssH * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);
        ctx.font = FONT;

        if (!profile) {
            ctx.fillStyle = AXIS_TEXT;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('Draw a line to plot PET / CT along it', cssW / 2, cssH / 2);
            return;
        }

        const { left, right, top, bottom } = layout();
        const p = profile;
        const xTicks = niceTicks(0, p.lengthMm, 5);
        const xMax = p.lengthMm || 1;
        const xOf = (d: number) => left + (d / xMax) * (right - left);

        const petRange = finiteRange(p.pet);
        const petTicks = niceTicks(Math.min(0, petRange?.[0] ?? 0), petRange?.[1] ?? 1, 4);
        const petY = (v: number) => bottom - ((v - petTicks.lo) / (petTicks.hi - petTicks.lo)) * (bottom - top);

        const ctRange = p.ct ? finiteRange(p.ct) : null;
        const ctTicks = ctRange ? niceTicks(ctRange[0], ctRange[1], 4) : null;
        const ctY = (v: number) =>
            ctTicks ? bottom - ((v - ctTicks.lo) / (ctTicks.hi - ctTicks.lo)) * (bottom - top) : bottom;

        // Grid and left (PET) axis labels
        ctx.lineWidth = 1;
        ctx.textBaseline = 'middle';
        for (let v = petTicks.lo; v <= petTicks.hi + petTicks.step / 2; v += petTicks.step) {
            const y = Math.round(petY(v)) + 0.5;
            ctx.strokeStyle = GRID_COLOR;
            ctx.beginPath();
            ctx.moveTo(left, y);
            ctx.lineTo(right, y);
            ctx.stroke();
            ctx.fillStyle = PET_COLOR;
            ctx.textAlign = 'right';
            ctx.fillText(formatTick(v, petTicks.step), left - 5, y);
        }

        // Right (CT) axis labels, at the CT scale's own ticks
        if (ctTicks) {
            ctx.fillStyle = CT_COLOR;
            ctx.textAlign = 'left';
            for (let v = ctTicks.lo; v <= ctTicks.hi + ctTicks.step / 2; v += ctTicks.step) {
                ctx.fillText(formatTick(v, ctTicks.step), right + 5, ctY(v));
            }
        }

        // Bottom (mm) axis
        ctx.fillStyle = AXIS_TEXT;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (let d = 0; d <= p.lengthMm + 1e-9; d += xTicks.step) {
            ctx.fillText(formatTick(d, xTicks.step), xOf(d), bottom + 5);
        }
        ctx.textAlign = 'right';
        ctx.fillText('mm', right, bottom + 15);

        ctx.strokeStyle = '#b5b5b5';
        ctx.strokeRect(left + 0.5, top + 0.5, right - left, bottom - top);

        // Curves (NaN samples leave gaps)
        const plot = (values: Float64Array, yOf: (v: number) => number, color: string) => {
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.75;
            ctx.beginPath();
            let pen = false;
            for (let i = 0; i < values.length; i++) {
                const v = values[i];
                if (!Number.isFinite(v)) {
                    pen = false;
                    continue;
                }
                const x = xOf(p.distances[i]);
                const y = yOf(v);
                if (pen) ctx.lineTo(x, y);
                else ctx.moveTo(x, y);
                pen = true;
            }
            ctx.stroke();
        };
        ctx.save();
        ctx.beginPath();
        ctx.rect(left, top, right - left, bottom - top);
        ctx.clip();
        if (p.ct) plot(p.ct, ctY, CT_COLOR);
        plot(p.pet, petY, PET_COLOR);
        ctx.restore();

        // Hover cursor
        if (hoverIndex !== null) {
            const x = Math.round(xOf(p.distances[hoverIndex])) + 0.5;
            ctx.strokeStyle = 'rgba(15, 15, 15, 0.5)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(x, top);
            ctx.lineTo(x, bottom);
            ctx.stroke();
            ctx.setLineDash([]);
            const dot = (v: number, y: number, color: string) => {
                if (!Number.isFinite(v)) return;
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.arc(x, y, 3.5, 0, Math.PI * 2);
                ctx.fill();
            };
            if (p.ct) dot(p.ct[hoverIndex], ctY(p.ct[hoverIndex]), CT_COLOR);
            dot(p.pet[hoverIndex], petY(p.pet[hoverIndex]), PET_COLOR);
        }
    };

    const updateReadout = () => {
        if (!profile) {
            readoutEl.textContent = '';
            return;
        }
        if (hoverIndex === null) {
            readoutEl.textContent = `Length ${profile.lengthMm.toFixed(1)} mm · hover the chart for values`;
            return;
        }
        const i = hoverIndex;
        const parts = [
            `${profile.distances[i].toFixed(1)} mm`,
            `PET ${formatProfileValue(profile.pet[i], profile.petUnits)}`,
        ];
        if (profile.ct) parts.push(`CT ${formatProfileValue(profile.ct[i], 'HU')}`);
        readoutEl.textContent = parts.join(' · ');
    };

    canvas.addEventListener('pointermove', (e) => {
        if (!profile) return;
        const { left, right } = layout();
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        if (x < left || x > right) {
            if (hoverIndex !== null) {
                hoverIndex = null;
                onHover?.(null);
                updateReadout();
                draw();
            }
            return;
        }
        const t = (x - left) / (right - left);
        hoverIndex = Math.round(t * (profile.distances.length - 1));
        onHover?.(hoverIndex / (profile.distances.length - 1));
        updateReadout();
        draw();
    });
    canvas.addEventListener('pointerleave', () => {
        hoverIndex = null;
        onHover?.(null);
        updateReadout();
        draw();
    });

    const ro = new ResizeObserver(() => draw());
    ro.observe(canvas);
    draw();

    return {
        setProfile(next) {
            profile = next;
            if (!next || (hoverIndex !== null && hoverIndex >= next.distances.length)) hoverIndex = null;
            updateReadout();
            draw();
        },
        dispose() {
            ro.disconnect();
            canvas.remove();
        },
    };
}
