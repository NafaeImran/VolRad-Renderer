import type { OpacityPoint } from '../render/transferFunctions';

export interface CtWindowLevelPreset {
    name: string;
    window: number;
    level: number;
}

export interface CtWindowLevelControl {
    getWindow(): number;
    getLevel(): number;
    setWindowLevel(window: number, level: number, notify?: boolean): void;
    applyPreset(name: string, notify?: boolean): void;
    setEnabled(enabled: boolean): void;
}

//standard radiology CT window/level presets in Hounsfield Units
export const CT_WL_PRESETS: CtWindowLevelPreset[] = [
    { name: 'Default (Full)', window: 2000, level: 0 },
    { name: 'Lung',           window: 1500, level: -600 },
    { name: 'Soft Tissue',    window: 400,  level: 40 },
    { name: 'Bone',           window: 2000, level: 500 },
    { name: 'Brain',          window: 80,   level: 40 },
    { name: 'Liver',          window: 150,  level: 30 },
];

export const CUSTOM_PRESET_NAME = 'Custom';

//convert window width (W) and level center (L) into [low, high] HU bounds
export function windowLevelRange(window: number, level: number): [number, number] {
    const w = Math.max(1, window);
    return [level - w / 2, level + w / 2];
}

//air in CT (and out-of-bounds fill in ct_fuser) is -1000 HU; keep it transparent in 3D
const AIR_OPACITY_FLOOR_HU = -850;

//build a CT opacity ramp that keeps air and values below the window transparent
export function buildCtWindowOpacity(window: number, level: number): OpacityPoint[] {
    const [low, high] = windowLevelRange(window, level);
    const opLow = Math.max(low, AIR_OPACITY_FLOOR_HU);
    const opHigh = Math.max(high, opLow + 1);
    const span = opHigh - opLow;
    return [
        { x: opLow - 1,            a: 0.0 },
        { x: opLow,                a: 0.0 },
        { x: opLow + span * 0.25,  a: 0.04 },
        { x: opLow + span * 0.6,   a: 0.18 },
        { x: opHigh,               a: 0.45 },
    ];
}

//wire up preset dropdown, window/level sliders, and HU readouts
export function createCtWindowLevelControl(
    presetSelect: HTMLSelectElement,
    windowSlider: HTMLInputElement,
    levelSlider: HTMLInputElement,
    windowReadout: HTMLElement,
    levelReadout: HTMLElement,
    onChange: (window: number, level: number) => void,
    initialWindow = CT_WL_PRESETS[0].window,
    initialLevel = CT_WL_PRESETS[0].level
): CtWindowLevelControl {
    //populate presets + custom entry
    presetSelect.innerHTML = '';
    for (const p of CT_WL_PRESETS) {
        presetSelect.add(new Option(p.name, p.name));
    }
    presetSelect.add(new Option(CUSTOM_PRESET_NAME, CUSTOM_PRESET_NAME));

    let currentWindow = Math.max(1, initialWindow);
    let currentLevel = initialLevel;

    const matchPresetName = (w: number, l: number): string => {
        const hit = CT_WL_PRESETS.find((p) => p.window === w && p.level === l);
        return hit ? hit.name : CUSTOM_PRESET_NAME;
    };

    const syncUI = () => {
        windowSlider.value = String(Math.round(currentWindow));
        levelSlider.value = String(Math.round(currentLevel));
        windowReadout.textContent = `${Math.round(currentWindow)} HU`;
        levelReadout.textContent = `${Math.round(currentLevel)} HU`;
        presetSelect.value = matchPresetName(currentWindow, currentLevel);
    };

    presetSelect.addEventListener('change', () => {
        const preset = CT_WL_PRESETS.find((p) => p.name === presetSelect.value);
        if (!preset) return;
        currentWindow = preset.window;
        currentLevel = preset.level;
        syncUI();
        onChange(currentWindow, currentLevel);
    });

    const onSliderInput = () => {
        currentWindow = Math.max(1, Number(windowSlider.value));
        currentLevel = Number(levelSlider.value);
        syncUI();
        onChange(currentWindow, currentLevel);
    };

    windowSlider.addEventListener('input', onSliderInput);
    levelSlider.addEventListener('input', onSliderInput);

    syncUI();

    return {
        getWindow: () => currentWindow,
        getLevel: () => currentLevel,
        setWindowLevel(w: number, l: number, notify = true) {
            currentWindow = Math.max(1, w);
            currentLevel = l;
            syncUI();
            if (notify) onChange(currentWindow, currentLevel);
        },
        applyPreset(name: string, notify = true) {
            const preset = CT_WL_PRESETS.find((p) => p.name === name);
            if (!preset) return;
            currentWindow = preset.window;
            currentLevel = preset.level;
            syncUI();
            if (notify) onChange(currentWindow, currentLevel);
        },
        setEnabled(enabled: boolean) {
            presetSelect.disabled = !enabled;
            windowSlider.disabled = !enabled;
            levelSlider.disabled = !enabled;
        }
    };
}
