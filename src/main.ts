import './styles.css';
import { RENDER_MODES, VolumeRenderer, type RenderMode } from './render/VolumeRenderer';
import { makeTestPET } from './volume/testData';
import {
    buildStudyFromSelection,
    parseDicomFolder,
    type ParsedDicomFolder,
} from './Loader/Loader';
import { COLOR_MAPS, CT_COLOR_MAPS } from './render/transferFunctions';
import { createOpacityEditor, type GaussianSpec, type OpacityEditor } from './ui/opacityEditor';
import { createCtWindowLevelControl, windowLevelRange } from './Tools/ct_window_level';
import { createFusionBlendControl } from './Tools/fusion_blend';
import { createMprLayoutControl } from './Tools/mpr_layout';
import { MprViews, type MprOrientation, type MprPaneElements } from './render/MprView';
import { createScalarBarOverlay, type ScalarBarChannel } from './Tools/scalar_bar';
import { createSeriesPickerControl } from './Tools/series_picker';
import { createHoverProbeControl } from './Tools/hover_probe';
import { createDistanceRulerTool } from './Tools/distance_ruler';
import { createSuvRangeControl } from './Tools/suv_range';
import { createSuvThresholdControl } from './Tools/suv_threshold';
import { createVoiTool } from './Tools/voi_stats';
import { createGradientOpacityControl } from './Tools/gradient_opacity';
import { createColorMapEditorControl, type ColorMapEditorState } from './Tools/colormap_editor';
import { createIsosurfacePanel } from './Tools/isosurface';
import { createPlotOverLineTool } from './Tools/plot_over_line';
import { createAngleTool } from './Tools/angle_measure';
import { createLightingQualityControl } from './Tools/lighting_quality';
import { createThickSlabControl } from './Tools/thick_slab';
import { createTurntableControl } from './Tools/cine_turntable';
import type { CameraView } from './Tools/orientation_cube';
import { hasCT, type VolumeStudy } from './volume/VolumeStudy';


const renderer = new VolumeRenderer(document.getElementById('view')!);
const infoEl = document.getElementById('info') as HTMLParagraphElement;
const opacityEditorEl = document.getElementById('opacity-editor')!;
const ctWlCardEl = document.getElementById('ct-wl-card')!;
const ctCmapCardEl = document.getElementById('ct-cmap-card')!;
const ctOpacityCardEl = document.getElementById('ct-opacity-card')!;
const ctOpacityEditorEl = document.getElementById('ct-opacity-editor')!;
const scalarBarEl = document.getElementById('scalar-bar')!;
const scalarBar = createScalarBarOverlay(scalarBarEl);


// MPR Slice Views Logic (axial / coronal / sagittal, sharing the 3D colour maps)
const mprPane = (o: MprOrientation): MprPaneElements => ({
    pane: document.querySelector<HTMLElement>(`[data-pane="${o}"]`)!,
    view: document.getElementById(`view-${o}`)!,
    slider: document.getElementById(`slice-${o}`) as HTMLInputElement,
    readout: document.getElementById(`slice-${o}-value`)!,
});
const mpr = new MprViews(
    { axial: mprPane('axial'), coronal: mprPane('coronal'), sagittal: mprPane('sagittal') },
    renderer.getCtColorTransferFunction(),
    renderer.getColorTransferFunction()!
);

// Layout Logic: 3D only vs 2x2 MPR + 3D, any pane can be expanded
createMprLayoutControl(
    document.getElementById('stage-grid')!,
    document.getElementById('layout') as HTMLSelectElement
);


// Color Map Logic
const colorMapSelect = document.getElementById('colormap') as HTMLSelectElement;
for (const c of COLOR_MAPS)
    colorMapSelect.add(new Option(c.name, c.name));
colorMapSelect.value = COLOR_MAPS[0].name;

const cmapBarEl = document.getElementById('cmap-bar')!;
const cmapStopColorInput = document.getElementById('cmap-stop-color') as HTMLInputElement;
const cmapStopLabelEl = document.getElementById('cmap-stop-label')!;
const cmapAddStopBtn = document.getElementById('cmap-add-stop') as HTMLButtonElement;
const cmapDelStopBtn = document.getElementById('cmap-del-stop') as HTMLButtonElement;
const cmapResetBtn = document.getElementById('cmap-reset') as HTMLButtonElement;
const cmapInvertCheckbox = document.getElementById('cmap-invert') as HTMLInputElement;
const cmapLogCheckbox = document.getElementById('cmap-log') as HTMLInputElement;

function applyPetColorMap(rerender = true): void {
    const range = renderer.getPetDisplayRange();
    renderer.setPetColorPoints(colorMapEditor.buildPoints(range), false);
    opacityEditor?.refresh();
    updateScalarBar();
    if (rerender) renderer.render();
}

const colorMapEditor = createColorMapEditorControl(
    cmapBarEl,
    cmapStopColorInput,
    cmapStopLabelEl,
    cmapAddStopBtn,
    cmapDelStopBtn,
    cmapResetBtn,
    cmapInvertCheckbox,
    cmapLogCheckbox,
    () => applyPetColorMap(true)
);

colorMapSelect.onchange = () => colorMapEditor.loadPreset(colorMapSelect.value);

const ctColorMapSelect = document.getElementById('ct-colormap') as HTMLSelectElement;
for (const c of CT_COLOR_MAPS)
    ctColorMapSelect.add(new Option(c.name, c.name));
ctColorMapSelect.value = CT_COLOR_MAPS[0].name;

const ctCmapBarEl = document.getElementById('ct-cmap-bar')!;
const ctCmapStopColorInput = document.getElementById('ct-cmap-stop-color') as HTMLInputElement;
const ctCmapStopLabelEl = document.getElementById('ct-cmap-stop-label')!;
const ctCmapAddStopBtn = document.getElementById('ct-cmap-add-stop') as HTMLButtonElement;
const ctCmapDelStopBtn = document.getElementById('ct-cmap-del-stop') as HTMLButtonElement;
const ctCmapResetBtn = document.getElementById('ct-cmap-reset') as HTMLButtonElement;
const ctCmapInvertCheckbox = document.getElementById('ct-cmap-invert') as HTMLInputElement;
const ctCmapLogCheckbox = document.getElementById('ct-cmap-log') as HTMLInputElement;

function applyCtColorMap(rerender = true): void {
    const range = windowLevelRange(renderer.getCtWindow(), renderer.getCtLevel());
    renderer.setCtColorPoints(ctColorMapEditor.buildPoints(range), false);
    ctOpacityEditor?.refresh();
    updateScalarBar();
    if (rerender) renderer.render();
}

const ctColorMapEditor = createColorMapEditorControl(
    ctCmapBarEl,
    ctCmapStopColorInput,
    ctCmapStopLabelEl,
    ctCmapAddStopBtn,
    ctCmapDelStopBtn,
    ctCmapResetBtn,
    ctCmapInvertCheckbox,
    ctCmapLogCheckbox,
    () => applyCtColorMap(true),
    CT_COLOR_MAPS
);

ctColorMapSelect.onchange = () => ctColorMapEditor.loadPreset(ctColorMapSelect.value);


// PET SUV Range Rescaling Logic
const suvPresetSelect = document.getElementById('suv-preset') as HTMLSelectElement;
const suvMinInput = document.getElementById('suv-min') as HTMLInputElement;
const suvMaxInput = document.getElementById('suv-max') as HTMLInputElement;
const suvRange = createSuvRangeControl(
    suvPresetSelect,
    suvMinInput,
    suvMaxInput,
    (displayRange) => {
        renderer.setPetDisplayRange(displayRange, false);
        renderer.setPetColorPoints(colorMapEditor.buildPoints(displayRange), false);
        const study = renderer.getStudy();
        if (study) colorMapEditor.setRange(displayRange, study.pet.units);
        mpr.setPetDisplayRange(displayRange);
        opacityEditor?.setRange(displayRange);
        updateScalarBar();
        renderer.render();
    }
);


// Renderer Logic
const renderModeSelect = document.getElementById('mode') as HTMLSelectElement;
for (const [mode, { label }] of Object.entries(RENDER_MODES))
    renderModeSelect.add(new Option(label, mode));
renderModeSelect.value = 'Composite';
const orthoCheckbox = document.getElementById('ortho') as HTMLInputElement;
orthoCheckbox.onchange = () => renderer.setParallelProjection(orthoCheckbox.checked);

// Projection modes (MIP, MinIP, Average, Additive) read best without perspective, so they turn orthographic on.
// Shading only applies to Composite, so its switch is greyed out (but remembered) in the other modes.
renderModeSelect.onchange = () => {
    const mode = renderModeSelect.value as RenderMode;
    renderer.setRenderMode(mode, false);
    const projection = !RENDER_MODES[mode].shaded;
    if (projection && !orthoCheckbox.checked) {
        orthoCheckbox.checked = true;
        renderer.setParallelProjection(true, false);
    }
    shadingCheckbox.disabled = projection;
    shadingCheckbox.title = projection ? `Shading does not apply in ${mode} mode` : '';
    airThresholdField.hidden = !AIR_SKIPPING_MODES.has(mode);
    exitPetMipCine(true); // picking another mode leaves the cine preset (no-op when it's off)
    syncLightingActive();
    renderer.render();
};

// MinIP, Average and Additive skip "air" samples below this PET value; MIP and Composite ignore it.
const AIR_SKIPPING_MODES = new Set<RenderMode>(['MinIP', 'Average', 'Additive']);
const airThresholdField = document.getElementById('air-threshold-field') as HTMLDivElement;
const airThresholdInput = document.getElementById('air-threshold') as HTMLInputElement;
airThresholdInput.onchange = () => {
    const value = airThresholdInput.valueAsNumber;
    if (Number.isFinite(value)) renderer.setAirThreshold(value);
    else syncAirThresholdInput();
};
function syncAirThresholdInput(): void {
    airThresholdInput.value = String(Number(renderer.getAirThreshold().toPrecision(3)));
}


// Channel Visibility Logic
const showPetCheckbox = document.getElementById('show-pet') as HTMLInputElement;
const showCtCheckbox = document.getElementById('show-ct') as HTMLInputElement;
showPetCheckbox.onchange = () => {
    renderer.setPetVisible(showPetCheckbox.checked);
    mpr.setFusion({ petVisible: showPetCheckbox.checked });
    updateScalarBar();
};
showCtCheckbox.onchange = () => {
    renderer.setCtVisible(showCtCheckbox.checked);
    mpr.setFusion({ ctVisible: showCtCheckbox.checked });
    updateScalarBar();
};


// Fusion Blend Ratio Logic
const fusionBlendSlider = document.getElementById('fusion-blend') as HTMLInputElement;
const fusionBlendValue = document.getElementById('fusion-blend-value') as HTMLSpanElement;
const fusionBlend = createFusionBlendControl(
    fusionBlendSlider,
    fusionBlendValue,
    (alpha) => {
        renderer.setFusionAlpha(alpha);
        mpr.setFusion({ alpha });
    },
    renderer.getFusionAlpha()
);


// CT Window / Level Logic
const ctWlPresetSelect = document.getElementById('ct-wl-preset') as HTMLSelectElement;
const ctWindowSlider = document.getElementById('ct-window') as HTMLInputElement;
const ctLevelSlider = document.getElementById('ct-level') as HTMLInputElement;
const ctWindowValue = document.getElementById('ct-window-value') as HTMLSpanElement;
const ctLevelValue = document.getElementById('ct-level-value') as HTMLSpanElement;
const ctWindowLevel = createCtWindowLevelControl(
    ctWlPresetSelect,
    ctWindowSlider,
    ctLevelSlider,
    ctWindowValue,
    ctLevelValue,
    (w, l) => {
        renderer.setCtWindowLevel(w, l, false);
        const range = windowLevelRange(w, l);
        const study = renderer.getStudy();
        ctColorMapEditor.setRange(range, study?.ct?.units ?? 'HU');
        applyCtColorMap(true);
    },
    renderer.getCtWindow(),
    renderer.getCtLevel()
);


// Shading Logic
const shadingCheckbox = document.getElementById('shade') as HTMLInputElement;
shadingCheckbox.checked = true;
renderer.setShading(shadingCheckbox.checked, false);
shadingCheckbox.onchange = () => {
    renderer.setShading(shadingCheckbox.checked);
    syncLightingActive();
    renderer.render();
};

// Lighting & ray-casting quality
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const lightingQuality = createLightingQualityControl(
    {
        ambient: byId('light-ambient'),
        diffuse: byId('light-diffuse'),
        specular: byId('light-specular'),
        specularPower: byId('light-specular-power'),
        ambientValue: byId('light-ambient-value'),
        diffuseValue: byId('light-diffuse-value'),
        specularValue: byId('light-specular-value'),
        specularPowerValue: byId('light-specular-power-value'),
        lightingNote: byId('lighting-note'),
        sampleDistance: byId('sample-distance'),
        sampleDistanceValue: byId('sample-distance-value'),
        jittering: byId('ray-jitter'),
        autoAdjust: byId('auto-adjust'),
        resetButton: byId('lighting-reset'),
    },
    renderer
);

// Lighting only shows with Shading on, and only Composite shades its samples.
function syncLightingActive(): void {
    const mode = renderer.getRenderMode();
    if (!RENDER_MODES[mode].shaded) lightingQuality.setLightingActive(false, `Lighting doesn't apply in ${mode} mode.`);
    else if (!shadingCheckbox.checked) lightingQuality.setLightingActive(false, 'Turn on Shading to use the lighting sliders.');
    else lightingQuality.setLightingActive(true);
}
syncLightingActive();

// Thick-slab MPR: MIP / MinIP / Mean over a slab around each 2D slice
createThickSlabControl(
    {
        thickness: byId('slab-thickness'),
        thicknessValue: byId('slab-thickness-value'),
        mode: byId('slab-mode'),
    },
    (slab) => mpr.setSlab(slab)
);

// Cine turntable: auto-rotate the 3D view about the patient's long axis.
// The PET MIP cine preset is a temporary look: it saves the settings it changes, and turning it off
// puts them back. It drives the existing controls so every panel stays in sync.
const CINE_COLOR_MAP = 'Inverted Grayscale';
const cinePresetBtn = byId<HTMLButtonElement>('cine-preset');
let beforeCine: {
    colorMap: string;
    colorEditor: ColorMapEditorState;
    mode: string;
    ortho: boolean;
    showPet: boolean;
    showCt: boolean;
} | undefined;

function setAndNotify(el: HTMLSelectElement | HTMLInputElement, value: string | boolean): void {
    if (typeof value === 'boolean') {
        const box = el as HTMLInputElement;
        if (box.checked === value) return;
        box.checked = value;
    } else {
        if (el.value === value) return;
        el.value = value;
    }
    el.dispatchEvent(new Event('change'));
}

function syncCinePresetButton(): void {
    cinePresetBtn.textContent = beforeCine ? 'Exit MIP cine' : 'PET MIP cine';
    cinePresetBtn.setAttribute('aria-pressed', String(!!beforeCine));
}

function enterPetMipCine(): void {
    const saved = {
        colorMap: colorMapSelect.value,
        colorEditor: colorMapEditor.getState(),
        mode: renderModeSelect.value,
        ortho: orthoCheckbox.checked,
        showPet: showPetCheckbox.checked,
        showCt: showCtCheckbox.checked,
    };
    const stops = COLOR_MAPS.find((c) => c.name === CINE_COLOR_MAP)!.stops;
    colorMapSelect.value = CINE_COLOR_MAP;
    colorMapEditor.setState({ presetName: CINE_COLOR_MAP, stops, invert: false, logScale: false });
    setAndNotify(renderModeSelect, 'MIP');
    setAndNotify(orthoCheckbox, true);
    setAndNotify(showPetCheckbox, true);
    if (!showCtCheckbox.disabled) setAndNotify(showCtCheckbox, false);
    // The default curve fades out the highest uptake, which would hide the hottest lesions in a MIP.
    // An active SUV threshold has its own curve that keeps them, so leave that one alone.
    if (!suvThreshold.isEnabled()) opacityEditor?.setFlat(true);
    beforeCine = saved;
    syncCinePresetButton();
    renderer.setCameraView('A');
    renderer.setTurntable({ playing: true });
}

/** Undo the preset. `keepMode` is for when the user left it by picking another render mode. */
function exitPetMipCine(keepMode = false): void {
    if (!beforeCine) return;
    const saved = beforeCine;
    beforeCine = undefined;
    syncCinePresetButton();
    // A colour map picked while the preset was on is a deliberate choice, so it stays.
    if (colorMapSelect.value === CINE_COLOR_MAP) {
        colorMapSelect.value = saved.colorMap;
        colorMapEditor.setState(saved.colorEditor);
    }
    opacityEditor?.setFlat(false);
    renderer.setPetThreshold(suvThreshold.getCutoff(), false);
    if (!keepMode) setAndNotify(renderModeSelect, saved.mode);
    if (!keepMode || RENDER_MODES[renderModeSelect.value as RenderMode].shaded) setAndNotify(orthoCheckbox, saved.ortho);
    setAndNotify(showPetCheckbox, saved.showPet);
    if (!showCtCheckbox.disabled) setAndNotify(showCtCheckbox, saved.showCt);
    if (!keepMode) renderer.setTurntable({ playing: false });
    renderer.render();
}
createTurntableControl(
    {
        playButton: byId('cine-play'),
        speed: byId('cine-speed'),
        speedValue: byId('cine-speed-value'),
        direction: byId('cine-direction'),
        presetButton: cinePresetBtn,
        hintEl: byId('cine-hint'),
    },
    renderer,
    () => (beforeCine ? exitPetMipCine() : enterPetMipCine())
);


// Gradient Opacity Modulation Logic
const gradOpEnabled = document.getElementById('grad-op-enabled') as HTMLInputElement;
const gradOpTarget = document.getElementById('grad-op-target') as HTMLSelectElement;
const gradOpMin = document.getElementById('grad-op-min') as HTMLInputElement;
const gradOpMax = document.getElementById('grad-op-max') as HTMLInputElement;
const gradOpMinAlpha = document.getElementById('grad-op-min-alpha') as HTMLInputElement;
const gradOpMinValue = document.getElementById('grad-op-min-value') as HTMLSpanElement;
const gradOpMaxValue = document.getElementById('grad-op-max-value') as HTMLSpanElement;
const gradOpMinAlphaValue = document.getElementById('grad-op-min-alpha-value') as HTMLSpanElement;
const gradientOpacity = createGradientOpacityControl(
    gradOpEnabled,
    gradOpTarget,
    gradOpMin,
    gradOpMax,
    gradOpMinAlpha,
    gradOpMinValue,
    gradOpMaxValue,
    gradOpMinAlphaValue,
    (state) => renderer.setGradientOpacity(state)
);


// Color Legend Logic
const showLegendCheckbox = document.getElementById('show-legend') as HTMLInputElement;
showLegendCheckbox.onchange = () => scalarBar.setVisible(showLegendCheckbox.checked);


// Orientation Cube Logic
const showOrientationCheckbox = document.getElementById('show-orientation') as HTMLInputElement;
const orientationSnapEl = document.getElementById('orientation-snap')!;
showOrientationCheckbox.onchange = () => {
    renderer.setOrientationCubeVisible(showOrientationCheckbox.checked);
    orientationSnapEl.hidden = !showOrientationCheckbox.checked;
};
orientationSnapEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!btn) return;
    if (btn.dataset.view) renderer.setCameraView(btn.dataset.view as CameraView);
    else if (btn.dataset.roll) renderer.rollCamera(Number(btn.dataset.roll));
    else if (btn.dataset.reset !== undefined) {
        renderer.resetCamera();
        renderer.render();
    }
});


// Hover Probe Logic (2D MPR slices + 3D volume ray pick)
const showProbeCheckbox = document.getElementById('show-probe') as HTMLInputElement;
const probeReadoutEl = document.getElementById('probe-readout')!;
const hoverProbe = createHoverProbeControl(probeReadoutEl);
showProbeCheckbox.onchange = () => hoverProbe.setEnabled(showProbeCheckbox.checked);
mpr.onHover((world) => hoverProbe.update(renderer.getStudy(), world, '2d'));
renderer.onHover((world) => hoverProbe.update(renderer.getStudy(), world, '3d'));


// Clipping Plane Logic
const clipEnabledCheckbox = document.getElementById('clip-enabled') as HTMLInputElement;
const clipHandlesCheckbox = document.getElementById('clip-handles') as HTMLInputElement;
const clipFlipCheckbox = document.getElementById('clip-flip') as HTMLInputElement;
const clipSnapX = document.getElementById('clip-snap-x') as HTMLButtonElement;
const clipSnapY = document.getElementById('clip-snap-y') as HTMLButtonElement;
const clipSnapZ = document.getElementById('clip-snap-z') as HTMLButtonElement;
const clipResetButton = document.getElementById('clip-reset') as HTMLButtonElement;

clipEnabledCheckbox.onchange = () => {
    const enabled = clipEnabledCheckbox.checked;
    clipHandlesCheckbox.disabled = !enabled;
    clipFlipCheckbox.disabled = !enabled;
    clipSnapX.disabled = !enabled;
    clipSnapY.disabled = !enabled;
    clipSnapZ.disabled = !enabled;
    clipResetButton.disabled = !enabled;
    renderer.setClipPlaneEnabled(enabled);
};
clipHandlesCheckbox.onchange = () => renderer.setClipPlaneHandlesVisible(clipHandlesCheckbox.checked);
clipFlipCheckbox.onchange = () => renderer.setClipPlaneFlipped(clipFlipCheckbox.checked);
clipSnapX.onclick = () => renderer.snapClipPlane('X');
clipSnapY.onclick = () => renderer.snapClipPlane('Y');
clipSnapZ.onclick = () => renderer.snapClipPlane('Z');
clipResetButton.onclick = () => {
    clipFlipCheckbox.checked = false;
    renderer.resetClipPlane();
};


// Crosshair Navigation Logic
const showCrosshairsCheckbox = document.getElementById('show-crosshairs') as HTMLInputElement;
showCrosshairsCheckbox.onchange = () => mpr.setCrosshairsEnabled(showCrosshairsCheckbox.checked);
mpr.onNavigate((world) => hoverProbe.update(renderer.getStudy(), world, '2d'));


// Reset Camera Logic
const resetCameraButton = document.getElementById('reset-camera') as HTMLButtonElement;
resetCameraButton.onclick = () => {renderer.resetCamera(); renderer.render(); mpr.resetCameras();};


// 3D Cropping Box Logic
const cropEnabledCheckbox = document.getElementById('crop-enabled') as HTMLInputElement;
const cropHandlesCheckbox = document.getElementById('crop-handles') as HTMLInputElement;
const cropResetButton = document.getElementById('crop-reset') as HTMLButtonElement;

cropEnabledCheckbox.onchange = () => {
    const enabled = cropEnabledCheckbox.checked;
    cropHandlesCheckbox.disabled = !enabled;
    cropResetButton.disabled = !enabled;
    renderer.setCropEnabled(enabled);
};
cropHandlesCheckbox.onchange = () => renderer.setCropHandlesVisible(cropHandlesCheckbox.checked);
cropResetButton.onclick = () => renderer.resetCrop();


// 2D / 3D Distance Ruler Logic
const rulerActiveCheckbox = document.getElementById('ruler-active') as HTMLInputElement;
const rulerListEl = document.getElementById('ruler-list')!;
const rulerClearButton = document.getElementById('ruler-clear') as HTMLButtonElement;
const rulerHintEl = document.getElementById('ruler-hint')!;
const distanceRuler = createDistanceRulerTool(
    [renderer.getRulerViewport(), ...mpr.getRulerViewports()],
    rulerListEl,
    rulerClearButton,
    rulerHintEl
);

// 3D VOI SUV Statistics Logic
const voiActiveCheckbox = document.getElementById('voi-active') as HTMLInputElement;
const voiShapeSelect = document.getElementById('voi-shape') as HTMLSelectElement;
const voiRadiusSlider = document.getElementById('voi-radius') as HTMLInputElement;
const voiRadiusValue = document.getElementById('voi-radius-value') as HTMLSpanElement;
const voiListEl = document.getElementById('voi-list')!;
const voiStatsEl = document.getElementById('voi-stats')!;
const voiClearButton = document.getElementById('voi-clear') as HTMLButtonElement;
const voiHintEl = document.getElementById('voi-hint')!;
const voiTool = createVoiTool(
    [renderer.getRulerViewport(), ...mpr.getRulerViewports()],
    voiShapeSelect,
    voiRadiusSlider,
    voiRadiusValue,
    voiListEl,
    voiStatsEl,
    voiClearButton,
    voiHintEl
);

// Isosurfaces: marching-cubes shells on the PET or CT channel
const isosurfacePanel = createIsosurfacePanel(
    {
        channelSelect: document.getElementById('iso-channel') as HTMLSelectElement,
        valueInput: document.getElementById('iso-value') as HTMLInputElement,
        valueLabel: document.getElementById('iso-value-label') as HTMLElement,
        addButton: document.getElementById('iso-add') as HTMLButtonElement,
        clearButton: document.getElementById('iso-clear') as HTMLButtonElement,
        statusEl: document.getElementById('iso-status') as HTMLElement,
        listEl: document.getElementById('iso-list') as HTMLElement,
    },
    renderer.getIsosurfaces()
);

// Plot Over Line: PET / CT intensity profile along a drawn line
const profileActiveCheckbox = document.getElementById('profile-active') as HTMLInputElement;
const plotOverLine = createPlotOverLineTool(
    [renderer.getRulerViewport(), ...mpr.getRulerViewports()],
    {
        hintEl: document.getElementById('profile-hint') as HTMLElement,
        chartEl: document.getElementById('profile-chart') as HTMLElement,
        readoutEl: document.getElementById('profile-readout') as HTMLElement,
        summaryEl: document.getElementById('profile-summary') as HTMLElement,
        clearBtn: document.getElementById('profile-clear') as HTMLButtonElement,
    }
);

// Angle: 3-point protractor on the slices or the 3D view
const angleActiveCheckbox = document.getElementById('angle-active') as HTMLInputElement;
const angleTool = createAngleTool(
    [renderer.getRulerViewport(), ...mpr.getRulerViewports()],
    document.getElementById('angle-list') as HTMLElement,
    document.getElementById('angle-clear') as HTMLButtonElement,
    document.getElementById('angle-hint') as HTMLElement
);

// Ruler, Angle, VOI and Profile modes all take left-clicks, so only one can be on at a time.
// The others are switched off before the chosen one turns on (they share the crosshair cursor).
const clickModes = [
    { checkbox: rulerActiveCheckbox, tool: distanceRuler },
    { checkbox: angleActiveCheckbox, tool: angleTool },
    { checkbox: voiActiveCheckbox, tool: voiTool },
    { checkbox: profileActiveCheckbox, tool: plotOverLine },
];
for (const mode of clickModes) {
    mode.checkbox.onchange = () => {
        if (mode.checkbox.checked) {
            for (const other of clickModes) {
                if (other !== mode && other.checkbox.checked) {
                    other.checkbox.checked = false;
                    other.tool.setActive(false);
                }
            }
        }
        mode.tool.setActive(mode.checkbox.checked);
    };
}


// SUV Thresholding / Hotspot Isolation Logic
const thresholdEnabledCheckbox = document.getElementById('threshold-enabled') as HTMLInputElement;
const thresholdModeSelect = document.getElementById('threshold-mode') as HTMLSelectElement;
const thresholdValueSlider = document.getElementById('threshold-value') as HTMLInputElement;
const thresholdReadoutEl = document.getElementById('threshold-readout') as HTMLSpanElement;
const thresholdStatsEl = document.getElementById('threshold-stats') as HTMLParagraphElement;
const suvThreshold = createSuvThresholdControl(
    thresholdEnabledCheckbox,
    thresholdModeSelect,
    thresholdValueSlider,
    thresholdReadoutEl,
    thresholdStatsEl,
    (cutoff) => {
        mpr.setPetThreshold(cutoff);
        if (cutoff !== null) {
            renderer.setPetThreshold(cutoff);
        } else {
            rebuildOpacityEditor();
            renderer.render();
        }
    }
);


// Study display: shared by the test volume and real DICOM data
let opacityEditor: OpacityEditor | undefined;
let ctOpacityEditor: OpacityEditor | undefined;
let activeDicomFolder: ParsedDicomFolder | null = null;

function rebuildOpacityEditor(): void {
    const study = renderer.getStudy();
    if (!study) return;
    opacityEditor?.dispose();
    opacityEditor = createOpacityEditor(
        opacityEditorEl,
        study.pet,
        renderer.getColorTransferFunction()!,
        renderer.getOpacityTransferFunction()!,
        () => renderer.render(),
        undefined,
        renderer.getPetDisplayRange()
    );
}

// Series Picker Logic
const seriesCardEl = document.getElementById('series-card')!;
const petSeriesSelect = document.getElementById('pet-series') as HTMLSelectElement;
const ctSeriesSelect = document.getElementById('ct-series') as HTMLSelectElement;
const seriesStatusEl = document.getElementById('series-status') as HTMLParagraphElement;
const seriesPicker = createSeriesPickerControl(
    seriesCardEl,
    petSeriesSelect,
    ctSeriesSelect,
    seriesStatusEl,
    (petUID, ctUID) => {
        if (!activeDicomFolder) return;
        try {
            const study = buildStudyFromSelection(activeDicomFolder, petUID, ctUID);
            showStudy(study);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error('Series switch failed:', err);
            alert(`Could not load selected series:\n${msg}`);
        }
    }
);

function updateScalarBar(): void {
    const study = renderer.getStudy();
    const petCtf = renderer.getColorTransferFunction();
    if (!study || !petCtf) {
        scalarBar.update([]);
        return;
    }

    const channels: ScalarBarChannel[] = [
        {
            title: 'PET',
            units: study.pet.units,
            range: renderer.getPetDisplayRange(),
            ctf: petCtf,
            visible: showPetCheckbox.checked,
        },
    ];

    if (hasCT(study)) {
        channels.push({
            title: 'CT',
            units: study.ct.units,
            range: windowLevelRange(renderer.getCtWindow(), renderer.getCtLevel()),
            ctf: renderer.getCtColorTransferFunction(),
            visible: showCtCheckbox.checked,
        });
    }

    scalarBar.update(channels);
}

function describeStudy(study: VolumeStudy): string {
    const pet = study.pet;
    const [lo, hi] = pet.range;
    const lines = [
        `PET ${pet.geometry.dimensions.join(' × ')} · ${pet.geometry.spacing.map((s) => s.toFixed(2)).join(' × ')} mm`,
        `${lo.toFixed(2)} → ${hi.toFixed(2)} ${pet.units}`,
    ];
    if (study.ct) lines.push(`CT ${study.ct.geometry.dimensions.join(' × ')} (${study.ct.units})`);
    if (study.source.format === 'dicom') lines.push(`${study.source.files.length} files`);
    else lines.push(`Source: ${study.source.format}`);
    return lines.join(' · ');
}

function showStudy(study: VolumeStudy): void {
    exitPetMipCine();
    renderer.setStudy(study);
    lightingQuality.refresh();
    syncAirThresholdInput();
    isosurfacePanel.refresh();

    // setStudy resets to the default colour map; keep the user's editor stops/invert/log.
    renderer.setPetColorPoints(colorMapEditor.buildPoints(renderer.getPetDisplayRange()), false);

    const ctAvailable = hasCT(study);
    ctColorMapSelect.disabled = !ctAvailable;
    ctWlCardEl.hidden = !ctAvailable;
    ctCmapCardEl.hidden = !ctAvailable;
    ctWindowLevel.setEnabled(ctAvailable);
    gradientOpacity.setCtAvailable(ctAvailable);
    if (ctAvailable) {
        renderer.setCtColorMap(ctColorMapSelect.value);
        renderer.setCtWindowLevel(ctWindowLevel.getWindow(), ctWindowLevel.getLevel(), false);
        const ctRange = windowLevelRange(renderer.getCtWindow(), renderer.getCtLevel());
        ctColorMapEditor.setRange(ctRange, study.ct.units);
        renderer.setCtColorPoints(ctColorMapEditor.buildPoints(ctRange), false);
    }
    showPetCheckbox.checked = true;
    showCtCheckbox.checked = ctAvailable;
    showCtCheckbox.disabled = !ctAvailable;
    fusionBlend.setEnabled(ctAvailable);
    renderer.setPetVisible(true, false);
    renderer.setCtVisible(ctAvailable, false);
    renderer.setFusionAlpha(fusionBlend.getAlpha(), false);

    suvRange.setVolumeBounds(study.pet.range);
    colorMapEditor.setRange(renderer.getPetDisplayRange(), study.pet.units);
    rebuildOpacityEditor();

    ctOpacityEditor?.dispose();
    ctOpacityEditor = undefined;
    if (hasCT(study)) {
        ctOpacityCardEl.hidden = false;
        const [ctLo, ctHi] = study.ct.range;
        const span = ctHi - ctLo || 1;
        const center = Math.min(0.85, Math.max(0.15, (300 - ctLo) / span));
        const ctGaussian: GaussianSpec = [center, 0.35, 0.15, 0.0, 0.0];
        ctOpacityEditor = createOpacityEditor(
            ctOpacityEditorEl,
            study.ct,
            renderer.getCtColorTransferFunction(),
            renderer.getCtOpacityTransferFunction(),
            () => renderer.render(),
            ctGaussian
        );
    } else {
        ctOpacityCardEl.hidden = true;
    }

    mpr.setStudy(study);
    mpr.setFusion({ alpha: fusionBlend.getAlpha(), petVisible: true, ctVisible: ctAvailable });

    suvThreshold.setChannel(study.pet);
    const activeCutoff = suvThreshold.getCutoff();
    mpr.setPetThreshold(activeCutoff);
    if (activeCutoff !== null) renderer.setPetThreshold(activeCutoff, false);

    infoEl.textContent = describeStudy(study);
    hoverProbe.clear();
    distanceRuler.clear();
    angleTool.clear();
    plotOverLine.setStudy(study);
    voiTool.setStudy(study);
    updateScalarBar();
    renderer.render();
}


// Test data button
const loadTestButton = document.getElementById('load-test') as HTMLButtonElement;
loadTestButton.onclick = () => {
    activeDicomFolder = null;
    seriesPicker.setFolder(null);
    showStudy(makeTestPET());
};


// DICOM folder button -> hidden folder picker -> Loader -> renderer
const loadDicomButton = document.getElementById('load-dicom') as HTMLButtonElement;
const dicomInput = document.getElementById('dicom-input') as HTMLInputElement;
dicomInput.webkitdirectory = true;

const EMPTY_FOLDER_WARNING =
    'No readable files were found in the selected folder.\n\n' +
    'On Windows, the browser skips files whose path exceeds 260 characters. ' +
    'Try moving the DICOM folder to a shorter path (e.g. C:\\dicom) and loading it again.';

let dicomPickerPending = false;

loadDicomButton.onclick = () => {
    dicomPickerPending = true;
    dicomInput.click();
};

// clear pending flag when the user explicitly cancels the OS folder picker
dicomInput.addEventListener('cancel', () => {
    dicomPickerPending = false;
});

// Chromium can close the folder picker without firing change or cancel if every file was skipped (>260 char paths on Windows)
if ('oncancel' in dicomInput) {
    window.addEventListener('focus', () => {
        if (!dicomPickerPending) return;
        window.setTimeout(() => {
            if (!dicomPickerPending) return;
            dicomPickerPending = false;
            alert(EMPTY_FOLDER_WARNING);
        }, 500);
    });
}

dicomInput.onchange = async () => {
    dicomPickerPending = false;
    const files = Array.from(dicomInput.files ?? []);
    dicomInput.value = ''; // allow re-selecting the same folder
    if (files.length === 0) {
        alert(EMPTY_FOLDER_WARNING);
        return;
    }

    loadDicomButton.disabled = true;
    loadTestButton.disabled = true;
    const previousInfo = infoEl.textContent;
    infoEl.textContent = `Loading ${files.length} files…`;

    try {
        const t0 = performance.now();
        const folder = await parseDicomFolder(files);
        activeDicomFolder = folder;
        seriesPicker.setFolder(folder);
        const study = buildStudyFromSelection(folder, folder.defaultPetUID, folder.defaultCtUID);
        showStudy(study);
        console.log(`DICOM study loaded in ${(performance.now() - t0).toFixed(0)} ms`, study);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('DICOM load failed:', err);
        infoEl.textContent = previousInfo;
        alert(`Could not load DICOM folder:\n${msg}`);
    } finally {
        loadDicomButton.disabled = false;
        loadTestButton.disabled = false;
    }
};


// Start with the synthetic volume so the view isn't empty
showStudy(makeTestPET());
