import '@kitware/vtk.js/Rendering/Profiles/Volume';

import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume';
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import type vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import { BlendMode } from '@kitware/vtk.js/Rendering/Core/VolumeMapper/Constants';


import { worldBounds, type Vec3, type VolumeStudy } from '../volume/VolumeStudy';
import { toImageData } from './toImageData';



import {
    COLOR_MAPS,
    CT_COLOR_MAPS,
    defaultOpacity,
    defaultCtColor,
    applyColor,
    applyOpacity,
    type ColorPoint,
} from './transferFunctions';
import { ctFuser } from '../Tools/ct_fuser';
import { buildCtWindowOpacity, CT_WL_PRESETS, windowLevelRange } from '../Tools/ct_window_level';
import { clampAlpha, computeFusionWeights } from '../Tools/fusion_blend';
import {
    CAMERA_VIEWS,
    createOrientationCube,
    type CameraView,
    type OrientationCube,
} from '../Tools/orientation_cube';
import { pickVolumeRay } from '../Tools/hover_probe';
import { createCroppingBox, type CroppingBoxTool } from '../Tools/cropping_box';
import type { RulerViewport } from '../Tools/distance_ruler';
import { createClippingPlane, type ClippingPlaneTool, type SnapAxis } from '../Tools/clipping_plane';
import { buildThresholdOpacity } from '../Tools/suv_threshold';
import {
    applyGradientOpacity,
    DEFAULT_GRADIENT_OPACITY,
    type GradientOpacityState,
} from '../Tools/gradient_opacity';


export class VolumeRenderer {

    private grw: vtkGenericRenderWindow;
    private container: HTMLElement;
    private mapper: vtkVolumeMapper;
    private volume: vtkVolume;
    private orientationCube: OrientationCube;
    private croppingBox: CroppingBoxTool;
    private clippingPlane: ClippingPlaneTool;
    private cutFaceImages: vtkImageData[] = [];
    private rollAnimation?: { total: number; applied: number; start: number };
    private colorTransferFunction: vtkColorTransferFunction;
    private opacityTransferFunction: vtkPiecewiseFunction;
    private ctColorTransferFunction: vtkColorTransferFunction;
    private ctOpacityTransferFunction: vtkPiecewiseFunction;
    private imageData?: vtkImageData;
    private study?: VolumeStudy;
    private currentCmap?: string;
    private currentCtCmap = CT_COLOR_MAPS[0].name;
    private petDisplayRange?: [number, number];
    private ctWindow = CT_WL_PRESETS[0].window;
    private ctLevel = CT_WL_PRESETS[0].level;
    private fused = false;
    private petVisible = true;
    private ctVisible = true;
    private fusionAlpha = 0.5;
    private gradientOpacity: GradientOpacityState = { ...DEFAULT_GRADIENT_OPACITY };
    private hoverCallback?: (world: Vec3 | null) => void;

    constructor(container: HTMLElement) { 
        this.container = container;
        this.grw = vtkGenericRenderWindow.newInstance({
            background: [1.0, 1.0, 1.0],
        });

        this.grw.setContainer(container);
        this.grw.resize();

        new ResizeObserver(() => this.grw?.resize()).observe(container);

        this.mapper = vtkVolumeMapper.newInstance();
        this.volume = vtkVolume.newInstance();
        this.volume.setMapper(this.mapper);
        this.colorTransferFunction = vtkColorTransferFunction.newInstance();
        this.opacityTransferFunction = vtkPiecewiseFunction.newInstance();
        this.ctColorTransferFunction = vtkColorTransferFunction.newInstance();
        this.ctOpacityTransferFunction = vtkPiecewiseFunction.newInstance();
        this.currentCmap = COLOR_MAPS[0].name;
        const prop = this.volume.getProperty();
        prop.setIndependentComponents(true);
        prop.setRGBTransferFunction(0, this.colorTransferFunction);
        prop.setScalarOpacity(0, this.opacityTransferFunction);
        prop.setInterpolationTypeToLinear();
        prop.setAmbient(0.25);
        prop.setDiffuse(0.75);
        prop.setSpecular(0.2);

        this.orientationCube = createOrientationCube(
            this.grw.getInteractor(),
            this.grw.getRenderer()
        );
        this.croppingBox = createCroppingBox(
            this.grw.getRenderer(),
            this.mapper,
            () => this.render()
        );
        this.clippingPlane = createClippingPlane(
            this.grw.getRenderer(),
            this.mapper,
            () => this.render()
        );

        //ray-probe the 3D volume on mouse hover (skip while dragging camera)
        container.addEventListener('pointermove', (e) => {
            if (!this.study || !this.hoverCallback || e.buttons !== 0) return;
            this.hoverCallback(this.pickWorldAtClient(e.clientX, e.clientY));
        });
        container.addEventListener('pointerleave', () => {
            this.hoverCallback?.(null);
        });
    }

    setStudy(study: VolumeStudy) {
        this.study = study;

        const fusedImage = study.ct ? ctFuser(study) : undefined;
        this.fused = fusedImage !== undefined;
        const newImage = fusedImage ?? toImageData(study.pet);

        this.mapper.setInputData(newImage);
        this.imageData?.delete();
        this.imageData = newImage;
        this.croppingBox.setImage(newImage);
        this.clippingPlane.setImage(newImage);

        const minSpacing = Math.min(...study.pet.geometry.spacing);

        // The cut face reslices each channel on its own grid; the fused image can't be reused for that.
        for (const img of this.cutFaceImages) img.delete();
        const petFaceImage = this.fused ? toImageData(study.pet) : newImage;
        const ctFaceImage = this.fused && study.ct ? toImageData(study.ct) : undefined;
        this.cutFaceImages = this.fused ? [petFaceImage, ...(ctFaceImage ? [ctFaceImage] : [])] : [];
        this.clippingPlane.setCutFaceSources({
            petImage: petFaceImage,
            petColor: this.colorTransferFunction,
            ctImage: ctFaceImage,
            ctColor: this.ctColorTransferFunction,
            spacing: Math.min(minSpacing, ...(study.ct?.geometry.spacing ?? [])),
        });
        this.mapper.setSampleDistance(minSpacing * 0.5);

        const prop = this.volume.getProperty();
        prop.setIndependentComponents(true);

        if (this.fused) {
            // Component 0: CT (HU), Component 1: PET (SUVbw / Bq/ml)
            prop.setRGBTransferFunction(0, this.ctColorTransferFunction);
            prop.setScalarOpacity(0, this.ctOpacityTransferFunction);
            prop.setScalarOpacityUnitDistance(0, minSpacing);

            prop.setRGBTransferFunction(1, this.colorTransferFunction);
            prop.setScalarOpacity(1, this.opacityTransferFunction);
            prop.setScalarOpacityUnitDistance(1, minSpacing);

            const ctRange = windowLevelRange(this.ctWindow, this.ctLevel);
            applyColor(defaultCtColor(ctRange), this.ctColorTransferFunction);
            applyOpacity(buildCtWindowOpacity(this.ctWindow, this.ctLevel), this.ctOpacityTransferFunction);
        } else {
            // Single-component PET only on slot 0
            prop.setRGBTransferFunction(0, this.colorTransferFunction);
            prop.setScalarOpacity(0, this.opacityTransferFunction);
            prop.setScalarOpacityUnitDistance(0, minSpacing);
        }

        const renderer = this.grw?.getRenderer();
        renderer?.removeAllVolumes();
        renderer?.addVolume(this.volume);


        const [low, high] = study.pet.range;
        applyColor(COLOR_MAPS[0].build([low, high]), this.colorTransferFunction);
        applyOpacity(defaultOpacity([low, high]), this.opacityTransferFunction);
        this.updateComponentWeights();
        applyGradientOpacity(
            prop,
            this.fused,
            study.pet.range,
            study.ct?.range,
            this.gradientOpacity
        );
        this.resetCamera();
    }


    private updateComponentWeights(): void {
        const prop = this.volume.getProperty();
        if (this.fused) {
            const { ctWeight, petWeight } = computeFusionWeights(
                this.fusionAlpha,
                this.ctVisible,
                this.petVisible
            );
            prop.setComponentWeight(0, ctWeight);
            prop.setComponentWeight(1, petWeight);
        } else {
            prop.setComponentWeight(0, this.petVisible ? 1 : 0);
        }
    }

    setFusionAlpha(alpha: number, rerender = true): void {
        this.fusionAlpha = clampAlpha(alpha);
        this.updateComponentWeights();
        if (rerender) this.render();
    }

    getFusionAlpha(): number {
        return this.fusionAlpha;
    }

    setPetVisible(visible: boolean, rerender = true): void {
        this.petVisible = visible;
        this.updateComponentWeights();
        if (rerender) this.render();
    }

    setCtVisible(visible: boolean, rerender = true): void {
        this.ctVisible = visible;
        this.updateComponentWeights();
        if (rerender) this.render();
    }

    isFused(): boolean {
        return this.fused;
    }

    getColorTransferFunction(): vtkColorTransferFunction | undefined {
        return this.colorTransferFunction;
    }

    getOpacityTransferFunction(): vtkPiecewiseFunction | undefined {
        return this.opacityTransferFunction;
    }

    getCtColorTransferFunction(): vtkColorTransferFunction {
        return this.ctColorTransferFunction;
    }

    getCtOpacityTransferFunction(): vtkPiecewiseFunction {
        return this.ctOpacityTransferFunction;
    }


    getStudy(): VolumeStudy | undefined {
        return this.study;
    }

    private effectivePetRange(): [number, number] {
        return this.petDisplayRange ?? this.study?.pet.range ?? [0, 1];
    }

    setPetDisplayRange(range: [number, number], rerender = true): void {
        this.petDisplayRange = range;
        const r = this.effectivePetRange();
        const cmap = COLOR_MAPS.find((p) => p.name === this.currentCmap) ?? COLOR_MAPS[0];
        applyColor(cmap.build(r), this.colorTransferFunction);
        applyOpacity(defaultOpacity(r), this.opacityTransferFunction);
        if (rerender) this.render();
    }

    getPetDisplayRange(): [number, number] {
        return this.effectivePetRange();
    }

    resetCamera() {
        this.setCameraView('A', false);
    }

    setCameraView(view: CameraView, rerender = true): void {
        this.rollAnimation = undefined;
        const renderer = this.grw.getRenderer();
        const camera = renderer.getActiveCamera();
        const { dir, viewUp } = CAMERA_VIEWS[view];

        let cx = 0;
        let cy = 0;
        let cz = 0;
        if (this.study) {
            const [xmin, xmax, ymin, ymax, zmin, zmax] = worldBounds(this.study.pet.geometry);
            cx = (xmin + xmax) / 2;
            cy = (ymin + ymax) / 2;
            cz = (zmin + zmax) / 2;
        }

        camera.setFocalPoint(cx, cy, cz);
        camera.setPosition(cx + dir[0], cy + dir[1], cz + dir[2]);
        camera.setViewUp(viewUp[0], viewUp[1], viewUp[2]);
        renderer.resetCamera();
        this.orientationCube.updateOrientation();
        if (rerender) this.render();
    }

    /**
     * Switch between perspective and parallel (orthographic) projection without the volume
     * jumping in size: the visible height at the focal point is kept the same both ways.
     */
    setParallelProjection(enabled: boolean, rerender = true): void {
        const renderer = this.grw.getRenderer();
        const camera = renderer.getActiveCamera();
        if (camera.getParallelProjection() === enabled) return;

        const halfAngle = (camera.getViewAngle() * Math.PI) / 360;
        const fp = camera.getFocalPoint();
        const pos = camera.getPosition();
        const distance = camera.getDistance();

        if (enabled) {
            camera.setParallelScale(distance * Math.tan(halfAngle));
        } else {
            const newDistance = camera.getParallelScale() / Math.tan(halfAngle);
            const k = newDistance / distance;
            camera.setPosition(
                fp[0] + (pos[0] - fp[0]) * k,
                fp[1] + (pos[1] - fp[1]) * k,
                fp[2] + (pos[2] - fp[2]) * k
            );
        }
        camera.setParallelProjection(enabled);
        renderer.resetCameraClippingRange();
        if (rerender) this.render();
    }

    getParallelProjection(): boolean {
        return this.grw.getRenderer().getActiveCamera().getParallelProjection();
    }

    /** Animate a spin about the viewing direction; positive degrees turn the image clockwise on screen. */
    rollCamera(deg: number): void {
        const pending = this.rollAnimation ? this.rollAnimation.total - this.rollAnimation.applied : 0;
        const anim = { total: pending + deg, applied: 0, start: performance.now() };
        this.rollAnimation = anim;
        const duration = 300;

        const step = (now: number) => {
            if (this.rollAnimation !== anim) return;
            const t = Math.min(1, (now - anim.start) / duration);
            const eased = 1 - (1 - t) ** 3;
            const target = anim.total * eased;
            const renderer = this.grw.getRenderer();
            renderer.getActiveCamera().roll(-(target - anim.applied));
            anim.applied = target;
            renderer.resetCameraClippingRange();
            this.orientationCube.updateOrientation();
            this.render();
            if (t < 1) requestAnimationFrame(step);
            else this.rollAnimation = undefined;
        };
        requestAnimationFrame(step);
    }

    setOrientationCubeVisible(visible: boolean, rerender = true): void {
        this.orientationCube.setVisible(visible);
        if (rerender) this.render();
    }

    setCropEnabled(enabled: boolean): void {
        this.croppingBox.setCropEnabled(enabled);
    }

    setCropHandlesVisible(visible: boolean): void {
        this.croppingBox.setHandlesVisible(visible);
    }

    resetCrop(): void {
        this.croppingBox.reset();
    }

    setClipPlaneEnabled(enabled: boolean): void {
        this.clippingPlane.setEnabled(enabled);
    }

    setClipPlaneFlipped(flipped: boolean): void {
        this.clippingPlane.setFlipped(flipped);
    }

    setClipPlaneHandlesVisible(visible: boolean): void {
        this.clippingPlane.setHandlesVisible(visible);
    }

    snapClipPlane(axis: SnapAxis): void {
        this.clippingPlane.snapToAxis(axis);
    }

    resetClipPlane(): void {
        this.clippingPlane.reset();
    }

    onHover(cb: (world: Vec3 | null) => void): void {
        this.hoverCallback = cb;
    }

    getRulerViewport(): RulerViewport {
        return {
            id: '3d',
            label: '3D',
            container: this.container,
            clientToWorld: (x, y) => this.pickWorldAtClient(x, y),
            worldToLocal: (w) => this.worldToLocal(w),
            onViewChange: (cb) => {
                const camSub = this.grw.getRenderer().getActiveCamera().onModified(cb);
                const ro = new ResizeObserver(cb);
                ro.observe(this.container);
                return () => {
                    camSub?.unsubscribe();
                    ro.disconnect();
                };
            },
        };
    }

    private worldToLocal(world: Vec3): [number, number] | null {
        const rect = this.container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;

        const apiRW = this.grw.getApiSpecificRenderWindow();
        if (!('worldToDisplay' in apiRW)) return null;

        const [fbW, fbH] = apiRW.getSize();
        if (fbW <= 0 || fbH <= 0) return null;

        const renderer = this.grw.getRenderer();
        const [dx, dy, dz] = apiRW.worldToDisplay(world[0], world[1], world[2], renderer);
        if (dz < 0 || dz > 1) return null;

        return [(dx / fbW) * rect.width, (1 - dy / fbH) * rect.height];
    }

    private pickWorldAtClient(clientX: number, clientY: number): Vec3 | null {
        if (!this.study) return null;
        const rect = this.container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;

        const apiRW = this.grw.getApiSpecificRenderWindow();
        if (!('displayToWorld' in apiRW)) return null;

        const [fbW, fbH] = apiRW.getSize();
        const x = ((clientX - rect.left) / rect.width) * fbW;
        const y = (1 - (clientY - rect.top) / rect.height) * fbH;
        const renderer = this.grw.getRenderer();

        const near = apiRW.displayToWorld(x, y, 0, renderer) as Vec3;
        const far = apiRW.displayToWorld(x, y, 1, renderer) as Vec3;
        return pickVolumeRay(this.study, near, far, this.petVisible, this.fused && this.ctVisible);
    }


    render(): void {
        this.grw.getRenderWindow().render();
    }

    //apply a hard SUV cutoff mask to the PET opacity transfer function
    setPetThreshold(cutoff: number | null, rerender = true): void {
        if (!this.study || cutoff === null) return;
        applyOpacity(buildThresholdOpacity(this.study.pet.range, cutoff), this.opacityTransferFunction);
        if (rerender) this.render();
    }

    applyPreset(name: string, rerender = true): void {
        const cmap = COLOR_MAPS.find((p) => p.name === name);
        if (cmap) {
            applyColor(cmap.build(this.study?.pet.range || [0, 1]), this.colorTransferFunction!);
            applyOpacity(defaultOpacity(this.study?.pet.range || [0, 1]), this.opacityTransferFunction!);
        }
        if (rerender) this.render();
    }


    setColorMap(name: string): void {
        this.currentCmap = name;

        const cmap = COLOR_MAPS.find((p) => p.name === name);
        if (cmap) {
            applyColor(cmap.build(this.study?.pet.range || [0, 1]), this.colorTransferFunction!);
        }
    }

    //apply custom RGB stops (from the full color map editor) to the PET transfer function
    setPetColorPoints(points: ColorPoint[], rerender = false): void {
        applyColor(points, this.colorTransferFunction);
        if (rerender) this.render();
    }

    setCtColorMap(name: string, rerender = false): void {
        this.currentCtCmap = name;
        const cmap = CT_COLOR_MAPS.find((p) => p.name === name);
        if (cmap) {
            const range = windowLevelRange(this.ctWindow, this.ctLevel);
            applyColor(cmap.build(range), this.ctColorTransferFunction);
        }
        if (rerender) this.render();
    }

    setCtWindowLevel(window: number, level: number, rerender = true): void {
        this.ctWindow = Math.max(1, window);
        this.ctLevel = level;
        const range = windowLevelRange(this.ctWindow, this.ctLevel);
        const cmap = CT_COLOR_MAPS.find((p) => p.name === this.currentCtCmap) ?? CT_COLOR_MAPS[0];
        applyColor(cmap.build(range), this.ctColorTransferFunction);
        applyOpacity(buildCtWindowOpacity(this.ctWindow, this.ctLevel), this.ctOpacityTransferFunction);
        if (rerender) this.render();
    }

    getCtWindow(): number {
        return this.ctWindow;
    }

    getCtLevel(): number {
        return this.ctLevel;
    }

    setRenderMode(mode: 'MIP' | 'Composite', rerender = true): void {
        switch (mode) {
            case 'MIP':
                this.mapper.setBlendMode(BlendMode.MAXIMUM_INTENSITY_BLEND);
                break;
            case 'Composite':
                this.mapper.setBlendMode(BlendMode.COMPOSITE_BLEND);
                break;
        }
        if (rerender) this.render();
    }

    setShading(enabled: boolean, rerender = true): void {
        const prop = this.volume.getProperty();
        prop.setShade(enabled);
        if (rerender) this.render();
    }

    setGradientOpacity(state: GradientOpacityState, rerender = true): void {
        this.gradientOpacity = { ...state };
        if (this.study) {
            applyGradientOpacity(
                this.volume.getProperty(),
                this.fused,
                this.study.pet.range,
                this.study.ct?.range,
                this.gradientOpacity
            );
        }
        if (rerender) this.render();
    }


}


