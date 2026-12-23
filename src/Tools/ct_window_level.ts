import type { OpacityPoint } from '../render/transferFunctions';

export interface CtWindowLevelPreset {
    name: string;
    window: number;
    level: number;
    //paraview-style 3D opacity curve tailored to this anatomy's HU band
    opacity: OpacityPoint[];
}

export interface CtWindowLevelControl {
    getWindow(): number;
    getLevel(): number;
    setWindowLevel(window: number, level: number, notify?: boolean): void;
    applyPreset(name: string, notify?: boolean): void;
    setEnabled(enabled: boolean): void;
}

//standard radiology CT window/level presets with 3D opacity profiles in HU
export const CT_WL_PRESETS: CtWindowLevelPreset[] = [
    {
        name: 'Default (Full)',
        window: 2000,
        level: 0,
        opacity: [
            { x: -1000, a: 0.0 },
            { x: -500,  a: 0.0 },
            { x: -100,  a: 0.02 },
            { x: 100,   a: 0.06 },
            { x: 300,   a: 0.22 },
            { x: 1000,  a: 0.45 },
        ],
    },
    {
        name: 'Lung',
        window: 1500,
        level: -600,
        //highlight airy lung parenchyma (-850..-300 HU) while keeping chest wall faint
        opacity: [
            { x: -1000, a: 0.0 },
            { x: -850,  a: 0.0 },
            { x: -700,  a: 0.14 },
            { x: -500,  a: 0.18 },
            { x: -300,  a: 0.05 },
            { x: -100,  a: 0.01 },
            { x: 300,   a: 0.02 },
            { x: 1000,  a: 0.04 },
        ],
    },
    {
        name: 'Soft Tissue',
        window: 400,
        level: 40,
        //band over soft tissue/mediastinum, tapering down over dense bone
        opacity: [
            { x: -160, a: 0.0 },
            { x: -80,  a: 0.01 },
            { x: 0,    a: 0.08 },
            { x: 40,   a: 0.22 },
            { x: 120,  a: 0.22 },
            { x: 220,  a: 0.06 },
            { x: 400,  a: 0.02 },
        ],
    },
    {
        name: 'Bone',
        window: 2000,
        level: 500,
        //keep air, fat, and soft tissue (<180 HU) transparent so only the skeleton renders
        opacity: [
            { x: -1000, a: 0.0 },
            { x: 180,   a: 0.0 },
            { x: 250,   a: 0.08 },
            { x: 450,   a: 0.30 },
            { x: 800,   a: 0.55 },
            { x: 1500,  a: 0.75 },
        ],
    },
    {
        name: 'Brain',
        window: 80,
        level: 40,
        //narrow band over brain tissue (0..80 HU), fading out skull bone above
        opacity: [
            { x: -10, a: 0.0 },
            { x: 0,   a: 0.0 },
            { x: 20,  a: 0.10 },
            { x: 40,  a: 0.28 },
            { x: 70,  a: 0.24 },
            { x: 100, a: 0.04 },
            { x: 150, a: 0.01 },
        ],
    },
    {
        name: 'Liver',
        window: 150,
        level: 30,
        //band over liver/soft tissue (-20..100 HU), fading out ribs above
        opacity: [
            { x: -45, a: 0.0 },
            { x: -15, a: 0.02 },
            { x: 25,  a: 0.16 },
            { x: 55,  a: 0.26 },
            { x: 95,  a: 0.18 },
            { x: 150, a: 0.04 },
            { x: 220, a: 0.01 },
        ],
    },
];

export const CUSTOM_PRESET_NAME = 'Custom';

//convert window width (W) and level center (L) into [low, high] HU bounds
export function windowLevelRange(window: number, level: number): [number, number] {
    const w = Math.max(1, window);
    return [level - w / 2, level + w / 2];
}

//air in CT (and out-of-bounds fill in ct_fuser) is -1000 HU; keep it transparent in 3D
const AIR_OPACITY_FLOOR_HU = -850;

//use the preset's 3D opacity curve when matched, otherwise build a ramp for custom W/L
export function buildCtWindowOpacity(window: number, level: number): OpacityPoint[] {
    const preset = CT_WL_PRESETS.find((p) => p.window === window && p.level === level);
    if (preset) return preset.opacity;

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
