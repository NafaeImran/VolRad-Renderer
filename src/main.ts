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
import type { CameraView } from './Tools/orientation_cube';
import { hasCT, type VolumeStudy } from './volume/VolumeStudy';
import { createCardPanel } from './ui/cardPanel';
import { Choice, SliderField, trimNumber } from './ui/controls';
import { createMeasureCard, type ActiveTool } from './ui/measureCard';
import { attachPopover, isPopoverOpen } from './ui/popover';


const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const sliderField = (id: string) => new SliderField(byId<HTMLInputElement>(id));

// Cards: how the data looks (left) and the tools in use (right of the views)
const leftPanelEl = byId('left-panel');
const toolPaneEl = byId('tool-pane');
const leftPanel = createCardPanel(leftPanelEl, { storageKey: 'volrad.layout.left', defaultOpen: false });
const toolPane = createCardPanel(toolPaneEl, { storageKey: 'volrad.layout.tools', defaultOpen: true, autoHide: true });

const renderer = new VolumeRenderer(document.getElementById('view')!);
const infoEl = document.getElementById('info') as HTMLParagraphElement;
const opacityEditorEl = document.getElementById('opacity-editor')!;
const opacityLockNoteEl = document.getElementById('opacity-lock-note')!;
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

// Layout Logic: 3D only vs 2x2 MPR + 3D, any pane can be expanded.
// The slab and the crosshairs act on the slices, so their controls only show in 2x2.
const stageLayout = createMprLayoutControl(
    document.getElementById('stage-grid')!,
    new Choice<StageLayout>(byId('layout')),
    (layout) => {
        leftPanel.setVisible('slab', layout === 'quad');
        byId('crosshairs-item').hidden = layout !== 'quad';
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
ctColorMapSelect.onchange = () => {renderer.setCtColorMap(ctColorMapSelect.value); ctOpacityEditor?.refresh(); updateScalarBar(); renderer.render();};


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


// CT Window / Level Logic
const ctWlPresetSelect = document.getElementById('ct-wl-preset') as HTMLSelectElement;
const ctWindowLevel = createCtWindowLevelControl(
    ctWlPresetSelect,
    sliderField('ct-window'),
    sliderField('ct-level'),
    (w, l) => {
        renderer.setCtWindowLevel(w, l);
        // Window/level also sets the CT opacity in 3D, so the editor shows that curve.
        ctOpacityEditor?.showCurve(buildCtWindowOpacity(w, l));
        updateScalarBar();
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
createThickSlabControl(
    {
        thickness: sliderField('slab-thickness'),
        mode: new Choice<SlabMode>(
            byId('slab-mode'),
            (Object.keys(SLAB_MODES) as SlabMode[]).map((mode) => ({ value: mode, label: mode, title: SLAB_MODES[mode].label }))
        ),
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
    (state) => renderer.setGradientOpacity(state)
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
showCrosshairsCheckbox.onchange = () => mpr.setCrosshairsEnabled(showCrosshairsCheckbox.checked);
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
const suvThreshold = createSuvThresholdControl(
    thresholdEnabledCheckbox,
    new Choice<ThresholdMode>(byId('threshold-mode'), [{ value: 'absolute', label: 'SUV' }, { value: 'relative', label: '% of max' }], 'absolute'),
    sliderField('threshold-value'),
    byId('threshold-readout'),
    byId('threshold-stats'),
    (cutoff) => {
        mpr.setPetThreshold(cutoff);
        renderer.setPetThreshold(cutoff, false);
        syncOpacityLock();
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

    const shown = [showPet && 'PET', showCt && 'CT'].filter(Boolean).join('/') || 'hidden';
    byId('label-3d').textContent = ['3D', shown, mode, showPet ? petRange : showCt ? ctWindow : ''].filter(Boolean).join(' · ');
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
// Surfaces are added when their mesh is ready, some time after the click.
new MutationObserver(scheduleSummaries).observe(byId('iso-list'), { childList: true });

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
    for (const el of document.querySelectorAll('[data-pet-unit]')) el.textContent = study.pet.units;
    gradientOpacity.setCtAvailable(ctAvailable);
    if (ctAvailable) {
        renderer.setCtColorMap(ctColorMapSelect.value);
        renderer.setCtWindowLevel(ctWindowLevel.getWindow(), ctWindowLevel.getLevel(), false);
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
    hoverProbe.clear();
    distanceRuler.clear();
    angleTool.clear();
    plotOverLine.setStudy(study);
    voiTool.setStudy(study);
    updateScalarBar();
    updateSummaries();
    // The alignment warning must be seen.
    if (seriesPicker.hasFrameMismatch()) leftPanel.setOpen('study', true);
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

loadDicomButton.onclick = () => dicomInput.click();

dicomInput.onchange = async () => {
    const files = Array.from(dicomInput.files ?? []);
    dicomInput.value = ''; // allow re-selecting the same folder
    if (files.length === 0) return;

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


// Start with the synthetic volume so the view isn't empty
showStudy(makeTestPET());
