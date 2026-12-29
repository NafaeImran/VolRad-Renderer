import vtkPiecewiseGaussianWidget from '@kitware/vtk.js/Interaction/Widgets/PiecewiseGaussianWidget';
import type { VolumeChannel } from '../volume/VolumeStudy';
import type { OpacityPoint } from '../render/transferFunctions';
import type { Gaussian } from '../state/serialization';
import { fitHumps, sampleCurve } from './curveFit';
import type vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import type vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction'; 

export interface OpacityEditor {
    refresh(): void;
    /** Re-map the edited curve onto a new scalar range, keeping the user's Gaussians. */
    setRange(range: [number, number]): void;
    /** true: full opacity over the whole range, so a MIP shows the plain colour map. false: put the previous curve back. */
    setFlat(flat: boolean): void;
    isFlat(): boolean;
    /** The user's curve (the one behind a flat one), or null while a showCurve curve is untouched. */
    getGaussians(): Gaussian[] | null;
    setGaussians(gaussians: Gaussian[]): void;
    /** While locked, something else owns the opacity: the editor keeps its curve but doesn't apply it. Unlocking applies it again. */
    setLocked(locked: boolean): void;
    /** Draw a curve that was applied elsewhere (CT window/level). Editing then starts from a close fit of it. */
    showCurve(points: OpacityPoint[]): void;
    dispose(): void;
}

export type GaussianSpec = [position: number, height: number, width: number, xBias: number, yBias: number];

const EDITOR_HEIGHT = 150;
const CURVE_SAMPLES = 256;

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
    const widget = vtkPiecewiseGaussianWidget.newInstance({numberOfBins: 256, size: [326, EDITOR_HEIGHT]});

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

    let locked = false;
    let showing = false;
    const apply = () => {
        if (locked || showing) return;
        widget.applyOpacity(otf, effectiveRange);
        onChange();
    };
    // Whether the curve on screen is still the one from showCurve.
    let isShownCurve = false;
    widget.onOpacityChange(() => {
        isShownCurve = showing;
        apply();
    });
    apply();

    // The widget draws at a fixed pixel size, so follow the card's width (0 while the card is folded).
    const resizer = new ResizeObserver(() => {
        const width = Math.floor(container.clientWidth);
        if (width <= 0) return;
        widget.setSize(width, EDITOR_HEIGHT);
        widget.render();
    });
    resizer.observe(container);

    let curveBeforeFlat: ReturnType<typeof widget.getGaussians> | undefined;

    return {
        refresh() {
            widget.render();
        },
        setRange(range: [number, number]) {
            effectiveRange = range;
            apply();
        },
        setFlat(flat: boolean) {
            if (flat) {
                curveBeforeFlat ??= widget.getGaussians().map((g) => ({ ...g }));
                widget.setGaussians([{ position: 0.5, height: 1, width: 1, xBias: 0, yBias: 2 }]);
            } else if (curveBeforeFlat) {
                widget.setGaussians(curveBeforeFlat);
                curveBeforeFlat = undefined;
            }
            widget.render();
        },
        isFlat: () => curveBeforeFlat !== undefined,
        getGaussians() {
            if (isShownCurve) return null;
            return (curveBeforeFlat ?? widget.getGaussians()).map(({ position, height, width, xBias, yBias }) => ({
                position, height, width, xBias, yBias,
            }));
        },
        setGaussians(gaussians: Gaussian[]) {
            curveBeforeFlat = undefined;
            widget.setGaussians(gaussians.map((g) => ({ ...g })));
            widget.render();
        },
        setLocked(next: boolean) {
            if (locked === next) return;
            locked = next;
            apply();
        },
        showCurve(points: OpacityPoint[]) {
            const opacities = sampleCurve(points, effectiveRange, CURVE_SAMPLES);
            showing = true;
            widget.setGaussians(fitHumps(sampleCurve(points, effectiveRange, 64)));
            showing = false;
            // Draw the exact curve until the user drags a handle, which recomputes it from the humps.
            widget.set({ opacities }, true);
            widget.render();
        },
        dispose() {
            resizer.disconnect();
            // No widget.delete(): it wipes the widget's state while its histogram workers may still be
            // running, and their callback then spins forever on the emptied histogram (vtk.js 38).
            widget.unbindMouseListeners();
            container.innerHTML = '';
        }}
}