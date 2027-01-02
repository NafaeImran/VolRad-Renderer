import '@kitware/vtk.js/Rendering/Profiles/Volume';

import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume';
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import type vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkInteractorStyleManipulator from '@kitware/vtk.js/Interaction/Style/InteractorStyleManipulator';
import vtkGestureCameraManipulator from '@kitware/vtk.js/Interaction/Manipulators/GestureCameraManipulator';
import vtkMouseCameraTrackballPanManipulator from '@kitware/vtk.js/Interaction/Manipulators/MouseCameraTrackballPanManipulator';
import vtkMouseCameraTrackballRotateManipulator from '@kitware/vtk.js/Interaction/Manipulators/MouseCameraTrackballRotateManipulator';
import vtkMouseCameraTrackballZoomManipulator from '@kitware/vtk.js/Interaction/Manipulators/MouseCameraTrackballZoomManipulator';
import { BlendMode } from '@kitware/vtk.js/Rendering/Core/VolumeMapper/Constants';


import { sampleChannelAtWorld, worldBounds, type Vec3, type VolumeStudy } from '../volume/VolumeStudy';
import { toImageData } from './toImageData';
import { captureView } from './captureView';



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
import { pickPeak, pickVisible, raySampleStep, type RayLayer } from '../Tools/ray_pick';
import { createCroppingBox, type CroppingBoxTool } from '../Tools/cropping_box';
import type { RulerViewport } from '../Tools/distance_ruler';
import { createClippingPlane, type ClippingPlaneTool, type SnapAxis } from '../Tools/clipping_plane';
import { buildThresholdOpacity } from '../Tools/suv_threshold';
import { createIsosurfaceTool, type IsosurfaceTool } from '../Tools/isosurface';
import {
    DEFAULT_LIGHTING,
    DEFAULT_QUALITY,
    type LightingState,
    type QualityState,
} from '../Tools/lighting_quality';
import {
    DEFAULT_TURNTABLE,
    rotateAboutZ,
    rotateDirAboutZ,
    type TurntableState,
} from '../Tools/cine_turntable';
import {
    applyGradientOpacity,
    DEFAULT_GRADIENT_OPACITY,
    type GradientOpacityState,
} from '../Tools/gradient_opacity';


import type { CameraState } from '../state/serialization';

export type RenderMode = 'Composite' | 'MIP' | 'MinIP' | 'Average' | 'Additive';

/**
 * Volume blend modes. Only Composite blends samples with opacity and lighting;
 * the projection modes reduce each ray to one value (max, min, mean, sum), so
 * shading has nothing to act on there.
 */
export const RENDER_MODES: Record<RenderMode, { blend: BlendMode; shaded: boolean; label: string }> = {
    Composite: { blend: BlendMode.COMPOSITE_BLEND, shaded: true, label: 'Composite' },
    MIP: { blend: BlendMode.MAXIMUM_INTENSITY_BLEND, shaded: false, label: 'MIP (maximum)' },
    MinIP: { blend: BlendMode.MINIMUM_INTENSITY_BLEND, shaded: false, label: 'MinIP (minimum)' },
    Average: { blend: BlendMode.AVERAGE_INTENSITY_BLEND, shaded: false, label: 'Average' },
    Additive: { blend: BlendMode.ADDITIVE_INTENSITY_BLEND, shaded: false, label: 'Additive' },
};

/** Share of the PET range treated as air by default in MinIP / Average / Additive. */
const DEFAULT_AIR_FRACTION = 0.01;

const fragmentFix = (originalValue: string, replacementValue: string[], replaceAll = false) => ({
    shaderType: 'Fragment',
    originalValue,
    replacementValue: ['', ...replacementValue],
    replaceFirst: true,
    replaceAll,
});

/** Shader text with regex characters escaped, for the replacements that use `replaceAll`. */
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MIN_OP = 'selectedValue = OP(selectedValue, currentValue);';
const MIN_OUT = 'gl_FragData[0] = getColorForValue(selectedValue, selectedPosVC, selectedPosIS);';

/**
 * Patches to vtk.js's volume fragment shader (checked against 38.0.9 and 38.3.3, the latest release).
 *
 * 1. Additive: the average/additive code tests `totalWeight` in both modes but only declares it for
 *    Average, so Additive fails to compile and the view goes blank. Still broken in 38.3.3.
 * 2. The "ignore air" range (volumeProperty ipScalarRange) is one [min, max] that every component
 *    must fall inside. For fused data that can't fit CT (HU) and PET (SUV) at once, so the check is
 *    made on the PET channel only: component 1 when fused (0 is CT), else component 0.
 * 3. MinIP doesn't use that range at all, so the air around the patient always wins the minimum.
 *    Here it only takes the minimum over samples inside the range, and draws nothing if none were.
 */
const PROJECTION_SHADER_FIXES = [
    fragmentFix('if (totalWeight > 0.0) {', [
        '#if vtkBlendMode == AVERAGE_INTENSITY_BLEND',
        '    if (totalWeight > 0.0) {',
        '#else',
        '    if (true) {',
        '#endif',
    ]),
    fragmentFix('bool valueWithinScalarRange(vec4 val) {', [
        'bool valueWithinScalarRange(vec4 val) {',
        '#if vtkNumberOfComponents > 1',
        '  const int petComponent = 1;',
        '#else',
        '  const int petComponent = 0;',
        '#endif',
        '  return volume.ipScalarRangeMin[petComponent] <= val[petComponent] &&',
        '         val[petComponent] <= volume.ipScalarRangeMax[petComponent];',
        '}',
        // vtk.js's original body follows; renamed so it's left unused.
        'bool valueWithinScalarRangeAllComponents(vec4 val) {',
    ]),
    fragmentFix('vec4 selectedValue;', ['vec4 selectedValue;', '    bool foundInRange = false;']),
    fragmentFix('selectedValue = getTextureValue(posIS);', [
        'selectedValue = getTextureValue(posIS);',
        '      foundInRange = valueWithinScalarRange(selectedValue);',
    ]),
    fragmentFix(escapeRegex(MIN_OP), [
        '#if vtkBlendMode == MINIMUM_INTENSITY_BLEND',
        '      if (valueWithinScalarRange(currentValue)) {',
        '        selectedValue = foundInRange ? OP(selectedValue, currentValue) : currentValue;',
        '        foundInRange = true;',
        '      }',
        '#else',
        `      ${MIN_OP}`,
        '#endif',
    ], true),
    fragmentFix(escapeRegex(MIN_OUT), [
        '#if vtkBlendMode == MINIMUM_INTENSITY_BLEND',
        '      gl_FragData[0] = foundInRange',
        '        ? getColorForValue(selectedValue, selectedPosVC, selectedPosIS)',
        '        : vec4(0.0);',
        '#else',
        `      ${MIN_OUT}`,
        '#endif',
    ], true),
];

/**
 * With jittering off, every ray starts one full step in instead of at a random fraction of a step,
 * so samples line up in slabs and the wood-grain banding becomes visible. (vtk.js 38 always jitters.)
 */
const NO_JITTER_FIX = fragmentFix('float jitter = 0.01 + 0.99 * fragmentSeed;', ['float jitter = 1.0;']);

export class VolumeRenderer {

    private grw: vtkGenericRenderWindow;
    private container: HTMLElement;
    private mapper: vtkVolumeMapper;
    private volume: vtkVolume;
    private orientationCube: OrientationCube;
    private croppingBox: CroppingBoxTool;
    private clippingPlane: ClippingPlaneTool;
    private isosurfaces: IsosurfaceTool;
    private cutFaceImages: vtkImageData[] = [];
    private rollAnimation?: { total: number; applied: number; start: number };
    private renderMode: RenderMode = 'Composite';
    private shadingRequested = false;
    private airThreshold = 0;
    private lighting: LightingState = { ...DEFAULT_LIGHTING };
    private quality: QualityState = { ...DEFAULT_QUALITY };
    private minSpacing?: number;
    private turntable: TurntableState = { ...DEFAULT_TURNTABLE };
    private turntableFrame = 0;
    private turntableLastTime = 0;
    private turntableListeners: Array<(state: TurntableState, reason: 'user' | 'interaction') => void> = [];
    private colorTransferFunction: vtkColorTransferFunction;
    private opacityTransferFunction: vtkPiecewiseFunction;
    private ctColorTransferFunction: vtkColorTransferFunction;
    private ctOpacityTransferFunction: vtkPiecewiseFunction;
    private imageData?: vtkImageData;
    private study?: VolumeStudy;
    private currentCmap?: string;
    private currentCtCmap = CT_COLOR_MAPS[0].name;
    private petDisplayRange?: [number, number];
    private petThreshold: number | null = null;
    private rendersPaused = false;
    private readonly mouseStyle = vtkInteractorStyleManipulator.newInstance();
    private clipChangeCallback?: () => void;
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
        this.setUpMouse();

        new ResizeObserver(() => this.grw?.resize()).observe(container);

        this.mapper = vtkVolumeMapper.newInstance();
        this.applyShaderFixes();
        this.mapper.setAutoAdjustSampleDistances(this.quality.autoAdjust);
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
        this.applyLighting();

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
            () => {
                this.clipChangeCallback?.();
                this.render();
            }
        );
        this.isosurfaces = createIsosurfaceTool(this.grw.getRenderer(), () => this.render());

        //ray-probe the 3D volume on mouse hover (skip while dragging camera)
        container.addEventListener('pointermove', (e) => {
            if (!this.study || !this.hoverCallback || e.buttons !== 0) return;
            this.hoverCallback(this.pickWorldAtClient(e.clientX, e.clientY));
        });
        container.addEventListener('pointerleave', () => {
            this.hoverCallback?.(null);
        });

        // Grabbing the 3D view (drag, click or wheel) pauses the cine turntable.
        const pauseOnInteraction = () => {
            if (this.turntable.playing) this.updateTurntable({ playing: false }, 'interaction');
        };
        container.addEventListener('pointerdown', pauseOnInteraction, { capture: true });
        container.addEventListener('wheel', pauseOnInteraction, { capture: true, passive: true });
    }

    /**
     * Right-drag orbits, so the left button stays free for the active tool; with no tool it orbits
     * too. Alt + left-drag orbits (trackpads), middle-drag pans, the wheel and Alt + right-drag zoom.
     */
    private setUpMouse(): void {
        const style = this.mouseStyle;
        style.addMouseManipulator(vtkMouseCameraTrackballRotateManipulator.newInstance({ button: 1 }));
        style.addMouseManipulator(vtkMouseCameraTrackballRotateManipulator.newInstance({ button: 1, alt: true }));
        style.addMouseManipulator(vtkMouseCameraTrackballRotateManipulator.newInstance({ button: 3 }));
        style.addMouseManipulator(vtkMouseCameraTrackballPanManipulator.newInstance({ button: 2 }));
        style.addMouseManipulator(vtkMouseCameraTrackballPanManipulator.newInstance({ button: 1, shift: true }));
        style.addMouseManipulator(vtkMouseCameraTrackballZoomManipulator.newInstance({ button: 3, alt: true }));
        style.addMouseManipulator(vtkMouseCameraTrackballZoomManipulator.newInstance({ dragEnabled: false, scrollEnabled: true }));
        // Pinching a trackpad arrives as Ctrl + wheel.
        style.addMouseManipulator(
            vtkMouseCameraTrackballZoomManipulator.newInstance({ dragEnabled: false, scrollEnabled: true, control: true })
        );
        style.addGestureManipulator(vtkGestureCameraManipulator.newInstance());
        this.grw.getInteractor().setInteractorStyle(style);
    }

    setStudy(study: VolumeStudy) {
        this.study = study;
        const pb = worldBounds(study.pet.geometry);
        this.mouseStyle.setCenterOfRotation([(pb[0] + pb[1]) / 2, (pb[2] + pb[3]) / 2, (pb[4] + pb[5]) / 2]);

        const fusedImage = study.ct ? ctFuser(study) : undefined;
        this.fused = fusedImage !== undefined;
        const newImage = fusedImage ?? toImageData(study.pet);

        this.mapper.setInputData(newImage);
        this.imageData?.delete();
        this.imageData = newImage;
        this.croppingBox.setImage(newImage);
        this.clippingPlane.setImage(newImage);
        this.isosurfaces.setStudy(study);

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
        this.minSpacing = minSpacing;
        this.applySampleDistance();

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
        this.applyPetOpacity([low, high]);
        this.setAirThreshold(low + DEFAULT_AIR_FRACTION * (high - low), false);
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

    /**
     * MinIP, Average and Additive skip samples whose PET value is below this (in PET units),
     * so the air around the patient doesn't drag the minimum or mean down.
     */
    setAirThreshold(value: number, rerender = true): void {
        this.airThreshold = value;
        // vtk.js (38.0.9 to 38.3.3) reads ipScalarRange as a fraction of the component's data
        // range, not in data units, so convert using the PET component of the rendered image.
        const scalars = this.imageData?.getPointData().getScalars();
        const [lo, hi] = scalars ? scalars.getRange(this.fused ? 1 : 0) : [0, 1];
        const fraction = (value - lo) / (hi - lo || 1);
        this.volume.getProperty().setIpScalarRange(fraction, 1e30);
        if (rerender) this.render();
    }

    getAirThreshold(): number {
        return this.airThreshold;
    }

    /** Ambient / diffuse / specular coefficients; visible only while shading is on. */
    setLighting(lighting: Partial<LightingState>, rerender = true): void {
        Object.assign(this.lighting, lighting);
        this.applyLighting();
        if (rerender) this.render();
    }

    getLighting(): LightingState {
        return { ...this.lighting };
    }

    /** Ray step (× smallest voxel spacing), jittering, and adaptive resolution while interacting. */
    setQuality(quality: Partial<QualityState>, rerender = true): void {
        const jitterChanged = quality.jittering !== undefined && quality.jittering !== this.quality.jittering;
        Object.assign(this.quality, quality);
        this.applySampleDistance();
        this.mapper.setAutoAdjustSampleDistances(this.quality.autoAdjust);
        if (jitterChanged) this.applyShaderFixes();
        if (rerender) this.render();
    }

    getQuality(): QualityState {
        return { ...this.quality };
    }

    /** Smallest PET voxel spacing (mm), which the sample distance is relative to. */
    getMinSpacing(): number | undefined {
        return this.minSpacing;
    }

    private applyLighting(): void {
        const prop = this.volume.getProperty();
        prop.setAmbient(this.lighting.ambient);
        prop.setDiffuse(this.lighting.diffuse);
        prop.setSpecular(this.lighting.specular);
        prop.setSpecularPower(this.lighting.specularPower);
    }

    private applySampleDistance(): void {
        if (this.minSpacing === undefined) return;
        const distance = this.minSpacing * this.quality.sampleDistanceFactor;
        this.mapper.setSampleDistance(distance);
        // Only a warning threshold in vtk.js 38, but keep it above the real step count to avoid console spam.
        const b = this.imageData?.getBounds();
        const diagonal = b ? Math.hypot(b[1] - b[0], b[3] - b[2], b[5] - b[4]) : 0;
        this.mapper.setMaximumSamplesPerRay(Math.max(1000, Math.ceil((diagonal / distance) * 1.1)));
        // vtk.js bakes the ray step into its opacity textures but only rebuilds them when a curve changes.
        this.opacityTransferFunction.modified();
        this.ctOpacityTransferFunction.modified();
    }

    /**
     * The mapper compares its replacement list by content, so assigning a new list makes it
     * rebuild the shader on the next render.
     */
    private applyShaderFixes(): void {
        (this.mapper.getViewSpecificProperties() as Record<string, unknown>).OpenGL = {
            ShaderReplacements: this.quality.jittering ? PROJECTION_SHADER_FIXES : [...PROJECTION_SHADER_FIXES, NO_JITTER_FIX],
        };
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
        this.applyPetOpacity(r);
        if (rerender) this.render();
    }

    /** The SUV threshold's cut-off while it is on, otherwise the default curve (the opacity editor then applies the user's). */
    private applyPetOpacity(range: [number, number]): void {
        const curve = this.petThreshold !== null && this.study
            ? buildThresholdOpacity(this.study.pet.range, this.petThreshold)
            : defaultOpacity(range);
        applyOpacity(curve, this.opacityTransferFunction);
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

    getCameraState(): CameraState {
        const camera = this.grw.getRenderer().getActiveCamera();
        return {
            position: [...camera.getPosition()] as Vec3,
            focalPoint: [...camera.getFocalPoint()] as Vec3,
            viewUp: [...camera.getViewUp()] as Vec3,
            parallelProjection: camera.getParallelProjection(),
            parallelScale: camera.getParallelScale(),
        };
    }

    /** Restore a camera; fields left out stay as they are. False (camera unchanged) if it wouldn't look anywhere. */
    setCameraState(state: Partial<CameraState>, rerender = true): boolean {
        const next = { ...this.getCameraState(), ...state };
        const view = next.focalPoint.map((c, i) => c - next.position[i]);
        const [vx, vy, vz] = view;
        const [ux, uy, uz] = next.viewUp;
        const distance = Math.hypot(vx, vy, vz);
        const sideways = Math.hypot(vy * uz - vz * uy, vz * ux - vx * uz, vx * uy - vy * ux);
        if (distance < 1e-3 || sideways < 1e-3 * distance) return false;

        this.rollAnimation = undefined;
        const renderer = this.grw.getRenderer();
        const camera = renderer.getActiveCamera();
        camera.setParallelProjection(next.parallelProjection);
        camera.setParallelScale(next.parallelScale);
        camera.setFocalPoint(...next.focalPoint);
        camera.setPosition(...next.position);
        camera.setViewUp(...next.viewUp);
        renderer.resetCameraClippingRange();
        this.orientationCube.updateOrientation();
        if (rerender) this.render();
        return true;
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

    /** Cine turntable: play/pause, speed (deg/s) and direction of the orbit about the head–foot axis. */
    setTurntable(state: Partial<TurntableState>): void {
        this.updateTurntable(state, 'user');
    }

    getTurntable(): TurntableState {
        return { ...this.turntable };
    }

    onTurntableChange(cb: (state: TurntableState, reason: 'user' | 'interaction') => void): void {
        this.turntableListeners.push(cb);
    }

    private updateTurntable(state: Partial<TurntableState>, reason: 'user' | 'interaction'): void {
        const wasPlaying = this.turntable.playing;
        Object.assign(this.turntable, state);
        if (this.turntable.playing && !wasPlaying) {
            this.rollAnimation = undefined;
            this.turntableLastTime = performance.now();
            this.turntableFrame = requestAnimationFrame(this.turntableStep);
        } else if (!this.turntable.playing && wasPlaying) {
            cancelAnimationFrame(this.turntableFrame);
        }
        for (const cb of this.turntableListeners) cb(this.getTurntable(), reason);
    }

    private turntableStep = (now: number): void => {
        if (!this.turntable.playing) return;
        // Clamp the step so a backgrounded tab doesn't jump when it comes back.
        const dt = Math.min(0.1, (now - this.turntableLastTime) / 1000);
        this.turntableLastTime = now;
        this.orbitAboutZ(this.turntable.direction * this.turntable.speed * dt);
        this.turntableFrame = requestAnimationFrame(this.turntableStep);
    };

    /**
     * Orbit the camera about the world head–foot (+Z) axis through the volume centre. Unlike
     * camera.azimuth (which turns about the view-up), this stays a true turntable after a roll
     * or from the S/I views.
     */
    private orbitAboutZ(deg: number): void {
        if (!this.study || deg === 0) return;
        const renderer = this.grw.getRenderer();
        const camera = renderer.getActiveCamera();
        const [xmin, xmax, ymin, ymax, zmin, zmax] = worldBounds(this.study.pet.geometry);
        const centre: Vec3 = [(xmin + xmax) / 2, (ymin + ymax) / 2, (zmin + zmax) / 2];
        camera.setPosition(...rotateAboutZ(camera.getPosition() as Vec3, centre, deg));
        camera.setFocalPoint(...rotateAboutZ(camera.getFocalPoint() as Vec3, centre, deg));
        camera.setViewUp(...rotateDirAboutZ(camera.getViewUp() as Vec3, deg));
        renderer.resetCameraClippingRange();
        this.orientationCube.updateOrientation();
        this.render();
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

    getCropState() {
        return {
            enabled: this.croppingBox.isCropEnabled(),
            corners: this.croppingBox.getCorners(),
            showHandles: this.croppingBox.areHandlesVisible(),
        };
    }

    setCropCorners(corners: [Vec3, Vec3]): boolean {
        return this.croppingBox.setCorners(corners);
    }

    getClipState() {
        return {
            enabled: this.clippingPlane.isEnabled(),
            ...this.clippingPlane.getPlane(),
            flipped: this.clippingPlane.isFlipped(),
            showHandle: this.clippingPlane.areHandlesVisible(),
        };
    }

    setClipPlane(plane: { origin?: Vec3; normal?: Vec3 }): void {
        this.clippingPlane.setPlane(plane);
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

    getClipAxis(): SnapAxis | null {
        return this.clippingPlane.getAxis();
    }

    /** Called whenever the clipping plane moves, also when its handles are dragged. */
    onClipChange(cb: () => void): void {
        this.clipChangeCallback = cb;
    }

    getIsosurfaces(): IsosurfaceTool {
        return this.isosurfaces;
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
        const p = this.project(world);
        return p && p[2] >= 0 && p[2] <= 1 ? [p[0], p[1]] : null;
    }

    /** Like worldToLocal, but also for points outside the camera's clipping range. */
    projectToLocal(world: Vec3): [number, number] | null {
        const camera = this.grw.getRenderer().getActiveCamera();
        const from = camera.getPosition();
        const dir = camera.getDirectionOfProjection();
        const depth = world.reduce((sum, v, a) => sum + (v - from[a]) * dir[a], 0);
        if (depth <= 0 && !camera.getParallelProjection()) return null;
        const p = this.project(world);
        return p && [p[0], p[1]];
    }

    /** Container pixels, then depth from 0 (near) to 1 (far). */
    private project(world: Vec3): Vec3 | null {
        const rect = this.container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;

        const apiRW = this.grw.getApiSpecificRenderWindow();
        if (!('worldToDisplay' in apiRW)) return null;

        const [fbW, fbH] = apiRW.getSize();
        if (fbW <= 0 || fbH <= 0) return null;

        const renderer = this.grw.getRenderer();
        const [dx, dy, dz] = apiRW.worldToDisplay(world[0], world[1], world[2], renderer);
        return [(dx / fbW) * rect.width, (1 - dy / fbH) * rect.height, dz];
    }

    private pickWorldAtClient(clientX: number, clientY: number): Vec3 | null {
        const ray = this.study && this.rayAtClient(clientX, clientY);
        if (!this.study || !ray) return null;
        return pickVolumeRay(this.study, ray.start, ray.end, this.petVisible, this.fused && this.ctVisible);
    }

    /**
     * The point a click in the 3D view means: the cut face if it's showing there; in Composite, what
     * is visible; in the projection modes, the highest PET (or CT, with PET hidden) on the line of sight.
     */
    pickShownAtClient(clientX: number, clientY: number): Vec3 | null {
        const study = this.study;
        const ray = this.rayAtClient(clientX, clientY);
        if (!study || !ray) return null;

        const cut = this.clippingPlane.pickCutFace(ray.start, ray.end, (w) => ({
            pet: sampleChannelAtWorld(study.pet, w)?.value,
            ct: study.ct && sampleChannelAtWorld(study.ct, w)?.value,
        }));
        if (cut) return cut;

        const prop = this.volume.getProperty();
        const planes = this.mapper.getClippingPlanes().map((p) => ({
            origin: p.getOrigin() as Vec3,
            normal: p.getNormal() as Vec3,
        }));
        const channels = this.fused ? (['ct', 'pet'] as const) : (['pet'] as const);
        const shown = channels.filter((_, c) => prop.getComponentWeight(c) > 0);
        if (this.renderMode !== 'Composite') {
            const channel = shown.includes('pet') ? 'pet' : shown[0];
            return channel ? pickPeak(study, ray, planes, channel) : null;
        }

        const step = raySampleStep(study);
        const layers = shown.map((channel): RayLayer => {
            const c = channels.findIndex((other) => other === channel);
            const weight = prop.getComponentWeight(c);
            const curve = prop.getScalarOpacity(c);
            const steps = step / prop.getScalarOpacityUnitDistance(c);
            return { channel, opacity: (value) => weight * (1 - (1 - curve.getValue(value)) ** steps) };
        });
        const surfaces = this.isosurfaces
            .list()
            .filter((s) => s.visible)
            .map((s) => ({ channel: s.channel === 'PET' ? ('pet' as const) : ('ct' as const), value: s.value, opacity: s.opacity }));
        return pickVisible(study, ray, planes, layers, surfaces);
    }

    /** The line of sight through a point on the page, from the near to the far clipping plane. */
    private rayAtClient(clientX: number, clientY: number): { start: Vec3; end: Vec3 } | null {
        const rect = this.container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;

        const apiRW = this.grw.getApiSpecificRenderWindow();
        if (!('displayToWorld' in apiRW)) return null;

        const [fbW, fbH] = apiRW.getSize();
        const x = ((clientX - rect.left) / rect.width) * fbW;
        const y = (1 - (clientY - rect.top) / rect.height) * fbH;
        const renderer = this.grw.getRenderer();

        return {
            start: apiRW.displayToWorld(x, y, 0, renderer) as Vec3,
            end: apiRW.displayToWorld(x, y, 1, renderer) as Vec3,
        };
    }


    /** Make many changes with a single render at the end. */
    batch(changes: () => void): void {
        this.rendersPaused = true;
        try {
            changes();
        } finally {
            this.rendersPaused = false;
            this.render();
        }
    }

    render(): void {
        if (this.rendersPaused) return;
        this.grw.getRenderWindow().render();
    }

    /** Picture of the 3D view without the HTML overlays, at `scale` × the screen's resolution. */
    capture(scale = 1): Promise<HTMLImageElement> {
        return captureView(this.grw, scale);
    }

    //apply a hard SUV cutoff mask to the PET opacity; null leaves the curve to the opacity editor
    setPetThreshold(cutoff: number | null, rerender = true): void {
        this.petThreshold = cutoff;
        if (cutoff !== null) this.applyPetOpacity(this.effectivePetRange());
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

    //apply custom RGB stops (from the full color map editor) to the CT transfer function
    setCtColorPoints(points: ColorPoint[], rerender = false): void {
        applyColor(points, this.ctColorTransferFunction);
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

    setRenderMode(mode: RenderMode, rerender = true): void {
        this.renderMode = mode;
        this.mapper.setBlendMode(RENDER_MODES[mode].blend);
        this.applyShading();
        if (rerender) this.render();
    }

    getRenderMode(): RenderMode {
        return this.renderMode;
    }

    /** Remembers the user's choice; it only takes effect in modes that light their samples. */
    setShading(enabled: boolean, rerender = true): void {
        this.shadingRequested = enabled;
        this.applyShading();
        if (rerender) this.render();
    }

    private applyShading(): void {
        this.volume.getProperty().setShade(this.shadingRequested && RENDER_MODES[this.renderMode].shaded);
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


