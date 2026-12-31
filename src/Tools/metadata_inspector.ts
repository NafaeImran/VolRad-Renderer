// Tool 28: DICOM & SUV Metadata Inspector modal (geometry, registration, SUV derivation, searchable raw tags)

import { hasCT, worldBounds, type DicomTagEntry, type VolumeChannel, type VolumeStudy } from '../volume/VolumeStudy';
import { icon } from '../ui/controls';

export interface MetadataInspector {
    setStudy(study: VolumeStudy | undefined): void;
    open(initialTab?: 'overview' | 'tags'): void;
    close(): void;
}

function fmtVec(v: number[], digits = 2): string {
    return v.map((n) => n.toFixed(digits)).join(', ');
}

function fmtDirection(d: number[]): string {
    const row = d.slice(0, 3).map((n) => n.toFixed(3)).join(', ');
    const col = d.slice(3, 6).map((n) => n.toFixed(3)).join(', ');
    const norm = d.slice(6, 9).map((n) => n.toFixed(3)).join(', ');
    return `[${row}] / [${col}] / [${norm}]`;
}

function fmtBounds(b: number[]): string {
    return `X ${b[0].toFixed(1)}..${b[1].toFixed(1)}, Y ${b[2].toFixed(1)}..${b[3].toFixed(1)}, Z ${b[4].toFixed(1)}..${b[5].toFixed(1)} mm`;
}

function fmtDicomTime(t: string | number | undefined): string {
    if (t === undefined) return '—';
    const s = String(t).trim();
    if (s.length < 6) return s || '—';
    const base = `${s.slice(0, 2)}:${s.slice(2, 4)}:${s.slice(4, 6)}`;
    const frac = s.slice(6);
    return frac ? `${base}${frac}` : base;
}

function fmtDuration(sec: number | undefined): string {
    if (sec === undefined || !Number.isFinite(sec)) return '—';
    return `${sec.toFixed(0)} s (${(sec / 60).toFixed(1)} min)`;
}

function fmtDose(bq: number | undefined): string {
    if (bq === undefined || !Number.isFinite(bq)) return '—';
    return `${bq.toExponential(3)} Bq (${(bq / 1e6).toFixed(2)} MBq)`;
}

function makeKvTable(rows: Array<[string, string, boolean?]>): HTMLTableElement {
    const table = document.createElement('table');
    table.className = 'meta-kv';
    const tbody = document.createElement('tbody');
    for (const [k, v, mono] of rows) {
        const tr = document.createElement('tr');
        const th = document.createElement('th');
        th.textContent = k;
        const td = document.createElement('td');
        td.textContent = v;
        if (mono) td.className = 'meta-mono';
        tr.append(th, td);
        tbody.append(tr);
    }
    table.append(tbody);
    return table;
}

function makeSection(title: string, badge?: { text: string; tone: 'ok' | 'warn' | 'muted' }): HTMLElement {
    const sec = document.createElement('section');
    sec.className = 'meta-section';
    const head = document.createElement('div');
    head.className = 'meta-section__head';
    const h3 = document.createElement('h3');
    h3.textContent = title;
    head.append(h3);
    if (badge) {
        const b = document.createElement('span');
        b.className = `meta-badge meta-badge--${badge.tone}`;
        b.textContent = badge.text;
        head.append(b);
    }
    sec.append(head);
    return sec;
}

function buildGeometryCard(label: string, ch: VolumeChannel): HTMLElement {
    const box = document.createElement('div');
    box.className = 'meta-subcard';
    const h4 = document.createElement('h4');
    h4.textContent = label;
    box.append(h4);

    const g = ch.geometry;
    const bounds = worldBounds(g);
    box.append(
        makeKvTable([
            ['Dimensions', `${g.dimensions.join(' × ')} voxels`, true],
            ['Spacing', `${fmtVec(g.spacing, 3)} mm`, true],
            ['Origin (LPS)', `${fmtVec(g.origin, 2)} mm`, true],
            ['Direction cosines', fmtDirection(g.direction), true],
            ['World bounds', fmtBounds(bounds), true],
            ['Scalar range', `${ch.range[0].toFixed(2)} → ${ch.range[1].toFixed(2)} ${ch.units}`, true],
        ])
    );
    return box;
}

export function createMetadataInspector(dialogEl: HTMLDialogElement): MetadataInspector {
    let study: VolumeStudy | undefined;
    let activeTab: 'overview' | 'tags' = 'overview';
    let tagChannel: 'pet' | 'ct' = 'pet';
    let tagQuery = '';

    // build static modal shell once
    dialogEl.replaceChildren();
    const shell = document.createElement('div');
    shell.className = 'meta-shell';

    const header = document.createElement('header');
    header.className = 'meta-header';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'meta-header__title';
    const h2 = document.createElement('h2');
    h2.textContent = 'DICOM & SUV Metadata';
    const subtitle = document.createElement('span');
    subtitle.className = 'meta-subtitle';
    titleWrap.append(h2, subtitle);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn';
    closeBtn.setAttribute('aria-label', 'Close metadata inspector');
    closeBtn.append(icon('close'));
    closeBtn.addEventListener('click', () => dialogEl.close());
    header.append(titleWrap, closeBtn);

    const tabBar = document.createElement('div');
    tabBar.className = 'meta-tabs';
    tabBar.setAttribute('role', 'tablist');
    const overviewBtn = document.createElement('button');
    overviewBtn.type = 'button';
    overviewBtn.className = 'meta-tab';
    overviewBtn.textContent = 'Overview';
    const tagsBtn = document.createElement('button');
    tagsBtn.type = 'button';
    tagsBtn.className = 'meta-tab';
    tagsBtn.textContent = 'DICOM Tags';
    tabBar.append(overviewBtn, tagsBtn);

    const body = document.createElement('div');
    body.className = 'meta-body';

    const overviewPane = document.createElement('div');
    overviewPane.className = 'meta-overview';

    const tagsPane = document.createElement('div');
    tagsPane.className = 'meta-tags';
    const tagControls = document.createElement('div');
    tagControls.className = 'meta-tag-controls';
    const tagSearch = document.createElement('input');
    tagSearch.type = 'search';
    tagSearch.className = 'input meta-search';
    tagSearch.placeholder = 'Filter by tag (e.g. 0054,1001), name, VR, or value…';
    tagSearch.setAttribute('aria-label', 'Filter DICOM tags');

    const channelSeg = document.createElement('div');
    channelSeg.className = 'segmented';
    const petTagBtn = document.createElement('button');
    petTagBtn.type = 'button';
    petTagBtn.textContent = 'PET';
    const ctTagBtn = document.createElement('button');
    ctTagBtn.type = 'button';
    ctTagBtn.textContent = 'CT';
    channelSeg.append(petTagBtn, ctTagBtn);

    const tagCount = document.createElement('span');
    tagCount.className = 'meta-tag-count';

    tagControls.append(tagSearch, channelSeg, tagCount);

    const tagTableWrap = document.createElement('div');
    tagTableWrap.className = 'meta-tag-table-wrap';
    tagsPane.append(tagControls, tagTableWrap);

    body.append(overviewPane, tagsPane);
    shell.append(header, tabBar, body);
    dialogEl.append(shell);

    // clicking the backdrop outside the dialog shell closes it
    dialogEl.addEventListener('click', (e) => {
        if (e.target === dialogEl) dialogEl.close();
    });

    const renderOverview = () => {
        overviewPane.replaceChildren();
        if (!study) {
            const empty = document.createElement('p');
            empty.className = 'note';
            empty.textContent = 'No study loaded.';
            overviewPane.append(empty);
            return;
        }

        const ct = hasCT(study) ? study.ct : undefined;

        // 1. Geometry
        const geomSec = makeSection('Volume Geometry');
        const geomGrid = document.createElement('div');
        geomGrid.className = 'meta-grid';
        geomGrid.append(buildGeometryCard('PET Volume', study.pet));
        if (ct) geomGrid.append(buildGeometryCard('CT Volume', ct));
        geomSec.append(geomGrid);
        overviewPane.append(geomSec);

        // 2. Registration
        const petMeta = study.pet.metadata;
        const ctMeta = ct?.metadata;
        const sameFrame = ct ? ctMeta?.sameFrameAsPet === 'yes' : undefined;
        const regBadge = !ct
            ? { text: 'PET only', tone: 'muted' as const }
            : sameFrame
                ? { text: 'Matched frame of reference', tone: 'ok' as const }
                : { text: 'Different frame of reference', tone: 'warn' as const };
        const regSec = makeSection('Study & Registration', regBadge);
        const regRows: Array<[string, string, boolean?]> = [
            ['Source', study.source.format === 'dicom' ? `DICOM (${study.source.files.length} files)` : study.source.format],
            ['PET Series', String(petMeta.seriesDescription ?? '—')],
            ['PET StudyInstanceUID', String(petMeta.studyUID ?? '—'), true],
            ['PET SeriesInstanceUID', String(petMeta.seriesUID ?? '—'), true],
            ['PET FrameOfReferenceUID', String(petMeta.frameOfReferenceUID ?? '—'), true],
        ];
        if (ct && ctMeta) {
            regRows.push(
                ['CT Series', String(ctMeta.seriesDescription ?? '—')],
                ['CT StudyInstanceUID', String(ctMeta.studyUID ?? '—'), true],
                ['CT SeriesInstanceUID', String(ctMeta.seriesUID ?? '—'), true],
                ['CT FrameOfReferenceUID', String(ctMeta.frameOfReferenceUID ?? '—'), true],
                ['Same FrameOfReferenceUID', sameFrame ? 'Yes (aligned in patient LPS space)' : 'No (different exam — alignment not guaranteed)']
            );
        }
        regSec.append(makeKvTable(regRows));
        overviewPane.append(regSec);

        // 3. SUV Derivation
        const hasSuvFactor = typeof petMeta.suvFactor === 'number';
        const suvBadge = study.source.format !== 'dicom'
            ? { text: 'Synthetic study', tone: 'muted' as const }
            : hasSuvFactor
                ? { text: `${petMeta.suvRawUnits ?? 'BQML'} → SUVbw`, tone: 'ok' as const }
                : { text: `Not converted (${study.pet.units})`, tone: 'warn' as const };
        const suvSec = makeSection('SUVbw Derivation', suvBadge);

        const suvRows: Array<[string, string, boolean?]> = [
            ['Output units', study.pet.units, true],
            ['Raw PET units (0054,1001)', String(petMeta.suvRawUnits ?? '—'), true],
            ['Decay correction (0054,1102)', String(petMeta.suvDecayCorrection ?? '—'), true],
            ['Patient weight (0010,1030)', typeof petMeta.suvPatientWeightKg === 'number' ? `${petMeta.suvPatientWeightKg} kg` : '—', true],
            ['Injected dose (0018,1074)', fmtDose(typeof petMeta.suvInjectedDoseBq === 'number' ? petMeta.suvInjectedDoseBq : undefined), true],
            ['Half-life (0018,1075)', fmtDuration(typeof petMeta.suvHalfLifeSec === 'number' ? petMeta.suvHalfLifeSec : undefined), true],
            ['Injection time (0018,1072)', fmtDicomTime(petMeta.suvInjectionTime), true],
            ['Series time (0008,0031)', fmtDicomTime(petMeta.suvSeriesTime), true],
            ['Elapsed decay time', fmtDuration(typeof petMeta.suvElapsedSec === 'number' ? petMeta.suvElapsedSec : undefined), true],
            ['Decayed dose', fmtDose(typeof petMeta.suvDecayedDoseBq === 'number' ? petMeta.suvDecayedDoseBq : undefined), true],
            ['Computed SUV factor', typeof petMeta.suvFactor === 'number' ? petMeta.suvFactor.toExponential(4) : '—', true],
        ];
        if (typeof petMeta.suvReason === 'string') {
            suvRows.push(['Reason', petMeta.suvReason]);
        }
        suvSec.append(makeKvTable(suvRows));

        const formula = document.createElement('p');
        formula.className = 'note meta-formula';
        formula.textContent = 'Formula: SUVbw = (Bq/ml × weight_g) / (injectedDose_Bq × 2^(−Δt / T½))';
        suvSec.append(formula);
        overviewPane.append(suvSec);
    };

    const renderTags = () => {
        const hasCt = !!(study && hasCT(study) && study.ct.dicomTags?.length);
        if (tagChannel === 'ct' && !hasCt) tagChannel = 'pet';
        ctTagBtn.disabled = !hasCt;
        petTagBtn.setAttribute('aria-pressed', String(tagChannel === 'pet'));
        ctTagBtn.setAttribute('aria-pressed', String(tagChannel === 'ct'));

        const tags: DicomTagEntry[] =
            tagChannel === 'ct' && study?.ct?.dicomTags
                ? study.ct.dicomTags
                : study?.pet.dicomTags ?? [];

        const q = tagQuery.trim().toLowerCase();
        const filtered = q
            ? tags.filter(
                (t) =>
                    t.tag.toLowerCase().includes(q) ||
                    t.name.toLowerCase().includes(q) ||
                    t.vr.toLowerCase().includes(q) ||
                    t.value.toLowerCase().includes(q)
            )
            : tags;

        tagCount.textContent = tags.length === 0 ? 'No DICOM tags' : `${filtered.length} / ${tags.length} tags`;
        tagTableWrap.replaceChildren();

        if (tags.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'note';
            empty.textContent = 'Raw DICOM tags are available when a DICOM folder is loaded.';
            tagTableWrap.append(empty);
            return;
        }

        const table = document.createElement('table');
        table.className = 'meta-tag-table';
        const thead = document.createElement('thead');
        thead.innerHTML = '<tr><th>Tag</th><th>Name</th><th>VR</th><th>Value</th></tr>';
        const tbody = document.createElement('tbody');
        for (const t of filtered) {
            const tr = document.createElement('tr');
            const cTag = document.createElement('td');
            cTag.className = 'meta-mono';
            cTag.textContent = t.tag;
            const cName = document.createElement('td');
            cName.textContent = t.name;
            const cVr = document.createElement('td');
            cVr.className = 'meta-mono';
            cVr.textContent = t.vr;
            const cVal = document.createElement('td');
            cVal.className = 'meta-mono meta-tag-val';
            cVal.textContent = t.value;
            cVal.title = t.value;
            tr.append(cTag, cName, cVr, cVal);
            tbody.append(tr);
        }
        table.append(thead, tbody);
        tagTableWrap.append(table);
    };

    const syncTabs = () => {
        const isOverview = activeTab === 'overview';
        overviewBtn.setAttribute('aria-selected', String(isOverview));
        tagsBtn.setAttribute('aria-selected', String(!isOverview));
        overviewBtn.classList.toggle('meta-tab--active', isOverview);
        tagsBtn.classList.toggle('meta-tab--active', !isOverview);
        overviewPane.hidden = !isOverview;
        tagsPane.hidden = isOverview;
        if (isOverview) renderOverview();
        else renderTags();
    };

    overviewBtn.addEventListener('click', () => {
        activeTab = 'overview';
        syncTabs();
    });
    tagsBtn.addEventListener('click', () => {
        activeTab = 'tags';
        syncTabs();
    });
    petTagBtn.addEventListener('click', () => {
        tagChannel = 'pet';
        renderTags();
    });
    ctTagBtn.addEventListener('click', () => {
        tagChannel = 'ct';
        renderTags();
    });
    tagSearch.addEventListener('input', () => {
        tagQuery = tagSearch.value;
        renderTags();
    });

    const syncHeader = () => {
        if (!study) {
            subtitle.textContent = 'No study loaded';
            return;
        }
        const ctPart = hasCT(study) ? ' + CT' : '';
        subtitle.textContent = `${study.source.format === 'dicom' ? 'DICOM' : 'Test'} · PET${ctPart} (${study.pet.units})`;
    };

    return {
        setStudy(next) {
            study = next;
            syncHeader();
            if (dialogEl.open) syncTabs();
        },
        open(initialTab = 'overview') {
            activeTab = initialTab;
            syncHeader();
            syncTabs();
            if (!dialogEl.open) dialogEl.showModal();
        },
        close() {
            if (dialogEl.open) dialogEl.close();
        },
    };
}
