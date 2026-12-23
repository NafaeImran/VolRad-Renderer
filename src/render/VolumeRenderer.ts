import '@kitware/vtk.js/Rendering/Profiles/Volume';

import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume';
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import type vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import { BlendMode } from '@kitware/vtk.js/Rendering/Core/VolumeMapper/Constants';


import { worldBounds, type VolumeStudy } from '../volume/VolumeStudy';
import { toImageData } from './toImageData';



import {
    COLOR_MAPS,
    CT_COLOR_MAPS,
    defaultOpacity,
    defaultCtColor,
    defaultCtOpacity,
    applyColor,
    applyOpacity,
} from './transferFunctions';
import { ctFuser } from '../Tools/ct_fuser';
import { clampAlpha, computeFusionWeights } from '../Tools/fusion_blend';


export class VolumeRenderer {

    private grw: vtkGenericRenderWindow;
    private mapper: vtkVolumeMapper;
    private volume: vtkVolume;
    private colorTransferFunction: vtkColorTransferFunction;
    private opacityTransferFunction: vtkPiecewiseFunction;
    private ctColorTransferFunction: vtkColorTransferFunction;
    private ctOpacityTransferFunction: vtkPiecewiseFunction;
    private imageData?: vtkImageData;
    private study?: VolumeStudy;
    private currentCmap?: string;
    private fused = false;
    private petVisible = true;
    private ctVisible = true;
    private fusionAlpha = 0.5;

    constructor(container: HTMLElement) { 
        this.grw = vtkGenericRenderWindow.newInstance({
            background: [1.0, 1.0, 1.0],
        });

        this.grw.setContainer(container);
        this.grw.resize();

        new ResizeObserver(() => this.grw?.resize()).observe(container);

        this.mapper = vtkVolumeMapper.newInstance();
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
        prop.setAmbient(0.25);
        prop.setDiffuse(0.75);
        prop.setSpecular(0.2);


    }

    setStudy(study: VolumeStudy) {
        this.study = study;

        const fusedImage = study.ct ? ctFuser(study) : undefined;
        this.fused = fusedImage !== undefined;
        const newImage = fusedImage ?? toImageData(study.pet);

        this.mapper.setInputData(newImage);
        this.imageData?.delete();
        this.imageData = newImage;

        const minSpacing = Math.min(...study.pet.geometry.spacing);
        this.mapper.setSampleDistance(minSpacing * 0.5);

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

            applyColor(defaultCtColor(), this.ctColorTransferFunction);
            applyOpacity(defaultCtOpacity(), this.ctOpacityTransferFunction);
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
        applyOpacity(defaultOpacity([low, high]), this.opacityTransferFunction);
        this.updateComponentWeights();
        this.resetCamera();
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

    resetCamera() {
        const renderer = this.grw.getRenderer();
        const camera = renderer.getActiveCamera();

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
        camera.setPosition(cx, cy - 1, cz);
        camera.setViewUp(0, 0, 1);
        renderer.resetCamera();
    }


    render(): void {
        this.grw.getRenderWindow().render();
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

    setCtColorMap(name: string, rerender = false): void {
        const cmap = CT_COLOR_MAPS.find((p) => p.name === name);
        if (cmap) {
            applyColor(cmap.build(this.study?.ct?.range || [-1000, 1000]), this.ctColorTransferFunction);
        }
        if (rerender) this.render();
    }

    setRenderMode(mode: 'MIP' | 'Composite', rerender = true): void {
        const renderer = this.grw.getRenderer();
        switch (mode) {
            case 'MIP':
                this.mapper.setBlendMode(BlendMode.MAXIMUM_INTENSITY_BLEND);
                break;
            case 'Composite':
                this.mapper.setBlendMode(BlendMode.COMPOSITE_BLEND);
                break;
        }
        if (rerender) this.render();
    }

    setShading(enabled: boolean, rerender = true): void {
        const prop = this.volume.getProperty();
        prop.setShade(enabled);
        if (rerender) this.render();
    }


}


