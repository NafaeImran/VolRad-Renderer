import '@kitware/vtk.js/Rendering/Profiles/Geometry';

import vtkAnnotatedCubeActor from '@kitware/vtk.js/Rendering/Core/AnnotatedCubeActor';
import vtkOrientationMarkerWidget from '@kitware/vtk.js/Interaction/Widgets/OrientationMarkerWidget';
import { Corners } from '@kitware/vtk.js/Interaction/Widgets/OrientationMarkerWidget/Constants';
import type vtkRenderer from '@kitware/vtk.js/Rendering/Core/Renderer';
import type vtkRenderWindowInteractor from '@kitware/vtk.js/Rendering/Core/RenderWindowInteractor';
import type { Vec3 } from '../volume/VolumeStudy';

export type AxisView = '+X' | '-X' | '+Y' | '-Y' | '+Z' | '-Z';

export interface OrientationCube {
    setVisible(visible: boolean): void;
    isVisible(): boolean;
    updateOrientation(): void;
    dispose(): void;
}

//camera offset direction and up vector for each axis face
export const AXIS_VIEWS: Record<AxisView, { dir: Vec3; viewUp: Vec3; label: string }> = {
    '+X': { dir: [1, 0, 0],  viewUp: [0, 0, 1],  label: '+X (Left)' },
    '-X': { dir: [-1, 0, 0], viewUp: [0, 0, 1],  label: '-X (Right)' },
    '+Y': { dir: [0, 1, 0],  viewUp: [0, 0, 1],  label: '+Y (Posterior)' },
    '-Y': { dir: [0, -1, 0], viewUp: [0, 0, 1],  label: '-Y (Anterior)' },
    '+Z': { dir: [0, 0, 1],  viewUp: [0, -1, 0], label: '+Z (Superior)' },
    '-Z': { dir: [0, 0, -1], viewUp: [0, -1, 0], label: '-Z (Inferior)' },
};

//create the 3D +/-X, +/-Y, +/-Z annotated cube locked to the bottom-right corner
export function createOrientationCube(
    interactor: vtkRenderWindowInteractor,
    parentRenderer: vtkRenderer
): OrientationCube {
    const cube = vtkAnnotatedCubeActor.newInstance();

    cube.setDefaultStyle({
        fontStyle: 'bold',
        fontFamily: 'Arial',
        fontColor: '#0f0f0f',
        fontSizeScale: (res) => res / 2.6,
        faceColor: '#f2f2f2',
        edgeThickness: 0.08,
        edgeColor: '#606060',
        resolution: 400,
    });

    //label each face with +/-X, +/-Y, +/-Z and keep letters upright in +Z-up space
    cube.setXPlusFaceProperty({ text: '+X', faceRotation: 90, faceColor: '#e8f0fe' });
    cube.setXMinusFaceProperty({ text: '-X', faceRotation: -90, faceColor: '#e8f0fe' });
    cube.setYPlusFaceProperty({ text: '+Y', faceRotation: 180, faceColor: '#fef3e2' });
    cube.setYMinusFaceProperty({ text: '-Y', faceRotation: 0, faceColor: '#fef3e2' });
    cube.setZPlusFaceProperty({ text: '+Z', faceRotation: 0, faceColor: '#e6f4ea' });
    cube.setZMinusFaceProperty({ text: '-Z', faceRotation: 180, faceColor: '#e6f4ea' });

    const widget = vtkOrientationMarkerWidget.newInstance({
        actor: cube,
        interactor,
        parentRenderer,
        viewportCorner: Corners.BOTTOM_RIGHT,
        viewportSize: 0.16,
        minPixelSize: 90,
        maxPixelSize: 140,
    });

    let visible = true;
    widget.setEnabled(true);
    widget.updateMarkerOrientation();

    return {
        setVisible(next: boolean) {
            visible = next;
            widget.setEnabled(next);
            if (next) widget.updateMarkerOrientation();
        },
        isVisible: () => visible,
        updateOrientation() {
            if (visible) widget.updateMarkerOrientation();
        },
        dispose() {
            widget.setEnabled(false);
            widget.delete();
            cube.delete();
        },
    };
}
