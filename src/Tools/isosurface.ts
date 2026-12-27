import '@kitware/vtk.js/Rendering/Profiles/Geometry';

import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkImageMarchingCubes from '@kitware/vtk.js/Filters/General/ImageMarchingCubes';
import type vtkRenderer from '@kitware/vtk.js/Rendering/Core/Renderer';
import type vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';

import type { Vec3, VolumeChannel, VolumeStudy } from '../volume/VolumeStudy';

export type IsoChannel = 'PET' | 'CT';
export type IsoRepresentation = 'surface' | 'wireframe';

export interface IsoContour {
    id: number;
    channel: IsoChannel;
    value: number;
    units: string;
    color: string;
    opacity: number;
    representation: IsoRepresentation;
    visible: boolean;
    triangles: number;
    /** 1 = full resolution; 2 = every 2×2×2 block averaged first, and so on. */
    downsample: number;
}

export type IsoContourStyle = Partial<Pick<IsoContour, 'color' | 'opacity' | 'representation' | 'visible'>>;

export interface IsosurfaceTool {
    setStudy(study: VolumeStudy): void;
    hasChannel(channel: IsoChannel): boolean;
    getChannel(channel: IsoChannel): VolumeChannel | undefined;
    /** Runs marching cubes; resolves to null if the value gives no surface. */
    add(channel: IsoChannel, value: number): Promise<IsoContour | null>;
    update(id: number, style: IsoContourStyle): void;
    remove(id: number): void;
    clear(): void;
    list(): readonly IsoContour[];
}

/** Largest grid marching cubes runs on; bigger volumes are block-averaged down to fit. */
const VOXEL_BUDGET = 6_000_000;

const PALETTE = ['#00a6d6', '#e0457b', '#5fb33b', '#f0a202', '#7b5cd6', '#2ec4b6'];
const CT_BONE_COLOR = '#e8dfc8';

/** Smallest whole-number factor that brings the grid under the voxel budget. */
export function chooseDownsampleFactor(dims: Vec3, budget = VOXEL_BUDGET): number {
    let f = 1;
    while (Math.floor(dims[0] / f) * Math.floor(dims[1] / f) * Math.floor(dims[2] / f) > budget) f++;
    return f;
}

/** Average each f×f×f block into one voxel (trailing partial blocks are dropped). */
export function downsampleScalars(
    scalars: ArrayLike<number>,
    dims: Vec3,
    f: number
): { scalars: Float32Array; dims: Vec3 } {
    if (f <= 1) return { scalars: Float32Array.from(scalars), dims: [...dims] as Vec3 };
    const out: Vec3 = [Math.floor(dims[0] / f), Math.floor(dims[1] / f), Math.floor(dims[2] / f)];
    const result = new Float32Array(out[0] * out[1] * out[2]);
    const sliceSize = dims[0] * dims[1];
    const norm = 1 / (f * f * f);
    let o = 0;
    for (let k = 0; k < out[2]; k++)
        for (let j = 0; j < out[1]; j++)
            for (let i = 0; i < out[0]; i++) {
                let sum = 0;
                for (let dk = 0; dk < f; dk++) {
                    const zOff = (k * f + dk) * sliceSize;
                    for (let dj = 0; dj < f; dj++) {
                        const rowOff = zOff + (j * f + dj) * dims[0] + i * f;
                        for (let di = 0; di < f; di++) sum += scalars[rowOff + di];
                    }
                }
                result[o++] = sum * norm;
            }
    return { scalars: result, dims: out };
}

/** Starting iso-value: a PET lesion shell at SUV 4, or the CT bone surface at 300 HU. */
export function defaultIsoValue(channel: IsoChannel, data: VolumeChannel): number {
    const [lo, hi] = data.range;
    if (channel === 'CT') return Math.min(300, hi);
    if (data.units === 'SUVbw') return hi > 4 ? 4 : Number((lo + (hi - lo) * 0.5).toFixed(2));
    return Number((lo + (hi - lo) * 0.25).toPrecision(3));
}

const hexToRgb = (hex: string): [number, number, number] => {
    const n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

interface Downsampled {
    image: vtkImageData;
    factor: number;
    /** Maps the marching-cubes output (unrotated mm from the channel origin) to world space. */
    toWorld(p: Vec3, out: Vec3): void;
    rotate(n: Vec3, out: Vec3): void;
}

/**
 * vtk.js's marching cubes ignores the image's direction matrix: it outputs origin + index × spacing.
 * So it runs on an axis-aligned grid in mm, and the result is moved into world space afterwards
 * using the channel's own index-to-world mapping (PET and CT are on different grids).
 */
function prepareChannel(channel: VolumeChannel): Downsampled {
    const { dimensions, spacing, origin, direction } = channel.geometry;
    const factor = chooseDownsampleFactor(dimensions);
    const { scalars, dims } = downsampleScalars(channel.scalars, dimensions, factor);

    const image = vtkImageData.newInstance();
    image.setDimensions(dims);
    image.setSpacing(spacing.map((s) => s * factor) as Vec3);
    // A block's average sits at its centre, half a block in from the block's first voxel.
    image.setOrigin(spacing.map((s) => ((factor - 1) / 2) * s) as Vec3);
    image.getPointData().setScalars(
        vtkDataArray.newInstance({ name: 'scalars', numberOfComponents: 1, values: scalars })
    );

    const reference = vtkImageData.newInstance();
    reference.setDimensions(dimensions);
    reference.setSpacing(spacing);
    reference.setOrigin(origin);
    reference.setDirection(new Float32Array(direction));

    // World-space direction of each grid axis, for turning normals.
    const zero = reference.indexToWorld([0, 0, 0], [0, 0, 0]) as Vec3;
    const axes = [0, 1, 2].map((a) => {
        const idx: Vec3 = [0, 0, 0];
        idx[a] = 1;
        const w = reference.indexToWorld(idx, [0, 0, 0]) as Vec3;
        const len = Math.hypot(w[0] - zero[0], w[1] - zero[1], w[2] - zero[2]) || 1;
        return [(w[0] - zero[0]) / len, (w[1] - zero[1]) / len, (w[2] - zero[2]) / len];
    });

    const idx: Vec3 = [0, 0, 0];
    return {
        image,
        factor,
        toWorld(p, out) {
            idx[0] = p[0] / spacing[0];
            idx[1] = p[1] / spacing[1];
            idx[2] = p[2] / spacing[2];
            reference.indexToWorld(idx, out);
        },
        rotate(n, out) {
            for (let c = 0; c < 3; c++) out[c] = n[0] * axes[0][c] + n[1] * axes[1][c] + n[2] * axes[2][c];
        },
    };
}

function toWorldSpace(poly: vtkPolyData, grid: Downsampled): void {
    const points = poly.getPoints().getData() as Float32Array;
    const p: Vec3 = [0, 0, 0];
    const w: Vec3 = [0, 0, 0];
    for (let i = 0; i < points.length; i += 3) {
        p[0] = points[i]; p[1] = points[i + 1]; p[2] = points[i + 2];
        grid.toWorld(p, w);
        points[i] = w[0]; points[i + 1] = w[1]; points[i + 2] = w[2];
    }
    poly.getPoints().modified();

    const normalArray = poly.getPointData().getNormals();
    if (!normalArray) return;
    const normals = normalArray.getData() as Float32Array;
    for (let i = 0; i < normals.length; i += 3) {
        p[0] = normals[i]; p[1] = normals[i + 1]; p[2] = normals[i + 2];
        grid.rotate(p, w);
        normals[i] = w[0]; normals[i + 1] = w[1]; normals[i + 2] = w[2];
    }
    normalArray.modified();
    poly.modified();
}

/** Marching-cubes surfaces of the PET or CT channel, drawn as actors over the volume. */
export function createIsosurfaceTool(renderer: vtkRenderer, render: () => void): IsosurfaceTool {
    let study: VolumeStudy | undefined;
    let nextId = 1;
    let studyToken = 0;
    const grids = new Map<IsoChannel, Downsampled>();
    const contours = new Map<number, { info: IsoContour; actor: vtkActor; mapper: vtkMapper }>();

    const channelData = (channel: IsoChannel) => (channel === 'PET' ? study?.pet : study?.ct);

    const applyStyle = (entry: { info: IsoContour; actor: vtkActor }) => {
        const { info, actor } = entry;
        const prop = actor.getProperty();
        prop.setColor(...hexToRgb(info.color));
        prop.setOpacity(info.opacity);
        if (info.representation === 'wireframe') prop.setRepresentationToWireframe();
        else prop.setRepresentationToSurface();
        actor.setVisibility(info.visible);
    };

    const removeEntry = (id: number) => {
        const entry = contours.get(id);
        if (!entry) return;
        renderer.removeActor(entry.actor);
        entry.mapper.getInputData()?.delete();
        entry.mapper.delete();
        entry.actor.delete();
        contours.delete(id);
    };

    const clear = () => {
        for (const id of [...contours.keys()]) removeEntry(id);
    };

    return {
        setStudy(next) {
            clear();
            for (const g of grids.values()) g.image.delete();
            grids.clear();
            study = next;
            studyToken++;
        },

        hasChannel: (channel) => channelData(channel) !== undefined,
        getChannel: channelData,

        async add(channel, value) {
            const data = channelData(channel);
            if (!data) return null;
            const token = studyToken;
            await nextFrame(); // let the "computing" status paint before the heavy work
            if (token !== studyToken) return null;

            let grid = grids.get(channel);
            if (!grid) {
                grid = prepareChannel(data);
                grids.set(channel, grid);
            }

            const mc = vtkImageMarchingCubes.newInstance({
                contourValue: value,
                computeNormals: true,
                mergePoints: true,
            });
            mc.setInputData(grid.image);
            mc.update();
            const poly = mc.getOutputData() as vtkPolyData;
            mc.delete();

            const triangles = poly.getPolys().getNumberOfCells();
            if (triangles === 0) {
                poly.delete();
                return null;
            }
            toWorldSpace(poly, grid);

            const mapper = vtkMapper.newInstance({ scalarVisibility: false });
            mapper.setInputData(poly);
            const actor = vtkActor.newInstance();
            actor.setMapper(mapper);
            actor.getProperty().setSpecular(0.3);
            actor.getProperty().setSpecularPower(20);

            const id = nextId++;
            const info: IsoContour = {
                id,
                channel,
                value,
                units: data.units,
                color: channel === 'CT' && ![...contours.values()].some((e) => e.info.channel === 'CT')
                    ? CT_BONE_COLOR
                    : PALETTE[(id - 1) % PALETTE.length],
                opacity: channel === 'PET' ? 0.6 : 1,
                representation: 'surface',
                visible: true,
                triangles,
                downsample: grid.factor,
            };
            const entry = { info, actor, mapper };
            contours.set(id, entry);
            applyStyle(entry);
            renderer.addActor(actor);
            render();
            return { ...info };
        },

        update(id, style) {
            const entry = contours.get(id);
            if (!entry) return;
            Object.assign(entry.info, style);
            applyStyle(entry);
            render();
        },

        remove(id) {
            removeEntry(id);
            render();
        },

        clear() {
            clear();
            render();
        },

        list: () => [...contours.values()].map((e) => ({ ...e.info })),
    };
}

export interface IsosurfacePanelElements {
    channelSelect: HTMLSelectElement;
    valueInput: HTMLInputElement;
    valueLabel: HTMLElement;
    addButton: HTMLButtonElement;
    clearButton: HTMLButtonElement;
    statusEl: HTMLElement;
    listEl: HTMLElement;
}

export interface IsosurfacePanel {
    /** Call after the tool's setStudy, to refresh channel choices and defaults. */
    refresh(): void;
}

const formatValue = (value: number, units: string) =>
    units === 'Bq/ml' || units === 'HU' ? `${Math.round(value)} ${units}` : `${Number(value.toFixed(2))} ${units}`;

/** Wire up the Isosurfaces card: channel + value + Add, and a list with per-surface styling. */
export function createIsosurfacePanel(els: IsosurfacePanelElements, tool: IsosurfaceTool): IsosurfacePanel {
    const { channelSelect, valueInput, valueLabel, addButton, clearButton, statusEl, listEl } = els;
    channelSelect.innerHTML = '';
    channelSelect.add(new Option('PET', 'PET'));
    channelSelect.add(new Option('CT', 'CT'));
    let busy = false;

    const channel = () => channelSelect.value as IsoChannel;

    const syncValueField = () => {
        const data = tool.getChannel(channel());
        valueLabel.textContent = data ? `Iso-value (${data.units})` : 'Iso-value';
        if (data) {
            valueInput.value = String(defaultIsoValue(channel(), data));
            valueInput.step = data.units === 'HU' || data.units === 'Bq/ml' ? '10' : '0.1';
        }
    };

    const syncButtons = () => {
        addButton.disabled = busy || !tool.hasChannel(channel());
        clearButton.disabled = busy || tool.list().length === 0;
    };

    const renderList = () => {
        listEl.innerHTML = '';
        const items = tool.list();
        if (items.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'ruler-list__empty';
            empty.textContent = 'No surfaces yet';
            listEl.appendChild(empty);
        }
        for (const c of items) listEl.appendChild(buildRow(c));
        syncButtons();
    };

    const buildRow = (c: IsoContour): HTMLElement => {
        const row = document.createElement('div');
        row.className = 'iso-item';

        const head = document.createElement('div');
        head.className = 'iso-item__head';

        const color = document.createElement('input');
        color.type = 'color';
        color.className = 'iso-item__color';
        color.value = c.color;
        color.title = 'Surface colour';
        color.setAttribute('aria-label', `Colour of ${c.channel} ${formatValue(c.value, c.units)}`);
        color.oninput = () => tool.update(c.id, { color: color.value });

        const label = document.createElement('span');
        label.className = 'iso-item__label';
        label.textContent = `${c.channel} ${formatValue(c.value, c.units)}`;
        const detail = `${c.triangles.toLocaleString()} triangles` +
            (c.downsample > 1 ? ` · built at 1/${c.downsample} resolution` : '');
        label.title = detail;

        const visible = document.createElement('input');
        visible.type = 'checkbox';
        visible.className = 'switch switch--sm';
        visible.checked = c.visible;
        visible.title = 'Show surface';
        visible.setAttribute('aria-label', `Show ${c.channel} ${formatValue(c.value, c.units)}`);
        visible.onchange = () => tool.update(c.id, { visible: visible.checked });

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'ruler-list__del';
        del.title = 'Delete surface';
        del.setAttribute('aria-label', `Delete ${c.channel} ${formatValue(c.value, c.units)}`);
        del.textContent = '×';
        del.onclick = () => {
            tool.remove(c.id);
            renderList();
        };

        head.append(color, label, visible, del);

        const controls = document.createElement('div');
        controls.className = 'iso-item__controls';

        const opacity = document.createElement('input');
        opacity.type = 'range';
        opacity.className = 'range';
        opacity.min = '0.05';
        opacity.max = '1';
        opacity.step = '0.05';
        opacity.value = String(c.opacity);
        opacity.title = 'Opacity';
        opacity.setAttribute('aria-label', 'Surface opacity');
        opacity.oninput = () => tool.update(c.id, { opacity: Number(opacity.value) });

        const wireLabel = document.createElement('label');
        wireLabel.className = 'iso-item__wire';
        const wire = document.createElement('input');
        wire.type = 'checkbox';
        wire.checked = c.representation === 'wireframe';
        wire.onchange = () => tool.update(c.id, { representation: wire.checked ? 'wireframe' : 'surface' });
        wireLabel.append(wire, 'Wireframe');

        controls.append(opacity, wireLabel);

        const meta = document.createElement('p');
        meta.className = 'iso-item__meta';
        meta.textContent = detail;

        row.append(head, controls, meta);
        return row;
    };

    channelSelect.onchange = () => {
        syncValueField();
        syncButtons();
    };

    addButton.onclick = async () => {
        const ch = channel();
        const data = tool.getChannel(ch);
        const value = valueInput.valueAsNumber;
        if (!data || !Number.isFinite(value)) return;

        const [lo, hi] = data.range;
        if (value <= lo || value >= hi) {
            statusEl.textContent = `No surface: ${formatValue(value, data.units)} is outside the ${ch} range ` +
                `${formatValue(lo, data.units)} to ${formatValue(hi, data.units)}.`;
            return;
        }

        busy = true;
        syncButtons();
        statusEl.textContent = `Computing ${ch} surface at ${formatValue(value, data.units)}…`;
        const started = performance.now();
        try {
            const contour = await tool.add(ch, value);
            const secs = ((performance.now() - started) / 1000).toFixed(1);
            statusEl.textContent = contour
                ? `Added ${ch} ${formatValue(value, data.units)}: ${contour.triangles.toLocaleString()} triangles in ${secs} s.`
                : `No surface found at ${formatValue(value, data.units)}.`;
        } catch (err) {
            console.error(err);
            statusEl.textContent = 'Surface extraction failed; see the console.';
        } finally {
            busy = false;
            renderList();
        }
    };

    clearButton.onclick = () => {
        tool.clear();
        statusEl.textContent = '';
        renderList();
    };

    const refresh = () => {
        const ctOption = channelSelect.options[1];
        ctOption.disabled = !tool.hasChannel('CT');
        if (ctOption.disabled && channelSelect.value === 'CT') channelSelect.value = 'PET';
        statusEl.textContent = '';
        syncValueField();
        renderList();
    };

    refresh();
    return { refresh };
}
