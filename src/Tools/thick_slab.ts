import { SlabTypes } from '@kitware/vtk.js/Rendering/Core/ImageResliceMapper/Constants';

import type { Choice, SliderField } from '../ui/controls';

export type SlabMode = 'MIP' | 'MinIP' | 'Mean';

export interface SlabSettings {
    /** Total slab thickness in mm, centred on the slice. 0 = ordinary thin slice. */
    thickness: number;
    mode: SlabMode;
}

/** How each mode combines the voxel values across the slab (before colour mapping). */
export const SLAB_MODES: Record<SlabMode, { type: SlabTypes; label: string }> = {
    MIP: { type: SlabTypes.MAX, label: 'Maximum of the slab' },
    MinIP: { type: SlabTypes.MIN, label: 'Minimum of the slab' },
    Mean: { type: SlabTypes.MEAN, label: 'Average of the slab' },
};

export const MAX_SLAB_MM = 50;
export const DEFAULT_SLAB: SlabSettings = { thickness: 0, mode: 'MIP' };

/** Corner annotation for a pane, e.g. "MIP 10 mm"; empty for a thin slice. */
export function slabLabel(s: SlabSettings): string {
    return s.thickness > 0 ? `${s.mode} ${Number(s.thickness.toFixed(1))} mm` : '';
}

export interface ThickSlabElements {
    thickness: SliderField;
    mode: Choice<SlabMode>;
    /** Hidden while the slab is off, when the mode does nothing. */
    modeField: HTMLElement;
}

/** Wire the Slab card: a thickness slider (0–50 mm) and a mode picker. */
export function createThickSlabControl(els: ThickSlabElements, onChange: (s: SlabSettings) => void): void {
    const settings: SlabSettings = { ...DEFAULT_SLAB };
    els.mode.value = settings.mode;
    els.thickness.setRange(0, MAX_SLAB_MM, 1);
    els.thickness.value = settings.thickness;

    const sync = () => {
        els.modeField.hidden = settings.thickness <= 0;
    };

    els.thickness.onInput((mm) => {
        settings.thickness = mm;
        sync();
        onChange({ ...settings });
    });
    els.mode.onChange((mode) => {
        settings.mode = mode;
        onChange({ ...settings });
    });

    sync();
}
