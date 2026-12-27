import { findOverlap, type ParsedDicomFolder, type SeriesInfo } from '../Loader/Loader';

export interface SeriesPickerControl {
    setFolder(folder: ParsedDicomFolder | null): void;
    getSelectedPetUID(): string | undefined;
    getSelectedCtUID(): string | undefined;
    /** The chosen PET and CT have different frames of reference, so they may not line up. */
    hasFrameMismatch(): boolean;
}

const NO_CT_VALUE = '';

function formatPetOption(s: SeriesInfo): string {
    return `${s.description} (${s.sliceCount} slices · ${Math.round(s.minZ)}..${Math.round(s.maxZ)} mm)`;
}

function formatCtOption(ct: SeriesInfo, pet: SeriesInfo): string {
    const overlap = Math.round(findOverlap(ct.slices, pet.slices));
    const sameFrame =
        pet.frameOfRefUID !== undefined && ct.frameOfRefUID === pet.frameOfRefUID;
    const frameTag = sameFrame ? 'same frame' : 'diff frame';
    return `${ct.description} (${ct.sliceCount} slices · ${overlap} mm · ${frameTag})`;
}

//wire up the PET/CT series dropdowns and alignment status readout
export function createSeriesPickerControl(
    fieldsEl: HTMLElement,
    petSelect: HTMLSelectElement,
    ctSelect: HTMLSelectElement,
    statusEl: HTMLElement,
    onSelect: (petUID: string, ctUID?: string) => void
): SeriesPickerControl {
    let currentFolder: ParsedDicomFolder | null = null;
    let selectedPetUID: string | undefined;
    let selectedCtUID: string | undefined;

    const getSelectedPet = (): SeriesInfo | undefined =>
        currentFolder?.petSeries.find((s) => s.seriesUID === selectedPetUID);

    const getSelectedCt = (): SeriesInfo | undefined =>
        selectedCtUID
            ? currentFolder?.ctSeries.find((s) => s.seriesUID === selectedCtUID)
            : undefined;

    //update alignment status note (warns if CT is in a different frame of reference)
    const updateStatus = () => {
        const pet = getSelectedPet();
        const ct = getSelectedCt();
        statusEl.classList.remove('series-status--warn');

        if (!pet) {
            statusEl.textContent = '';
            return;
        }
        if (!ct) {
            statusEl.textContent = 'PET only (no CT selected)';
            return;
        }

        const overlap = Math.round(findOverlap(ct.slices, pet.slices));
        const sameFrame =
            pet.frameOfRefUID !== undefined && ct.frameOfRefUID === pet.frameOfRefUID;
        if (!sameFrame) {
            statusEl.classList.add('series-status--warn');
            statusEl.textContent = `Different Frame of Reference (${overlap} mm Z-overlap) — alignment not guaranteed`;
        } else {
            statusEl.textContent = `Same Frame of Reference · ${overlap} mm Z-overlap`;
        }
    };

    //rebuild CT dropdown labels whenever the active PET series changes (overlap depends on PET)
    const populateCtOptions = () => {
        ctSelect.innerHTML = '';
        ctSelect.add(new Option('None (PET only)', NO_CT_VALUE));
        const pet = getSelectedPet();
        if (!currentFolder || !pet) return;

        for (const ct of currentFolder.ctSeries) {
            ctSelect.add(new Option(formatCtOption(ct, pet), ct.seriesUID));
        }
        ctSelect.value = selectedCtUID ?? NO_CT_VALUE;
    };

    petSelect.addEventListener('change', () => {
        if (!currentFolder) return;
        selectedPetUID = petSelect.value;
        populateCtOptions();
        updateStatus();
        onSelect(selectedPetUID, selectedCtUID);
    });

    ctSelect.addEventListener('change', () => {
        if (!currentFolder || !selectedPetUID) return;
        selectedCtUID = ctSelect.value === NO_CT_VALUE ? undefined : ctSelect.value;
        updateStatus();
        onSelect(selectedPetUID, selectedCtUID);
    });

    return {
        setFolder(folder: ParsedDicomFolder | null) {
            currentFolder = folder;
            if (!folder) {
                selectedPetUID = undefined;
                selectedCtUID = undefined;
                petSelect.innerHTML = '';
                ctSelect.innerHTML = '';
                statusEl.textContent = '';
                fieldsEl.hidden = true;
                return;
            }

            selectedPetUID = folder.defaultPetUID;
            selectedCtUID = folder.defaultCtUID;

            petSelect.innerHTML = '';
            for (const pet of folder.petSeries) {
                petSelect.add(new Option(formatPetOption(pet), pet.seriesUID));
            }
            petSelect.value = selectedPetUID;

            populateCtOptions();

            updateStatus();
            fieldsEl.hidden = false;
        },
        getSelectedPetUID: () => selectedPetUID,
        getSelectedCtUID: () => selectedCtUID,
        hasFrameMismatch: () => statusEl.classList.contains('series-status--warn'),
    };
}
