import assert from 'node:assert/strict';
import {
    CLINICAL_PRESETS,
    COMMAND_SCHEMAS,
    createCommandApi,
    findClinicalPreset,
} from './commandApi.ts';
import type { CommandHost, PetMipCineSavedState } from './commandHost.ts';
import { COLOR_MAPS, CT_COLOR_MAPS } from '../render/transferFunctions.ts';
import { CT_WL_PRESETS } from '../Tools/ct_window_level.ts';
import { createChannel, createStudy, hasCT, worldBounds, type ScalarUnits, type Vec3, type VolumeStudy } from '../volume/VolumeStudy.ts';
import { studyFingerprint, type PartialSceneState, type SavedIsosurface, type SceneState } from '../state/serialization.ts';
import type { IsoChannel, IsoContour, IsoRepresentation } from '../Tools/isosurface.ts';

// ---------------------------------------------------------------------------
// Synthetic Studies & Realistic Mock CommandHost (mirrors real UI constraints)
// ---------------------------------------------------------------------------

function makeStudy(opts: { withCt?: boolean; petUnits?: ScalarUnits; petMax?: number } = {}): VolumeStudy {
    const withCt = opts.withCt ?? true;
    const petUnits = opts.petUnits ?? 'SUVbw';
    const petMax = opts.petMax ?? 15;

    const petDims: Vec3 = [10, 10, 10];
    const petScalars = new Float32Array(1000);
    petScalars[0] = 0;
    petScalars[555] = petMax;
    petScalars[556] = petMax * 0.5;

    const pet = createChannel({
        modality: 'PT',
        geometry: {
            dimensions: petDims,
            spacing: [4, 4, 4],
            origin: [-18, -18, -18],
        },
        scalars: petScalars,
        units: petUnits,
    });

    const ct = withCt
        ? (() => {
              const ctScalars = new Int16Array(1000);
              ctScalars.fill(-1000);
              ctScalars[555] = 1200;
              ctScalars[556] = 40;
              return createChannel({
                  modality: 'CT',
                  geometry: {
                      dimensions: [10, 10, 10],
                      spacing: [2, 2, 2],
                      origin: [-9, -9, -9],
                  },
                  scalars: ctScalars,
                  units: 'HU',
              });
          })()
        : undefined;

    return createStudy({ pet, ct, source: { format: 'test', files: [] } });
}

interface MockHostContext {
    host: CommandHost;
    setStudy(study: VolumeStudy | undefined): void;
    getApplyIsosurfacesCalls(): number;
    getAppliedCtPresets(): string[];
    getState(): SceneState;
}

const CINE_COLOR_MAP = 'Inverted Grayscale';

function createMockHost(initialStudy?: VolumeStudy): MockHostContext {
    let study = initialStudy;
    let applyIsosurfacesCalls = 0;
    let nextIsoId = 1;
    let isosurfaces: IsoContour[] = [];
    let turntablePlaying = false;
    let beforeCine: PetMipCineSavedState | undefined;
    const appliedCtPresets: string[] = [];

    let state: SceneState = makeDefaultSceneState(study);

    function makeDefaultSceneState(s: VolumeStudy | undefined): SceneState {
        const b = s ? worldBounds(s.pet.geometry) : [-18, 18, -18, 18, -18, 18];
        const center: Vec3 = [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2];
        const petRange: [number, number] = s ? [...s.pet.range] : [0, 15];
        const ctPresent = s ? hasCT(s) : false;
        return {
            study: s
                ? studyFingerprint(s)
                : { petUnits: 'SUVbw', petDimensions: [10, 10, 10], petSpacing: [4, 4, 4], petOrigin: [-18, -18, -18] },
            camera: {
                position: [0, -100, 0],
                focalPoint: [0, 0, 0],
                viewUp: [0, 0, 1],
                parallelProjection: false,
                parallelScale: 30,
            },
            view: { renderMode: 'Composite', shading: true, airThreshold: 0.15, cineSpeed: 30, cineDirection: 1 },
            lighting: { ambient: 0.25, diffuse: 0.75, specular: 0.2, specularPower: 10 },
            quality: { sampleDistanceFactor: 0.5, jittering: true, autoAdjust: true },
            layout: { layout: '3d', slicePoint: [...center] },
            slab: { thickness: 0, mode: 'MIP' },
            channels: { showPet: true, ...(ctPresent && { showCt: true }), petBlend: 0.5 },
            pet: {
                fullRange: true,
                range: petRange,
                colorMap: {
                    presetName: COLOR_MAPS[0].name,
                    stops: COLOR_MAPS[0].stops.map((st) => ({ ...st })),
                    invert: false,
                    logScale: false,
                },
                opacity: [],
                flatOpacity: false,
            },
            ...(ctPresent && s?.ct && {
                ct: {
                    colorMap: CT_COLOR_MAPS[0].name,
                    colorEditor: {
                        presetName: CT_COLOR_MAPS[0].name,
                        stops: CT_COLOR_MAPS[0].stops.map((st) => ({ ...st })),
                        invert: false,
                        logScale: false,
                    },
                    window: CT_WL_PRESETS[0].window,
                    level: CT_WL_PRESETS[0].level,
                    opacity: null,
                    opacityRange: [...s.ct.range],
                },
            }),
            threshold: { enabled: false, mode: 'absolute', value: 2.5 },
            gradientOpacity: { enabled: false, target: 'both', minGradPct: 2, maxGradPct: 15, minOpacity: 0 },
            clip: { enabled: false, origin: [...center], normal: [0, 0, 1], flipped: false, showHandle: true },
            crop: { enabled: false, corners: [[b[0], b[2], b[4]], [b[1], b[3], b[5]]], showHandles: true },
            overlays: { legend: true, orientationCube: true, hoverProbe: true, crosshairs: true },
            measurements: { distances: [], angles: [], vois: [], profile: null },
            isosurfaces: [],
        };
    }

    function syncSavedIsosurfaces(): void {
        state.isosurfaces = isosurfaces.map(({ channel, value, color, opacity, representation, visible }) => ({
            channel,
            value,
            color,
            opacity,
            representation,
            visible,
        }));
    }

    function enterPetMipCineMock(): void {
        beforeCine = {
            colorMap: state.pet.colorMap.presetName,
            colorEditor: JSON.parse(JSON.stringify(state.pet.colorMap)),
            mode: state.view.renderMode,
            ortho: state.camera.parallelProjection,
            showPet: state.channels.showPet,
            showCt: state.channels.showCt ?? false,
        };
        const inv = COLOR_MAPS.find((c) => c.name === CINE_COLOR_MAP)!;
        state.pet.colorMap = { presetName: inv.name, stops: inv.stops.map((s) => ({ ...s })), invert: false, logScale: false };
        state.view.renderMode = 'MIP';
        state.camera.parallelProjection = true;
        state.channels.showPet = true;
        if (study && hasCT(study)) state.channels.showCt = false;
        state.pet.flatOpacity = true;
        turntablePlaying = true;
    }

    function exitPetMipCineMock(): void {
        if (!beforeCine) return;
        const saved = beforeCine;
        beforeCine = undefined;
        if (state.pet.colorMap.presetName === CINE_COLOR_MAP) {
            state.pet.colorMap = JSON.parse(JSON.stringify(saved.colorEditor));
        }
        state.pet.flatOpacity = false;
        state.view.renderMode = saved.mode as SceneState['view']['renderMode'];
        state.camera.parallelProjection = saved.ortho;
        state.channels.showPet = saved.showPet;
        if (study && hasCT(study)) state.channels.showCt = saved.showCt;
        turntablePlaying = false;
    }

    const host: CommandHost = {
        getStudy: () => study,
        captureSceneState: () => {
            syncSavedIsosurfaces();
            return JSON.parse(JSON.stringify(state)) as SceneState;
        },
        applySceneState(partial: PartialSceneState, s: VolumeStudy): string[] {
            const warnings: string[] = [];
            exitPetMipCineMock();
            turntablePlaying = false;
            if (partial.view) state.view = { ...state.view, ...partial.view };
            if (partial.camera) state.camera = { ...state.camera, ...partial.camera };
            if (partial.lighting) state.lighting = { ...state.lighting, ...partial.lighting };
            if (partial.quality) state.quality = { ...state.quality, ...partial.quality };
            if (partial.layout) state.layout = { ...state.layout, ...partial.layout };
            if (partial.slab) state.slab = { ...state.slab, ...partial.slab };
            if (partial.channels) state.channels = { ...state.channels, ...partial.channels };
            if (partial.pet) {
                state.pet = { ...state.pet, ...partial.pet };
                if (partial.pet.fullRange) state.pet.range = [...s.pet.range];
            }
            if (partial.ct && hasCT(s)) {
                state.ct = { ...(state.ct ?? { colorMap: 'Grayscale', window: 2000, level: 0, opacity: null, opacityRange: [...s.ct.range] }), ...partial.ct };
            }
            if (partial.threshold) state.threshold = { ...state.threshold, ...partial.threshold };
            if (partial.gradientOpacity) state.gradientOpacity = { ...state.gradientOpacity, ...partial.gradientOpacity };
            if (partial.clip) state.clip = { ...state.clip, ...partial.clip };
            if (partial.crop) state.crop = { ...state.crop, ...partial.crop };
            if (partial.overlays) state.overlays = { ...state.overlays, ...partial.overlays };
            return warnings;
        },
        async applyIsosurfaces(surfaces: SavedIsosurface[], s: VolumeStudy): Promise<string[]> {
            applyIsosurfacesCalls++;
            isosurfaces = surfaces.map((surf) => ({
                id: nextIsoId++,
                channel: surf.channel,
                value: surf.value,
                units: surf.channel === 'PET' ? s.pet.units : s.ct?.units ?? 'HU',
                color: surf.color,
                opacity: surf.opacity,
                representation: surf.representation,
                visible: surf.visible,
                triangles: 1200,
                downsample: 1,
            }));
            syncSavedIsosurfaces();
            return [];
        },
        isTurntablePlaying: () => turntablePlaying,
        setTurntable(patch) {
            if (patch.speed !== undefined) state.view.cineSpeed = Math.min(180, Math.max(5, patch.speed));
            if (patch.direction !== undefined) state.view.cineDirection = patch.direction;
            if (patch.playing !== undefined) turntablePlaying = patch.playing;
        },
        getPetMipCineState: () => (beforeCine ? JSON.parse(JSON.stringify(beforeCine)) : null),
        setPetMipCine(active) {
            if (active && !beforeCine) enterPetMipCineMock();
            else if (!active && beforeCine) exitPetMipCineMock();
        },
        restorePetMipCineState(saved) {
            beforeCine = saved ? JSON.parse(JSON.stringify(saved)) : undefined;
        },
        setRenderMode(mode, opts) {
            state.view.renderMode = mode;
            if (opts?.shading !== undefined) state.view.shading = opts.shading;
            if (opts?.airThreshold !== undefined) state.view.airThreshold = opts.airThreshold;
            if (mode !== 'Composite') state.camera.parallelProjection = true;
        },
        setSuvWindow(opts) {
            if (opts.fullRange && study) {
                state.pet.fullRange = true;
                state.pet.range = [...study.pet.range];
            } else if (opts.range) {
                state.pet.fullRange = false;
                state.pet.range = [...opts.range];
            }
        },
        setSuvThreshold(opts) {
            state.threshold.enabled = opts.enabled;
            if (opts.mode) state.threshold.mode = opts.mode;
            if (opts.value !== undefined) state.threshold.value = opts.value;
        },
        applyCtPreset(presetName) {
            const p = CT_WL_PRESETS.find((x) => x.name === presetName);
            if (!p || !state.ct) return;
            appliedCtPresets.push(presetName);
            state.ct.window = p.window;
            state.ct.level = p.level;
        },
        setCtWindow(w, l) {
            if (!state.ct) return;
            // Mirror index.html #ct-window (1..4000) and #ct-level (-1000..1000)
            state.ct.window = Math.min(4000, Math.max(1, w));
            state.ct.level = Math.min(1000, Math.max(-1000, l));
        },
        setFusion(alpha) {
            state.channels.petBlend = alpha;
        },
        showModality(opts) {
            if (opts.pet !== undefined) state.channels.showPet = opts.pet;
            if (opts.ct !== undefined && study && hasCT(study)) state.channels.showCt = opts.ct;
        },
        setPetColormap(name, opts) {
            const cmap = COLOR_MAPS.find((c) => c.name === name);
            if (!cmap) return;
            state.pet.colorMap = {
                presetName: name,
                stops: cmap.stops.map((st) => ({ ...st })),
                invert: opts?.invert ?? state.pet.colorMap.invert,
                logScale: opts?.logScale ?? state.pet.colorMap.logScale,
            };
        },
        setCameraView(opts) {
            if (opts.parallelProjection !== undefined) state.camera.parallelProjection = opts.parallelProjection;
            if (opts.view === 'A') state.camera.position = [0, -100, 0];
            else if (opts.view === 'S') state.camera.position = [0, 0, 100];
            else if (opts.view === 'reset') state.camera.position = [0, -100, 0];
        },
        setLayout(layout, crosshairs) {
            state.layout.layout = layout;
            if (crosshairs !== undefined) state.overlays.crosshairs = crosshairs;
        },
        getSlicePoint: () => [...state.layout.slicePoint],
        goToSlicePoint(point) {
            state.layout.slicePoint = [...point];
        },
        setQuality(opts) {
            if (opts.sampleDistanceFactor !== undefined) state.quality.sampleDistanceFactor = opts.sampleDistanceFactor;
            if (opts.jittering !== undefined) state.quality.jittering = opts.jittering;
            if (opts.autoAdjust !== undefined) state.quality.autoAdjust = opts.autoAdjust;
            if (opts.shading !== undefined) state.view.shading = opts.shading;
            if (opts.lighting) state.lighting = { ...state.lighting, ...opts.lighting };
        },
        setCropBox(opts) {
            if (opts.corners) state.crop.corners = [[...opts.corners[0]], [...opts.corners[1]]];
            if (opts.showHandles !== undefined) state.crop.showHandles = opts.showHandles;
            if (opts.enabled !== undefined) state.crop.enabled = opts.enabled;
            if (opts.reset && study) {
                const b = worldBounds(study.pet.geometry);
                state.crop.corners = [[b[0], b[2], b[4]], [b[1], b[3], b[5]]];
            }
            return true;
        },
        setClipPlane(opts) {
            if (opts.origin) state.clip.origin = [...opts.origin];
            if (opts.normal) state.clip.normal = [...opts.normal];
            if (opts.flipped !== undefined) state.clip.flipped = opts.flipped;
            if (opts.showHandle !== undefined) state.clip.showHandle = opts.showHandle;
            if (opts.enabled !== undefined) state.clip.enabled = opts.enabled;
        },
        listIsosurfaces: () => [...isosurfaces],
        async addIsosurface(
            channel: IsoChannel,
            value: number,
            style?: { color?: string; opacity?: number; representation?: IsoRepresentation; visible?: boolean }
        ): Promise<IsoContour | null> {
            const contour: IsoContour = {
                id: nextIsoId++,
                channel,
                value,
                units: channel === 'PET' ? (study?.pet.units ?? 'SUVbw') : (study?.ct?.units ?? 'HU'),
                color: style?.color ?? '#00a6d6',
                opacity: style?.opacity ?? 1,
                representation: style?.representation ?? 'surface',
                visible: style?.visible ?? true,
                triangles: 840,
                downsample: 1,
            };
            isosurfaces.push(contour);
            syncSavedIsosurfaces();
            return contour;
        },
        removeIsosurface(id) {
            isosurfaces = isosurfaces.filter((s) => s.id !== id);
            syncSavedIsosurfaces();
        },
        clearIsosurfaces() {
            isosurfaces = [];
            syncSavedIsosurfaces();
        },
        setGradientOpacity(opts) {
            // Mirror index.html #grad-op-min (0..50) and #grad-op-max (1..100) slider bounds
            const next = { ...state.gradientOpacity, ...opts };
            next.minGradPct = Math.min(50, Math.max(0, next.minGradPct));
            next.maxGradPct = Math.min(100, Math.max(1, next.maxGradPct));
            next.minOpacity = Math.min(1, Math.max(0, next.minOpacity));
            state.gradientOpacity = next;
        },
        setThickSlab(opts) {
            state.slab.thickness = Math.min(50, Math.max(0, opts.thickness));
            if (opts.mode) state.slab.mode = opts.mode;
        },
        syncUI() {},
        batchRender(fn) {
            fn();
        },
    };

    return {
        host,
        setStudy(next) {
            study = next;
            isosurfaces = [];
            turntablePlaying = false;
            beforeCine = undefined;
            state = makeDefaultSceneState(next);
        },
        getApplyIsosurfacesCalls: () => applyIsosurfacesCalls,
        getAppliedCtPresets: () => appliedCtPresets,
        getState: () => state,
    };
}

// ---------------------------------------------------------------------------
// Test Runner
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void): Promise<void> {
    try {
        await fn();
        passed++;
        console.log(`  ok    ${name}`);
    } catch (err) {
        failed++;
        console.error(`  FAIL  ${name}`);
        console.error('       ', err instanceof Error ? err.message : err);
    }
}

console.log('VolRad Command API Unit Tests\n');

// 1. Schemas, Read Commands & Result Format
await test('COMMAND_SCHEMAS exports all 23 commands (including describeStudy) with strict schemas', () => {
    assert.equal(COMMAND_SCHEMAS.length, 23);
    const names = new Set(COMMAND_SCHEMAS.map((s) => s.name));
    assert.equal(names.size, 23);
    assert.ok(names.has('describeStudy'));
    assert.ok(names.has('describeScene'));
    for (const s of COMMAND_SCHEMAS) {
        assert.equal(s.parameters.type, 'object');
        assert.equal(s.parameters.additionalProperties, false);
        assert.ok(s.description.length > 10);
    }
});

await test('describeStudy and describeScene return applied + sceneSummary without pushing undo', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    const studyRes = await api.describeStudy();
    assert.equal(studyRes.ok, true);
    assert.deepEqual(studyRes.applied?.modalities, ['PT', 'CT']);
    assert.equal(studyRes.applied?.pet.isSuv, true);
    assert.deepEqual(studyRes.applied?.pet.range, [0, 15]);
    assert.deepEqual(studyRes.applied?.ct?.range, [-1000, 1200]);
    assert.equal(studyRes.applied?.availablePresetIds.length, 7);
    assert.ok(studyRes.sceneSummary);

    const sceneRes = await api.describeScene();
    assert.equal(sceneRes.ok, true);
    assert.equal(sceneRes.applied?.view.renderMode, 'Composite');
    assert.equal(sceneRes.sceneSummary?.undoDepth, 0);
    assert.equal(api.getUndoDepth(), 0);
});

await test('CLINICAL_PRESETS includes all 7 curated presets and alias lookup works', () => {
    assert.equal(CLINICAL_PRESETS.length, 7);
    assert.equal(findClinicalPreset('lesion survey MIP')?.id, 'lesion-survey-mip');
    assert.equal(findClinicalPreset('lung + PET hotspots')?.id, 'lung-pet-hotspots');
    assert.equal(findClinicalPreset('bone context')?.id, 'bone-context');
    assert.equal(findClinicalPreset('soft tissue fusion')?.id, 'soft-tissue-fusion');
    assert.equal(findClinicalPreset('brain metabolism')?.id, 'brain-metabolism');
    assert.equal(findClinicalPreset('liver survey')?.id, 'liver-survey');
    assert.equal(findClinicalPreset('2x2 diagnostic review')?.id, 'diagnostic-2x2');
    assert.equal(findClinicalPreset('unknown-preset'), undefined);
});

// 2. Strict Validation, Unknown Keys & Zero Partial Mutation on Error
await test('Rejects commands cleanly when no study is loaded', async () => {
    const mock = createMockHost(undefined);
    const api = createCommandApi(mock.host);
    const res = await api.execute('setRenderMode', { mode: 'MIP' });
    assert.equal(res.ok, false);
    assert.match(res.error ?? '', /No study is loaded/i);
});

await test('Bug #1 regression: setTurntable with invalid speed does NOT start petMipCine or push undo', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    const bad = await api.execute('setTurntable', { petMipCine: true, speed: 'fast' });
    assert.equal(bad.ok, false);
    assert.equal(mock.host.getPetMipCineState(), null);
    assert.equal(mock.host.isTurntablePlaying(), false);
    assert.equal(mock.getState().view.renderMode, 'Composite');
    assert.equal(api.getUndoDepth(), 0);
});

await test('Bug #2 regression: rejects bad argument types and misspelled/unknown keys without mutating', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    // Add two PET surfaces, then pass string value '4' -> must fail and delete NOTHING
    await api.execute('addIsosurface', { channel: 'PET', value: 4 });
    await api.execute('addIsosurface', { channel: 'PET', value: 8 });
    const depthBefore = api.getUndoDepth();

    const badVal = await api.execute('removeIsosurface', { channel: 'PET', value: '4' });
    assert.equal(badVal.ok, false);
    assert.match(badVal.error ?? '', /finite number/i);
    assert.equal(mock.host.listIsosurfaces().length, 2);
    assert.equal(api.getUndoDepth(), depthBefore);

    // Misspelled top-level keys must fail with zero side effects
    const badKey = await api.execute('setRenderMode', { mode: 'MIP', shadng: false });
    assert.equal(badKey.ok, false);
    assert.match(badKey.error ?? '', /Unknown parameter.*shadng/i);
    assert.equal(mock.getState().view.renderMode, 'Composite');
    assert.equal(api.getUndoDepth(), depthBefore);

    // Misspelled nested lighting key must fail
    const badLight = await api.execute('setQuality', { lighting: { ambint: 0.5 } });
    assert.equal(badLight.ok, false);
    assert.match(badLight.error ?? '', /Unknown lighting parameter.*ambint/i);
    assert.equal(api.getUndoDepth(), depthBefore);
});

await test('Bug #4 regression: setGradientOpacity clamps minGradPct to 50 (matching UI slider) and reports exact value', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    const res = await api.execute('setGradientOpacity', { enabled: true, minGradPct: 80 });
    assert.equal(res.ok, true);
    assert.ok(res.warnings.some((w) => w.includes('clamped to 50%')));
    const applied = res.applied as { minGradPct: number; maxGradPct: number };
    assert.equal(applied.minGradPct, 50);
    assert.equal(applied.maxGradPct, 51);
    assert.equal(mock.getState().gradientOpacity.minGradPct, 50);
    assert.equal(mock.getState().gradientOpacity.maxGradPct, 51);
});

await test('Validates and clamps setSuvWindow, returning applied + sceneSummary', async () => {
    const mock = createMockHost(makeStudy({ petMax: 15 }));
    const api = createCommandApi(mock.host);

    const bad = await api.execute('setSuvWindow', { min: 10, max: 5 });
    assert.equal(bad.ok, false);
    assert.equal(api.getUndoDepth(), 0);

    const clamped = await api.execute('setSuvWindow', { min: -5, max: 40 });
    assert.equal(clamped.ok, true);
    assert.equal(clamped.warnings.length, 2);
    assert.deepEqual(mock.getState().pet.range, [0, 15]);
    assert.deepEqual(clamped.sceneSummary?.petRange, [0, 15]);
    assert.equal(clamped.sceneSummary?.undoDepth, 1);
});

await test('Clamps CT window/level (matching UI -1000..1000 slider), fusion, slab, speed, and quality', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    const ct = await api.execute('setCtWindow', { window: -50, level: 9999 });
    assert.equal(ct.ok, true);
    assert.equal(ct.warnings.length, 2);
    assert.deepEqual(ct.applied, { window: 1, level: 1000 });
    assert.equal(mock.getState().ct?.window, 1);
    assert.equal(mock.getState().ct?.level, 1000);

    const fusion = await api.execute('setFusion', { petBlend: 1.5 });
    assert.equal(fusion.ok, true);
    assert.equal(mock.getState().channels.petBlend, 1);
    assert.ok(fusion.warnings.some((w) => w.includes('clamped')));

    const slab = await api.execute('setThickSlab', { thicknessMm: 120, mode: 'Mean' });
    assert.equal(slab.ok, true);
    assert.equal(mock.getState().slab.thickness, 50);
    assert.equal(mock.getState().slab.mode, 'Mean');
    assert.equal(slab.warnings.length, 2);

    const tt = await api.execute('startTurntable', { playing: true, speed: 500, direction: -1 });
    assert.equal(tt.ok, true);
    assert.equal(tt.command, 'setTurntable');
    assert.equal(mock.getState().view.cineSpeed, 180);
    assert.equal(mock.getState().view.cineDirection, -1);

    const qual = await api.execute('setQuality', { sampleDistanceFactor: 0.05, lighting: { ambient: 2, specularPower: 0 } });
    assert.equal(qual.ok, true);
    assert.equal(mock.getState().quality.sampleDistanceFactor, 0.25);
    assert.equal(mock.getState().lighting.ambient, 1);
    assert.equal(mock.getState().lighting.specularPower, 1);
});

await test('Non-SUV PET scan executes setSuvThreshold and setSuvWindow with unit warnings against actual range', async () => {
    const mock = createMockHost(makeStudy({ petUnits: 'Bq/ml', petMax: 50000 }));
    const api = createCommandApi(mock.host);

    const abs = await api.execute('setSuvThreshold', { enabled: true, mode: 'absolute', value: 12000 });
    assert.equal(abs.ok, true);
    assert.equal(mock.getState().threshold.value, 12000);
    assert.ok(abs.warnings.some((w) => w.includes('Bq/ml')));

    const clampedAbs = await api.execute('setSuvThreshold', { enabled: true, mode: 'absolute', value: 99999 });
    assert.equal(clampedAbs.ok, true);
    assert.equal(mock.getState().threshold.value, 50000);
    assert.ok(clampedAbs.warnings.some((w) => w.includes('clamped')));

    const rel = await api.execute('setSuvThreshold', { enabled: true, mode: 'relative', value: 120 });
    assert.equal(rel.ok, true);
    assert.equal(mock.getState().threshold.mode, 'relative');
    assert.equal(mock.getState().threshold.value, 100);
});

await test('CT commands fail cleanly on PET-only study, and presets adapt gracefully', async () => {
    const mock = createMockHost(makeStudy({ withCt: false }));
    const api = createCommandApi(mock.host);

    const ctPreset = await api.execute('applyCtPreset', { preset: 'Lung' });
    assert.equal(ctPreset.ok, false);
    assert.match(ctPreset.error ?? '', /no CT/i);

    const ctShow = await api.execute('showModality', { ct: true });
    assert.equal(ctShow.ok, false);

    const grad = await api.execute('setGradientOpacity', { enabled: true, target: 'both' });
    assert.equal(grad.ok, true);
    assert.equal(mock.getState().gradientOpacity.target, 'pet');
    assert.ok(grad.warnings.length > 0);

    const lungPreset = await api.execute('applySavedPreset', { preset: 'lung + PET hotspots' });
    assert.equal(lungPreset.ok, true);
    assert.ok(lungPreset.warnings.some((w) => w.includes('no CT')));
    assert.equal(mock.getState().threshold.enabled, true);
});

await test('goToSlice updates only the target axis and clamps to study bounds', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);
    await api.execute('setLayout', { layout: 'quad' });

    const before = mock.host.getSlicePoint();
    const res = await api.execute('goToSlice', { orientation: 'axial', mm: 100 });
    assert.equal(res.ok, true);
    assert.ok(res.warnings.some((w) => w.includes('clamped')));
    const after = mock.host.getSlicePoint();
    assert.equal(after[0], before[0]);
    assert.equal(after[1], before[1]);
    assert.equal(after[2], 18);

    const byIdx = await api.execute('goToSlice', { orientation: 'sagittal', sliceIndex: 0 });
    assert.equal(byIdx.ok, true);
    assert.equal(mock.host.getSlicePoint()[0], -18);
});

await test('cropToBox supports LPS corners, clamping, disjoint rejection, and volume-relative heuristic warning', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    const disjoint = await api.execute('cropToBox', { corners: [[100, 100, 100], [200, 200, 200]] });
    assert.equal(disjoint.ok, false);

    const clamped = await api.execute('cropToBox', { corners: [[-50, -10, -10], [10, 10, 10]] });
    assert.equal(clamped.ok, true);
    assert.deepEqual(mock.getState().crop.corners, [[-18, -10, -10], [10, 10, 10]]);
    assert.ok(clamped.warnings.some((w) => w.includes('clamped')));

    const region = await api.execute('cropToBox', { region: 'upper_half' });
    assert.equal(region.ok, true);
    assert.deepEqual(mock.getState().crop.corners, [[-18, -18, 0], [18, 18, 18]]);
    assert.ok(region.warnings.some((w) => w.includes('geometric fraction')));
});

await test('clipAlongAxis clamps positionMm and sets axis normal', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    const res = await api.execute('clipAlongAxis', { axis: 'Y', positionMm: 50, flipped: true });
    assert.equal(res.ok, true);
    assert.equal(mock.getState().clip.enabled, true);
    assert.equal(mock.getState().clip.flipped, true);
    assert.deepEqual(mock.getState().clip.normal, [0, 1, 0]);
    assert.equal(mock.getState().clip.origin[1], 18);
    assert.ok(res.warnings.some((w) => w.includes('clamped')));
});

// 3. Atomic Batching & Rollback
await test('executeBatch captures a single undo snapshot for multiple commands', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    const batch = await api.executeBatch([
        { command: 'setLayout', args: { layout: 'quad', crosshairs: true } },
        { command: 'applyCtPreset', args: { preset: 'Lung' } },
        { command: 'setSuvWindow', args: { min: 0, max: 8 } },
        { command: 'setPetColormap', args: { colormap: 'Viridis', invert: true } },
    ]);

    assert.equal(batch.ok, true);
    assert.equal(batch.results.length, 4);
    assert.equal(api.getUndoDepth(), 1);
    assert.equal(batch.sceneSummary?.layout, 'quad');
    assert.equal(mock.getState().ct?.window, 1500);
    assert.equal(mock.getState().ct?.level, -600);
    assert.deepEqual(mock.getState().pet.range, [0, 8]);
    assert.equal(mock.getState().pet.colorMap.presetName, 'Viridis');

    const undone = await api.undo();
    assert.equal(undone.ok, true);
    assert.equal(mock.getApplyIsosurfacesCalls(), 0);
    assert.equal(mock.getState().layout.layout, '3d');
    assert.equal(mock.getState().ct?.window, 2000);
    assert.equal(mock.getState().ct?.level, 0);
    assert.equal(mock.getState().pet.colorMap.presetName, COLOR_MAPS[0].name);
    assert.equal(api.getUndoDepth(), 0);

    const emptyUndo = await api.undo();
    assert.equal(emptyUndo.ok, false);
    assert.match(emptyUndo.error ?? '', /Nothing to undo/i);
});

await test('executeBatch rolls back atomically on mid-batch failure and reports failedIndex', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    // Step 0 mutates render mode to MIP, Step 1 adds an isosurface, Step 2 fails with invalid fusion arg
    const failedMid = await api.executeBatch([
        { command: 'setRenderMode', args: { mode: 'MIP' } },
        { command: 'addIsosurface', args: { channel: 'PET', value: 5 } },
        { command: 'setFusion', args: { petBlend: 'half' } },
    ]);

    assert.equal(failedMid.ok, false);
    assert.equal(failedMid.failedIndex, 2);
    assert.equal(failedMid.rolledBack, true);
    assert.equal(mock.getState().view.renderMode, 'Composite');
    assert.equal(mock.host.listIsosurfaces().length, 0);
    assert.equal(api.getUndoDepth(), 0);
});

await test('executeBatch failure on first command skips rollback and pushes no undo snapshot', async () => {
    const mock = createMockHost(makeStudy({ withCt: false }));
    const api = createCommandApi(mock.host);

    const failedFirst = await api.executeBatch([
        { command: 'applyCtPreset', args: { preset: 'Lung' } },
        { command: 'setRenderMode', args: { mode: 'MIP' } },
    ]);
    assert.equal(failedFirst.ok, false);
    assert.equal(failedFirst.failedIndex, 0);
    assert.equal(failedFirst.rolledBack, false);
    assert.equal(failedFirst.results.length, 1);
    assert.equal(api.getUndoDepth(), 0);
    assert.equal(mock.getState().view.renderMode, 'Composite');
});

await test('A host exception becomes a failed result and the scene is rolled back', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);
    const setFusion = mock.host.setFusion;
    mock.host.setFusion = (blend) => {
        setFusion(blend);
        throw new Error('WebGL lost');
    };

    const single = await api.execute('setFusion', { petBlend: 0.9 });
    assert.equal(single.ok, false);
    assert.match(single.error ?? '', /WebGL lost/);
    assert.equal(mock.getState().channels.petBlend, 0.5);

    const batch = await api.executeBatch([{ command: 'setFusion', args: { petBlend: 0.9 } }]);
    assert.equal(batch.ok, false);
    assert.equal(batch.failedIndex, 0);
    assert.equal(batch.rolledBack, true);
    assert.equal(mock.getState().channels.petBlend, 0.5);
    assert.equal(api.getUndoDepth(), 0);
});

await test('executeBatch rejects undo and malformed entries before changing anything', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);
    await api.execute('setFusion', { petBlend: 0.9 });

    const withUndo = await api.executeBatch([{ command: 'setLayout', args: { layout: 'quad' } }, { command: 'undo' }]);
    assert.equal(withUndo.ok, false);
    assert.equal(withUndo.failedIndex, 1);
    const malformed = await api.executeBatch([{ command: 'setLayout', args: { layout: 'quad' } }, null as never]);
    assert.equal(malformed.failedIndex, 1);

    assert.equal(mock.getState().layout.layout, '3d');
    assert.equal(mock.getState().channels.petBlend, 0.9);
    assert.equal(api.getUndoDepth(), 1);
});

await test('Overlapping calls run one at a time, so each undo step is its own', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);
    const add = mock.host.addIsosurface;
    mock.host.addIsosurface = async (...args) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return add(...args);
    };

    await Promise.all([api.execute('addIsosurface', { channel: 'PET', value: 5 }), api.execute('setFusion', { petBlend: 0.9 })]);
    assert.deepEqual(api.getUndoStack().map((s) => s.label), ['addIsosurface', 'setFusion']);
    await api.undo();
    assert.equal(mock.getState().channels.petBlend, 0.5);
    assert.equal(mock.host.listIsosurfaces().length, 1);
});

await test('Opening another study mid-command fails the command and leaves the new study alone', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);
    mock.host.addIsosurface = async () => {
        mock.setStudy(makeStudy({ withCt: false }));
        api.clearHistory();
        return null;
    };

    const batch = await api.executeBatch([
        { command: 'setFusion', args: { petBlend: 0.9 } },
        { command: 'addIsosurface', args: { channel: 'PET', value: 5 } },
    ]);
    assert.equal(batch.ok, false);
    assert.equal(batch.rolledBack, false);
    assert.match(batch.error ?? '', /Another study/);
    assert.equal(mock.getState().channels.petBlend, 0.5);
    assert.equal(api.getUndoDepth(), 0);
});

await test('removeIsosurface refuses conflicting selectors instead of removing everything', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);
    await api.execute('addIsosurface', { channel: 'PET', value: 4 });
    await api.execute('addIsosurface', { channel: 'PET', value: 8 });

    const res = await api.execute('removeIsosurface', { all: true, id: 1 });
    assert.equal(res.ok, false);
    assert.equal(mock.host.listIsosurfaces().length, 2);
});

// 4. Async Isosurface & PET MIP Cine Undo
await test('Async isosurface add/remove and undo only calls applyIsosurfaces when surfaces changed', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    const outOfRange = await api.execute('addIsosurface', { channel: 'PET', value: 99 });
    assert.equal(outOfRange.ok, false);

    const added = await api.execute('addIsosurface', { channel: 'PET', value: 5, color: '#ff00aa', opacity: 0.7 });
    assert.equal(added.ok, true);
    const created = added.applied as IsoContour;
    assert.equal(created.channel, 'PET');
    assert.equal(created.color, '#ff00aa');

    const desc = await api.describeScene();
    assert.equal(desc.ok, true);
    assert.equal(desc.applied?.isosurfaces.length, 1);
    assert.equal(desc.applied?.isosurfaces[0].id, created.id);

    // Non-surface command undo should NOT trigger applyIsosurfaces
    await api.execute('setFusion', { petBlend: 0.8 });
    await api.undo();
    assert.equal(mock.getApplyIsosurfacesCalls(), 0);
    assert.equal(mock.host.listIsosurfaces().length, 1);

    // Undoing addIsosurface SHOULD trigger applyIsosurfaces and remove the surface
    await api.undo();
    assert.equal(mock.getApplyIsosurfacesCalls(), 1);
    assert.equal(mock.host.listIsosurfaces().length, 0);
});

await test('removeIsosurface supports id, channel+value, and all: true with helpful errors', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    const a = (await api.execute('addIsosurface', { channel: 'PET', value: 4 })).applied as IsoContour;
    await api.execute('addIsosurface', { channel: 'CT', value: 300 });
    await api.execute('addIsosurface', { channel: 'PET', value: 8 });
    assert.equal(mock.host.listIsosurfaces().length, 3);

    const badId = await api.execute('removeIsosurface', { id: 999 });
    assert.equal(badId.ok, false);
    assert.match(badId.error ?? '', /Active IDs/);

    const byId = await api.execute('removeIsosurface', { id: a.id });
    assert.equal(byId.ok, true);
    assert.equal(mock.host.listIsosurfaces().length, 2);

    const byVal = await api.execute('removeIsosurface', { channel: 'CT', value: 300 });
    assert.equal(byVal.ok, true);
    assert.equal(mock.host.listIsosurfaces().length, 1);

    const clearAll = await api.execute('removeIsosurface', { all: true });
    assert.equal(clearAll.ok, true);
    assert.equal(mock.host.listIsosurfaces().length, 0);
});

await test('Bug #3 regression: undo during paused PET MIP cine keeps playback paused and preserves original pre-cine view', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    // Original view: Composite + Hot Iron
    assert.equal(mock.getState().view.renderMode, 'Composite');
    assert.equal(mock.getState().pet.colorMap.presetName, 'Hot Iron');

    // Enter PET MIP cine, then pause turntable, then tweak SUV window
    await api.execute('setTurntable', { petMipCine: true });
    assert.equal(mock.getState().view.renderMode, 'MIP');
    assert.equal(mock.getState().pet.colorMap.presetName, 'Inverted Grayscale');
    assert.equal(mock.host.isTurntablePlaying(), true);

    await api.execute('setTurntable', { playing: false });
    assert.equal(mock.host.isTurntablePlaying(), false);

    await api.execute('setSuvWindow', { min: 0, max: 6 });
    assert.deepEqual(mock.getState().pet.range, [0, 6]);

    // Undo setSuvWindow: cine stays active, playback MUST stay paused, beforeCine stays Composite + Hot Iron
    await api.undo();
    assert.deepEqual(mock.getState().pet.range, [0, 15]);
    assert.equal(mock.host.isTurntablePlaying(), false);
    assert.notEqual(mock.host.getPetMipCineState(), null);
    assert.equal(mock.host.getPetMipCineState()?.mode, 'Composite');
    assert.equal(mock.host.getPetMipCineState()?.colorMap, 'Hot Iron');

    // Exiting cine now MUST restore original Composite + Hot Iron (not MIP + Inverted Grayscale)
    await api.execute('setTurntable', { petMipCine: false });
    assert.equal(mock.host.getPetMipCineState(), null);
    assert.equal(mock.getState().view.renderMode, 'Composite');
    assert.equal(mock.getState().pet.colorMap.presetName, 'Hot Iron');
});

await test('Undo restores turntable playback state across play/pause commands', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    await api.execute('setTurntable', { playing: true, speed: 45 });
    assert.equal(mock.host.isTurntablePlaying(), true);

    await api.execute('setTurntable', { playing: false });
    assert.equal(mock.host.isTurntablePlaying(), false);

    await api.undo();
    assert.equal(mock.host.isTurntablePlaying(), true);

    await api.undo();
    assert.equal(mock.host.isTurntablePlaying(), false);
});

await test('applySavedPreset invokes CT preset hook for exact 3D anatomy curve and adapts on non-SUV scans', async () => {
    const mock = createMockHost(makeStudy());
    const api = createCommandApi(mock.host);

    const res = await api.execute('applySavedPreset', { preset: 'Bone Context' });
    assert.equal(res.ok, true);
    assert.ok(mock.getAppliedCtPresets().includes('Bone'));
    assert.equal(mock.getState().ct?.window, 2000);
    assert.equal(mock.getState().ct?.level, 500);

    mock.setStudy(makeStudy({ petUnits: 'counts', petMax: 8000 }));
    api.clearHistory();
    const nonSuv = await api.execute('applySavedPreset', { preset: 'Lung + PET Hotspots' });
    assert.equal(nonSuv.ok, true);
    assert.equal(mock.getState().pet.fullRange, true);
    assert.equal(mock.getState().threshold.mode, 'relative');
    assert.ok(nonSuv.warnings.some((w) => w.includes('counts')));
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
