import '@kitware/vtk.js/Rendering/Profiles/Geometry';
import '@kitware/vtk.js/Rendering/Profiles/Glyph';

import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane';
import type vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import type vtkRenderer from '@kitware/vtk.js/Rendering/Core/Renderer';
import type vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkWidgetManager from '@kitware/vtk.js/Widgets/Core/WidgetManager';
import vtkImageCroppingWidget from '@kitware/vtk.js/Widgets/Widgets3D/ImageCroppingWidget';
import type { Vec3 } from '../volume/VolumeStudy';

export interface CroppingBoxTool {
    setImage(image: vtkImageData): void;
    setCropEnabled(enabled: boolean): void;
    setHandlesVisible(visible: boolean): void;
    reset(): void;
    isCropEnabled(): boolean;
    areHandlesVisible(): boolean;
    dispose(): void;
}

//create a 3D interactive cropping box widget backed by 6 GPU clipping planes
export function createCroppingBox(
    renderer: vtkRenderer,
    mapper: vtkVolumeMapper,
    onChange: () => void
): CroppingBoxTool {
    const widgetManager = vtkWidgetManager.newInstance();
    widgetManager.setRenderer(renderer);

    const widget = vtkImageCroppingWidget.newInstance();
    //keep only the 6 face handles enabled so the box stays uncluttered
    widget.setFaceHandlesEnabled(true);
    widget.setEdgeHandlesEnabled(false);
    widget.setCornerHandlesEnabled(false);

    const viewWidget = widgetManager.addWidget(widget);
    viewWidget?.setVisibility(false);
    widgetManager.disablePicking();

    //6 reusable clipping planes: iMin, iMax, jMin, jMax, kMin, kMax
    const planes = Array.from({ length: 6 }, () => vtkPlane.newInstance());

    let currentImage: vtkImageData | undefined;
    let cropEnabled = false;
    let handlesVisible = true;
    let planesAttached = false;

    const attachPlanes = () => {
        if (planesAttached) return;
        for (const p of planes) mapper.addClippingPlane(p);
        planesAttached = true;
    };

    const detachPlanes = () => {
        if (!planesAttached) return;
        for (const p of planes) mapper.removeClippingPlane(p);
        planesAttached = false;
    };

    //convert index-space cropping planes [iMin, iMax, jMin, jMax, kMin, kMax] into 6 world-space vtkPlanes
    const syncPlanes = () => {
        if (!currentImage) return;
        const [iMin, iMax, jMin, jMax, kMin, kMax] = widget
            .getWidgetState()
            .getCroppingPlanes()
            .getPlanes();

        const d = currentImage.getDirection();
        const u: Vec3 = [d[0], d[1], d[2]];
        const v: Vec3 = [d[3], d[4], d[5]];
        const w: Vec3 = [d[6], d[7], d[8]];

        const pMin = currentImage.indexToWorld([iMin, jMin, kMin]) as Vec3;
        const pMax = currentImage.indexToWorld([iMax, jMax, kMax]) as Vec3;

        //normals point inward toward the kept interior of the box
        planes[0].setOrigin(...pMin);
        planes[0].setNormal(u[0], u[1], u[2]);

        planes[1].setOrigin(...pMax);
        planes[1].setNormal(-u[0], -u[1], -u[2]);

        planes[2].setOrigin(...pMin);
        planes[2].setNormal(v[0], v[1], v[2]);

        planes[3].setOrigin(...pMax);
        planes[3].setNormal(-v[0], -v[1], -v[2]);

        planes[4].setOrigin(...pMin);
        planes[4].setNormal(w[0], w[1], w[2]);

        planes[5].setOrigin(...pMax);
        planes[5].setNormal(-w[0], -w[1], -w[2]);
    };

    const syncVisibility = () => {
        const showWidget = cropEnabled && handlesVisible && currentImage !== undefined;
        viewWidget?.setVisibility(showWidget);
        if (showWidget) {
            widgetManager.enablePicking();
        } else {
            widgetManager.disablePicking();
        }
    };

    const sub = widget
        .getWidgetState()
        .getCroppingPlanes()
        .onModified(() => {
            syncPlanes();
            if (cropEnabled) onChange();
        });

    return {
        setImage(image: vtkImageData) {
            currentImage = image;
            widget.copyImageDataDescription(image);
            syncPlanes();
            syncVisibility();
        },
        setCropEnabled(enabled: boolean) {
            cropEnabled = enabled;
            if (enabled) {
                syncPlanes();
                attachPlanes();
            } else {
                detachPlanes();
            }
            syncVisibility();
            onChange();
        },
        setHandlesVisible(visible: boolean) {
            handlesVisible = visible;
            syncVisibility();
            onChange();
        },
        reset() {
            if (!currentImage) return;
            widget.copyImageDataDescription(currentImage);
            syncPlanes();
            onChange();
        },
        isCropEnabled: () => cropEnabled,
        areHandlesVisible: () => handlesVisible,
        dispose() {
            sub?.unsubscribe();
            detachPlanes();
            widgetManager.removeWidget(widget);
            widgetManager.delete();
            widget.delete();
            for (const p of planes) p.delete();
        },
    };
}
