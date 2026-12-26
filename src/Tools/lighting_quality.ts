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
    ambient: HTMLInputElement;
    diffuse: HTMLInputElement;
    specular: HTMLInputElement;
    specularPower: HTMLInputElement;
    ambientValue: HTMLElement;
    diffuseValue: HTMLElement;
    specularValue: HTMLElement;
    specularPowerValue: HTMLElement;
    lightingNote: HTMLElement;
    sampleDistance: HTMLInputElement;
    sampleDistanceValue: HTMLElement;
    jittering: HTMLInputElement;
    autoAdjust: HTMLInputElement;
    resetButton: HTMLButtonElement;
}

export interface LightingQualityControl {
    /** Grey out the lighting sliders when shading has no effect (Shading off, or a projection mode). */
    setLightingActive(active: boolean, reason?: string): void;
    /** Refresh the mm readout after a new study (the step is relative to its voxel spacing). */
    refresh(): void;
}

/** Wire the Lighting & Quality card to the renderer. */
export function createLightingQualityControl(
    els: LightingQualityElements,
    target: LightingQualityTarget
): LightingQualityControl {
    const lighting: LightingState = { ...DEFAULT_LIGHTING };
    const quality: QualityState = { ...DEFAULT_QUALITY };

    const sliders: { key: keyof LightingState; input: HTMLInputElement; out: HTMLElement; digits: number }[] = [
        { key: 'ambient', input: els.ambient, out: els.ambientValue, digits: 2 },
        { key: 'diffuse', input: els.diffuse, out: els.diffuseValue, digits: 2 },
        { key: 'specular', input: els.specular, out: els.specularValue, digits: 2 },
        { key: 'specularPower', input: els.specularPower, out: els.specularPowerValue, digits: 0 },
    ];

    const syncSampleReadout = () => {
        const f = quality.sampleDistanceFactor;
        const spacing = target.getMinSpacing();
        els.sampleDistanceValue.textContent = spacing
            ? `${f.toFixed(2)}× · ${(f * spacing).toFixed(2)} mm`
            : `${f.toFixed(2)}×`;
    };

    const syncUI = () => {
        for (const s of sliders) {
            s.input.value = String(lighting[s.key]);
            s.out.textContent = lighting[s.key].toFixed(s.digits);
        }
        els.sampleDistance.value = String(quality.sampleDistanceFactor);
        els.jittering.checked = quality.jittering;
        els.autoAdjust.checked = quality.autoAdjust;
        syncSampleReadout();
    };

    for (const s of sliders) {
        s.input.addEventListener('input', () => {
            lighting[s.key] = Number(s.input.value);
            s.out.textContent = lighting[s.key].toFixed(s.digits);
            target.setLighting({ [s.key]: lighting[s.key] });
        });
    }

    els.sampleDistance.min = String(SAMPLE_DISTANCE_RANGE[0]);
    els.sampleDistance.max = String(SAMPLE_DISTANCE_RANGE[1]);
    els.sampleDistance.addEventListener('input', () => {
        quality.sampleDistanceFactor = Number(els.sampleDistance.value);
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
            for (const s of sliders) s.input.disabled = !active;
            els.lightingNote.textContent = active ? '' : reason ?? '';
            els.lightingNote.hidden = active;
        },
        refresh: syncSampleReadout,
    };
}
