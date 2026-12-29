import { trimNumber, type SliderField } from '../ui/controls';

/** Volume lighting coefficients (vtkVolumeProperty). They only show while Shading is on. */
export interface LightingState {
    ambient: number;
    diffuse: number;
    specular: number;
    specularPower: number;
}

/** Ray-casting quality settings (vtkVolumeMapper + a shader patch for jittering). */
export interface QualityState {
    /** Ray step as a multiple of the smallest voxel spacing. Smaller = finer, slower. */
    sampleDistanceFactor: number;
    /** Random per-pixel ray start offset; hides the wood-grain banding of regular steps. */
    jittering: boolean;
    /** Render at reduced resolution while the camera moves, adapting to the frame rate. */
    autoAdjust: boolean;
}

export const DEFAULT_LIGHTING: LightingState = { ambient: 0.25, diffuse: 0.75, specular: 0.2, specularPower: 10 };
export const DEFAULT_QUALITY: QualityState = { sampleDistanceFactor: 0.5, jittering: true, autoAdjust: true };

export const SAMPLE_DISTANCE_RANGE: [number, number] = [0.25, 2];

/** What the card's controls drive; VolumeRenderer implements it. */
export interface LightingQualityTarget {
    setLighting(lighting: Partial<LightingState>): void;
    setQuality(quality: Partial<QualityState>): void;
    getMinSpacing(): number | undefined;
}

export interface LightingQualityElements {
    ambient: SliderField;
    diffuse: SliderField;
    specular: SliderField;
    specularPower: SliderField;
    /** Holds the four lighting sliders. */
    lightingGroup: HTMLElement;
    lightingNote: HTMLElement;
    sampleDistance: SliderField;
    sampleDistanceValue: HTMLElement;
    jittering: HTMLInputElement;
    autoAdjust: HTMLInputElement;
    resetButton: HTMLButtonElement;
}

export interface LightingQualityControl {
    /** Replace the lighting sliders with a reason when shading has no effect (Shading off, or a projection mode). */
    setLightingActive(active: boolean, reason?: string): void;
    /** Refresh the mm readout after a new study (the step is relative to its voxel spacing). */
    refresh(): void;
    /** e.g. "Ambient 0.25 · step 0.5×". */
    describe(): string;
}

/** Wire the Lighting & Quality card to the renderer. */
export function createLightingQualityControl(
    els: LightingQualityElements,
    target: LightingQualityTarget
): LightingQualityControl {
    const lighting: LightingState = { ...DEFAULT_LIGHTING };
    const quality: QualityState = { ...DEFAULT_QUALITY };

    const sliders: { key: keyof LightingState; field: SliderField }[] = [
        { key: 'ambient', field: els.ambient },
        { key: 'diffuse', field: els.diffuse },
        { key: 'specular', field: els.specular },
        { key: 'specularPower', field: els.specularPower },
    ];

    const syncSampleReadout = () => {
        const f = quality.sampleDistanceFactor;
        const spacing = target.getMinSpacing();
        els.sampleDistanceValue.textContent = spacing ? `${(f * spacing).toFixed(2)} mm` : '';
    };

    const syncUI = () => {
        for (const s of sliders) s.field.value = lighting[s.key];
        els.sampleDistance.value = quality.sampleDistanceFactor;
        els.jittering.checked = quality.jittering;
        els.autoAdjust.checked = quality.autoAdjust;
        syncSampleReadout();
    };

    for (const s of sliders) {
        s.field.onInput((v) => {
            lighting[s.key] = v;
            target.setLighting({ [s.key]: lighting[s.key] });
        });
    }

    els.sampleDistance.setRange(...SAMPLE_DISTANCE_RANGE, 0.05);
    els.sampleDistance.onInput((factor) => {
        quality.sampleDistanceFactor = factor;
        syncSampleReadout();
        target.setQuality({ sampleDistanceFactor: quality.sampleDistanceFactor });
    });
    els.jittering.addEventListener('change', () => {
        quality.jittering = els.jittering.checked;
        target.setQuality({ jittering: quality.jittering });
    });
    els.autoAdjust.addEventListener('change', () => {
        quality.autoAdjust = els.autoAdjust.checked;
        target.setQuality({ autoAdjust: quality.autoAdjust });
    });
    els.resetButton.addEventListener('click', () => {
        Object.assign(lighting, DEFAULT_LIGHTING);
        Object.assign(quality, DEFAULT_QUALITY);
        syncUI();
        target.setLighting(lighting);
        target.setQuality(quality);
    });

    syncUI();

    return {
        setLightingActive(active, reason) {
            els.lightingGroup.hidden = !active;
            els.lightingNote.textContent = active ? '' : reason ?? '';
            els.lightingNote.hidden = active;
        },
        refresh: syncSampleReadout,
        describe: () => `Ambient ${trimNumber(lighting.ambient)} · step ${trimNumber(quality.sampleDistanceFactor)}×`,
    };
}
