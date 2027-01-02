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
import { buildCtWindowOpacity, createCtWindowLevelControl, CT_WL_PRESETS, windowLevelRange } from './Tools/ct_window_level';
import { createFusionBlendControl, formatFusionLabel } from './Tools/fusion_blend';
import { createMprLayoutControl, type StageLayout } from './Tools/mpr_layout';
import { MprViews, type MprOrientation, type MprPaneElements } from './render/MprView';
import { createScalarBarOverlay, type ScalarBarChannel } from './Tools/scalar_bar';
import { createSeriesPickerControl } from './Tools/series_picker';
import { createHoverProbeControl } from './Tools/hover_probe';
import { createDistanceRulerTool } from './Tools/distance_ruler';
import { createSuvRangeControl, SUV_RANGE_PRESETS } from './Tools/suv_range';
import { createSuvThresholdControl, type ThresholdMode } from './Tools/suv_threshold';
import { createVoiTool, type VoiShape } from './Tools/voi_stats';
import { createGradientOpacityControl } from './Tools/gradient_opacity';
import { createColorMapEditorControl, type ColorMapEditorState } from './Tools/colormap_editor';
import { createIsosurfacePanel } from './Tools/isosurface';
import { createPlotOverLineTool } from './Tools/plot_over_line';
import { createAngleTool } from './Tools/angle_measure';
import { createLightingQualityControl } from './Tools/lighting_quality';
import { createThickSlabControl, SLAB_MODES, slabLabel, type SlabMode, type SlabSettings, DEFAULT_SLAB } from './Tools/thick_slab';
import { createTurntableControl } from './Tools/cine_turntable';
import { createMetadataInspector } from './Tools/metadata_inspector';
import { createCopilotChat, createFilterBanner } from './Tools/copilot_chat';
import { getActiveFilters } from './copilot/contextBuilder';
import { createMockLlm } from './copilot/mockLlm';
import type { CameraView } from './Tools/orientation_cube';
import { hasCT, type VolumeStudy } from './volume/VolumeStudy';
import { createCardPanel } from './ui/cardPanel';
import { Choice, SliderField, trimNumber } from './ui/controls';
import { createMeasureCard, type ActiveTool, type MeasureKind } from './ui/measureCard';
import type { MeasureTool } from './Tools/measurements';
import { createSceneStore, type PipelineNode } from './state/sceneStore';
import { createPipelineInspector } from './Tools/pipeline_inspector';
import {
    parseSceneState,
    remapGaussians,
    sameGrid,
    serializeSceneState,
    studyFingerprint,
    type PartialSceneState,
    type SavedIsosurface,
    type SceneState,
} from './state/serialization';
import { attachPopover, isPopoverOpen } from './ui/popover';
import { createCrosshair3d } from './Tools/crosshair_3d';
import { hasMeasurements, shownViews, snapshotName, snapshotSize, takeSnapshot, type SnapshotView } from './Tools/snapshot';
import {
    CLINICAL_PRESETS,
    COMMAND_SCHEMAS,
    createCommandApi,
    type BatchOptions,
    type CommandApi,
    type CommandCall,
    type CommandName,
} from './copilot/commandApi';
import type { CommandHost, PetMipCineSavedState } from './copilot/commandHost';


const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const sliderFields = new Map<string, SliderField>();
const sliderField = (id: string) => {
    const field = new SliderField(byId<HTMLInputElement>(id));
    sliderFields.set(id, field);
    return field;
};

// Cards: how the data looks (left) and the tools in use (right of the views)
const leftPanelEl = byId('left-panel');
const toolPaneEl = byId('tool-pane');
const leftPanel = createCardPanel(leftPanelEl, { storageKey: 'volrad.layout.left', defaultOpen: false });
const toolPane = createCardPanel(toolPaneEl, { storageKey: 'volrad.layout.tools', defaultOpen: true, autoHide: true });

const renderer = new VolumeRenderer(document.getElementById('view')!);
const sceneStore = createSceneStore();
createPipelineInspector(byId('pipeline-tree'), sceneStore);
const infoEl = document.getElementById('info') as HTMLParagraphElement;
const opacityEditorEl = document.getElementById('opacity-editor')!;
const opacityLockNoteEl = document.getElementById('opacity-lock-note')!;
const ctOpacityEditorEl = document.getElementById('ct-opacity-editor')!;
const scalarBarEl = document.getElementById('scalar-bar')!;
const scalarBar = createScalarBarOverlay(scalarBarEl);
const metadataInspector = createMetadataInspector(byId<HTMLDialogElement>('metadata-dialog'));
byId('open-metadata').addEventListener('click', () => metadataInspector.open());
byId('topbar-metadata').addEventListener('click', () => metadataInspector.open());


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

// Layout Logic: 3D only vs 2x2 MPR + 3D, any pane can be expanded.
// The slab and the crosshairs act on the slices, so their controls only show in 2x2.
const stageLayout = createMprLayoutControl(
    document.getElementById('stage-grid')!,
    new Choice<StageLayout>(byId('layout')),
    (layout) => {
        leftPanel.setVisible('slab', layout === 'quad');
        byId('crosshairs-item').hidden = layout !== 'quad';
        crosshair3d.update();
    }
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
    byId('cmap-stop-actions'),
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
    byId('ct-cmap-stop-actions'),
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
const suvPresetChips = new Choice(byId('suv-preset'), SUV_RANGE_PRESETS.map((p) => ({ value: p.name, label: p.name })));
const suvMinInput = document.getElementById('suv-min') as HTMLInputElement;
const suvMaxInput = document.getElementById('suv-max') as HTMLInputElement;
const suvRange = createSuvRangeControl(
    suvPresetChips,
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
// Shading only applies to Composite, so its switch is hidden (but remembered) in the other modes.
renderModeSelect.onchange = () => {
    const mode = renderModeSelect.value as RenderMode;
    renderer.setRenderMode(mode, false);
    const projection = !RENDER_MODES[mode].shaded;
    if (projection && !orthoCheckbox.checked) {
        orthoCheckbox.checked = true;
        renderer.setParallelProjection(true, false);
    }
    byId('shade-field').hidden = projection;
    airThresholdField.hidden = !AIR_SKIPPING_MODES.has(mode);
    // A flat PET opacity (cine preset) would make Composite a solid block.
    if (!projection) opacityEditor?.setFlat(false);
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
    syncBlendEnabled();
    updateScalarBar();
};
showCtCheckbox.onchange = () => {
    renderer.setCtVisible(showCtCheckbox.checked);
    mpr.setFusion({ ctVisible: showCtCheckbox.checked });
    syncBlendEnabled();
    updateScalarBar();
};


// Fusion Blend Ratio Logic
const fusionBlendValue = document.getElementById('fusion-blend-value') as HTMLSpanElement;
const fusionBlend = createFusionBlendControl(
    sliderField('fusion-blend'),
    fusionBlendValue,
    (alpha) => {
        renderer.setFusionAlpha(alpha);
        mpr.setFusion({ alpha });
    },
    renderer.getFusionAlpha()
);

/** A channel shown alone is always at full strength, so there is only something to blend with both on. */
function syncBlendEnabled(): void {
    fusionBlend.setEnabled(showPetCheckbox.checked && showCtCheckbox.checked);
}


// CT Window / Level Logic
const ctWlPresetSelect = document.getElementById('ct-wl-preset') as HTMLSelectElement;
const ctWindowLevel = createCtWindowLevelControl(
    ctWlPresetSelect,
    sliderField('ct-window'),
    sliderField('ct-level'),
    (w, l) => {
        renderer.setCtWindowLevel(w, l, false);
        // Window/level also sets the CT opacity in 3D, so the editor shows that curve.
        ctOpacityEditor?.showCurve(buildCtWindowOpacity(w, l));
        ctColorMapEditor.setRange(windowLevelRange(w, l), renderer.getStudy()?.ct?.units ?? 'HU');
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
const lightingQuality = createLightingQualityControl(
    {
        ambient: sliderField('light-ambient'),
        diffuse: sliderField('light-diffuse'),
        specular: sliderField('light-specular'),
        specularPower: sliderField('light-specular-power'),
        lightingGroup: byId('lighting-group'),
        lightingNote: byId('lighting-note'),
        sampleDistance: sliderField('sample-distance'),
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
    else if (!shadingCheckbox.checked) lightingQuality.setLightingActive(false, 'Turn on Shading in the View card to use the lighting sliders.');
    else lightingQuality.setLightingActive(true);
}
syncLightingActive();

// Thick-slab MPR: MIP / MinIP / Mean over a slab around each 2D slice
let slabSettings: SlabSettings = DEFAULT_SLAB;
const slabModeChoice = new Choice<SlabMode>(
    byId('slab-mode'),
    (Object.keys(SLAB_MODES) as SlabMode[]).map((mode) => ({ value: mode, label: mode, title: SLAB_MODES[mode].label }))
);
createThickSlabControl(
    {
        thickness: sliderField('slab-thickness'),
        mode: slabModeChoice,
        modeField: byId('slab-mode-field'),
    },
    (slab) => {
        slabSettings = slab;
        mpr.setSlab(slab);
    }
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
    el.dispatchEvent(new Event('change', { bubbles: true }));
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
    // (While the SUV threshold is on, its own curve is used instead.)
    opacityEditor?.setFlat(true);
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
        speed: sliderField('cine-speed'),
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
const gradientOpacity = createGradientOpacityControl(
    gradOpEnabled,
    gradOpTarget,
    sliderField('grad-op-min'),
    sliderField('grad-op-max'),
    sliderField('grad-op-min-alpha'),
    (state) => {
        renderer.setGradientOpacity(state);
        scheduleSummaries();
    }
);
gradOpEnabled.addEventListener('change', () => syncCardSwitch('gradient', gradOpEnabled.checked, 'grad-op'));

/** Turning a header switch on shows the card's options and opens it; turning it off folds the card. */
function syncCardSwitch(card: string, on: boolean, prefix: string): void {
    byId(`${prefix}-fields`).hidden = !on;
    byId(`${prefix}-off`).hidden = on;
    leftPanel.setOpen(card, on);
}


// Color Legend Logic
const showLegendCheckbox = document.getElementById('show-legend') as HTMLInputElement;
showLegendCheckbox.onchange = () => scalarBar.setVisible(showLegendCheckbox.checked);


// Orientation Cube Logic (the camera buttons stay when the cube is hidden)
const showOrientationCheckbox = document.getElementById('show-orientation') as HTMLInputElement;
const orientationSnapEl = document.getElementById('orientation-snap')!;
showOrientationCheckbox.onchange = () => renderer.setOrientationCubeVisible(showOrientationCheckbox.checked);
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
const clipHandlesCheckbox = document.getElementById('clip-handles') as HTMLInputElement;
const clipFlipCheckbox = document.getElementById('clip-flip') as HTMLInputElement;
const clipSnapX = document.getElementById('clip-snap-x') as HTMLButtonElement;
const clipSnapY = document.getElementById('clip-snap-y') as HTMLButtonElement;
const clipSnapZ = document.getElementById('clip-snap-z') as HTMLButtonElement;
const clipResetButton = document.getElementById('clip-reset') as HTMLButtonElement;

clipHandlesCheckbox.onchange = () => renderer.setClipPlaneHandlesVisible(clipHandlesCheckbox.checked);
clipFlipCheckbox.onchange = () => renderer.setClipPlaneFlipped(clipFlipCheckbox.checked);
clipSnapX.onclick = () => renderer.snapClipPlane('X');
clipSnapY.onclick = () => renderer.snapClipPlane('Y');
clipSnapZ.onclick = () => renderer.snapClipPlane('Z');
clipResetButton.onclick = () => {
    clipFlipCheckbox.checked = false;
    renderer.resetClipPlane();
};
renderer.onClipChange(() => scheduleSummaries());


// Crosshair Navigation Logic
const showCrosshairsCheckbox = document.getElementById('show-crosshairs') as HTMLInputElement;
const crosshairs3dShown = () =>
    showCrosshairsCheckbox.checked && stageLayout.getLayout() === 'quad' && renderer.getStudy() !== undefined;
const crosshair3d = createCrosshair3d({
    viewport: renderer.getRulerViewport(),
    project: (world) => renderer.projectToLocal(world),
    getPoint: () => (crosshairs3dShown() ? mpr.getSlicePoint() : null),
    pick: (x, y) => (crosshairs3dShown() ? renderer.pickShownAtClient(x, y) : null),
    onPick: (world) => {
        mpr.goTo(world);
        hoverProbe.update(renderer.getStudy(), world, '3d');
    },
});
mpr.onSlicePointChange(() => crosshair3d.update());
showCrosshairsCheckbox.onchange = () => {
    mpr.setCrosshairsEnabled(showCrosshairsCheckbox.checked);
    crosshair3d.update();
};
mpr.setCrosshairsEnabled(showCrosshairsCheckbox.checked);
mpr.onNavigate((world) => hoverProbe.update(renderer.getStudy(), world, '2d'));


// 3D Cropping Box Logic
const cropHandlesCheckbox = document.getElementById('crop-handles') as HTMLInputElement;
const cropResetButton = document.getElementById('crop-reset') as HTMLButtonElement;

cropHandlesCheckbox.onchange = () => renderer.setCropHandlesVisible(cropHandlesCheckbox.checked);
cropResetButton.onclick = () => renderer.resetCrop();


// Measure tools: Distance, Angle, VOI and Profile share the left button, one card and one list
const measureCard = createMeasureCard(
    {
        toolbar: new Choice<ActiveTool>(byId('measure-tool'), undefined, 'navigate'),
        hint: byId('measure-hint'),
        list: byId('measure-list'),
        clearButton: byId('measure-clear'),
        voiFields: byId('voi-fields'),
        profileFields: byId('profile-fields'),
    },
    toolPane
);
const measureViewports = [renderer.getRulerViewport(), ...mpr.getRulerViewports()];
const distanceRuler = createDistanceRulerTool(measureViewports, measureCard.events('distance'));
const angleTool = createAngleTool(measureViewports, measureCard.events('angle'));
const voiTool = createVoiTool(
    measureViewports,
    new Choice<VoiShape>(byId('voi-shape'), [{ value: 'sphere', label: 'Sphere' }, { value: 'box', label: 'Box' }], 'sphere'),
    sliderField('voi-radius'),
    byId('voi-stats'),
    measureCard.events('voi')
);
// Profile: PET / CT values along a drawn line
const plotOverLine = createPlotOverLineTool(
    measureViewports,
    {
        chartEl: byId('profile-chart'),
        readoutEl: byId('profile-readout'),
        summaryEl: byId('profile-summary'),
    },
    measureCard.events('profile')
);
measureCard.setTools({ distance: distanceRuler, angle: angleTool, voi: voiTool, profile: plotOverLine });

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

// Tool pane: each toolbar button turns its tool on and shows its card; the card's × turns it off
const paneTools: Record<string, { button: HTMLButtonElement; setOn: (on: boolean) => void }> = {
    clip: { button: byId('tool-clip'), setOn: (on) => renderer.setClipPlaneEnabled(on) },
    crop: { button: byId('tool-crop'), setOn: (on) => renderer.setCropEnabled(on) },
    // Closing the card keeps the surfaces; Clear all removes them.
    isosurface: { button: byId('tool-isosurface'), setOn: () => {} },
    copilot: { button: byId('tool-copilot'), setOn: () => {} },
};
function setPaneTool(id: string, on: boolean): void {
    const { button, setOn } = paneTools[id];
    button.setAttribute('aria-pressed', String(on));
    setOn(on);
    if (on) toolPane.reveal(id);
    else toolPane.setVisible(id, false);
}
for (const [id, { button }] of Object.entries(paneTools)) {
    button.onclick = () => setPaneTool(id, button.getAttribute('aria-pressed') !== 'true');
}

const measureChoice = byId('measure-tool');
const focusActiveMeasureButton = () =>
    measureChoice.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
measureChoice.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-value]');
    if (btn) measureCard.activate(btn.dataset.value as ActiveTool);
});
// The card is about to disappear, so hand its focus to the toolbar.
toolPane.onClose((id) => {
    if (id === 'measure') {
        measureCard.activate('navigate');
        focusActiveMeasureButton();
    } else {
        setPaneTool(id, false);
        paneTools[id].button.focus();
    }
});


// Popovers and keyboard
attachPopover(byId<HTMLButtonElement>('overlays-btn'), byId('overlays-menu'), 'left');
attachPopover(byId<HTMLButtonElement>('shortcuts-btn'), byId('shortcuts'));

document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || isPopoverOpen()) return;
    const typing = (e.target as HTMLElement).matches?.('input:not([type="range"], [type="checkbox"]), select, textarea');
    if (typing) return;
    if (e.key === 'Escape') {
        if (measureCard.cancelDraft()) return;
        if (measureCard.getActive() !== 'navigate') {
            const inPane = toolPaneEl.contains(document.activeElement);
            measureCard.activate('navigate');
            if (inPane) focusActiveMeasureButton();
        } else {
            stageLayout.collapse();
        }
    } else if (e.key === 'f' || e.key === 'F') {
        renderer.resetCamera();
        renderer.render();
        mpr.resetCameras();
    }
});


// SUV Thresholding / Hotspot Isolation Logic
const thresholdEnabledCheckbox = document.getElementById('threshold-enabled') as HTMLInputElement;
const thresholdModeChoice = new Choice<ThresholdMode>(
    byId('threshold-mode'),
    [{ value: 'absolute', label: 'SUV' }, { value: 'relative', label: '% of max' }],
    'absolute'
);
const suvThreshold = createSuvThresholdControl(
    thresholdEnabledCheckbox,
    thresholdModeChoice,
    sliderField('threshold-value'),
    byId('threshold-readout'),
    byId('threshold-stats'),
    (cutoff) => {
        mpr.setPetThreshold(cutoff);
        renderer.setPetThreshold(cutoff, false);
        syncOpacityLock();
        scheduleSummaries();
        renderer.render();
    }
);
thresholdEnabledCheckbox.addEventListener('change', () => syncCardSwitch('threshold', thresholdEnabledCheckbox.checked, 'threshold'));

/** The threshold replaces the PET opacity curve, so lock the curve meanwhile; it comes back as it was. */
function syncOpacityLock(): void {
    const locked = suvThreshold.getCutoff() !== null;
    opacityEditor?.setLocked(locked);
    opacityEditorEl.inert = locked;
    opacityEditorEl.classList.toggle('tf--locked', locked);
    opacityLockNoteEl.hidden = !locked;
}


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
const seriesFieldsEl = document.getElementById('series-fields')!;
const petSeriesSelect = document.getElementById('pet-series') as HTMLSelectElement;
const ctSeriesSelect = document.getElementById('ct-series') as HTMLSelectElement;
const seriesStatusEl = document.getElementById('series-status') as HTMLParagraphElement;
const seriesPicker = createSeriesPickerControl(
    seriesFieldsEl,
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
        `${lo.toFixed(2)} to ${hi.toFixed(2)} ${pet.units}`,
    ];
    if (study.ct) lines.push(`CT ${study.ct.geometry.dimensions.join(' × ')} (${study.ct.units})`);
    if (study.source.format === 'dicom') lines.push(`${study.source.files.length} files`);
    else lines.push(`Source: ${study.source.format}`);
    return lines.join('\n');
}

/** The one-line state shown on each folded card, and the 3D view's corner label. */
function updateSummaries(): void {
    const study = renderer.getStudy();
    if (!study) return;
    const ct = hasCT(study);
    const showPet = showPetCheckbox.checked;
    const showCt = ct && showCtCheckbox.checked;
    const mode = renderer.getRenderMode();
    const [lo, hi] = renderer.getPetDisplayRange();
    const petRange = `${trimNumber(lo, 1)}–${trimNumber(hi, 1)} ${study.pet.units}`;
    const ctWindow = `W ${trimNumber(ctWindowLevel.getWindow())} / L ${trimNumber(ctWindowLevel.getLevel())} HU`;

    const source = ct ? 'CT loaded' : study.source.format === 'test' ? 'test' : 'no CT';
    leftPanel.setValue('study', `PET ${study.pet.geometry.dimensions.join('×')} · ${source}`);

    const view = [mode as string];
    if (RENDER_MODES[mode].shaded) view.push(shadingCheckbox.checked ? 'shaded' : 'unshaded');
    if (orthoCheckbox.checked) view.push('orthographic');
    leftPanel.setValue('view', view.join(' · '));
    leftPanel.setValue('lighting', lightingQuality.describe());

    const channels = showPet && showCt ? formatFusionLabel(fusionBlend.getAlpha()) : showPet ? 'PET only' : showCt ? 'CT only' : 'Hidden';
    leftPanel.setValue('channels', channels);
    leftPanel.setValue('pet-tf', `${colorMapSelect.value} · ${trimNumber(lo, 1)}–${trimNumber(hi, 1)}`);
    leftPanel.setValue('ct-tf', ct ? `${ctColorMapSelect.value} · ${ctWindow}` : 'No CT loaded');
    leftPanel.setValue('threshold', suvThreshold.describe());
    leftPanel.setValue('gradient', gradientOpacity.describe());
    leftPanel.setValue('slab', slabLabel(slabSettings) || 'Off');

    toolPane.setValue('clip', `${renderer.getClipAxis() ?? 'Tilted'} · ${clipFlipCheckbox.checked ? 'flipped' : 'not flipped'}`);
    toolPane.setValue('crop', cropHandlesCheckbox.checked ? 'Handles shown' : 'Handles hidden');
    const surfaces = renderer.getIsosurfaces().list().length;
    toolPane.setValue('isosurface', surfaces === 1 ? '1 surface' : `${surfaces || 'No'} surfaces`);

    syncScenePipeline(study);
    leftPanel.setValue('pipeline', sceneStore.describe());
    filterBanner.update(getCurrentActiveFilters());
    copilotChat.refreshContextPreview();

    const shown = [showPet && 'PET', showCt && 'CT'].filter(Boolean).join('/') || 'hidden';
    byId('label-3d').textContent = ['3D', shown, mode, showPet ? petRange : showCt ? ctWindow : ''].filter(Boolean).join(' · ');
}

// Build the hierarchical scene tree for Tool 27 (Pipeline / Layer Inspector)
function syncScenePipeline(study: VolumeStudy): void {
    const ct = hasCT(study);
    const isosurfaces = renderer.getIsosurfaces();
    const allSurfaces = isosurfaces.list();

    const makeIsoNode = (s: (typeof allSurfaces)[number]): PipelineNode => ({
        id: `iso-${s.id}`,
        kind: 'isosurface',
        label: `Iso ${trimNumber(s.value, s.channel === 'CT' ? 0 : 2)} ${s.units}`,
        detail: s.representation === 'wireframe' ? 'wireframe' : `${Math.round(s.opacity * 100)}%`,
        color: s.color,
        visible: s.visible,
        removable: true,
        children: [],
        onToggleVisible: () => {
            isosurfaces.update(s.id, { visible: !s.visible });
            isosurfacePanel.refresh();
            scheduleSummaries();
        },
        onRemove: () => {
            isosurfaces.remove(s.id);
            isosurfacePanel.refresh();
            scheduleSummaries();
        },
        onFocus: () => setPaneTool('isosurface', true),
    });

    const petChildren: PipelineNode[] = [];
    if (thresholdEnabledCheckbox.checked || suvThreshold.isEnabled()) {
        petChildren.push({
            id: 'filter-threshold',
            kind: 'threshold',
            label: 'SUV Threshold',
            detail: suvThreshold.describe(),
            visible: true,
            removable: true,
            children: [],
            onToggleVisible: () => setAndNotify(thresholdEnabledCheckbox, false),
            onRemove: () => setAndNotify(thresholdEnabledCheckbox, false),
            onFocus: () => leftPanel.reveal('threshold'),
        });
    }
    for (const s of allSurfaces) {
        if (s.channel === 'PET') petChildren.push(makeIsoNode(s));
    }

    const ctChildren: PipelineNode[] = [];
    for (const s of allSurfaces) {
        if (s.channel === 'CT') ctChildren.push(makeIsoNode(s));
    }

    const gradState = gradientOpacity.getState();
    const gradNode: PipelineNode | null = gradState.enabled
        ? {
            id: 'filter-gradient',
            kind: 'gradient',
            label: 'Gradient Opacity',
            detail: gradientOpacity.describe(),
            visible: true,
            removable: true,
            children: [],
            onToggleVisible: () => setAndNotify(gradOpEnabled, false),
            onRemove: () => setAndNotify(gradOpEnabled, false),
            onFocus: () => leftPanel.reveal('gradient'),
        }
        : null;

    if (gradNode && gradState.target === 'pet') petChildren.push(gradNode);
    else if (gradNode && gradState.target === 'ct' && ct) ctChildren.push(gradNode);

    const studyChildren: PipelineNode[] = [
        {
            id: 'channel-pet',
            kind: 'pet',
            label: 'PET Volume',
            detail: `${study.pet.geometry.dimensions.join('×')} · ${study.pet.units}`,
            color: '#f28c28',
            visible: showPetCheckbox.checked,
            children: petChildren,
            onToggleVisible: () => setAndNotify(showPetCheckbox, !showPetCheckbox.checked),
            onFocus: () => leftPanel.reveal('pet-tf'),
        },
    ];

    if (ct && study.ct) {
        studyChildren.push({
            id: 'channel-ct',
            kind: 'ct',
            label: 'CT Volume',
            detail: `${study.ct.geometry.dimensions.join('×')} · ${study.ct.units}`,
            color: '#8a8f98',
            visible: showCtCheckbox.checked,
            children: ctChildren,
            onToggleVisible: () => setAndNotify(showCtCheckbox, !showCtCheckbox.checked),
            onFocus: () => leftPanel.reveal('ct-tf'),
        });
    }

    if (gradNode && (gradState.target === 'both' || (gradState.target === 'ct' && !ct))) {
        studyChildren.push(gradNode);
    }

    if (byId('tool-clip').getAttribute('aria-pressed') === 'true') {
        studyChildren.push({
            id: 'tool-node-clip',
            kind: 'clip',
            label: 'Clip Plane',
            detail: `${renderer.getClipAxis() ?? 'Tilted'}${clipFlipCheckbox.checked ? ' · flipped' : ''}`,
            visible: clipHandlesCheckbox.checked,
            removable: true,
            children: [],
            onToggleVisible: () => setAndNotify(clipHandlesCheckbox, !clipHandlesCheckbox.checked),
            onRemove: () => {
                setPaneTool('clip', false);
                scheduleSummaries();
            },
            onFocus: () => toolPane.reveal('clip'),
        });
    }

    if (byId('tool-crop').getAttribute('aria-pressed') === 'true') {
        studyChildren.push({
            id: 'tool-node-crop',
            kind: 'crop',
            label: 'Cropping Box',
            detail: cropHandlesCheckbox.checked ? 'handles on' : 'handles off',
            visible: cropHandlesCheckbox.checked,
            removable: true,
            children: [],
            onToggleVisible: () => setAndNotify(cropHandlesCheckbox, !cropHandlesCheckbox.checked),
            onRemove: () => {
                setPaneTool('crop', false);
                scheduleSummaries();
            },
            onFocus: () => toolPane.reveal('crop'),
        });
    }

    const measureEntries: Array<{ kind: MeasureKind; tool: MeasureTool }> = [
        { kind: 'distance', tool: distanceRuler },
        { kind: 'angle', tool: angleTool },
        { kind: 'voi', tool: voiTool },
        { kind: 'profile', tool: plotOverLine },
    ];
    for (const { kind, tool } of measureEntries) {
        for (const item of tool.getItems()) {
            studyChildren.push({
                id: `measure-${kind}-${item.id}`,
                kind,
                label: item.name,
                detail: item.value,
                visible: item.visible,
                removable: true,
                children: [],
                onToggleVisible: () => {
                    tool.setVisible(item.id, !item.visible);
                    scheduleSummaries();
                },
                onRemove: () => {
                    tool.remove(item.id);
                    scheduleSummaries();
                },
                onFocus: () => measureCard.selectItem(kind, item.id),
            });
        }
    }

    const studyLabel = study.source.format === 'dicom' ? 'DICOM Study' : 'Test PET Study';
    const studyDetail = study.source.format === 'dicom' ? `${study.source.files.length} files` : 'synthetic';
    sceneStore.setRoot({
        id: 'study-root',
        kind: 'study',
        label: studyLabel,
        detail: studyDetail,
        children: studyChildren,
        onFocus: () => leftPanel.reveal('study'),
    });
}

let summariesQueued = false;
function scheduleSummaries(): void {
    if (summariesQueued) return;
    summariesQueued = true;
    requestAnimationFrame(() => {
        summariesQueued = false;
        updateSummaries();
    });
}
// Every control lives in one of the two panels, so any use of one refreshes the headers.
for (const panel of [leftPanelEl, toolPaneEl]) {
    for (const type of ['input', 'change', 'click']) panel.addEventListener(type, scheduleSummaries);
}
// Toolbar buttons (Clip, Crop, Isosurface) also change the active scene objects.
document.querySelector('.toolbar')?.addEventListener('click', scheduleSummaries);
// Surfaces and measurements update asynchronously / from viewport clicks.
new MutationObserver(scheduleSummaries).observe(byId('iso-list'), { childList: true });
new MutationObserver(scheduleSummaries).observe(byId('measure-list'), { childList: true, subtree: true, characterData: true });

function showStudy(study: VolumeStudy): void {
    exitPetMipCine();
    renderer.setStudy(study);
    lightingQuality.refresh();
    syncAirThresholdInput();
    isosurfacePanel.refresh();

    // setStudy resets to the default colour map; keep the user's editor stops/invert/log.
    renderer.setPetColorPoints(colorMapEditor.buildPoints(renderer.getPetDisplayRange()), false);

    const ctAvailable = hasCT(study);
    byId('ct-tf-fields').hidden = !ctAvailable;
    byId('ct-tf-empty').hidden = ctAvailable;
    byId('channels-note').hidden = ctAvailable;
    document.querySelectorAll('[data-pet-unit]').forEach((el) => { el.textContent = study.pet.units; });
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
    syncBlendEnabled();
    renderer.setPetVisible(true, false);
    renderer.setCtVisible(ctAvailable, false);
    renderer.setFusionAlpha(fusionBlend.getAlpha(), false);

    suvRange.setVolumeBounds(study.pet.range);
    colorMapEditor.setRange(renderer.getPetDisplayRange(), study.pet.units);
    rebuildOpacityEditor();

    ctOpacityEditor?.dispose();
    ctOpacityEditor = undefined;
    if (hasCT(study)) {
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
        // Keep a window/level the user picked before, together with the opacity that goes with it.
        const [w, l] = [ctWindowLevel.getWindow(), ctWindowLevel.getLevel()];
        if (w !== CT_WL_PRESETS[0].window || l !== CT_WL_PRESETS[0].level) {
            renderer.setCtWindowLevel(w, l, false);
            ctOpacityEditor.showCurve(buildCtWindowOpacity(w, l));
            // setCtWindowLevel also puts back the preset's own colours.
            applyCtColorMap(false);
        }
    }

    mpr.setStudy(study);
    mpr.setFusion({ alpha: fusionBlend.getAlpha(), petVisible: true, ctVisible: ctAvailable });

    suvThreshold.setChannel(study.pet);
    const activeCutoff = suvThreshold.getCutoff();
    mpr.setPetThreshold(activeCutoff);
    renderer.setPetThreshold(activeCutoff, false);
    syncOpacityLock();

    infoEl.textContent = describeStudy(study);
    metadataInspector.setStudy(study);
    hoverProbe.clear();
    distanceRuler.clear();
    angleTool.clear();
    plotOverLine.setStudy(study);
    voiTool.setStudy(study);
    updateScalarBar();
    updateSummaries();
    commandApi?.clearHistory();
    // The alignment warning must be seen.
    if (seriesPicker.hasFrameMismatch()) leftPanel.setOpen('study', true);
    renderer.render();
}


// Scene state: everything about how the study is shown, saved to and restored from a .json file.
// (File format and validation: state/serialization.ts.)
function captureSceneState(study: VolumeStudy): SceneState {
    const turntable = renderer.getTurntable();
    const quality = renderer.getQuality();
    const ct = hasCT(study);
    return {
        study: studyFingerprint(study),
        camera: renderer.getCameraState(),
        view: {
            renderMode: renderer.getRenderMode(),
            shading: shadingCheckbox.checked,
            airThreshold: renderer.getAirThreshold(),
            cineSpeed: turntable.speed,
            cineDirection: turntable.direction,
        },
        lighting: renderer.getLighting(),
        quality,
        layout: { layout: stageLayout.getLayout(), slicePoint: mpr.getSlicePoint() },
        slab: slabSettings,
        channels: {
            showPet: showPetCheckbox.checked,
            ...(ct && { showCt: showCtCheckbox.checked }),
            petBlend: fusionBlend.getAlpha(),
        },
        pet: {
            fullRange: suvPresetChips.value === SUV_RANGE_PRESETS[0].name,
            range: suvRange.getDisplayRange(),
            colorMap: colorMapEditor.getState(),
            opacity: opacityEditor?.getGaussians() ?? [],
            flatOpacity: opacityEditor?.isFlat() ?? false,
        },
        ...(ct && {
            ct: {
                colorMap: ctColorMapSelect.value,
                colorEditor: ctColorMapEditor.getState(),
                window: ctWindowLevel.getWindow(),
                level: ctWindowLevel.getLevel(),
                opacity: ctOpacityEditor?.getGaussians() ?? null,
                opacityRange: study.ct.range,
            },
        }),
        threshold: {
            enabled: suvThreshold.isEnabled(),
            mode: thresholdModeChoice.value ?? 'absolute',
            value: sliderFields.get('threshold-value')!.value,
        },
        gradientOpacity: gradientOpacity.getState(),
        clip: renderer.getClipState(),
        crop: renderer.getCropState(),
        overlays: {
            legend: showLegendCheckbox.checked,
            orientationCube: showOrientationCheckbox.checked,
            hoverProbe: showProbeCheckbox.checked,
            crosshairs: showCrosshairsCheckbox.checked,
        },
        measurements: {
            distances: distanceRuler.getMeasurements(),
            angles: angleTool.getMeasurements(),
            vois: voiTool.getMeasurements(),
            profile: plotOverLine.getLine(),
        },
        isosurfaces: renderer.getIsosurfaces().list().map(({ channel, value, color, opacity, representation, visible }) => ({
            channel, value, color, opacity, representation, visible,
        })),
    };
}

/**
 * Put a saved state onto the open study by driving the existing controls, so every panel stays in
 * sync. Anything the file leaves out stays as it is. Returns what could not be applied.
 */
function applySceneState(state: PartialSceneState, study: VolumeStudy): string[] {
    const warnings: string[] = [];
    const ct = hasCT(study);
    const check = (el: HTMLInputElement, on: boolean | undefined) => {
        if (on !== undefined) setAndNotify(el, on);
    };
    const slide = (id: string, value: number | undefined) => {
        if (value !== undefined) sliderFields.get(id)!.change(value);
    };
    const { camera, view, lighting, quality, layout, slab, channels, pet, threshold, gradientOpacity: gradient, clip, crop, overlays, measurements } = state;

    if (state.study && !sameGrid(state.study, studyFingerprint(study))) {
        warnings.push('This state was saved on a different scan, so the camera, slices, clip, crop and measurements may not line up.');
    }
    // SUV and Bq/ml numbers can't stand in for each other.
    const sameUnits = !state.study?.petUnits || state.study.petUnits === study.pet.units;
    if (!sameUnits) {
        warnings.push(`PET range, threshold and surfaces were skipped: they were saved in ${state.study!.petUnits}, but this scan is in ${study.pet.units}.`);
    }
    if (state.ct && !ct) warnings.push('CT settings were skipped: this study has no CT.');

    exitPetMipCine();
    renderer.setTurntable({ playing: false });

    // View
    if (view?.renderMode) setAndNotify(renderModeSelect, view.renderMode);
    check(shadingCheckbox, view?.shading);
    if (view?.airThreshold !== undefined && sameUnits) {
        renderer.setAirThreshold(view.airThreshold);
        syncAirThresholdInput();
    }
    slide('cine-speed', view?.cineSpeed);
    if (view?.cineDirection) setAndNotify(byId<HTMLSelectElement>('cine-direction'), String(view.cineDirection));

    slide('light-ambient', lighting?.ambient);
    slide('light-diffuse', lighting?.diffuse);
    slide('light-specular', lighting?.specular);
    slide('light-specular-power', lighting?.specularPower);
    slide('sample-distance', quality?.sampleDistanceFactor);
    check(byId('ray-jitter'), quality?.jittering);
    check(byId('auto-adjust'), quality?.autoAdjust);

    // Channels and transfer functions
    check(showPetCheckbox, channels?.showPet);
    if (ct) check(showCtCheckbox, channels?.showCt);
    if (channels?.petBlend !== undefined) fusionBlend.setAlpha(channels.petBlend);

    if (sameUnits && pet?.fullRange) {
        suvPresetChips.choose(SUV_RANGE_PRESETS[0].name);
    } else if (sameUnits && pet?.range) {
        [suvMinInput.value, suvMaxInput.value] = pet.range.map(String);
        suvMaxInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (pet?.colorMap) {
        const known = COLOR_MAPS.some((c) => c.name === pet.colorMap!.presetName);
        const presetName = known ? pet.colorMap.presetName : colorMapSelect.value;
        colorMapSelect.value = presetName;
        colorMapEditor.setState({ ...pet.colorMap, presetName });
    }
    if (pet?.opacity) opacityEditor?.setGaussians(pet.opacity);
    if (pet?.flatOpacity !== undefined) opacityEditor?.setFlat(pet.flatOpacity);

    if (ct && state.ct) {
        const saved = state.ct;
        if (saved.colorMap !== undefined) {
            const preset = CT_COLOR_MAPS.find((c) => c.name === saved.colorMap);
            if (preset) {
                ctColorMapSelect.value = preset.name;
                // Files from before the CT colour editor only name the map.
                ctColorMapEditor.setState({ presetName: preset.name, stops: preset.stops, invert: false, logScale: false });
            } else warnings.push(`CT colour map "${saved.colorMap}" doesn't exist in this version.`);
        }
        if (saved.colorEditor) ctColorMapEditor.setState({ ...saved.colorEditor, presetName: ctColorMapSelect.value });
        // Setting window/level also brings its own opacity curve; an edited curve then goes on top.
        ctWindowLevel.setWindowLevel(saved.window ?? ctWindowLevel.getWindow(), saved.level ?? ctWindowLevel.getLevel());
        if (saved.opacity) {
            ctOpacityEditor?.setGaussians(remapGaussians(saved.opacity, saved.opacityRange ?? study.ct.range, study.ct.range));
        }
    }

    if (sameUnits || threshold?.mode === 'relative') {
        if (threshold?.mode) thresholdModeChoice.choose(threshold.mode);
        slide('threshold-value', threshold?.value);
        check(thresholdEnabledCheckbox, threshold?.enabled);
    }

    // Max first: each slider pushes the other one along when they would cross.
    slide('grad-op-max', gradient?.maxGradPct);
    slide('grad-op-min', gradient?.minGradPct);
    if (gradient?.minOpacity !== undefined) slide('grad-op-min-alpha', gradient.minOpacity * 100);
    if (gradient?.target) setAndNotify(gradOpTarget, gradient.target);
    check(gradOpEnabled, gradient?.enabled);

    // Slices
    if (layout?.layout) stageLayout.setLayout(layout.layout);
    if (layout?.slicePoint) mpr.goTo(layout.slicePoint);
    slide('slab-thickness', slab?.thickness);
    if (slab?.mode) slabModeChoice.choose(slab.mode);

    // Tools
    if (clip) {
        renderer.setClipPlane(clip);
        check(clipFlipCheckbox, clip.flipped);
        check(clipHandlesCheckbox, clip.showHandle);
        if (clip.enabled !== undefined) setPaneTool('clip', clip.enabled);
    }
    if (crop) {
        const fits = !crop.corners || renderer.setCropCorners(crop.corners);
        if (!fits && crop.enabled) warnings.push('The crop box was skipped: it lies outside this scan.');
        check(cropHandlesCheckbox, crop.showHandles);
        if (crop.enabled !== undefined) setPaneTool('crop', crop.enabled && fits);
    }
    if (measurements?.distances) distanceRuler.setMeasurements(measurements.distances);
    if (measurements?.angles) angleTool.setMeasurements(measurements.angles);
    if (measurements?.vois) voiTool.setMeasurements(measurements.vois);
    if (measurements?.profile !== undefined) plotOverLine.setLine(measurements.profile);

    check(showLegendCheckbox, overlays?.legend);
    check(showOrientationCheckbox, overlays?.orientationCube);
    check(showProbeCheckbox, overlays?.hoverProbe);
    check(showCrosshairsCheckbox, overlays?.crosshairs);

    // Last: the projection modes above switch orthographic on by themselves.
    if (camera && !renderer.setCameraState(camera)) warnings.push('The camera was skipped: its position is not usable.');
    orthoCheckbox.checked = renderer.getParallelProjection();
    return warnings;
}

/** Rebuild the saved surfaces one by one; resolves to what could not be built. */
async function applyIsosurfaces(surfaces: SavedIsosurface[], study: VolumeStudy, sameUnits: boolean): Promise<string[]> {
    const tool = renderer.getIsosurfaces();
    const warnings: string[] = [];
    tool.clear();
    for (const { channel, value, ...style } of surfaces) {
        if (channel === 'PET' && !sameUnits) continue; // already reported
        const data = tool.getChannel(channel);
        const inRange = data && value > data.range[0] && value < data.range[1];
        const surface = inRange ? await tool.add(channel, value) : null;
        if (renderer.getStudy() !== study) return warnings; // another study was opened meanwhile
        if (surface) tool.update(surface.id, style);
        else warnings.push(`No ${channel} surface at ${trimNumber(value)}: ${data ? 'the value is outside this scan' : 'this study has no CT'}.`);
    }
    isosurfacePanel.refresh();
    setPaneTool('isosurface', tool.list().length > 0);
    return warnings;
}

const importStateButton = byId<HTMLButtonElement>('import-state');
const exportStateButton = byId<HTMLButtonElement>('export-state');
const stateInput = byId<HTMLInputElement>('state-input');
const noticeEl = byId('state-notice');
let noticeTimer = 0;

/** A small message in the corner. It goes away by itself unless there is something to read. */
function showNotice(message: string, details: string[] = []): void {
    clearTimeout(noticeTimer);
    const text = byId('state-notice-text');
    text.textContent = message;
    if (details.length > 0) {
        const list = document.createElement('ul');
        for (const detail of details) {
            const item = document.createElement('li');
            item.textContent = detail;
            list.append(item);
        }
        text.append(list);
    }
    noticeEl.hidden = false;
    if (details.length === 0) noticeTimer = window.setTimeout(() => (noticeEl.hidden = true), 5000);
}
byId('state-notice-close').onclick = () => (noticeEl.hidden = true);

function downloadBlob(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showNotice(`Saved as ${name}`);
}

exportStateButton.onclick = () => {
    const study = renderer.getStudy();
    if (!study) return;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const json = serializeSceneState(captureSceneState(study), now);
    downloadBlob(new Blob([json], { type: 'application/json' }), `volrad-state-${stamp}.json`);
};

importStateButton.onclick = () => stateInput.click();

stateInput.onchange = async () => {
    const file = stateInput.files?.[0];
    stateInput.value = ''; // allow re-selecting the same file
    if (!file) return;
    importStateButton.disabled = true;
    try {
        const { state, warnings } = parseSceneState(await file.text());
        const study = renderer.getStudy();
        if (!study) throw new Error('Open a study first.');
        renderer.batch(() => warnings.push(...applySceneState(state, study)));
        updateSummaries();
        if (state.isosurfaces) {
            const sameUnits = !state.study?.petUnits || state.study.petUnits === study.pet.units;
            warnings.push(...(await applyIsosurfaces(state.isosurfaces, study, sameUnits)));
            updateSummaries();
        }
        showNotice(warnings.length > 0 ? `Restored ${file.name}, except:` : `Restored ${file.name}`, warnings);
    } catch (err) {
        console.error('State import failed:', err);
        showNotice(`Could not import ${file.name}`, [err instanceof Error ? err.message : String(err)]);
    } finally {
        importStateButton.disabled = false;
    }
};


// Screenshot: the views on screen, or the 3D view alone, as a PNG
const screenshotMenu = byId('screenshot-menu');
const screenshotViews = new Choice<'all' | '3d'>(
    byId('screenshot-views'),
    [{ value: 'all', label: 'All views' }, { value: '3d', label: '3D only' }],
    'all'
);
const screenshotLegend = byId<HTMLInputElement>('screenshot-legend');
const screenshotLabels = byId<HTMLInputElement>('screenshot-labels');
const screenshotMeasurements = byId<HTMLInputElement>('screenshot-measurements');
const screenshot2x = byId<HTMLInputElement>('screenshot-2x');
const view3d: SnapshotView = {
    pane: document.querySelector<HTMLElement>('[data-pane="3d"]')!,
    capture: (scale) => renderer.capture(scale),
    drawCrosshairs: (ctx) => crosshair3d.paint(ctx),
};
const snapshotViews = [...mpr.getSnapshotViews(), view3d];

function viewsToCapture(): SnapshotView[] {
    const shown = shownViews(snapshotViews);
    return shown.length > 1 && screenshotViews.value === '3d' ? [view3d] : shown;
}

/** Offer only what is on screen to capture. */
function syncScreenshotMenu(): void {
    const views = viewsToCapture();
    byId('screenshot-views').hidden = shownViews(snapshotViews).length < 2;
    screenshotLegend.disabled = scalarBarEl.hidden || !views.includes(view3d);
    screenshotMeasurements.disabled = !hasMeasurements(views);
    byId('screenshot-size').textContent = `${snapshotSize(views, screenshot2x.checked ? 2 : 1).join(' × ')} px`;
}
attachPopover(byId<HTMLButtonElement>('screenshot-btn'), screenshotMenu);
screenshotMenu.addEventListener('beforetoggle', syncScreenshotMenu);
screenshotViews.onChange(syncScreenshotMenu);
screenshot2x.onchange = syncScreenshotMenu;

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const screenshotSave = byId<HTMLButtonElement>('screenshot-save');
screenshotSave.onclick = async () => {
    screenshotMenu.hidePopover();
    screenshotSave.disabled = true;
    const { playing } = renderer.getTurntable();
    try {
        // After a layout or camera change the views resize first and the measurements are redrawn a
        // frame later, so hold still until both have caught up.
        if (playing) renderer.setTurntable({ playing: false });
        for (let i = 0; i < 3; i++) await nextFrame();
        const png = await takeSnapshot(viewsToCapture(), {
            scale: screenshot2x.checked ? 2 : 1,
            legend: screenshotLegend.checked,
            labels: screenshotLabels.checked,
            measurements: screenshotMeasurements.checked,
        });
        downloadBlob(png, snapshotName(hasCT(renderer.getStudy()!)));
    } catch (err) {
        console.error('Screenshot failed:', err);
        showNotice('Could not save the screenshot', [err instanceof Error ? err.message : String(err)]);
    } finally {
        if (playing) renderer.setTurntable({ playing: true });
        screenshotSave.disabled = false;
    }
};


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

loadDicomButton.onclick = () => dicomInput.click();

dicomInput.onchange = async () => {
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
    leftPanel.setValue('study', infoEl.textContent);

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
        updateSummaries();
        alert(`Could not load DICOM folder:\n${msg}`);
    } finally {
        loadDicomButton.disabled = false;
        loadTestButton.disabled = false;
    }
};


// Phase 2 · M1: Validated Clinical Command API & dev console harness (window.volrad)
const commandHost: CommandHost = {
    getStudy: () => renderer.getStudy(),
    captureSceneState,
    applySceneState,
    applyIsosurfaces,
    isTurntablePlaying: () => renderer.getTurntable().playing,
    setTurntable(state) {
        if (state.speed !== undefined) sliderFields.get('cine-speed')!.change(state.speed);
        if (state.direction !== undefined) setAndNotify(byId<HTMLSelectElement>('cine-direction'), String(state.direction));
        if (state.playing !== undefined) renderer.setTurntable({ playing: state.playing });
    },
    getPetMipCineState(): PetMipCineSavedState | null {
        if (!beforeCine) return null;
        return {
            ...beforeCine,
            colorEditor: {
                ...beforeCine.colorEditor,
                stops: beforeCine.colorEditor.stops.map((s) => ({ ...s })),
            },
        };
    },
    setPetMipCine(active) {
        if (active && !beforeCine) enterPetMipCine();
        else if (!active && beforeCine) exitPetMipCine();
    },
    restorePetMipCineState(saved) {
        beforeCine = saved
            ? {
                  ...saved,
                  colorEditor: {
                      ...saved.colorEditor,
                      stops: saved.colorEditor.stops.map((s) => ({ ...s })),
                  },
              }
            : undefined;
        syncCinePresetButton();
    },
    setRenderMode(mode, opts) {
        setAndNotify(renderModeSelect, mode);
        if (opts?.shading !== undefined) setAndNotify(shadingCheckbox, opts.shading);
        if (opts?.airThreshold !== undefined) {
            renderer.setAirThreshold(opts.airThreshold);
            syncAirThresholdInput();
        }
    },
    setSuvWindow(opts) {
        if (opts.fullRange) {
            suvPresetChips.choose(SUV_RANGE_PRESETS[0].name);
        } else if (opts.range) {
            [suvMinInput.value, suvMaxInput.value] = opts.range.map(String);
            suvMaxInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
    },
    setSuvThreshold(opts) {
        if (opts.mode) thresholdModeChoice.choose(opts.mode);
        if (opts.value !== undefined) sliderFields.get('threshold-value')!.change(opts.value);
        setAndNotify(thresholdEnabledCheckbox, opts.enabled);
    },
    applyCtPreset(presetName) {
        ctWindowLevel.applyPreset(presetName);
    },
    setCtWindow(window, level) {
        ctWindowLevel.setWindowLevel(window, level);
    },
    setFusion(petBlend) {
        fusionBlend.setAlpha(petBlend);
    },
    showModality(opts) {
        if (opts.pet !== undefined) setAndNotify(showPetCheckbox, opts.pet);
        if (opts.ct !== undefined && !showCtCheckbox.disabled) setAndNotify(showCtCheckbox, opts.ct);
    },
    setPetColormap(name, opts) {
        const preset = COLOR_MAPS.find((c) => c.name === name);
        if (!preset) return;
        const prev = colorMapEditor.getState();
        colorMapSelect.value = name;
        colorMapEditor.setState({
            presetName: name,
            stops: preset.stops.map((s) => ({ ...s })),
            invert: opts?.invert ?? prev.invert,
            logScale: opts?.logScale ?? prev.logScale,
        });
    },
    setCameraView(opts) {
        if (opts.view === 'reset') {
            renderer.resetCamera();
            renderer.render();
        } else if (opts.view) {
            renderer.setCameraView(opts.view);
        }
        if (opts.rollDeg !== undefined) renderer.rollCamera(opts.rollDeg);
        if (opts.parallelProjection !== undefined) setAndNotify(orthoCheckbox, opts.parallelProjection);
    },
    setLayout(layout, crosshairs) {
        stageLayout.setLayout(layout);
        if (crosshairs !== undefined) setAndNotify(showCrosshairsCheckbox, crosshairs);
    },
    getSlicePoint: () => mpr.getSlicePoint(),
    goToSlicePoint(point) {
        mpr.goTo(point);
    },
    setQuality(opts) {
        if (opts.sampleDistanceFactor !== undefined) sliderFields.get('sample-distance')!.change(opts.sampleDistanceFactor);
        if (opts.jittering !== undefined) setAndNotify(byId<HTMLInputElement>('ray-jitter'), opts.jittering);
        if (opts.autoAdjust !== undefined) setAndNotify(byId<HTMLInputElement>('auto-adjust'), opts.autoAdjust);
        if (opts.shading !== undefined) setAndNotify(shadingCheckbox, opts.shading);
        if (opts.lighting) {
            if (opts.lighting.ambient !== undefined) sliderFields.get('light-ambient')!.change(opts.lighting.ambient);
            if (opts.lighting.diffuse !== undefined) sliderFields.get('light-diffuse')!.change(opts.lighting.diffuse);
            if (opts.lighting.specular !== undefined) sliderFields.get('light-specular')!.change(opts.lighting.specular);
            if (opts.lighting.specularPower !== undefined) sliderFields.get('light-specular-power')!.change(opts.lighting.specularPower);
        }
    },
    setCropBox(opts) {
        // A box that doesn't fit must leave everything as it was.
        if (opts.corners) {
            if (!renderer.setCropCorners(opts.corners)) return false;
        } else if (opts.reset) {
            renderer.resetCrop();
        }
        if (opts.showHandles !== undefined) setAndNotify(cropHandlesCheckbox, opts.showHandles);
        if (opts.enabled !== undefined) setPaneTool('crop', opts.enabled);
        return true;
    },
    setClipPlane(opts) {
        if (opts.reset) {
            clipFlipCheckbox.checked = false;
            renderer.resetClipPlane();
        }
        if (opts.origin || opts.normal) {
            renderer.setClipPlane({ origin: opts.origin, normal: opts.normal });
        }
        if (opts.flipped !== undefined) setAndNotify(clipFlipCheckbox, opts.flipped);
        if (opts.showHandle !== undefined) setAndNotify(clipHandlesCheckbox, opts.showHandle);
        if (opts.enabled !== undefined) setPaneTool('clip', opts.enabled);
    },
    listIsosurfaces: () => renderer.getIsosurfaces().list(),
    async addIsosurface(channel, value, style) {
        const tool = renderer.getIsosurfaces();
        const created = await tool.add(channel, value);
        if (created && style) tool.update(created.id, style);
        isosurfacePanel.refresh();
        if (tool.list().length > 0) setPaneTool('isosurface', true);
        return created ? tool.list().find((s) => s.id === created.id) ?? created : null;
    },
    removeIsosurface(id) {
        const tool = renderer.getIsosurfaces();
        tool.remove(id);
        isosurfacePanel.refresh();
        if (tool.list().length === 0) setPaneTool('isosurface', false);
    },
    clearIsosurfaces() {
        const tool = renderer.getIsosurfaces();
        tool.clear();
        isosurfacePanel.refresh();
        setPaneTool('isosurface', false);
    },
    setGradientOpacity(opts) {
        // Max first so min/max sliders don't push each other across bounds.
        if (opts.maxGradPct !== undefined) sliderFields.get('grad-op-max')!.change(opts.maxGradPct);
        if (opts.minGradPct !== undefined) sliderFields.get('grad-op-min')!.change(opts.minGradPct);
        if (opts.minOpacity !== undefined) sliderFields.get('grad-op-min-alpha')!.change(opts.minOpacity * 100);
        if (opts.target !== undefined) setAndNotify(gradOpTarget, opts.target);
        if (opts.enabled !== undefined) setAndNotify(gradOpEnabled, opts.enabled);
    },
    setThickSlab(opts) {
        sliderFields.get('slab-thickness')!.change(opts.thickness);
        if (opts.mode !== undefined) slabModeChoice.choose(opts.mode);
    },
    syncUI() {
        updateSummaries();
        updateScalarBar();
    },
    batchRender(fn) {
        renderer.batch(fn);
    },
};

const commandApi: CommandApi = createCommandApi(commandHost);

declare global {
    interface Window {
        volrad?: {
            run: (command: CommandName | 'startTurntable', args?: Record<string, unknown>) => ReturnType<CommandApi['execute']>;
            batch: (calls: CommandCall[], options?: BatchOptions) => ReturnType<CommandApi['executeBatch']>;
            undo: () => ReturnType<CommandApi['undo']>;
            describeStudy: () => ReturnType<CommandApi['describeStudy']>;
            describe: () => ReturnType<CommandApi['describeScene']>;
            presets: () => Array<{ id: string; name: string; description: string; requiresCt: boolean }>;
            history: () => ReturnType<CommandApi['getUndoStack']>;
            undoDepth: () => number;
            clearHistory: () => void;
            commands: CommandName[];
            schemas: typeof COMMAND_SCHEMAS;
        };
    }
}

window.volrad = {
    run: (command, args) => commandApi.execute(command, args),
    batch: (calls, options) => commandApi.executeBatch(calls, options),
    undo: () => commandApi.undo(),
    describeStudy: () => commandApi.describeStudy(),
    describe: () => commandApi.describeScene(),
    presets: () =>
        CLINICAL_PRESETS.map(({ id, name, description, requiresCt }) => ({
            id,
            name,
            description,
            requiresCt,
        })),
    history: () => commandApi.getUndoStack(),
    undoDepth: () => commandApi.getUndoDepth(),
    clearHistory: () => commandApi.clearHistory(),
    commands: COMMAND_SCHEMAS.map((s) => s.name),
    schemas: COMMAND_SCHEMAS,
};

// Phase 2 · M2: Persistent active-filter banner + Copilot chat panel (wired to real M1 commandApi)
const filterBanner = createFilterBanner(byId('filter-banner'));
function getCurrentActiveFilters(): string[] {
    const study = renderer.getStudy();
    if (!study) return [];
    return getActiveFilters({
        petUnits: study.pet.units,
        thresholdEnabled: thresholdEnabledCheckbox.checked || suvThreshold.isEnabled(),
        thresholdLabel: suvThreshold.describe(),
        cropEnabled: byId('tool-crop').getAttribute('aria-pressed') === 'true',
        clipEnabled: byId('tool-clip').getAttribute('aria-pressed') === 'true',
        clipAxis: renderer.getClipAxis() ?? 'Tilted',
        gradientEnabled: gradientOpacity.getState().enabled,
        gradientLabel: gradientOpacity.describe(),
        slabThicknessMm: slabSettings.thickness,
        slabMode: slabSettings.mode,
    });
}

// Swap createMockLlm() -> M3 GeminiClient when ready
const copilotChat = createCopilotChat(
    {
        providerBadge: byId('copilot-provider'),
        log: byId('copilot-log'),
        chips: byId('copilot-chips'),
        form: byId<HTMLFormElement>('copilot-form'),
        input: byId<HTMLInputElement>('copilot-input'),
        sendButton: byId<HTMLButtonElement>('copilot-send'),
        clearButton: byId<HTMLButtonElement>('copilot-clear'),
        contextDetails: byId<HTMLDetailsElement>('copilot-context-details'),
        contextPre: byId('copilot-context-pre'),
    },
    {
        getActiveFilters: getCurrentActiveFilters,
        getMeasurementSummary: () => ({
            distances: distanceRuler.getItems().length,
            angles: angleTool.getItems().length,
            vois: voiTool.getItems().map((v) => ({ name: v.name, summary: v.value })),
            hasProfile: plotOverLine.getItems().length > 0,
        }),
    },
    commandApi,
    createMockLlm(),
    () => scheduleSummaries()
);

// Start with the synthetic volume so the view isn't empty
showStudy(makeTestPET());
