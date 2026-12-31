/**
 * PNG snapshots: each view's WebGL picture with the HTML, SVG and canvas overlays drawn on top.
 * Overlays are redrawn at the output size rather than enlarged, so they stay sharp at 2×.
 */

export interface SnapshotView {
    pane: HTMLElement;
    /** Must draw the frame before returning its promise (see captureView). */
    capture(scale: number): Promise<HTMLImageElement>;
    /** Draws the crosshairs in CSS pixels from the pane's corner; nothing if they are off. */
    drawCrosshairs?(ctx: CanvasRenderingContext2D): void;
}

export interface SnapshotOptions {
    /** Multiple of the on-screen resolution. */
    scale: number;
    legend: boolean;
    /** View names, slab and slice positions. */
    labels: boolean;
    measurements: boolean;
}

const MEASUREMENTS = 'svg.ruler-overlay, svg.voi-overlay';
/** Half-placed measurements and the marker that follows the profile chart's cursor. */
const TEMPORARY = '[class*="--draft"], .profile-marker';

/** Set by style sheets, which an SVG loses once it is drawn as an image. */
const SVG_STYLES = [
    'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
    'stroke-dasharray', 'paint-order', 'opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor',
    'dominant-baseline', 'display', 'visibility',
];

const isShown = (el: Element): boolean => {
    const { width, height } = el.getBoundingClientRect();
    return width > 0 && height > 0;
};

export const shownViews = (views: SnapshotView[]): SnapshotView[] => views.filter((v) => isShown(v.pane));

export const hasMeasurements = (views: SnapshotView[]): boolean =>
    views.some((v) => [...v.pane.querySelectorAll(MEASUREMENTS)].some((svg) => svg.childElementCount > 0));

/** Area covering all the panes, in CSS pixels on the page. */
function boundsOf(views: SnapshotView[]): DOMRect {
    const rects = views.map((v) => v.pane.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    return new DOMRect(
        left,
        top,
        Math.max(...rects.map((r) => r.right)) - left,
        Math.max(...rects.map((r) => r.bottom)) - top
    );
}

/** Output size in pixels. */
export function snapshotSize(views: SnapshotView[], scale: number): [number, number] {
    const { width, height } = boundsOf(views);
    const k = scale * (window.devicePixelRatio || 1);
    return [Math.round(width * k), Math.round(height * k)];
}

/** A standalone copy of an overlay as it looks now, `k` output pixels per CSS pixel. */
async function svgToImage(svg: SVGSVGElement, k: number): Promise<HTMLImageElement> {
    const { width, height } = svg.getBoundingClientRect();
    const copy = svg.cloneNode(true) as SVGSVGElement;
    const originals = svg.querySelectorAll<SVGElement>('*');
    copy.querySelectorAll<SVGElement>('*').forEach((el, i) => {
        const style = getComputedStyle(originals[i]);
        for (const name of SVG_STYLES) el.style.setProperty(name, style.getPropertyValue(name));
    });
    copy.querySelectorAll(TEMPORARY).forEach((el) => el.remove());
    copy.setAttribute('viewBox', `0 0 ${width} ${height}`);
    copy.setAttribute('width', String(width * k));
    copy.setAttribute('height', String(height * k));

    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
    await image.decode();
    return image;
}

/** Rounded background box; `grow` widens it beyond the element. */
function drawBox(ctx: CanvasRenderingContext2D, r: DOMRect, fill: string, radius: number, border?: string, grow = 0): void {
    ctx.beginPath();
    ctx.roundRect(r.x - grow, r.y, r.width + 2 * grow, r.height, radius);
    ctx.fillStyle = fill;
    ctx.fill();
    if (border) {
        ctx.strokeStyle = border;
        ctx.lineWidth = 1;
        ctx.stroke();
    }
}

/** An element's text where it is on the page, cut off where the element ends. */
function drawText(ctx: CanvasRenderingContext2D, el: Element): void {
    const range = document.createRange();
    range.selectNodeContents(el);
    const at = range.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y - 2, box.width, box.height + 4);
    ctx.clip();
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.fillStyle = style.color;
    ctx.textBaseline = 'middle';
    ctx.fillText(el.textContent ?? '', at.x, at.y + at.height / 2);
    ctx.restore();
}

function drawLabels(ctx: CanvasRenderingContext2D, pane: HTMLElement): void {
    for (const label of pane.querySelectorAll('.pane__label')) {
        if (!isShown(label)) continue;
        const box = label.getBoundingClientRect();
        drawBox(ctx, box, getComputedStyle(label).backgroundColor, box.height / 2);
        drawText(ctx, label);
    }
    // The readout sits on the slider's bar, which is left out, so it gets a box of its own.
    const readout = pane.querySelector('.pane__readout');
    if (readout && isShown(readout) && readout.textContent) {
        const box = readout.getBoundingClientRect();
        const tall = new DOMRect(box.x, box.y - 3, box.width, box.height + 6);
        drawBox(ctx, tall, getComputedStyle(readout.parentElement!).backgroundColor, tall.height / 2, undefined, 8);
        drawText(ctx, readout);
    }
}

function drawLegend(ctx: CanvasRenderingContext2D, pane: HTMLElement): void {
    const legend = pane.querySelector('.scalar-bar');
    if (!legend || !isShown(legend)) return;
    const style = getComputedStyle(legend);
    drawBox(ctx, legend.getBoundingClientRect(), style.backgroundColor, parseFloat(style.borderRadius), style.borderColor);
    for (const bar of legend.querySelectorAll('canvas')) {
        const r = bar.getBoundingClientRect();
        ctx.drawImage(bar, r.x, r.y, r.width, r.height);
        ctx.strokeStyle = getComputedStyle(bar).borderColor;
        ctx.lineWidth = 1;
        ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.width - 1, r.height - 1);
    }
    for (const text of legend.querySelectorAll('.scalar-bar__title, .scalar-bar__ticks span')) drawText(ctx, text);
}

export async function takeSnapshot(views: SnapshotView[], options: SnapshotOptions): Promise<Blob> {
    const shown = shownViews(views);
    if (shown.length === 0) throw new Error('There is no view to capture.');
    const bounds = boundsOf(shown);
    const k = options.scale * (window.devicePixelRatio || 1);
    const [width, height] = snapshotSize(shown, options.scale);
    const newLayer = (w = width, h = height) => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('The browser could not create an image this large.');
        return { canvas, ctx };
    };

    // Read everything before the first await, so the views and their overlays show the same moment.
    const pending = shown.map(({ pane, capture, drawCrosshairs }) => {
        const r = pane.getBoundingClientRect();
        const crosshairs = newLayer(Math.round(r.width * k), Math.round(r.height * k));
        crosshairs.ctx.scale(k, k);
        drawCrosshairs?.(crosshairs.ctx);
        const overlays = options.measurements ? [...pane.querySelectorAll<SVGSVGElement>(MEASUREMENTS)] : [];
        return {
            x: Math.round((r.x - bounds.x) * k),
            y: Math.round((r.y - bounds.y) * k),
            width: Math.round(r.width * k),
            height: Math.round(r.height * k),
            layers: Promise.all([
                capture(options.scale),
                crosshairs.canvas,
                ...overlays.filter((svg) => svg.childElementCount > 0).map((svg) => svgToImage(svg, k)),
            ]),
        };
    });
    const notes = newLayer();
    for (const { pane } of shown) {
        const { ctx } = notes;
        const r = pane.getBoundingClientRect();
        ctx.save();
        ctx.setTransform(k, 0, 0, k, -bounds.x * k, -bounds.y * k);
        ctx.beginPath();
        ctx.rect(r.x, r.y, r.width, r.height);
        ctx.clip();
        if (options.labels) drawLabels(ctx, pane);
        if (options.legend) drawLegend(ctx, pane);
        ctx.restore();
    }

    const { canvas, ctx } = newLayer();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    for (const view of pending) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(view.x, view.y, view.width, view.height);
        ctx.clip();
        for (const image of await view.layers) ctx.drawImage(image, view.x, view.y);
        ctx.restore();
    }
    ctx.drawImage(notes.canvas, 0, 0);

    return new Promise((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The image is too large for this browser.'))), 'image/png')
    );
}

/** e.g. volrad-pet-ct-20261230-141503.png */
export function snapshotName(hasCt: boolean, date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
    const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    return `volrad-pet${hasCt ? '-ct' : ''}-${day}-${time}.png`;
}
