import type vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import type vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';




export interface ColorPoint {
    x: number, r: number, g: number, b: number;
}

export interface ColorStop {
    t: number;
    r: number;
    g: number;
    b: number;
}

export interface OpacityPoint {
    x: number, a: number;
}


export interface ColorMap {
    name: string;
    stops: ColorStop[];
    build: (range: [number, number]) => ColorPoint[];
}

function makeColorMap(name: string, stops: ColorStop[]): ColorMap {
    return {
        name,
        stops,
        build: (range) => stops.map((s) => ({ x: at(range, s.t), r: s.r, g: s.g, b: s.b })),
    };
}

export const COLOR_MAPS: ColorMap[] = [
    makeColorMap('Hot Iron', [
        { t: 0.0,  r: 0,   g: 0,    b: 0 },
        { t: 0.25, r: 0.6, g: 0,    b: 0 },
        { t: 0.5,  r: 1,   g: 0.5,  b: 0 },
        { t: 0.75, r: 1,   g: 0.85, b: 0.2 },
        { t: 1.0,  r: 1,   g: 1,    b: 1 },
    ]),
    makeColorMap('GrayScale', [
        { t: 0.0, r: 0, g: 0, b: 0 },
        { t: 1.0, r: 1, g: 1, b: 1 },
    ]),
    makeColorMap('Inverted Grayscale', [
        { t: 0.0, r: 1, g: 1, b: 1 },
        { t: 1.0, r: 0, g: 0, b: 0 },
    ]),
    makeColorMap('Rainbow', [
        { t: 0.0, r: 0, g: 0, b: 1 },
        { t: 0.2, r: 0, g: 1, b: 1 },
        { t: 0.4, r: 0, g: 1, b: 0 },
        { t: 0.6, r: 1, g: 1, b: 0 },
        { t: 0.8, r: 1, g: 0, b: 0 },
        { t: 1.0, r: 1, g: 0, b: 1 },
    ]),
    makeColorMap('Viridis', [
        { t: 0.0,  r: 0.267, g: 0.005, b: 0.329 },
        { t: 0.25, r: 0.230, g: 0.322, b: 0.546 },
        { t: 0.5,  r: 0.128, g: 0.567, b: 0.551 },
        { t: 0.75, r: 0.369, g: 0.789, b: 0.383 },
        { t: 1.0,  r: 0.993, g: 0.906, b: 0.144 },
    ]),
    makeColorMap('Plasma', [
        { t: 0.0,  r: 0.050, g: 0.030, b: 0.528 },
        { t: 0.25, r: 0.494, g: 0.012, b: 0.658 },
        { t: 0.5,  r: 0.798, g: 0.280, b: 0.470 },
        { t: 0.75, r: 0.973, g: 0.580, b: 0.254 },
        { t: 1.0,  r: 0.940, g: 0.975, b: 0.131 },
    ]),
    makeColorMap('Inferno', [
        { t: 0.0,  r: 0.001, g: 0.000, b: 0.014 },
        { t: 0.25, r: 0.341, g: 0.062, b: 0.429 },
        { t: 0.5,  r: 0.735, g: 0.216, b: 0.330 },
        { t: 0.75, r: 0.978, g: 0.558, b: 0.035 },
        { t: 1.0,  r: 0.988, g: 0.998, b: 0.645 },
    ]),
    makeColorMap('NIH / PET-20', [
        { t: 0.0,  r: 0.0,  g: 0.0,  b: 0.0 },
        { t: 0.15, r: 0.12, g: 0.0,  b: 0.55 },
        { t: 0.32, r: 0.0,  g: 0.55, b: 0.95 },
        { t: 0.5,  r: 0.0,  g: 0.82, b: 0.25 },
        { t: 0.68, r: 0.95, g: 0.90, b: 0.0 },
        { t: 0.84, r: 1.0,  g: 0.35, b: 0.0 },
        { t: 1.0,  r: 1.0,  g: 1.0,  b: 1.0 },
    ]),
    makeColorMap('Cool-to-Warm', [
        { t: 0.0,  r: 0.230, g: 0.299, b: 0.754 },
        { t: 0.25, r: 0.553, g: 0.690, b: 0.996 },
        { t: 0.5,  r: 0.865, g: 0.865, b: 0.865 },
        { t: 0.75, r: 0.957, g: 0.600, b: 0.478 },
        { t: 1.0,  r: 0.706, g: 0.016, b: 0.150 },
    ]),
];
    

const at = (range: [number, number], t: number) => range[0] + (t * (range[1] - range[0]));


export function applyColor(points: ColorPoint[], colorTransferFunction: vtkColorTransferFunction) {
    colorTransferFunction.removeAllPoints();
    for (const c of points)
        colorTransferFunction.addRGBPoint(c.x, c.r, c.g, c.b);
}

export function applyOpacity(points: OpacityPoint[], opacityTransferFunction: vtkPiecewiseFunction) {
    opacityTransferFunction.removeAllPoints();
    for (const o of points)
        opacityTransferFunction.addPoint(o.x, o.a);
}

export const defaultOpacity = (range: [number, number]) =>  [
                {x: at(range, 0.0), a: 0},
                {x: at(range, 0.03), a: 0.01},
                {x: at(range, 0.2), a: 0.01},
                {x: at(range, 0.3), a: 0.6},
                {x: at(range, 1.0), a: 0.9},
            ];

export const defaultCtColor = (range: [number, number] = [-1000, 1000]): ColorPoint[] => [
    { x: at(range, 0.0),  r: 0.0,  g: 0.0,  b: 0.0 },
    { x: at(range, 0.3),  r: 0.2,  g: 0.2,  b: 0.2 },
    { x: at(range, 0.5),  r: 0.55, g: 0.55, b: 0.55 },
    { x: at(range, 0.65), r: 0.85, g: 0.85, b: 0.85 },
    { x: at(range, 1.0),  r: 1.0,  g: 1.0,  b: 1.0 },
];

export const CT_COLOR_MAPS: ColorMap[] = [
    {
        name: 'Grayscale',
        build: (range) => defaultCtColor(range),
    },
    {
        name: 'Cool Blue',
        build: (range) => [
            { x: at(range, 0.0),  r: 0.0,  g: 0.0,  b: 0.0 },
            { x: at(range, 0.3),  r: 0.08, g: 0.16, b: 0.30 },
            { x: at(range, 0.5),  r: 0.25, g: 0.48, b: 0.72 },
            { x: at(range, 0.65), r: 0.65, g: 0.82, b: 0.95 },
            { x: at(range, 1.0),  r: 0.95, g: 0.98, b: 1.0 },
        ],
    },
    {
        name: 'Bone',
        build: (range) => [
            { x: at(range, 0.0),  r: 0.0,  g: 0.0,  b: 0.0 },
            { x: at(range, 0.35), r: 0.35, g: 0.18, b: 0.15 },
            { x: at(range, 0.52), r: 0.72, g: 0.45, b: 0.36 },
            { x: at(range, 0.65), r: 0.92, g: 0.86, b: 0.72 },
            { x: at(range, 1.0),  r: 1.0,  g: 1.0,  b: 0.96 },
        ],
    },
    {
        name: 'Inverted Grayscale',
        build: (range) => [
            { x: at(range, 0.0),  r: 1.0,  g: 1.0,  b: 1.0 },
            { x: at(range, 0.3),  r: 0.8,  g: 0.8,  b: 0.8 },
            { x: at(range, 0.5),  r: 0.45, g: 0.45, b: 0.45 },
            { x: at(range, 0.65), r: 0.15, g: 0.15, b: 0.15 },
            { x: at(range, 1.0),  r: 0.0,  g: 0.0,  b: 0.0 },
        ],
    },
];

export const defaultCtOpacity = (): OpacityPoint[] => [
    { x: -1000, a: 0.0 },
    { x: -500,  a: 0.0 },
    { x: -100,  a: 0.02 },
    { x: 100,   a: 0.05 },
    { x: 300,   a: 0.2 },
    { x: 1000,  a: 0.45 },
];
