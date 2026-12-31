import type { SliderField } from '../ui/controls';

export interface FusionWeights {
    ctWeight: number;
    petWeight: number;
}

export interface FusionBlendControl {
    getAlpha(): number;
    setAlpha(alpha: number, notify?: boolean): void;
    setEnabled(enabled: boolean): void;
}

//keep alpha clamped between 0 and 1
export function clampAlpha(alpha: number): number {
    return Math.min(1, Math.max(0, alpha));
}

//compute ct and pet weights from blend ratio (0 = ct only, 0.5 = 50/50, 1 = pet only)
//when only one channel is visible, give it full weight so hiding CT doesn't wash out PET
export function computeFusionWeights(
    alpha: number,
    ctVisible: boolean,
    petVisible: boolean
): FusionWeights {
    const a = clampAlpha(alpha);
    if (ctVisible && petVisible) {
        return { ctWeight: 1 - a, petWeight: a };
    }
    return {
        ctWeight: ctVisible ? 1 : 0,
        petWeight: petVisible ? 1 : 0,
    };
}

//e.g. "50% CT · 50% PET"
export function formatFusionLabel(alpha: number): string {
    const petPct = Math.round(clampAlpha(alpha) * 100);
    const ctPct = 100 - petPct;
    if (petPct === 0) return 'CT only';
    if (petPct === 100) return 'PET only';
    return `${ctPct}% CT · ${petPct}% PET`;
}

//wire up the 0-100 % PET slider and label to the renderer callback
export function createFusionBlendControl(
    field: SliderField,
    readout: HTMLElement,
    onChange: (alpha: number) => void,
    initialAlpha = 0.5
): FusionBlendControl {
    let alpha = clampAlpha(initialAlpha);

    const syncUI = () => {
        field.value = Math.round(alpha * 100);
        readout.textContent = field.disabled ? '' : formatFusionLabel(alpha);
    };

    field.onInput((percent) => {
        alpha = clampAlpha(percent / 100);
        readout.textContent = formatFusionLabel(alpha);
        onChange(alpha);
    });

    syncUI();

    return {
        getAlpha: () => alpha,
        setAlpha(next: number, notify = true) {
            alpha = clampAlpha(next);
            syncUI();
            if (notify) onChange(alpha);
        },
        setEnabled(enabled: boolean) {
            field.disabled = !enabled;
            syncUI();
        },
    };
}
