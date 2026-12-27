import { trimNumber, type Choice } from '../ui/controls';

export interface SuvRangePreset {
    name: string;
    min: number;
    max: number;
}

//shown as chips on the PET transfer function card
export const SUV_RANGE_PRESETS: SuvRangePreset[] = [
    { name: 'Full', min: -Infinity, max: Infinity },
    { name: '0–5',  min: 0, max: 5 },
    { name: '0–10', min: 0, max: 10 },
    { name: '0–15', min: 0, max: 15 },
    { name: '0–20', min: 0, max: 20 },
];

export interface SuvRangeControl {
    getDisplayRange(): [number, number];
    setVolumeBounds(range: [number, number]): void;
}

export function createSuvRangeControl(
    presetChips: Choice,
    minInput: HTMLInputElement,
    maxInput: HTMLInputElement,
    onChange: (displayRange: [number, number]) => void
): SuvRangeControl {
    let volumeRange: [number, number] = [0, 1];
    let currentMin = 0;
    let currentMax = 1;

    presetChips.value = SUV_RANGE_PRESETS[0].name;

    const resolve = (presetMin: number, presetMax: number): [number, number] => [
        Number.isFinite(presetMin) ? presetMin : volumeRange[0],
        Number.isFinite(presetMax) ? presetMax : volumeRange[1],
    ];

    //null = a custom range, so no chip is pressed
    const matchPreset = (lo: number, hi: number): string | null => {
        for (const p of SUV_RANGE_PRESETS) {
            const [pLo, pHi] = resolve(p.min, p.max);
            if (Math.abs(pLo - lo) < 0.001 && Math.abs(pHi - hi) < 0.001) return p.name;
        }
        return null;
    };

    const syncUI = () => {
        minInput.value = trimNumber(currentMin);
        maxInput.value = trimNumber(currentMax);
        presetChips.value = matchPreset(currentMin, currentMax);
    };

    const notify = () => onChange([currentMin, currentMax]);

    presetChips.onChange((name) => {
        const preset = SUV_RANGE_PRESETS.find((p) => p.name === name);
        if (!preset) return;
        [currentMin, currentMax] = resolve(preset.min, preset.max);
        syncUI();
        notify();
    });

    const onInputChange = () => {
        const lo = parseFloat(minInput.value);
        const hi = parseFloat(maxInput.value);
        if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
            syncUI();
            return;
        }
        currentMin = Math.max(volumeRange[0], lo);
        currentMax = Math.max(currentMin + 0.01, hi);
        syncUI();
        notify();
    };
    minInput.addEventListener('change', onInputChange);
    maxInput.addEventListener('change', onInputChange);

    return {
        getDisplayRange: () => [currentMin, currentMax],
        setVolumeBounds(range: [number, number]) {
            volumeRange = range;
            const wasFullRange = presetChips.value === SUV_RANGE_PRESETS[0].name;
            if (wasFullRange) {
                currentMin = range[0];
                currentMax = range[1];
            } else {
                currentMin = Math.max(range[0], currentMin);
                currentMax = Math.min(range[1], Math.max(currentMin + 0.01, currentMax));
            }
            minInput.min = String(range[0]);
            minInput.max = String(range[1]);
            maxInput.min = String(range[0]);
            maxInput.max = String(range[1]);
            minInput.step = '0.1';
            maxInput.step = '0.1';
            syncUI();
        },
    };
}
