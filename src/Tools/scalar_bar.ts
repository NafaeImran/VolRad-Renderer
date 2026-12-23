import type vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';

export interface ScalarBarChannel {
    title: string;
    units: string;
    range: [number, number];
    ctf: vtkColorTransferFunction;
    visible: boolean;
}

export interface ScalarBarOverlay {
    update(channels: ScalarBarChannel[]): void;
    setVisible(visible: boolean): void;
    isVisible(): boolean;
    dispose(): void;
}

const BAR_WIDTH = 14;
const BAR_HEIGHT = 136;
const TICK_COUNT = 5;

//format tick numbers cleanly based on the value span
function formatTick(value: number, span: number): string {
    const absSpan = Math.abs(span);
    if (absSpan >= 200) return Math.round(value).toString();
    if (absSpan >= 20) return value.toFixed(1);
    return value.toFixed(2);
}

//paint vertical gradient from max (top) to min (bottom) using the vtk color map
function drawGradientBar(
    canvas: HTMLCanvasElement,
    ctf: vtkColorTransferFunction,
    range: [number, number]
): void {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(BAR_WIDTH * dpr);
    canvas.height = Math.round(BAR_HEIGHT * dpr);
    canvas.style.width = `${BAR_WIDTH}px`;
    canvas.style.height = `${BAR_HEIGHT}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const [lo, hi] = range;
    const span = hi - lo || 1;
    const rgb: [number, number, number] = [0, 0, 0];
    const h = canvas.height;
    const w = canvas.width;

    for (let y = 0; y < h; y++) {
        const t = 1 - y / Math.max(1, h - 1);
        ctf.getColor(lo + t * span, rgb);
        const r = Math.round(Math.min(1, Math.max(0, rgb[0])) * 255);
        const g = Math.round(Math.min(1, Math.max(0, rgb[1])) * 255);
        const b = Math.round(Math.min(1, Math.max(0, rgb[2])) * 255);
        ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        ctx.fillRect(0, y, w, 1);
    }
}

//build the on-canvas scalar bar legend overlay inside the viewport
export function createScalarBarOverlay(container: HTMLElement): ScalarBarOverlay {
    let visible = true;
    let lastChannels: ScalarBarChannel[] = [];

    const render = () => {
        const active = lastChannels.filter((c) => c.visible);
        if (!visible || active.length === 0) {
            container.hidden = true;
            container.innerHTML = '';
            return;
        }

        container.hidden = false;
        container.innerHTML = '';

        for (const ch of active) {
            const item = document.createElement('div');
            item.className = 'scalar-bar__item';

            const head = document.createElement('div');
            head.className = 'scalar-bar__title';
            head.textContent = ch.units ? `${ch.title} (${ch.units})` : ch.title;

            const body = document.createElement('div');
            body.className = 'scalar-bar__body';

            const canvas = document.createElement('canvas');
            canvas.className = 'scalar-bar__canvas';
            drawGradientBar(canvas, ch.ctf, ch.range);

            const ticks = document.createElement('div');
            ticks.className = 'scalar-bar__ticks';
            const [lo, hi] = ch.range;
            const span = hi - lo;
            for (let i = 0; i < TICK_COUNT; i++) {
                const t = 1 - i / (TICK_COUNT - 1);
                const tick = document.createElement('span');
                tick.textContent = formatTick(lo + t * span, span);
                ticks.appendChild(tick);
            }

            body.append(canvas, ticks);
            item.append(head, body);
            container.appendChild(item);
        }
    };

    return {
        update(channels: ScalarBarChannel[]) {
            lastChannels = channels;
            render();
        },
        setVisible(next: boolean) {
            visible = next;
            render();
        },
        isVisible: () => visible,
        dispose() {
            lastChannels = [];
            container.innerHTML = '';
            container.hidden = true;
        },
    };
}
