import '@kitware/vtk.js/Rendering/Profiles/Volume';

import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkRenderer from '@kitware/vtk.js/Rendering/Core/Renderer';
import vtkImageSlice from '@kitware/vtk.js/Rendering/Core/ImageSlice';
import vtkImageResliceMapper from '@kitware/vtk.js/Rendering/Core/ImageResliceMapper';
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import type vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import type vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkInteractorStyleManipulator from '@kitware/vtk.js/Interaction/Style/InteractorStyleManipulator';
import vtkMouseCameraTrackballPanManipulator from '@kitware/vtk.js/Interaction/Manipulators/MouseCameraTrackballPanManipulator';
import vtkMouseCameraTrackballZoomManipulator from '@kitware/vtk.js/Interaction/Manipulators/MouseCameraTrackballZoomManipulator';

import { worldBounds, type VolumeGeometry, type VolumeStudy, type Vec3 } from '../volume/VolumeStudy';
import { toImageData } from './toImageData';
import { clampAlpha } from '../Tools/fusion_blend';


export type MprOrientation = 'axial' | 'coronal' | 'sagittal';

/**
 * How each 2D view looks at the patient. World space is DICOM LPS
 * (+x = patient left, +y = posterior, +z = superior), which matches the
 * 3D view's camera (anterior view, head up).
 *  - axis:  the world axis the slice moves along (its plane normal)
 *  - dop:   camera direction of projection
 *  - up:    camera view-up
 * These give the usual radiological layout: axial seen from the feet with
 * patient left on screen right, coronal seen from the front, sagittal seen
 * from the patient's left with anterior on screen left.
 */
const ORIENTATIONS: Record<MprOrientation, { axis: 0 | 1 | 2; dop: Vec3; up: Vec3; label: string; axisName: string }> = {
    axial:    { axis: 2, dop: [0, 0, 1],  up: [0, -1, 0], label: 'Axial',    axisName: 'z' },
    coronal:  { axis: 1, dop: [0, 1, 0],  up: [0, 0, 1],  label: 'Coronal',  axisName: 'y' },
    sagittal: { axis: 0, dop: [-1, 0, 0], up: [0, 0, 1],  label: 'Sagittal', axisName: 'x' },
};

export interface MprFusionState {
    /** 0 = CT only, 0.5 = both at full strength, 1 = PET only (same slider as the 3D view). */
    alpha: number;
    petVisible: boolean;
    ctVisible: boolean;
}

/** Voxel step (mm) of a geometry along one world axis: the spacing of the index axis that points most along it. */
function stepAlongAxis(g: VolumeGeometry, axis: number): number {
    let best = 0;
    let step = g.spacing[0];
    for (let k = 0; k < 3; k++) {
        const c = Math.abs(g.direction[k * 3 + axis]);
        if (c > best) {
            best = c;
            step = g.spacing[k];
        }
    }
    return step;
}

/** One orthogonal slice viewport: CT grayscale underneath, PET colour on a transparent layer above. */
class SliceView {
    readonly orientation: MprOrientation;
    private readonly cfg: (typeof ORIENTATIONS)[MprOrientation];
    private readonly container: HTMLElement;
    private readonly grw: vtkGenericRenderWindow;
    private readonly base: vtkRenderer;
    private readonly overlay: vtkRenderer;
    private readonly plane = vtkPlane.newInstance();
    private readonly ctSlice = vtkImageSlice.newInstance();
    private readonly petSlice = vtkImageSlice.newInstance();
    private readonly ctMapper = vtkImageResliceMapper.newInstance();
    private readonly petMapper = vtkImageResliceMapper.newInstance();
    private readonly slider: HTMLInputElement;
    private readonly readout: HTMLElement;

    private bounds = [0, 0, 0, 0, 0, 0];
    private step = 1;
    private count = 1;
    private index = 0;
    private hasStudy = false;
    private needsFit = true;
    private renderQueued = false;
    private hoverCallback?: (world: Vec3 | null) => void;

    constructor(
        orientation: MprOrientation,
        pane: HTMLElement,
        container: HTMLElement,
        slider: HTMLInputElement,
        readout: HTMLElement,
        ctColor: vtkColorTransferFunction,
        ctOpacity: vtkPiecewiseFunction,
        petColor: vtkColorTransferFunction,
        petOpacity: vtkPiecewiseFunction
    ) {
        this.orientation = orientation;
        this.cfg = ORIENTATIONS[orientation];
        this.container = container;
        this.slider = slider;
        this.readout = readout;

        this.grw = vtkGenericRenderWindow.newInstance({ background: [0, 0, 0] });
        this.grw.setContainer(container);
        this.base = this.grw.getRenderer();

        // PET sits on its own layer so it blends over the CT instead of z-fighting with it.
        const renderWindow = this.grw.getRenderWindow();
        this.overlay = vtkRenderer.newInstance();
        this.overlay.setLayer(1);
        this.overlay.setInteractive(false);
        this.overlay.setActiveCamera(this.base.getActiveCamera());
        renderWindow.setNumberOfLayers(2);
        renderWindow.addRenderer(this.overlay);

        this.base.getActiveCamera().setParallelProjection(true);

        // Left drag pans, right drag (or Shift + left drag) zooms. The wheel scrolls slices (handled below).
        const style = vtkInteractorStyleManipulator.newInstance();
        style.addMouseManipulator(vtkMouseCameraTrackballPanManipulator.newInstance({ button: 1 }));
        style.addMouseManipulator(vtkMouseCameraTrackballPanManipulator.newInstance({ button: 2 }));
        style.addMouseManipulator(vtkMouseCameraTrackballZoomManipulator.newInstance({ button: 3 }));
        style.addMouseManipulator(vtkMouseCameraTrackballZoomManipulator.newInstance({ button: 1, shift: true }));
        this.grw.getInteractor().setInteractorStyle(style);

        this.plane.setNormal(...ORIENTATIONS[orientation].dop.map(Math.abs) as Vec3);
        for (const [mapper, slice] of [[this.ctMapper, this.ctSlice], [this.petMapper, this.petSlice]] as const) {
            mapper.setSlicePlane(this.plane);
            slice.setMapper(mapper);
            const prop = slice.getProperty();
            prop.setInterpolationTypeToLinear();
            // Map colours through the transfer function's own range (not the property's window/level).
            prop.setUseLookupTableScalarRange(true);
        }
        this.ctSlice.getProperty().setRGBTransferFunction(0, ctColor);
        this.ctSlice.getProperty().setPiecewiseFunction(0, ctOpacity);
        this.petSlice.getProperty().setRGBTransferFunction(0, petColor);
        this.petSlice.getProperty().setPiecewiseFunction(0, petOpacity);

        // Mouse wheel = next/previous slice. Captured on the pane so vtk's own wheel zoom never sees it.
        pane.addEventListener(
            'wheel',
            (e) => {
                if (!this.hasStudy) return;
                e.preventDefault();
                e.stopPropagation();
                this.setIndex(this.index + (e.deltaY > 0 ? -1 : 1));
            },
            { capture: true, passive: false }
        );
        slider.addEventListener('input', () => this.setIndex(Number(slider.value)));

        //report hovered world position on this 2D slice plane
        container.addEventListener('pointermove', (e) => {
            if (!this.hasStudy || !this.hoverCallback || e.buttons !== 0) return;
            this.hoverCallback(this.clientToWorld(e.clientX, e.clientY));
        });
        container.addEventListener('pointerleave', () => {
            this.hoverCallback?.(null);
        });

        new ResizeObserver(() => {
            if (!this.isShown()) return;
            this.grw.resize();
            if (this.needsFit) this.fitCamera();
            this.requestRender();
        }).observe(container);
    }

    setStudy(study: VolumeStudy, ctImage: vtkImageData | undefined, petImage: vtkImageData): void {
        const axis = this.cfg.axis;

        // Slice range covers both scans; step by the finer one (CT if present).
        const b = worldBounds(study.pet.geometry);
        this.step = stepAlongAxis(study.pet.geometry, axis);
        if (study.ct) {
            const cb = worldBounds(study.ct.geometry);
            for (let a = 0; a < 3; a++) {
                b[2 * a] = Math.min(b[2 * a], cb[2 * a]);
                b[2 * a + 1] = Math.max(b[2 * a + 1], cb[2 * a + 1]);
            }
            this.step = Math.min(this.step, stepAlongAxis(study.ct.geometry, axis));
        }
        this.bounds = b;
        this.count = Math.max(1, Math.round((b[2 * axis + 1] - b[2 * axis]) / this.step) + 1);
        this.slider.min = '0';
        this.slider.max = String(this.count - 1);
        this.slider.step = '1';
        this.slider.disabled = this.count <= 1;

        this.base.removeAllViewProps();
        this.overlay.removeAllViewProps();
        this.petMapper.setInputData(petImage);
        if (ctImage) {
            this.ctMapper.setInputData(ctImage);
            this.base.addViewProp(this.ctSlice);
            this.overlay.addViewProp(this.petSlice);
        } else {
            // No CT: PET is the base layer so camera clipping is computed from it.
            this.base.addViewProp(this.petSlice);
        }

        this.hasStudy = true;
        this.needsFit = true;
        this.setIndex(Math.floor((this.count - 1) / 2));
        if (this.isShown()) this.fitCamera();
    }

    /** Per-layer opacity from the fusion state. Opacity functions are owned by MprViews. */
    setLayerOpacity(ctOpacity: number, petOpacity: number): void {
        this.ctSlice.getProperty().setOpacity(ctOpacity);
        this.ctSlice.setVisibility(ctOpacity > 0);
        this.petSlice.getProperty().setOpacity(petOpacity);
        this.petSlice.setVisibility(petOpacity > 0);
        this.requestRender();
    }

    setIndex(index: number): void {
        this.index = Math.min(this.count - 1, Math.max(0, Math.round(index)));
        const axis = this.cfg.axis;
        const pos = this.bounds[2 * axis] + this.index * this.step;

        const origin: Vec3 = [
            (this.bounds[0] + this.bounds[1]) / 2,
            (this.bounds[2] + this.bounds[3]) / 2,
            (this.bounds[4] + this.bounds[5]) / 2,
        ];
        origin[axis] = pos;
        this.plane.setOrigin(...origin);

        // Keep the camera a fixed distance in front of the slice.
        const camera = this.base.getActiveCamera();
        const fp = camera.getFocalPoint() as Vec3;
        const p = camera.getPosition() as Vec3;
        const shift = pos - fp[axis];
        fp[axis] += shift;
        p[axis] += shift;
        camera.setFocalPoint(...fp);
        camera.setPosition(...p);
        this.base.resetCameraClippingRange();

        this.slider.value = String(this.index);
        this.readout.textContent =
            `${this.index + 1} / ${this.count} · ${this.cfg.axisName} ${pos.toFixed(1)} mm`;
        this.requestRender();
    }

    /** Centre the slice and zoom so the whole cross-section fits the pane. */
    fitCamera(): void {
        if (!this.hasStudy) return;
        const { axis, dop, up } = this.cfg;
        const b = this.bounds;
        const centre: Vec3 = [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2];
        centre[axis] = b[2 * axis] + this.index * this.step;
        const diag = Math.hypot(b[1] - b[0], b[3] - b[2], b[5] - b[4]) || 1;

        const camera = this.base.getActiveCamera();
        camera.setFocalPoint(...centre);
        camera.setPosition(centre[0] - dop[0] * diag, centre[1] - dop[1] * diag, centre[2] - dop[2] * diag);
        camera.setViewUp(...up);

        // Screen-space extents: "right" is dop × up, "up" is up.
        const right: Vec3 = [
            dop[1] * up[2] - dop[2] * up[1],
            dop[2] * up[0] - dop[0] * up[2],
            dop[0] * up[1] - dop[1] * up[0],
        ];
        const extent = (dir: Vec3) =>
            Math.abs(dir[0]) * (b[1] - b[0]) + Math.abs(dir[1]) * (b[3] - b[2]) + Math.abs(dir[2]) * (b[5] - b[4]);
        const width = extent(right) || 1;
        const height = extent(up) || 1;
        const { width: cw, height: ch } = this.container.getBoundingClientRect();
        const aspect = cw > 0 && ch > 0 ? cw / ch : 1;
        camera.setParallelScale(1.05 * Math.max(height / 2, width / (2 * aspect)));

        this.base.resetCameraClippingRange();
        this.needsFit = false;
        this.requestRender();
    }

    requestRender(): void {
        if (this.renderQueued) return;
        this.renderQueued = true;
        requestAnimationFrame(() => {
            this.renderQueued = false;
            if (this.hasStudy && this.isShown()) this.grw.getRenderWindow().render();
        });
    }

    setHoverCallback(cb: (world: Vec3 | null) => void): void {
        this.hoverCallback = cb;
    }

    //convert mouse client coordinates to exact world mm on the current parallel-projected slice
    private clientToWorld(clientX: number, clientY: number): Vec3 | null {
        const rect = this.container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;

        const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
        const ny = 1 - ((clientY - rect.top) / rect.height) * 2;

        const camera = this.base.getActiveCamera();
        const fp = camera.getFocalPoint() as Vec3;
        const halfH = camera.getParallelScale();
        const halfW = halfH * (rect.width / rect.height);

        const { axis, dop, up } = this.cfg;
        const right: Vec3 = [
            dop[1] * up[2] - dop[2] * up[1],
            dop[2] * up[0] - dop[0] * up[2],
            dop[0] * up[1] - dop[1] * up[0],
        ];

        const world: Vec3 = [
            fp[0] + right[0] * (nx * halfW) + up[0] * (ny * halfH),
            fp[1] + right[1] * (nx * halfW) + up[1] * (ny * halfH),
            fp[2] + right[2] * (nx * halfW) + up[2] * (ny * halfH),
        ];
        world[axis] = this.bounds[2 * axis] + this.index * this.step;
        return world;
    }

    private isShown(): boolean {
        const { width, height } = this.container.getBoundingClientRect();
        return width > 0 && height > 0;
    }
}


export interface MprPaneElements {
    pane: HTMLElement;
    view: HTMLElement;
    slider: HTMLInputElement;
    readout: HTMLElement;
}

/**
 * The three orthogonal MPR views (axial, coronal, sagittal) with fused CT + PET.
 * Colours come from the 3D renderer's transfer functions, so colour map and
 * CT window/level changes show up here automatically.
 */
export class MprViews {
    private readonly views: SliceView[];
    private readonly ctOpacity = vtkPiecewiseFunction.newInstance();
    private readonly petOpacity = vtkPiecewiseFunction.newInstance();
    private ctImage?: vtkImageData;
    private petImage?: vtkImageData;
    private study?: VolumeStudy;
    private petDisplayRange?: [number, number];
    private fusion: MprFusionState = { alpha: 0.5, petVisible: true, ctVisible: true };

    constructor(
        panes: Record<MprOrientation, MprPaneElements>,
        ctColor: vtkColorTransferFunction,
        petColor: vtkColorTransferFunction
    ) {
        this.views = (Object.keys(ORIENTATIONS) as MprOrientation[]).map(
            (o) =>
                new SliceView(
                    o,
                    panes[o].pane,
                    panes[o].view,
                    panes[o].slider,
                    panes[o].readout,
                    ctColor,
                    this.ctOpacity,
                    petColor,
                    this.petOpacity
                )
        );

        // Redraw whenever the shared colour maps change (colour map pickers, CT window/level).
        ctColor.onModified(() => this.render());
        petColor.onModified(() => this.render());
    }

    setStudy(study: VolumeStudy): void {
        this.study = study;
        this.ctImage?.delete();
        this.petImage?.delete();
        this.petImage = toImageData(study.pet);
        this.ctImage = study.ct ? toImageData(study.ct) : undefined;

        // CT is fully opaque in 2D: the window/level colour map alone sets its look.
        const [ctLo, ctHi] = study.ct?.range ?? [-1000, 1000];
        this.ctOpacity.removeAllPoints();
        this.ctOpacity.addPoint(ctLo, 1);
        this.ctOpacity.addPoint(Math.max(ctHi, ctLo + 1), 1);

        for (const v of this.views) v.setStudy(study, this.ctImage, this.petImage);
        this.applyFusion();
    }

    setFusion(state: Partial<MprFusionState>): void {
        this.fusion = { ...this.fusion, ...state };
        this.applyFusion();
    }

    setPetDisplayRange(range: [number, number]): void {
        this.petDisplayRange = range;
        this.applyFusion();
    }

    resetCameras(): void {
        for (const v of this.views) v.fitCamera();
    }

    render(): void {
        for (const v of this.views) v.requestRender();
    }

    onHover(cb: (world: Vec3 | null) => void): void {
        for (const v of this.views) v.setHoverCallback(cb);
    }

    /**
     * Blend slider → layer opacities. Both layers are at full strength in the
     * middle; moving the slider fades one of them out:
     *   CT opacity  = min(1, 2·(1 − α)),  PET opacity = min(1, 2·α)
     * Over CT, PET is see-through below ~10% of its range and fully opaque
     * from ~40%, so the anatomy shows around the hot spots. With no CT on
     * screen, the whole PET range is opaque.
     */
    private applyFusion(): void {
        if (!this.study) return;
        const a = clampAlpha(this.fusion.alpha);
        const ctShown = this.ctImage !== undefined && this.fusion.ctVisible;
        const ctOpacity = ctShown ? Math.min(1, 2 * (1 - a)) : 0;
        const petOpacity = this.fusion.petVisible ? (ctOpacity > 0 ? Math.min(1, 2 * a) : 1) : 0;

        const [lo, hi] = this.petDisplayRange ?? this.study.pet.range;
        const span = hi - lo || 1;
        this.petOpacity.removeAllPoints();
        if (ctOpacity > 0) {
            this.petOpacity.addPoint(lo, 0);
            this.petOpacity.addPoint(lo + 0.1 * span, 0);
            this.petOpacity.addPoint(lo + 0.4 * span, 1);
            this.petOpacity.addPoint(lo + span, 1);
        } else {
            this.petOpacity.addPoint(lo, 1);
            this.petOpacity.addPoint(lo + span, 1);
        }

        for (const v of this.views) v.setLayerOpacity(ctOpacity, petOpacity);
    }
}
