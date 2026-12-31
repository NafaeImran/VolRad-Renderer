import type { Vec3 } from '../volume/VolumeStudy';
import { CROSSHAIR_COLORS } from './crosshairs';
import type { RulerViewport } from './distance_ruler';

/** Half the side of the marker's squares, in CSS pixels at any zoom. */
const HALF_SIZE = 24;
/** Movement, in pixels, that turns a click into a drag. */
const CLICK_SLOP = 4;

export interface Crosshair3dOptions {
    viewport: Pick<RulerViewport, 'container' | 'onViewChange'>;
    /** Container pixels, even for points outside the camera's clipping range; null if behind the camera. */
    project(world: Vec3): [number, number] | null;
    /** Where the three slices meet, or null when the marker is off. */
    getPoint(): Vec3 | null;
    /** The point under the cursor, or null to ignore the click. */
    pick(clientX: number, clientY: number): Vec3 | null;
    onPick(world: Vec3): void;
}

export interface Crosshair3d {
    /** Redraw on the next frame. */
    update(): void;
    /** Draws the marker in CSS pixels from the container's corner. */
    paint(ctx: CanvasRenderingContext2D): void;
}

/**
 * Marks in the 3D view where the slices meet, and reports clicks there. The marker is three small
 * squares lying in the slice planes, so seen from the front, side or top it shows the same coloured
 * lines as the matching 2D view. It is drawn over the volume, so nothing hides it.
 */
export function createCrosshair3d(options: Crosshair3dOptions): Crosshair3d {
    const { viewport, project, getPoint, pick, onPick } = options;
    const { container } = viewport;

    const canvas = document.createElement('canvas');
    canvas.className = 'pane__crosshairs';
    container.after(canvas);

    const paint = (ctx: CanvasRenderingContext2D) => {
        const point = getPoint();
        const centre = point && project(point);
        if (!point || !centre) return;

        // How far 1 mm along each patient axis moves on screen.
        const axes: [number, number][] = [];
        for (let a = 0; a < 3; a++) {
            const moved: Vec3 = [...point];
            moved[a] += 1;
            const p = project(moved);
            if (!p) return;
            axes.push([p[0] - centre[0], p[1] - centre[1]]);
        }
        // Three perpendicular axes keep this sum from every angle, so the size holds while orbiting.
        const pxPerMm = Math.sqrt(axes.reduce((sum, [x, y]) => sum + x * x + y * y, 0) / 2);
        if (!(pxPerMm > 0)) return;
        const mm = HALF_SIZE / pxPerMm;

        const squares = CROSSHAIR_COLORS.map((color, normal) => {
            const [u, v] = axes.filter((_, a) => a !== normal);
            const path = new Path2D();
            for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
                path.lineTo(
                    centre[0] + (u[0] * s + v[0] * t) * mm,
                    centre[1] + (u[1] * s + v[1] * t) * mm
                );
            }
            path.closePath();
            return { color, path };
        });
        const dot = new Path2D();
        dot.arc(centre[0], centre[1], 2.5, 0, 2 * Math.PI);

        ctx.save();
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.lineWidth = 4;
        for (const { path } of squares) ctx.stroke(path);
        ctx.lineWidth = 2;
        for (const { color, path } of squares) {
            ctx.strokeStyle = color;
            ctx.stroke(path);
        }
        ctx.strokeStyle = '#ffffff';
        ctx.stroke(dot);
        ctx.fillStyle = '#202124';
        ctx.fill(dot);
        ctx.restore();
    };

    let queued = false;
    const update = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            const { width, height } = container.getBoundingClientRect();
            const dpr = window.devicePixelRatio || 1;
            canvas.width = width * dpr;
            canvas.height = height * dpr;
            canvas.style.width = `${width}px`;
            canvas.style.height = `${height}px`;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.scale(dpr, dpr);
            paint(ctx);
        });
    };
    viewport.onViewChange(update);

    // An active measuring tool stops these events before they get here.
    let down: { x: number; y: number } | null = null;
    container.addEventListener('pointerdown', (e) => {
        const plain = e.button === 0 && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
        down = plain ? { x: e.clientX, y: e.clientY } : null;
    });
    container.addEventListener('pointermove', (e) => {
        if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP) down = null;
    });
    container.addEventListener('pointercancel', () => (down = null));
    container.addEventListener('pointerup', (e) => {
        if (e.button !== 0 || !down) return;
        const { x, y } = down;
        down = null;
        if (Math.hypot(e.clientX - x, e.clientY - y) > CLICK_SLOP) return;
        const world = pick(e.clientX, e.clientY);
        if (world) onPick(world);
    });

    return { update, paint };
}
