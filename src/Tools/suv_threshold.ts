import type { OpacityPoint } from '../render/transferFunctions';
import type { VolumeChannel } from '../volume/VolumeStudy';
import { trimNumber, type Choice, type SliderField } from '../ui/controls';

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
    /** e.g. "≥ 2.5 SUVbw", or "Off". */
    describe(): string;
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
    modeChoice: Choice<ThresholdMode>,
    valueField: SliderField,
    cutoffReadout: HTMLElement,
    statsEl: HTMLElement,
    onChange: (cutoff: number | null) => void
): SuvThresholdControl {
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
            valueField.setRange(0, 100, 1);
            valueField.setUnit('% of max');
            valueField.value = relValue;
        } else {
            const hi = pet ? Math.max(1, pet.range[1]) : 20;
            absValue = Math.min(hi, Math.max(0, absValue));
            valueField.setRange(0, hi, hi >= 200 ? 1 : 0.1);
            valueField.setUnit(pet?.units ?? 'SUVbw');
            valueField.value = absValue;
        }
    };

    const formatValue = (v: number): string => {
        const units = pet?.units ?? 'SUVbw';
        return units === 'Bq/ml' ? `${Math.round(v)} ${units}` : `${trimNumber(v)} ${units}`;
    };

    const syncUI = () => {
        const cutoff = getActiveCutoff();
        // In % mode, say what the percentage comes to.
        cutoffReadout.textContent = cutoff !== null && mode === 'relative' ? `≥ ${formatValue(cutoff)}` : '';

        statsEl.replaceChildren();
        if (cutoff === null || !pet) return;
        const stats = computeThresholdStats(pet, cutoff);
        const rows = [
            ['Voxels', stats.voxelCount.toLocaleString()],
            ['Volume', `${stats.volumeMl.toFixed(1)} mL`],
            ['Mean', formatValue(stats.mean)],
        ];
        for (const [label, value] of rows) {
            const row = document.createElement('div');
            row.className = 'stat-row';
            const name = document.createElement('span');
            name.textContent = label;
            const strong = document.createElement('strong');
            strong.textContent = value;
            row.append(name, strong);
            statsEl.append(row);
        }
    };

    const notify = () => {
        syncUI();
        onChange(getActiveCutoff());
    };

    enabledCheckbox.addEventListener('change', () => {
        enabled = enabledCheckbox.checked;
        notify();
    });

    modeChoice.onChange((next) => {
        mode = next;
        syncSliderRange();
        notify();
    });

    valueField.onInput((v) => {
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
        describe() {
            const cutoff = getActiveCutoff();
            return cutoff === null ? 'Off' : `≥ ${formatValue(cutoff)}`;
        },
    };
}
