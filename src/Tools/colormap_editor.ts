import { COLOR_MAPS, type ColorMap, type ColorPoint, type ColorStop } from '../render/transferFunctions';

export interface ColorMapOptions {
    invert: boolean;
    logScale: boolean;
}

/** Everything the user can edit, so a temporary look can be undone exactly. */
export interface ColorMapEditorState {
    presetName: string;
    stops: ColorStop[];
    invert: boolean;
    logScale: boolean;
}

export interface ColorMapEditorControl {
    getState(): ColorMapEditorState;
    setState(state: ColorMapEditorState): void;
    loadPreset(name: string, notify?: boolean): void;
    setRange(range: [number, number], units: string): void;
    buildPoints(range: [number, number]): ColorPoint[];
    isInverted(): boolean;
    isLogScale(): boolean;
}

const LOG_STRENGTH = 3.5;

function clamp01(v: number): number {
    return Math.min(1, Math.max(0, v));
}

function rgbToHex(r: number, g: number, b: number): string {
    const ch = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0');
    return `#${ch(r)}${ch(g)}${ch(b)}`;
}

function hexToRgb(hex: string): [number, number, number] {
    const clean = hex.replace('#', '');
    return [
        parseInt(clean.slice(0, 2), 16) / 255,
        parseInt(clean.slice(2, 4), 16) / 255,
        parseInt(clean.slice(4, 6), 16) / 255,
    ];
}

//linearly sample RGB from sorted normalized stops at t in [0, 1]
export function sampleStops(stops: ColorStop[], t: number): [number, number, number] {
    if (stops.length === 0) return [0, 0, 0];
    if (t <= stops[0].t) return [stops[0].r, stops[0].g, stops[0].b];
    const last = stops[stops.length - 1];
    if (t >= last.t) return [last.r, last.g, last.b];

    for (let i = 0; i < stops.length - 1; i++) {
        const a = stops[i];
        const b = stops[i + 1];
        if (t >= a.t && t <= b.t) {
            const span = b.t - a.t || 1;
            const f = (t - a.t) / span;
            return [
                a.r + (b.r - a.r) * f,
                a.g + (b.g - a.g) * f,
                a.b + (b.b - a.b) * f,
            ];
        }
    }
    return [last.r, last.g, last.b];
}

//convert normalized stops into vtk ColorPoints, applying invert and log spacing
export function buildColorPoints(
    stops: ColorStop[],
    range: [number, number],
    opts: ColorMapOptions
): ColorPoint[] {
    const [lo, hi] = range;
    const span = hi - lo;
    const ordered = (opts.invert
        ? stops.map((s) => ({ t: 1 - s.t, r: s.r, g: s.g, b: s.b }))
        : stops.map((s) => ({ ...s }))
    ).sort((a, b) => a.t - b.t);

    if (!opts.logScale) {
        return ordered.map((s) => ({ x: lo + s.t * span, r: s.r, g: s.g, b: s.b }));
    }

    //logarithmic spacing: stretches low-SUV values across more of the color ramp
    const samples = 32;
    const denom = Math.expm1(LOG_STRENGTH);
    const pts: ColorPoint[] = [];
    for (let i = 0; i <= samples; i++) {
        const u = i / samples;
        const frac = Math.expm1(u * LOG_STRENGTH) / denom;
        const [r, g, b] = sampleStops(ordered, u);
        pts.push({ x: lo + frac * span, r, g, b });
    }
    return pts;
}

//wire up interactive gradient bar, draggable RGB stops, invert, and log scale controls
export function createColorMapEditorControl(
    barEl: HTMLElement,
    stopActionsEl: HTMLElement,
    colorInput: HTMLInputElement,
    stopLabelEl: HTMLElement,
    addBtn: HTMLButtonElement,
    deleteBtn: HTMLButtonElement,
    resetBtn: HTMLButtonElement,
    invertCheckbox: HTMLInputElement,
    logCheckbox: HTMLInputElement,
    onChange: () => void,
    presets: ColorMap[] = COLOR_MAPS
): ColorMapEditorControl {
    let presetName = COLOR_MAPS[0].name;
    let stops: ColorStop[] = COLOR_MAPS[0].stops.map((s) => ({ ...s }));
    // -1 = no stop selected, which hides the colour picker and Delete
    let selectedIndex = -1;
    let presetName = presets[0].name;
    let stops: ColorStop[] = presets[0].stops.map((s) => ({ ...s }));
    let selectedIndex = 0;
    let invert = false;
    let logScale = false;
    let draggingIndex: number | null = null;
    let displayRange: [number, number] = [0, 1];
    let units = 'SUVbw';

    //gradient canvas + handle track + numeric tick row inside barEl
    const canvas = document.createElement('canvas');
    canvas.className = 'cmap-bar__canvas';
    const track = document.createElement('div');
    track.className = 'cmap-bar__track';
    const ticksEl = document.createElement('div');
    ticksEl.className = 'cmap-bar__ticks';
    barEl.innerHTML = '';
    barEl.append(canvas, track, ticksEl);

    const formatVal = (v: number): string => {
        const span = Math.abs(displayRange[1] - displayRange[0]);
        if (span >= 200) return Math.round(v).toString();
        if (span >= 20) return v.toFixed(1);
        return v.toFixed(2);
    };

    //convert a stop's display position (0..1) into its actual scalar value on the bar
    const stopValue = (displayT: number): number => {
        const [lo, hi] = displayRange;
        const span = hi - lo;
        if (!logScale) return lo + displayT * span;
        const frac = Math.expm1(displayT * LOG_STRENGTH) / Math.expm1(LOG_STRENGTH);
        return lo + frac * span;
    };

    const drawTicks = () => {
        ticksEl.innerHTML = '';
        const [lo, hi] = displayRange;
        const span = hi - lo;
        const count = 5;
        for (let i = 0; i < count; i++) {
            const frac = i / (count - 1);
            const spanEl = document.createElement('span');
            spanEl.textContent = formatVal(lo + frac * span);
            ticksEl.appendChild(spanEl);
        }
    };

    const drawBar = () => {
        const rect = barEl.getBoundingClientRect();
        const w = Math.max(120, Math.round(rect.width || 290));
        const h = 24;
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const ordered = (invert
            ? stops.map((s) => ({ t: 1 - s.t, r: s.r, g: s.g, b: s.b }))
            : stops.map((s) => ({ ...s }))
        ).sort((a, b) => a.t - b.t);

        const cw = canvas.width;
        const ch = canvas.height;
        const denom = Math.expm1(LOG_STRENGTH);
        for (let x = 0; x < cw; x++) {
            const frac = x / Math.max(1, cw - 1);
            //inverse of expm1 mapping so the bar previews how log scale distributes colors
            const u = logScale ? Math.log1p(frac * denom) / LOG_STRENGTH : frac;
            const [r, g, b] = sampleStops(ordered, u);
            ctx.fillStyle = `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
            ctx.fillRect(x, 0, 1, ch);
        }
    };

    const syncHandles = () => {
        track.innerHTML = '';
        stops.forEach((s, idx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `cmap-stop${idx === selectedIndex ? ' cmap-stop--selected' : ''}`;
            const displayT = invert ? 1 - s.t : s.t;
            btn.style.left = `${displayT * 100}%`;
            btn.style.background = rgbToHex(s.r, s.g, s.b);
            btn.title = `Stop ${idx + 1} · ${formatVal(stopValue(displayT))} ${units} · drag or use ← → to move`;
            btn.setAttribute('aria-label', `Colour stop ${idx + 1} at ${formatVal(stopValue(displayT))} ${units}`);
            btn.setAttribute('aria-pressed', String(idx === selectedIndex));

            const select = () => {
                selectedIndex = idx;
                // Restyle in place: rebuilding the buttons would drop the pointer capture and focus.
                Array.from(track.children).forEach((el, i) => {
                    el.classList.toggle('cmap-stop--selected', i === idx);
                    el.setAttribute('aria-pressed', String(i === idx));
                });
                syncControls();
            };
            btn.addEventListener('click', select);
            btn.addEventListener('keydown', (e) => {
                const step = e.key === 'ArrowLeft' ? -0.01 : e.key === 'ArrowRight' ? 0.01 : 0;
                if (!step) return;
                e.preventDefault();
                const moved = stops[idx];
                moved.t = clamp01(moved.t + (invert ? -step : step));
                stops.sort((a, b) => a.t - b.t);
                selectedIndex = stops.indexOf(moved);
                syncUI();
                onChange();
                (track.children[selectedIndex] as HTMLElement).focus();
            });

            btn.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                e.stopPropagation();
                draggingIndex = idx;
                btn.setPointerCapture(e.pointerId);
                select();
                btn.focus();
            });

            btn.addEventListener('pointermove', (e) => {
                if (draggingIndex !== idx) return;
                const rect = track.getBoundingClientRect();
                if (rect.width <= 0) return;
                const rawT = clamp01((e.clientX - rect.left) / rect.width);
                stops[idx].t = invert ? 1 - rawT : rawT;
                drawBar();
                btn.style.left = `${rawT * 100}%`;
                stopLabelEl.textContent = `${formatVal(stopValue(rawT))} ${units}`;
                onChange();
            });

            btn.addEventListener('pointerup', (e) => {
                if (draggingIndex !== idx) return;
                if (btn.hasPointerCapture(e.pointerId)) btn.releasePointerCapture(e.pointerId);
                draggingIndex = null;
                //keep stops sorted cleanly after dragging
                const moved = stops[idx];
                stops.sort((a, b) => a.t - b.t);
                selectedIndex = stops.indexOf(moved);
                syncUI();
                onChange();
            });

            track.appendChild(btn);
        });
    };

    const syncControls = () => {
        const sel = stops[selectedIndex];
        stopActionsEl.hidden = !sel;
        if (sel) {
            const displayT = invert ? 1 - sel.t : sel.t;
            colorInput.value = rgbToHex(sel.r, sel.g, sel.b);
            stopLabelEl.textContent = `${formatVal(stopValue(displayT))} ${units}`;
        }
        deleteBtn.disabled = stops.length <= 2;
    };

    const syncUI = () => {
        drawBar();
        drawTicks();
        syncHandles();
        syncControls();
    };

    const addStopAt = (t: number) => {
        const clamped = clamp01(t);
        const sorted = [...stops].sort((a, b) => a.t - b.t);
        const [r, g, b] = sampleStops(sorted, clamped);
        const next: ColorStop = { t: clamped, r, g, b };
        stops.push(next);
        stops.sort((a, b) => a.t - b.t);
        selectedIndex = stops.indexOf(next);
        syncUI();
        onChange();
    };

    //clicking the bar itself puts the selected stop's controls away
    canvas.addEventListener('click', () => {
        selectedIndex = -1;
        syncHandles();
        syncControls();
    });

    //double-click gradient bar to insert a stop at that position
    canvas.addEventListener('dblclick', (e) => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0) return;
        const rawT = clamp01((e.clientX - rect.left) / rect.width);
        addStopAt(invert ? 1 - rawT : rawT);
    });

    colorInput.addEventListener('input', () => {
        const sel = stops[selectedIndex];
        if (!sel) return;
        const [r, g, b] = hexToRgb(colorInput.value);
        sel.r = r;
        sel.g = g;
        sel.b = b;
        drawBar();
        syncHandles();
        onChange();
    });

    addBtn.onclick = () => {
        //insert halfway between the selected stop (or the first) and its neighbor
        const from = Math.max(0, selectedIndex);
        const cur = stops[from];
        const nextIdx = from < stops.length - 1 ? from + 1 : from - 1;
        const neighbor = stops[nextIdx];
        const midT = cur && neighbor ? (cur.t + neighbor.t) / 2 : 0.5;
        addStopAt(midT);
    };

    deleteBtn.onclick = () => {
        if (stops.length <= 2 || selectedIndex < 0) return;
        stops.splice(selectedIndex, 1);
        selectedIndex = -1;
        syncUI();
        onChange();
    };

    resetBtn.onclick = () => {
        const preset = presets.find((p) => p.name === presetName) ?? presets[0];
        stops = preset.stops.map((s) => ({ ...s }));
        selectedIndex = -1;
        invert = false;
        logScale = false;
        invertCheckbox.checked = false;
        logCheckbox.checked = false;
        syncUI();
        onChange();
    };

    invertCheckbox.addEventListener('change', () => {
        invert = invertCheckbox.checked;
        syncUI();
        onChange();
    });

    logCheckbox.addEventListener('change', () => {
        logScale = logCheckbox.checked;
        syncUI();
        onChange();
    });

    new ResizeObserver(() => drawBar()).observe(barEl);
    syncUI();

    return {
        getState: () => ({ presetName, stops: stops.map((s) => ({ ...s })), invert, logScale }),
        setState(state: ColorMapEditorState) {
            presetName = state.presetName;
            stops = state.stops.map((s) => ({ ...s }));
            selectedIndex = -1;
            invert = invertCheckbox.checked = state.invert;
            logScale = logCheckbox.checked = state.logScale;
            syncUI();
            onChange();
        },
        loadPreset(name: string, notify = true) {
            const preset = presets.find((p) => p.name === name);
            if (!preset) return;
            presetName = preset.name;
            stops = preset.stops.map((s) => ({ ...s }));
            selectedIndex = -1;
            syncUI();
            if (notify) onChange();
        },
        setRange(range: [number, number], nextUnits: string) {
            displayRange = [range[0], range[1]];
            units = nextUnits;
            drawTicks();
            syncHandles();
            syncControls();
        },
        buildPoints(range: [number, number]): ColorPoint[] {
            return buildColorPoints(stops, range, { invert, logScale });
        },
        isInverted: () => invert,
        isLogScale: () => logScale,
    };
}
