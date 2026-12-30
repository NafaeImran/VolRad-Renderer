import type { Vec3 } from '../volume/VolumeStudy';
import { icon, type SliderField } from '../ui/controls';

/**
 * +1: seen from above the head, the patient turns clockwise (the camera orbits anticlockwise).
 * -1: the other way.
 */
export type TurntableDirection = 1 | -1;

export interface TurntableState {
    playing: boolean;
    /** Degrees per second. */
    speed: number;
    direction: TurntableDirection;
}

export const DEFAULT_TURNTABLE: TurntableState = { playing: false, speed: 30, direction: 1 };
export const TURNTABLE_SPEED_RANGE: [number, number] = [5, 180];

/** Rotate a point about the vertical (world +Z) axis through `centre`, by `deg` (right-hand rule). */
export function rotateAboutZ(p: Vec3, centre: Vec3, deg: number): Vec3 {
    const r = (deg * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const dx = p[0] - centre[0];
    const dy = p[1] - centre[1];
    return [centre[0] + c * dx - s * dy, centre[1] + s * dx + c * dy, p[2]];
}

/** Rotate a direction vector (no translation) about +Z. */
export function rotateDirAboutZ(v: Vec3, deg: number): Vec3 {
    return rotateAboutZ(v, [0, 0, 0], deg);
}

/** What the card drives; VolumeRenderer implements it. */
export interface TurntableTarget {
    setTurntable(state: Partial<TurntableState>): void;
    getTurntable(): TurntableState;
    onTurntableChange(cb: (state: TurntableState, reason: 'user' | 'interaction') => void): void;
}

export interface TurntableElements {
    playButton: HTMLButtonElement;
    speed: SliderField;
    speedValue: HTMLElement;
    direction: HTMLSelectElement;
    presetButton: HTMLButtonElement;
    hintEl: HTMLElement;
}

/** Wire the cine play button (3D toolbar) and its settings (View card). `onPreset` applies the PET MIP cine preset and starts playback. */
export function createTurntableControl(
    els: TurntableElements,
    target: TurntableTarget,
    onPreset: () => void
): void {
    els.speed.setRange(...TURNTABLE_SPEED_RANGE, 5);
    els.direction.innerHTML = '';
    els.direction.add(new Option('Clockwise (seen from head)', '1'));
    els.direction.add(new Option('Anticlockwise (seen from head)', '-1'));

    const sync = (state: TurntableState, reason?: 'user' | 'interaction') => {
        const action = state.playing ? 'Pause cine rotation' : 'Play cine rotation';
        els.playButton.replaceChildren(icon(state.playing ? 'pause' : 'play'));
        els.playButton.setAttribute('aria-label', action);
        els.playButton.title = action;
        els.speed.value = state.speed;
        els.speedValue.textContent = `${(360 / state.speed).toFixed(1)} s per turn`;
        els.direction.value = String(state.direction);
        if (state.playing) els.hintEl.textContent = 'Rotating about the head–foot axis · click the 3D view to pause';
        else if (reason === 'interaction') els.hintEl.textContent = 'Paused because you moved the view · press Play to resume';
        else els.hintEl.textContent = '▶ on the 3D view spins it about the head–foot axis';
    };

    els.playButton.addEventListener('click', () => target.setTurntable({ playing: !target.getTurntable().playing }));
    els.speed.onInput((speed) => target.setTurntable({ speed }));
    els.direction.addEventListener('change', () =>
        target.setTurntable({ direction: Number(els.direction.value) as TurntableDirection })
    );
    els.presetButton.addEventListener('click', onPreset);

    target.onTurntableChange(sync);
    sync(target.getTurntable());
}
