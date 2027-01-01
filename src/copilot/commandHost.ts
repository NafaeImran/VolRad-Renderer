import type { RenderMode } from '../render/VolumeRenderer.ts';
import type { PartialSceneState, SavedIsosurface, SceneState } from '../state/serialization.ts';
import type { TurntableState } from '../Tools/cine_turntable.ts';
import type { ColorMapEditorState } from '../Tools/colormap_editor.ts';
import type { GradientOpacityState } from '../Tools/gradient_opacity.ts';
import type { IsoChannel, IsoContour, IsoRepresentation } from '../Tools/isosurface.ts';
import type { LightingState } from '../Tools/lighting_quality.ts';
import type { StageLayout } from '../Tools/mpr_layout.ts';
import type { CameraView } from '../Tools/orientation_cube.ts';
import type { ThresholdMode } from '../Tools/suv_threshold.ts';
import type { SlabMode } from '../Tools/thick_slab.ts';
import type { Vec3, VolumeStudy } from '../volume/VolumeStudy.ts';

/** Saved pre-cine state held while PET MIP cine is active, so undo restores exit behavior faithfully. */
export interface PetMipCineSavedState {
    colorMap: string;
    colorEditor: ColorMapEditorState;
    mode: string;
    ortho: boolean;
    showPet: boolean;
    showCt: boolean;
}

export interface UndoSnapshot {
    scene: SceneState;
    turntablePlaying: boolean;
    /** Non-null when PET MIP cine was active at snapshot time (holds the pre-cine state to restore on exit). */
    petMipCineState: PetMipCineSavedState | null;
    label: string;
    timestamp: number;
}

/**
 * DOM- and WebGL-free interface connecting the validated Command API (`commandApi.ts`)
 * to the host application (`src/main.ts`) or a deterministic mock (`commandApiTest.ts`).
 */
export interface CommandHost {
    getStudy(): VolumeStudy | undefined;
    captureSceneState(study: VolumeStudy): SceneState;
    applySceneState(state: PartialSceneState, study: VolumeStudy): string[];
    applyIsosurfaces(surfaces: SavedIsosurface[], study: VolumeStudy, sameUnits: boolean): Promise<string[]>;

    isTurntablePlaying(): boolean;
    setTurntable(state: Partial<TurntableState>): void;

    /** Returns a copy of the saved pre-cine state when PET MIP cine is active, or null if inactive. */
    getPetMipCineState(): PetMipCineSavedState | null;
    /** Enter or exit the PET MIP cine preset (user action). */
    setPetMipCine(active: boolean): void;
    /** Restore PET MIP cine bookmark & button state during undo/rollback without restarting playback or moving camera. */
    restorePetMipCineState(saved: PetMipCineSavedState | null): void;

    setRenderMode(mode: RenderMode, opts?: { shading?: boolean; airThreshold?: number }): void;
    setSuvWindow(opts: { fullRange?: boolean; range?: [number, number] }): void;
    setSuvThreshold(opts: { enabled: boolean; mode?: ThresholdMode; value?: number }): void;
    applyCtPreset(presetName: string): void;
    setCtWindow(window: number, level: number): void;
    setFusion(petBlend: number): void;
    showModality(opts: { pet?: boolean; ct?: boolean }): void;
    setPetColormap(name: string, opts?: { invert?: boolean; logScale?: boolean }): void;
    setCameraView(opts: { view?: CameraView | 'reset'; rollDeg?: number; parallelProjection?: boolean }): void;
    setLayout(layout: StageLayout, crosshairs?: boolean): void;
    getSlicePoint(): Vec3;
    goToSlicePoint(point: Vec3): void;
    setQuality(opts: {
        sampleDistanceFactor?: number;
        jittering?: boolean;
        autoAdjust?: boolean;
        shading?: boolean;
        lighting?: Partial<LightingState>;
    }): void;
    /** Returns false, with nothing changed, if the corners don't fit the volume. Corners win over `reset`. */
    setCropBox(opts: { enabled?: boolean; corners?: [Vec3, Vec3]; showHandles?: boolean; reset?: boolean }): boolean;
    setClipPlane(opts: {
        enabled?: boolean;
        origin?: Vec3;
        normal?: Vec3;
        flipped?: boolean;
        showHandle?: boolean;
        reset?: boolean;
    }): void;
    listIsosurfaces(): readonly IsoContour[];
    addIsosurface(
        channel: IsoChannel,
        value: number,
        style?: { color?: string; opacity?: number; representation?: IsoRepresentation; visible?: boolean }
    ): Promise<IsoContour | null>;
    removeIsosurface(id: number): void;
    clearIsosurfaces(): void;
    setGradientOpacity(opts: Partial<GradientOpacityState>): void;
    setThickSlab(opts: { thickness: number; mode?: SlabMode }): void;
    syncUI(): void;
    batchRender(fn: () => void): void;
}
