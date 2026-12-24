import type { Vec3, VolumeChannel, VolumeStudy } from '../volume/VolumeStudy';
import type { RulerViewId, RulerViewport } from './distance_ruler';

export type VoiShape = 'sphere' | 'box';

export interface VoiItem {
    id: number;
    name: string;
    shape: VoiShape;
    center: Vec3;
    radiusMm: number;
}

export interface PetVoiStats {
    voxelCount: number;
    volumeMl: number;
    suvMax: number;
    suvMin: number;
    suvMean: number;
    suvStd: number;
    suvPeak: number;
    mtvMl: number;
    tlg: number;
    units: string;
}

export interface CtVoiStats {
    voxelCount: number;
    huMean: number;
    huMin: number;
    huMax: number;
}

export interface VoiStatsResult {
    pet: PetVoiStats;
    ct?: CtVoiStats;
}

export interface VoiToolControl {
    setActive(active: boolean): void;
    isActive(): boolean;
    setStudy(study: VolumeStudy | undefined): void;
    clear(): void;
    redraw(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const HIT_RADIUS_PX = 14;
//radius of a 1 cm^3 (1000 mm^3) sphere used for clinical SUVpeak: (3*1000 / 4pi)^(1/3)
const PEAK_SPHERE_RADIUS_MM = Math.cbrt((3 * 1000) / (4 * Math.PI));

function svgEl<K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Record<string, string | number>
): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
}

//find tight voxel index bounds [iMin, iMax, jMin, jMax, kMin, kMax] covering center +/- radiusMm
function channelIndexBounds(
    channel: VolumeChannel,
    center: Vec3,
    radiusMm: number
): [number, number, number, number, number, number] {
    const g = channel.geometry;
    const d = g.direction;
    const [nx, ny, nz] = g.dimensions;

    let iMin = nx, iMax = -1;
    let jMin = ny, jMax = -1;
    let kMin = nz, kMax = -1;

    for (let c = 0; c < 8; c++) {
        const wx = center[0] + (c & 1 ? radiusMm : -radiusMm);
        const wy = center[1] + (c & 2 ? radiusMm : -radiusMm);
        const wz = center[2] + (c & 4 ? radiusMm : -radiusMm);

        const dx = wx - g.origin[0];
        const dy = wy - g.origin[1];
        const dz = wz - g.origin[2];

        const ci = (d[0] * dx + d[1] * dy + d[2] * dz) / g.spacing[0];
        const cj = (d[3] * dx + d[4] * dy + d[5] * dz) / g.spacing[1];
        const ck = (d[6] * dx + d[7] * dy + d[8] * dz) / g.spacing[2];

        iMin = Math.min(iMin, Math.floor(ci));
        iMax = Math.max(iMax, Math.ceil(ci));
        jMin = Math.min(jMin, Math.floor(cj));
        jMax = Math.max(jMax, Math.ceil(cj));
        kMin = Math.min(kMin, Math.floor(ck));
        kMax = Math.max(kMax, Math.ceil(ck));
    }

    return [
        Math.max(0, iMin), Math.min(nx - 1, iMax),
        Math.max(0, jMin), Math.min(ny - 1, jMax),
        Math.max(0, kMin), Math.min(nz - 1, kMax),
    ];
}

//compute mean value of a channel inside a 1 cm^3 sphere around world point c
function meanInSphere(channel: VolumeChannel, c: Vec3, r: number): number {
    const g = channel.geometry;
    const d = g.direction;
    const [nx, ny] = g.dimensions;
    const stride = nx * ny;
    const r2 = r * r;
    const [i0, i1, j0, j1, k0, k1] = channelIndexBounds(channel, c, r);

    let sum = 0;
    let count = 0;
    for (let k = k0; k <= k1; k++) {
        const sz = k * g.spacing[2];
        for (let j = j0; j <= j1; j++) {
            const sy = j * g.spacing[1];
            const rowBase = k * stride + j * nx;
            for (let i = i0; i <= i1; i++) {
                const sx = i * g.spacing[0];
                const wx = g.origin[0] + d[0] * sx + d[3] * sy + d[6] * sz;
                const wy = g.origin[1] + d[1] * sx + d[4] * sy + d[7] * sz;
                const wz = g.origin[2] + d[2] * sx + d[5] * sy + d[8] * sz;
                const dx = wx - c[0];
                const dy = wy - c[1];
                const dz = wz - c[2];
                if (dx * dx + dy * dy + dz * dz <= r2) {
                    sum += channel.scalars[rowBase + i];
                    count++;
                }
            }
        }
    }
    return count > 0 ? sum / count : 0;
}

//compute clinical PET (SUVmax/mean/min/SD/peak/MTV/TLG) and CT (HU) stats inside a 3D VOI
export function computeVoiStats(
    study: VolumeStudy,
    voi: Pick<VoiItem, 'shape' | 'center' | 'radiusMm'>,
    mtvPct = 40
): VoiStatsResult {
    const pet = study.pet;
    const g = pet.geometry;
    const d = g.direction;
    const [nx, ny] = g.dimensions;
    const stride = nx * ny;
    const voxelVolMl = (g.spacing[0] * g.spacing[1] * g.spacing[2]) / 1000;

    const r = voi.radiusMm;
    const r2 = r * r;
    const [cx, cy, cz] = voi.center;
    const [i0, i1, j0, j1, k0, k1] = channelIndexBounds(pet, voi.center, r);

    const values: number[] = [];
    const topCandidates: Array<{ val: number; pos: Vec3 }> = [];
    let sum = 0;
    let suvMin = Infinity;
    let suvMax = -Infinity;

    for (let k = k0; k <= k1; k++) {
        const sz = k * g.spacing[2];
        for (let j = j0; j <= j1; j++) {
            const sy = j * g.spacing[1];
            const rowBase = k * stride + j * nx;
            for (let i = i0; i <= i1; i++) {
                const sx = i * g.spacing[0];
                const wx = g.origin[0] + d[0] * sx + d[3] * sy + d[6] * sz;
                const wy = g.origin[1] + d[1] * sx + d[4] * sy + d[7] * sz;
                const wz = g.origin[2] + d[2] * sx + d[5] * sy + d[8] * sz;
                const dx = wx - cx;
                const dy = wy - cy;
                const dz = wz - cz;

                const inside =
                    voi.shape === 'sphere'
                        ? dx * dx + dy * dy + dz * dz <= r2
                        : Math.abs(dx) <= r && Math.abs(dy) <= r && Math.abs(dz) <= r;
                if (!inside) continue;

                const v = pet.scalars[rowBase + i];
                values.push(v);
                sum += v;
                if (v < suvMin) suvMin = v;
                if (v > suvMax) suvMax = v;

                //keep top 12 hottest voxels as SUVpeak sphere centers
                if (topCandidates.length < 12 || v > topCandidates[topCandidates.length - 1].val) {
                    topCandidates.push({ val: v, pos: [wx, wy, wz] });
                    topCandidates.sort((a, b) => b.val - a.val);
                    if (topCandidates.length > 12) topCandidates.pop();
                }
            }
        }
    }

    const n = values.length;
    const suvMean = n > 0 ? sum / n : 0;
    let varSum = 0;
    let mtvCount = 0;
    let mtvSum = 0;
    const mtvCutoff = n > 0 ? (mtvPct / 100) * suvMax : Infinity;

    for (let i = 0; i < n; i++) {
        const v = values[i];
        const diff = v - suvMean;
        varSum += diff * diff;
        if (v >= mtvCutoff) {
            mtvCount++;
            mtvSum += v;
        }
    }

    const suvStd = n > 0 ? Math.sqrt(varSum / n) : 0;
    const mtvMl = mtvCount * voxelVolMl;
    const mtvMean = mtvCount > 0 ? mtvSum / mtvCount : 0;
    const tlg = mtvMl * mtvMean;

    let suvPeak = 0;
    for (const cand of topCandidates) {
        const p = meanInSphere(pet, cand.pos, PEAK_SPHERE_RADIUS_MM);
        if (p > suvPeak) suvPeak = p;
    }

    const petStats: PetVoiStats = {
        voxelCount: n,
        volumeMl: n * voxelVolMl,
        suvMax: n > 0 ? suvMax : 0,
        suvMin: n > 0 ? suvMin : 0,
        suvMean,
        suvStd,
        suvPeak,
        mtvMl,
        tlg,
        units: pet.units,
    };

    //compute CT HU stats if CT channel is present
    let ctStats: CtVoiStats | undefined;
    if (study.ct) {
        const ct = study.ct;
        const cg = ct.geometry;
        const cd = cg.direction;
        const [cnx, cny] = cg.dimensions;
        const cStride = cnx * cny;
        const [ci0, ci1, cj0, cj1, ck0, ck1] = channelIndexBounds(ct, voi.center, r);

        let cSum = 0;
        let cCount = 0;
        let huMin = Infinity;
        let huMax = -Infinity;

        for (let k = ck0; k <= ck1; k++) {
            const sz = k * cg.spacing[2];
            for (let j = cj0; j <= cj1; j++) {
                const sy = j * cg.spacing[1];
                const rowBase = k * cStride + j * cnx;
                for (let i = ci0; i <= ci1; i++) {
                    const sx = i * cg.spacing[0];
                    const wx = cg.origin[0] + cd[0] * sx + cd[3] * sy + cd[6] * sz;
                    const wy = cg.origin[1] + cd[1] * sx + cd[4] * sy + cd[7] * sz;
                    const wz = cg.origin[2] + cd[2] * sx + cd[5] * sy + cd[8] * sz;
                    const dx = wx - cx;
                    const dy = wy - cy;
                    const dz = wz - cz;

                    const inside =
                        voi.shape === 'sphere'
                            ? dx * dx + dy * dy + dz * dz <= r2
                            : Math.abs(dx) <= r && Math.abs(dy) <= r && Math.abs(dz) <= r;
                    if (!inside) continue;

                    const v = ct.scalars[rowBase + i];
                    cSum += v;
                    cCount++;
                    if (v < huMin) huMin = v;
                    if (v > huMax) huMax = v;
                }
            }
        }

        if (cCount > 0) {
            ctStats = {
                voxelCount: cCount,
                huMean: cSum / cCount,
                huMin,
                huMax,
            };
        }
    }

    return { pet: petStats, ct: ctStats };
}

//project a closed 3D ring onto a viewport and append as an SVG polyline
function drawProjectedRing(
    svg: SVGSVGElement,
    vp: RulerViewport,
    points: Vec3[],
    className: string
): void {
    const pts: string[] = [];
    for (const w of points) {
        const p = vp.worldToLocal(w);
        if (!p) return;
        pts.push(`${p[0].toFixed(1)},${p[1].toFixed(1)}`);
    }
    if (pts.length > 0) pts.push(pts[0]);
    svg.appendChild(svgEl('polyline', { points: pts.join(' '), class: className }));
}

function makeCircleRing(center: Vec3, radius: number, axisA: 0 | 1 | 2, axisB: 0 | 1 | 2): Vec3[] {
    const segs = 36;
    const pts: Vec3[] = [];
    for (let s = 0; s < segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        const p: Vec3 = [center[0], center[1], center[2]];
        p[axisA] += Math.cos(theta) * radius;
        p[axisB] += Math.sin(theta) * radius;
        pts.push(p);
    }
    return pts;
}

//create the interactive 3D VOI placement, overlay, and SUV statistics controller
export function createVoiTool(
    viewports: RulerViewport[],
    shapeSelect: HTMLSelectElement,
    radiusSlider: HTMLInputElement,
    radiusReadout: HTMLElement,
    listEl: HTMLElement,
    statsEl: HTMLElement,
    clearBtn: HTMLButtonElement,
    hintEl: HTMLElement
): VoiToolControl {
    shapeSelect.innerHTML = '';
    shapeSelect.add(new Option('Sphere', 'sphere'));
    shapeSelect.add(new Option('Box (Cube)', 'box'));
    shapeSelect.value = 'sphere';

    let study: VolumeStudy | undefined;
    let active = false;
    let shape: VoiShape = 'sphere';
    let radiusMm = 20;
    let nextId = 1;
    let vois: VoiItem[] = [];
    let selectedId: number | null = null;
    let dragging: { id: number; viewId: RulerViewId } | null = null;
    let redrawQueued = false;

    const overlays = new Map<RulerViewId, SVGSVGElement>();
    for (const vp of viewports) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.classList.add('voi-overlay');
        vp.container.appendChild(svg);
        overlays.set(vp.id, svg);
    }

    const fmtSuv = (v: number, units: string) => (units === 'Bq/ml' ? Math.round(v).toString() : v.toFixed(2));

    const updateHint = () => {
        hintEl.textContent = active
            ? 'Click a lesion in 2D or 3D to place VOI · drag center dot to move'
            : 'Toggle on to place spherical or box VOIs and compute SUV stats';
    };

    const renderStats = () => {
        const sel = vois.find((v) => v.id === selectedId);
        if (!study || !sel) {
            statsEl.innerHTML = '';
            return;
        }

        const { pet, ct } = computeVoiStats(study, sel, 40);
        const u = pet.units;
        const rows: Array<[string, string]> = [
            ['SUVmax', `${fmtSuv(pet.suvMax, u)} ${u}`],
            ['SUVpeak (1 cm³)', `${fmtSuv(pet.suvPeak, u)} ${u}`],
            ['SUVmean ± SD', `${fmtSuv(pet.suvMean, u)} ± ${fmtSuv(pet.suvStd, u)}`],
            ['MTV (40% max)', `${pet.mtvMl.toFixed(2)} mL`],
            ['TLG', `${pet.tlg.toFixed(1)} ${u}·mL`],
            ['VOI volume', `${pet.volumeMl.toFixed(2)} mL (${pet.voxelCount} vox)`],
        ];
        if (ct) {
            rows.push(['CT HU (mean)', `${Math.round(ct.huMean)} HU (${Math.round(ct.huMin)}..${Math.round(ct.huMax)})`]);
        }

        statsEl.innerHTML = '';
        const title = document.createElement('div');
        title.className = 'voi-stats__head';
        title.textContent = `${sel.name} · ${sel.shape} r=${sel.radiusMm} mm`;
        statsEl.appendChild(title);

        for (const [k, val] of rows) {
            const row = document.createElement('div');
            row.className = 'voi-stats__row';
            const kEl = document.createElement('span');
            kEl.textContent = k;
            const vEl = document.createElement('strong');
            vEl.textContent = val;
            row.append(kEl, vEl);
            statsEl.appendChild(row);
        }
    };

    const renderList = () => {
        clearBtn.disabled = vois.length === 0;
        listEl.innerHTML = '';
        if (vois.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'ruler-list__empty';
            empty.textContent = 'No VOIs placed';
            listEl.appendChild(empty);
            renderStats();
            return;
        }

        for (const v of vois) {
            const row = document.createElement('div');
            row.className = `ruler-list__item${v.id === selectedId ? ' voi-list__item--selected' : ''}`;

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'voi-list__select';
            btn.textContent = `${v.name} · ${v.shape} · ${v.radiusMm} mm`;
            btn.onclick = () => {
                selectedId = v.id;
                shape = v.shape;
                radiusMm = v.radiusMm;
                shapeSelect.value = shape;
                radiusSlider.value = String(radiusMm);
                radiusReadout.textContent = `${radiusMm} mm`;
                renderList();
                scheduleRedraw();
            };

            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'ruler-list__del';
            del.title = 'Delete VOI';
            del.textContent = '×';
            del.onclick = () => {
                vois = vois.filter((item) => item.id !== v.id);
                if (selectedId === v.id) selectedId = vois[vois.length - 1]?.id ?? null;
                renderList();
                scheduleRedraw();
            };

            row.append(btn, del);
            listEl.appendChild(row);
        }
        renderStats();
    };

    //draw 3D wireframe (or exact 2D slice cross-section) for each VOI
    const redrawNow = () => {
        redrawQueued = false;
        for (const vp of viewports) {
            const svg = overlays.get(vp.id)!;
            svg.innerHTML = '';

            for (const v of vois) {
                const isSel = v.id === selectedId;
                const lineCls = `voi-outline${isSel ? ' voi-outline--selected' : ''}`;
                const r = v.radiusMm;
                const [cx, cy, cz] = v.center;

                if (vp.id === '3d') {
                    if (v.shape === 'sphere') {
                        drawProjectedRing(svg, vp, makeCircleRing(v.center, r, 0, 1), lineCls);
                        drawProjectedRing(svg, vp, makeCircleRing(v.center, r, 0, 2), lineCls);
                        drawProjectedRing(svg, vp, makeCircleRing(v.center, r, 1, 2), lineCls);
                    } else {
                        //draw front/back squares + 4 connecting edges of the 3D cube
                        const corners: Vec3[] = [];
                        for (let c = 0; c < 8; c++) {
                            corners.push([
                                cx + (c & 1 ? r : -r),
                                cy + (c & 2 ? r : -r),
                                cz + (c & 4 ? r : -r),
                            ]);
                        }
                        const edges = [
                            [0, 1], [1, 3], [3, 2], [2, 0],
                            [4, 5], [5, 7], [7, 6], [6, 4],
                            [0, 4], [1, 5], [2, 6], [3, 7],
                        ];
                        for (const [a, b] of edges) {
                            const pa = vp.worldToLocal(corners[a]);
                            const pb = vp.worldToLocal(corners[b]);
                            if (!pa || !pb) continue;
                            svg.appendChild(
                                svgEl('line', { x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1], class: lineCls })
                            );
                        }
                    }
                } else {
                    //2D MPR slice: compute exact cross-section with the current slice plane
                    const rect = vp.container.getBoundingClientRect();
                    const probeCenter = vp.clientToWorld(rect.left + rect.width / 2, rect.top + rect.height / 2);
                    if (!probeCenter) continue;

                    const axis: 0 | 1 | 2 = vp.id === 'axial' ? 2 : vp.id === 'coronal' ? 1 : 0;
                    const distFromSlice = Math.abs(v.center[axis] - probeCenter[axis]);
                    if (distFromSlice > r) continue;

                    const sliceCenter: Vec3 = [cx, cy, cz];
                    sliceCenter[axis] = probeCenter[axis];
                    const axes: [0 | 1 | 2, 0 | 1 | 2] =
                        axis === 2 ? [0, 1] : axis === 1 ? [0, 2] : [1, 2];

                    if (v.shape === 'sphere') {
                        const rSlice = Math.sqrt(Math.max(0, r * r - distFromSlice * distFromSlice));
                        drawProjectedRing(svg, vp, makeCircleRing(sliceCenter, rSlice, axes[0], axes[1]), lineCls);
                    } else {
                        const ring: Vec3[] = [
                            [sliceCenter[0], sliceCenter[1], sliceCenter[2]],
                            [sliceCenter[0], sliceCenter[1], sliceCenter[2]],
                            [sliceCenter[0], sliceCenter[1], sliceCenter[2]],
                            [sliceCenter[0], sliceCenter[1], sliceCenter[2]],
                        ];
                        ring[0][axes[0]] -= r; ring[0][axes[1]] -= r;
                        ring[1][axes[0]] += r; ring[1][axes[1]] -= r;
                        ring[2][axes[0]] += r; ring[2][axes[1]] += r;
                        ring[3][axes[0]] -= r; ring[3][axes[1]] += r;
                        drawProjectedRing(svg, vp, ring, lineCls);
                    }
                }

                //center handle + label
                const pc = vp.worldToLocal(v.center);
                if (pc) {
                    svg.appendChild(svgEl('circle', { cx: pc[0], cy: pc[1], r: 4.5, class: 'voi-handle' }));
                    const txt = svgEl('text', {
                        x: pc[0] + 8,
                        y: pc[1] - 6,
                        class: 'voi-label',
                    });
                    txt.textContent = v.name;
                    svg.appendChild(txt);
                }
            }
        }
    };

    const scheduleRedraw = () => {
        if (redrawQueued) return;
        redrawQueued = true;
        requestAnimationFrame(redrawNow);
    };

    const hitTestCenter = (vp: RulerViewport, clientX: number, clientY: number): number | null => {
        const rect = vp.container.getBoundingClientRect();
        const lx = clientX - rect.left;
        const ly = clientY - rect.top;
        for (let i = vois.length - 1; i >= 0; i--) {
            const pc = vp.worldToLocal(vois[i].center);
            if (pc && Math.hypot(pc[0] - lx, pc[1] - ly) <= HIT_RADIUS_PX) {
                return vois[i].id;
            }
        }
        return null;
    };

    for (const vp of viewports) {
        vp.onViewChange(scheduleRedraw);

        vp.container.addEventListener(
            'pointerdown',
            (e) => {
                if (!active || e.button !== 0 || e.shiftKey) return;
                e.preventDefault();
                e.stopPropagation();

                const hitId = hitTestCenter(vp, e.clientX, e.clientY);
                if (hitId !== null) {
                    selectedId = hitId;
                    dragging = { id: hitId, viewId: vp.id };
                    vp.container.setPointerCapture(e.pointerId);
                    renderList();
                    scheduleRedraw();
                    return;
                }

                const world = vp.clientToWorld(e.clientX, e.clientY);
                if (!world) return;

                const id = nextId++;
                vois.push({ id, name: `VOI #${id}`, shape, center: world, radiusMm });
                selectedId = id;
                renderList();
                scheduleRedraw();
            },
            { capture: true }
        );

        vp.container.addEventListener(
            'pointermove',
            (e) => {
                if (!active || !dragging || dragging.viewId !== vp.id) return;
                e.preventDefault();
                e.stopPropagation();
                const world = vp.clientToWorld(e.clientX, e.clientY);
                if (!world) return;
                const item = vois.find((v) => v.id === dragging!.id);
                if (item) {
                    item.center = world;
                    renderStats();
                    scheduleRedraw();
                }
            },
            { capture: true }
        );

        vp.container.addEventListener(
            'pointerup',
            (e) => {
                if (dragging && dragging.viewId === vp.id) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (vp.container.hasPointerCapture(e.pointerId)) {
                        vp.container.releasePointerCapture(e.pointerId);
                    }
                    dragging = null;
                }
            },
            { capture: true }
        );
    }

    shapeSelect.addEventListener('change', () => {
        shape = shapeSelect.value as VoiShape;
        const sel = vois.find((v) => v.id === selectedId);
        if (sel) {
            sel.shape = shape;
            renderList();
            scheduleRedraw();
        }
    });

    radiusSlider.addEventListener('input', () => {
        radiusMm = Number(radiusSlider.value);
        radiusReadout.textContent = `${radiusMm} mm`;
        const sel = vois.find((v) => v.id === selectedId);
        if (sel) {
            sel.radiusMm = radiusMm;
            renderList();
            scheduleRedraw();
        }
    });

    clearBtn.onclick = () => {
        vois = [];
        selectedId = null;
        dragging = null;
        renderList();
        scheduleRedraw();
    };

    radiusSlider.value = String(radiusMm);
    radiusReadout.textContent = `${radiusMm} mm`;
    renderList();
    updateHint();

    return {
        setActive(next: boolean) {
            active = next;
            if (!next) dragging = null;
            for (const vp of viewports) {
                vp.container.classList.toggle('voi-active', next);
            }
            updateHint();
            scheduleRedraw();
        },
        isActive: () => active,
        setStudy(nextStudy: VolumeStudy | undefined) {
            study = nextStudy;
            vois = [];
            selectedId = null;
            dragging = null;
            renderList();
            scheduleRedraw();
        },
        clear() {
            vois = [];
            selectedId = null;
            dragging = null;
            renderList();
            scheduleRedraw();
        },
        redraw: scheduleRedraw,
    };
}
