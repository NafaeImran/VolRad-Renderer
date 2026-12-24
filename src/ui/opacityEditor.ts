import vtkPiecewiseGaussianWidget from '@kitware/vtk.js/Interaction/Widgets/PiecewiseGaussianWidget';
import type { VolumeChannel } from '../volume/VolumeStudy';
import type vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import type vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction'; 

export interface OpacityEditor {
    refresh(): void;
    /** Re-map the edited curve onto a new scalar range, keeping the user's Gaussians. */
    setRange(range: [number, number]): void;
    dispose(): void;
}

export type GaussianSpec = [position: number, height: number, width: number, xBias: number, yBias: number];

export function createOpacityEditor(
    container: HTMLElement,
    channel: VolumeChannel,
    ctf: vtkColorTransferFunction,
    otf: vtkPiecewiseFunction,
    onChange: () => void,
    initialGaussian: GaussianSpec = [0.6, 0.8, 0.3, 0.0, 0.0],
    displayRange?: [number, number],
): OpacityEditor {
    let effectiveRange = displayRange ?? channel.range;
    const widget = vtkPiecewiseGaussianWidget.newInstance({numberOfBins: 256, size: [326, 150]});

    widget.updateStyle({
    backgroundColor: 'rgba(255, 255, 255, 1)',
    histogramColor: 'rgba(0, 0, 0, 0.15)',
    strokeColor: 'rgb(15, 15, 15)',
    activeColor: 'rgb(242, 140, 40)',
    handleColor: 'rgb(6, 95, 212)',
    buttonFillColor: 'rgba(242, 242, 242, 1)',
    buttonStrokeColor: 'rgba(15, 15, 15, 1)',
    });

    widget.setDataArray(channel.scalars);
    widget.setColorTransferFunction(ctf);

    widget.addGaussian(...initialGaussian);
    widget.setContainer(container);
    widget.bindMouseListeners();

    widget.onOpacityChange(() => {
        widget.applyOpacity(otf, effectiveRange);
        onChange();
    });

    widget.applyOpacity(otf, effectiveRange);
    onChange();

    return {
        refresh() {
            widget.render();
        },
        setRange(range: [number, number]) {
            effectiveRange = range;
            widget.applyOpacity(otf, effectiveRange);
            onChange();
        },
        dispose() {
            // No widget.delete(): it wipes the widget's state while its histogram workers may still be
            // running, and their callback then spins forever on the emptied histogram (vtk.js 38).
            widget.unbindMouseListeners();
            container.innerHTML = '';
        }}
}