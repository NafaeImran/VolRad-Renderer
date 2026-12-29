import { SlabTypes } from '@kitware/vtk.js/Rendering/Core/ImageResliceMapper/Constants';

export type SlabMode = 'MIP' | 'MinIP' | 'Mean';

export interface SlabSettings {
    /** Total slab thickness in mm, centred on the slice. 0 = ordinary thin slice. */
    thickness: number;
    mode: SlabMode;
}

/** How each mode combines the voxel values across the slab (before colour mapping). */
export const SLAB_MODES: Record<SlabMode, { type: SlabTypes; label: string }> = {
    MIP: { type: SlabTypes.MAX, label: 'MIP (maximum)' },
    MinIP: { type: SlabTypes.MIN, label: 'MinIP (minimum)' },
    Mean: { type: SlabTypes.MEAN, label: 'Mean (average)' },
};

export const MAX_SLAB_MM = 50;
export const DEFAULT_SLAB: SlabSettings = { thickness: 0, mode: 'MIP' };

/** Corner annotation for a pane, e.g. "MIP 10 mm"; empty for a thin slice. */
export function slabLabel(s: SlabSettings): string {
    return s.thickness > 0 ? `${s.mode} ${Number(s.thickness.toFixed(1))} mm` : '';
}

export interface ThickSlabElements {
    thickness: HTMLInputElement;
    thicknessValue: HTMLElement;
    mode: HTMLSelectElement;
}

/** Wire the Thick Slab card: a thickness slider (0–50 mm) and a mode picker. */
export function createThickSlabControl(els: ThickSlabElements, onChange: (s: SlabSettings) => void): void {
    const settings: SlabSettings = { ...DEFAULT_SLAB };

    els.mode.innerHTML = '';
    for (const [mode, { label }] of Object.entries(SLAB_MODES)) els.mode.add(new Option(label, mode));
    els.mode.value = settings.mode;
    els.thickness.min = '0';
    els.thickness.max = String(MAX_SLAB_MM);
    els.thickness.step = '1';
    els.thickness.value = String(settings.thickness);

    const sync = () => {
        els.thicknessValue.textContent = settings.thickness > 0 ? `${settings.thickness} mm` : 'Off (thin slice)';
        els.mode.disabled = settings.thickness <= 0;
    };

    els.thickness.addEventListener('input', () => {
        settings.thickness = Number(els.thickness.value);
        sync();
        onChange({ ...settings });
    });
    els.mode.addEventListener('change', () => {
        settings.mode = els.mode.value as SlabMode;
        onChange({ ...settings });
    });

    sync();
}
