import type vtkVolumeProperty from '@kitware/vtk.js/Rendering/Core/VolumeProperty';

export type GradientTarget = 'both' | 'ct' | 'pet';

export interface GradientOpacityState {
    enabled: boolean;
    target: GradientTarget;
    //percentages of each channel's scalar span (0..100)
    minGradPct: number;
    maxGradPct: number;
    //opacity multiplier for flat/homogeneous interiors (0..1)
    minOpacity: number;
}

export interface GradientOpacityControl {
    getState(): GradientOpacityState;
    setCtAvailable(available: boolean): void;
}

export const DEFAULT_GRADIENT_OPACITY: GradientOpacityState = {
    enabled: false,
    target: 'both',
    minGradPct: 2,
    maxGradPct: 15,
    minOpacity: 0.0,
};

//apply gradient opacity settings to one component slot, scaled to that channel's scalar span
function applyToComponent(
    prop: vtkVolumeProperty,
    component: number,
    range: [number, number],
    state: GradientOpacityState,
    active: boolean
): void {
    prop.setUseGradientOpacity(component, active);
    if (!active) return;

    const span = Math.max(1e-4, range[1] - range[0]);
    const minVal = (state.minGradPct / 100) * span;
    const maxVal = Math.max(minVal + span * 0.005, (state.maxGradPct / 100) * span);

    prop.setGradientOpacityMinimumValue(component, minVal);
    prop.setGradientOpacityMinimumOpacity(component, state.minOpacity);
    prop.setGradientOpacityMaximumValue(component, maxVal);
    prop.setGradientOpacityMaximumOpacity(component, 1.0);
}

//apply gradient opacity modulation to PET and/or CT slots on a vtkVolumeProperty
export function applyGradientOpacity(
    prop: vtkVolumeProperty,
    fused: boolean,
    petRange: [number, number],
    ctRange: [number, number] | undefined,
    state: GradientOpacityState
): void {
    const applyPet = state.enabled && (state.target === 'both' || state.target === 'pet');
    const applyCt = state.enabled && (state.target === 'both' || state.target === 'ct');

    if (fused) {
        //slot 0 = CT, slot 1 = PET
        applyToComponent(prop, 0, ctRange ?? [-1000, 1000], state, applyCt);
        applyToComponent(prop, 1, petRange, state, applyPet);
    } else {
        //slot 0 = PET only
        applyToComponent(prop, 0, petRange, state, applyPet);
    }
}

//wire up the Gradient Opacity card controls
export function createGradientOpacityControl(
    enabledCheckbox: HTMLInputElement,
    targetSelect: HTMLSelectElement,
    minGradSlider: HTMLInputElement,
    maxGradSlider: HTMLInputElement,
    minOpacitySlider: HTMLInputElement,
    minGradReadout: HTMLElement,
    maxGradReadout: HTMLElement,
    minOpacityReadout: HTMLElement,
    onChange: (state: GradientOpacityState) => void
): GradientOpacityControl {
    targetSelect.innerHTML = '';
    targetSelect.add(new Option('CT + PET', 'both'));
    targetSelect.add(new Option('CT only', 'ct'));
    targetSelect.add(new Option('PET only', 'pet'));

    const state: GradientOpacityState = { ...DEFAULT_GRADIENT_OPACITY };
    let ctAvailable = false;

    const syncUI = () => {
        enabledCheckbox.checked = state.enabled;
        targetSelect.value = ctAvailable ? state.target : 'pet';
        targetSelect.disabled = !state.enabled || !ctAvailable;

        minGradSlider.disabled = !state.enabled;
        maxGradSlider.disabled = !state.enabled;
        minOpacitySlider.disabled = !state.enabled;

        minGradSlider.value = String(state.minGradPct);
        maxGradSlider.value = String(state.maxGradPct);
        minOpacitySlider.value = String(Math.round(state.minOpacity * 100));

        minGradReadout.textContent = `${state.minGradPct.toFixed(1)}%`;
        maxGradReadout.textContent = `${state.maxGradPct.toFixed(1)}%`;
        minOpacityReadout.textContent = `${Math.round(state.minOpacity * 100)}%`;
    };

    const emit = () => {
        syncUI();
        onChange({ ...state });
    };

    enabledCheckbox.addEventListener('change', () => {
        state.enabled = enabledCheckbox.checked;
        emit();
    });

    targetSelect.addEventListener('change', () => {
        state.target = targetSelect.value as GradientTarget;
        emit();
    });

    minGradSlider.addEventListener('input', () => {
        state.minGradPct = Number(minGradSlider.value);
        if (state.maxGradPct <= state.minGradPct) {
            state.maxGradPct = Math.min(100, state.minGradPct + 1);
        }
        emit();
    });

    maxGradSlider.addEventListener('input', () => {
        state.maxGradPct = Number(maxGradSlider.value);
        if (state.minGradPct >= state.maxGradPct) {
            state.minGradPct = Math.max(0, state.maxGradPct - 1);
        }
        emit();
    });

    minOpacitySlider.addEventListener('input', () => {
        state.minOpacity = Number(minOpacitySlider.value) / 100;
        emit();
    });

    syncUI();

    return {
        getState: () => ({ ...state }),
        setCtAvailable(available: boolean) {
            ctAvailable = available;
            syncUI();
        },
    };
}
