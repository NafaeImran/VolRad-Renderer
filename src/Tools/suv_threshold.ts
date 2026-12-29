import type { OpacityPoint } from '../render/transferFunctions';
import type { VolumeChannel } from '../volume/VolumeStudy';

export type ThresholdMode = 'absolute' | 'relative';

export interface ThresholdStats {
    cutoff: number;
    voxelCount: number;
    volumeMl: number;
    mean: number;
    max: number;
}

export interface SuvThresholdControl {
    setChannel(pet: VolumeChannel): void;
    isEnabled(): boolean;
    getCutoff(): number | null;
}

//convert slider value to an actual scalar cutoff based on absolute vs % of SUVmax mode
export function resolveCutoff(mode: ThresholdMode, value: number, petMax: number): number {
    if (mode === 'relative') {
        return (Math.min(100, Math.max(0, value)) / 100) * petMax;
    }
    return Math.max(0, value);
}

//count voxels >= cutoff and compute volume in mL (1 mL = 1000 mm^3) plus mean/max
export function computeThresholdStats(pet: VolumeChannel, cutoff: number): ThresholdStats {
    const scalars = pet.scalars;
    const [sx, sy, sz] = pet.geometry.spacing;
    const voxelVolMl = (sx * sy * sz) / 1000;

    let voxelCount = 0;
    let sum = 0;
    let max = 0;

    for (let i = 0; i < scalars.length; i++) {
        const v = scalars[i];
        if (v >= cutoff) {
            voxelCount++;
            sum += v;
            if (v > max) max = v;
        }
    }

    return {
        cutoff,
        voxelCount,
        volumeMl: voxelCount * voxelVolMl,
        mean: voxelCount > 0 ? sum / voxelCount : 0,
        max,
    };
}

//step opacity transfer function: 0 below cutoff, visible hotspot above cutoff
export function buildThresholdOpacity(
    range: [number, number],
    cutoff: number
): OpacityPoint[] {
    const [lo, hi] = range;
    const span = Math.max(1e-4, hi - lo);
    const eps = Math.max(1e-4, span * 0.002);
    const top = Math.max(hi, cutoff + eps);

    if (cutoff <= lo) {
        return [
            { x: lo, a: 0.85 },
            { x: top, a: 0.95 },
        ];
    }

    return [
        { x: lo, a: 0.0 },
        { x: Math.max(lo, cutoff - eps), a: 0.0 },
        { x: cutoff, a: 0.85 },
        { x: top, a: 0.95 },
    ];
}

//wire up the SUV threshold enable switch, mode picker, cutoff slider, and stats readout
export function createSuvThresholdControl(
    enabledCheckbox: HTMLInputElement,
    modeSelect: HTMLSelectElement,
    valueSlider: HTMLInputElement,
    valueReadout: HTMLElement,
    statsEl: HTMLElement,
    onChange: (cutoff: number | null) => void
): SuvThresholdControl {
    modeSelect.innerHTML = '';
    modeSelect.add(new Option('Absolute (SUV)', 'absolute'));
    modeSelect.add(new Option('Relative (% SUVmax)', 'relative'));
    modeSelect.value = 'absolute';

    let pet: VolumeChannel | undefined;
    let enabled = false;
    let mode: ThresholdMode = 'absolute';
    let absValue = 2.5;
    let relValue = 40;

    const getActiveCutoff = (): number | null => {
        if (!enabled || !pet) return null;
        return resolveCutoff(mode, mode === 'relative' ? relValue : absValue, pet.range[1]);
    };

    const syncSliderRange = () => {
        if (mode === 'relative') {
            valueSlider.min = '0';
            valueSlider.max = '100';
            valueSlider.step = '1';
            valueSlider.value = String(Math.round(relValue));
        } else {
            const hi = pet ? Math.max(1, pet.range[1]) : 20;
            const step = hi >= 200 ? 1 : 0.1;
            absValue = Math.min(hi, Math.max(0, absValue));
            valueSlider.min = '0';
            valueSlider.max = String(hi);
            valueSlider.step = String(step);
            valueSlider.value = String(absValue);
        }
    };

    const syncUI = () => {
        modeSelect.disabled = !enabled;
        valueSlider.disabled = !enabled;

        const units = pet?.units ?? 'SUVbw';
        const petMax = pet?.range[1] ?? 0;
        const cutoff = resolveCutoff(mode, mode === 'relative' ? relValue : absValue, petMax);
        const cutoffStr = units === 'Bq/ml' ? `${Math.round(cutoff)} ${units}` : `${cutoff.toFixed(2)} ${units}`;

        if (mode === 'relative') {
            valueReadout.textContent = `${Math.round(relValue)}% · ≥ ${cutoffStr}`;
        } else {
            valueReadout.textContent = `≥ ${cutoffStr}`;
        }

        if (!enabled || !pet) {
            statsEl.textContent = 'Off — showing full PET opacity curve';
            return;
        }

        const stats = computeThresholdStats(pet, cutoff);
        const meanStr = units === 'Bq/ml' ? `${Math.round(stats.mean)}` : stats.mean.toFixed(2);
        statsEl.textContent =
            `${stats.voxelCount.toLocaleString()} voxels · ${stats.volumeMl.toFixed(1)} mL · mean ${meanStr} ${units}`;
    };

    const notify = () => {
        syncUI();
        onChange(getActiveCutoff());
    };

    enabledCheckbox.addEventListener('change', () => {
        enabled = enabledCheckbox.checked;
        notify();
    });

    modeSelect.addEventListener('change', () => {
        mode = modeSelect.value as ThresholdMode;
        syncSliderRange();
        notify();
    });

    valueSlider.addEventListener('input', () => {
        const v = Number(valueSlider.value);
        if (mode === 'relative') relValue = v;
        else absValue = v;
        notify();
    });

    syncSliderRange();
    syncUI();

    return {
        setChannel(nextPet: VolumeChannel) {
            pet = nextPet;
            //default absolute cutoff to 2.5 SUV (or 25% of range if units are Bq/ml)
            if (nextPet.units === 'SUVbw') {
                absValue = Math.min(2.5, nextPet.range[1] * 0.5);
            } else {
                absValue = nextPet.range[1] * 0.25;
            }
            syncSliderRange();
            syncUI();
        },
        isEnabled: () => enabled,
        getCutoff: getActiveCutoff,
    };
}
