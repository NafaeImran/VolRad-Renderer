import '@kitware/vtk.js/Rendering/Profiles/Geometry';
import '@kitware/vtk.js/Rendering/Profiles/Glyph';

import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import type vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import type vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkImageResliceMapper from '@kitware/vtk.js/Rendering/Core/ImageResliceMapper';
import vtkImageSlice from '@kitware/vtk.js/Rendering/Core/ImageSlice';
import type vtkRenderer from '@kitware/vtk.js/Rendering/Core/Renderer';
import type vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkWidgetManager from '@kitware/vtk.js/Widgets/Core/WidgetManager';
import vtkImplicitPlaneWidget from '@kitware/vtk.js/Widgets/Widgets3D/ImplicitPlaneWidget';
import type { Vec3 } from '../volume/VolumeStudy';

export type SnapAxis = 'X' | 'Y' | 'Z';

const AXIS_NORMALS: Record<SnapAxis, Vec3> = {
    X: [1, 0, 0],
    Y: [0, 1, 0],
    Z: [0, 0, 1],
};

/** Images and colour maps painted on the cut face (the "tissue lens"). */
export interface CutFaceSources {
    petImage: vtkImageData;
    petColor: vtkColorTransferFunction;
    ctImage?: vtkImageData;
    ctColor: vtkColorTransferFunction;
    /** Smallest voxel size (mm); used to lift the PET layer just above the CT layer. */
    spacing: number;
}

export interface ClippingPlaneTool {
    setImage(image: vtkImageData): void;
    setCutFaceSources(sources: CutFaceSources): void;
    setEnabled(enabled: boolean): void;
    setFlipped(flipped: boolean): void;
    setHandlesVisible(visible: boolean): void;
    snapToAxis(axis: SnapAxis): void;
    /** World position and unflipped normal. */
    getPlane(): { origin: Vec3; normal: Vec3 };
    /** The origin is kept inside the volume, so the plane can't end up out of reach. */
    setPlane(plane: { origin?: Vec3; normal?: Vec3 }): void;
    /** The axis the plane's normal lies along, or null when it is tilted. */
    getAxis(): SnapAxis | null;
    reset(): void;
    /** Where the line from `start` to `end` meets the cut face, or null if it isn't showing there. */
    pickCutFace(start: Vec3, end: Vec3, sample: (world: Vec3) => { pet?: number; ct?: number }): Vec3 | null;
    isEnabled(): boolean;
    isFlipped(): boolean;
    areHandlesVisible(): boolean;
    dispose(): void;
}

export function createClippingPlane(
    renderer: vtkRenderer,
    mapper: vtkVolumeMapper,
    onChange: () => void
): ClippingPlaneTool {
    const clipPlane = vtkPlane.newInstance();

    let widgetManager: ReturnType<typeof vtkWidgetManager.newInstance> | undefined;
    let widget: ReturnType<typeof vtkImplicitPlaneWidget.newInstance> | undefined;
    let viewWidget: ReturnType<NonNullable<typeof widgetManager>['addWidget']> | undefined;
    let stateSub: { unsubscribe(): void } | null | undefined;

    let currentImage: vtkImageData | undefined;
    let enabled = false;
    let flipped = false;
    let handlesVisible = true;
    let planeAttached = false;

    const attachPlane = () => {
        if (planeAttached) return;
        mapper.addClippingPlane(clipPlane);
        planeAttached = true;
    };

    const detachPlane = () => {
        if (!planeAttached) return;
        mapper.removeClippingPlane(clipPlane);
        planeAttached = false;
    };

    // Cut face: CT grayscale on the plane, PET colour layered just in front of it.
    const ctFacePlane = vtkPlane.newInstance();
    const petFacePlane = vtkPlane.newInstance();
    const ctFaceOpacity = vtkPiecewiseFunction.newInstance();
    const petFaceOpacity = vtkPiecewiseFunction.newInstance();
    const ctFace = vtkImageSlice.newInstance();
    const petFace = vtkImageSlice.newInstance();
    const ctFaceMapper = vtkImageResliceMapper.newInstance();
    const petFaceMapper = vtkImageResliceMapper.newInstance();
    for (const [faceMapper, face, plane, otf] of [
        [ctFaceMapper, ctFace, ctFacePlane, ctFaceOpacity],
        [petFaceMapper, petFace, petFacePlane, petFaceOpacity],
    ] as const) {
        faceMapper.setSlicePlane(plane);
        face.setMapper(faceMapper);
        face.setPickable(false);
        face.setVisibility(false);
        const prop = face.getProperty();
        prop.setInterpolationTypeToLinear();
        prop.setUseLookupTableScalarRange(true);
        prop.setPiecewiseFunction(0, otf);
        renderer.addViewProp(face);
    }

    let sources: CutFaceSources | undefined;
    let petColorSub: { unsubscribe(): void } | null | undefined;

    // Air is see-through on the CT face so the volume behind the cut still shows.
    const updateCtFaceOpacity = () => {
        ctFaceOpacity.removeAllPoints();
        ctFaceOpacity.addPoint(-1000, 0);
        ctFaceOpacity.addPoint(-600, 0);
        ctFaceOpacity.addPoint(-400, 1);
        ctFaceOpacity.addPoint(4000, 1);
    };

    // Over CT, low uptake is see-through (as in the 2D views); PET alone shows the whole body.
    const updatePetFaceOpacity = () => {
        if (!sources) return;
        const [lo, hi] = sources.petColor.getRange() as [number, number];
        const span = hi - lo || 1;
        petFaceOpacity.removeAllPoints();
        if (sources.ctImage) {
            petFaceOpacity.addPoint(lo, 0);
            petFaceOpacity.addPoint(lo + 0.1 * span, 0);
            petFaceOpacity.addPoint(lo + 0.4 * span, 1);
        } else {
            petFaceOpacity.addPoint(lo, 0);
            petFaceOpacity.addPoint(lo + 0.02 * span, 1);
        }
        petFaceOpacity.addPoint(hi, 1);
    };

    // Only draw the cut face when the camera is on the removed side, i.e. actually looking at the cut.
    const cameraSeesCut = () => {
        const camPos = renderer.getActiveCamera().getPosition();
        const o = clipPlane.getOrigin();
        const n = clipPlane.getNormal();
        return (camPos[0] - o[0]) * n[0] + (camPos[1] - o[1]) * n[1] + (camPos[2] - o[2]) * n[2] < 0;
    };

    const syncFaceVisibility = () => {
        const show = enabled && sources !== undefined && cameraSeesCut();
        ctFace.setVisibility(show && sources?.ctImage !== undefined);
        petFace.setVisibility(show);
    };

    const syncPlane = () => {
        if (!widget) return;
        const state = widget.getWidgetState();
        const origin = state.getOrigin() as Vec3;
        const normal = state.getNormal() as Vec3;

        clipPlane.setOrigin(...origin);
        const sign = flipped ? -1 : 1;
        const kept: Vec3 = [normal[0] * sign, normal[1] * sign, normal[2] * sign];
        clipPlane.setNormal(...kept);

        // The volume is kept on the +normal side, so the cut face is seen from the -normal side.
        const lift = 0.5 * (sources?.spacing ?? 1);
        ctFacePlane.setOrigin(...origin);
        ctFacePlane.setNormal(...kept);
        petFacePlane.setOrigin(origin[0] - kept[0] * lift, origin[1] - kept[1] * lift, origin[2] - kept[2] * lift);
        petFacePlane.setNormal(...kept);
        syncFaceVisibility();
    };

    const cameraSub = renderer.getActiveCamera().onModified(() => {
        if (enabled) syncFaceVisibility();
    });

    const syncVisibility = () => {
        if (!viewWidget || !widgetManager) return;
        const show = enabled && handlesVisible && currentImage !== undefined;
        viewWidget.setVisibility(show);
        if (show) {
            widgetManager.enablePicking();
        } else {
            widgetManager.disablePicking();
        }
    };

    const ensureWidget = () => {
        if (widget) return;
        widgetManager = vtkWidgetManager.newInstance();
        widgetManager.setRenderer(renderer);

        widget = vtkImplicitPlaneWidget.newInstance();
        viewWidget = widgetManager.addWidget(widget);
        const style = {
            active: {
                plane: { opacity: 0.1, color: [0.1, 0.6, 1.0] },
                normal: { opacity: 1, color: [0.1, 0.6, 1.0] },
                origin: { opacity: 1, color: [0.1, 0.6, 1.0] },
            },
            inactive: {
                plane: { opacity: 0.05, color: [0.2, 0.2, 0.2] },
                normal: { opacity: 1, color: [0.8, 0.2, 0.2] },
                origin: { opacity: 1, color: [0.8, 0.2, 0.2] },
            },
            static: {
                outline: { color: [0.2, 0.2, 0.2], opacity: 1 },
            },
        };
        for (const rep of viewWidget.getRepresentations()) {
            (rep as any).setRepresentationStyle?.(style);
            (rep as any).setOutlineVisible?.(false);
        }
        viewWidget.setVisibility(false);
        widgetManager.disablePicking();

        stateSub = widget.getWidgetState().onModified(() => {
            syncPlane();
            if (enabled) onChange();
        });
    };

    const initFromImage = (image: vtkImageData) => {
        if (!widget) return;
        const bounds = image.getBounds();
        const state = widget.getWidgetState();
        state.placeWidget(bounds);
        state.setOrigin([
            (bounds[0] + bounds[1]) / 2,
            (bounds[2] + bounds[3]) / 2,
            (bounds[4] + bounds[5]) / 2,
        ]);
        state.setNormal([0, 0, 1]);
    };

    return {
        setImage(image: vtkImageData) {
            currentImage = image;
            ensureWidget();
            initFromImage(image);
            syncPlane();
            syncVisibility();
        },

        setCutFaceSources(next: CutFaceSources) {
            if (!sources || sources.petColor !== next.petColor) {
                petColorSub?.unsubscribe();
                petColorSub = next.petColor.onModified(updatePetFaceOpacity);
            }
            sources = next;
            petFaceMapper.setInputData(next.petImage);
            petFace.getProperty().setRGBTransferFunction(0, next.petColor);
            if (next.ctImage) ctFaceMapper.setInputData(next.ctImage);
            ctFace.getProperty().setRGBTransferFunction(0, next.ctColor);
            updateCtFaceOpacity();
            updatePetFaceOpacity();
            syncPlane();
            syncFaceVisibility();
        },

        setEnabled(next: boolean) {
            enabled = next;
            if (enabled) {
                syncPlane();
                attachPlane();
            } else {
                detachPlane();
            }
            syncVisibility();
            syncFaceVisibility();
            onChange();
        },

        setFlipped(next: boolean) {
            flipped = next;
            syncPlane();
            if (enabled) onChange();
        },

        setHandlesVisible(visible: boolean) {
            handlesVisible = visible;
            syncVisibility();
            onChange();
        },

        snapToAxis(axis: SnapAxis) {
            widget?.getWidgetState().setNormal(AXIS_NORMALS[axis]);
            syncPlane();
            if (enabled) onChange();
        },

        reset() {
            if (!currentImage) return;
            initFromImage(currentImage);
            flipped = false;
            syncPlane();
            if (enabled) onChange();
        },

        getPlane() {
            const state = widget?.getWidgetState();
            return {
                origin: [...((state?.getOrigin() as Vec3 | undefined) ?? [0, 0, 0])] as Vec3,
                normal: [...((state?.getNormal() as Vec3 | undefined) ?? [0, 0, 1])] as Vec3,
            };
        },

        setPlane({ origin, normal }) {
            if (!widget || !currentImage) return;
            const b = currentImage.getBounds();
            const state = widget.getWidgetState();
            if (origin) state.setOrigin(origin.map((v, a) => Math.min(b[2 * a + 1], Math.max(b[2 * a], v))) as Vec3);
            if (normal) state.setNormal(normal);
            syncPlane();
            if (enabled) onChange();
        },

        getAxis() {
            const n = widget?.getWidgetState().getNormal() as Vec3 | undefined;
            if (!n) return 'Z';
            const length = Math.hypot(...n) || 1;
            const i = n.findIndex((c) => Math.abs(c) / length > 0.9999);
            return i < 0 ? null : (['X', 'Y', 'Z'] as const)[i];
        },

        pickCutFace(start, end, sample) {
            if (!enabled || !sources || !cameraSeesCut()) return null;
            const o = clipPlane.getOrigin();
            const n = clipPlane.getNormal();
            const dir = end.map((v, a) => v - start[a]);
            const along = dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2];
            if (Math.abs(along) < 1e-6) return null;
            const t = ((o[0] - start[0]) * n[0] + (o[1] - start[1]) * n[1] + (o[2] - start[2]) * n[2]) / along;
            if (t < 0 || t > 1) return null;
            const world = start.map((v, a) => v + dir[a] * t) as Vec3;
            const { pet, ct } = sample(world);
            const opacity = Math.max(
                pet === undefined ? 0 : petFaceOpacity.getValue(pet),
                ct === undefined ? 0 : ctFaceOpacity.getValue(ct)
            );
            return opacity >= 0.5 ? world : null;
        },

        isEnabled: () => enabled,
        isFlipped: () => flipped,
        areHandlesVisible: () => handlesVisible,

        dispose() {
            stateSub?.unsubscribe();
            petColorSub?.unsubscribe();
            cameraSub?.unsubscribe();
            detachPlane();
            if (widget && widgetManager) {
                widgetManager.removeWidget(widget);
                widgetManager.delete();
                widget.delete();
            }
            for (const face of [ctFace, petFace]) {
                renderer.removeViewProp(face);
                face.delete();
            }
            for (const obj of [ctFaceMapper, petFaceMapper, ctFacePlane, petFacePlane, ctFaceOpacity, petFaceOpacity]) obj.delete();
            clipPlane.delete();
        },
    };
}
