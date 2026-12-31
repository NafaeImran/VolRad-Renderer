import dicomParser from 'dicom-parser'
const PET_CLASS_UID="1.2.840.10008.5.1.4.1.1.128"
const CT_CLASS_UID="1.2.840.10008.5.1.4.1.1.2"
type DataSet = ReturnType<typeof dicomParser.parseDicom>;
import {createStudy, type DicomTagEntry, type Vec3, type VolumeChannel, type VolumeGeometry, type VolumeStudy,type ScalarUnits} from "../volume/VolumeStudy.ts";
import { createChannel } from '../volume/VolumeStudy.ts';
export interface Slice {
    data: Uint8Array;
    dataset: DataSet;
    modality: string;
    seriesUID: string;
    frameOfRefUID: string | undefined;
    position: number[];
    orientation: number[];
    pixelSpacing: number[];
    rows: number;
    columns: number;
    signed: boolean;
    slope: number;
    intercept: number;
    bitsAllocated:number;
}
const GAP_TOLERANCE=0.01;
function cross(a:Vec3,b:Vec3):Vec3
{
    const i=a[1]*b[2]-a[2]*b[1];
    const j=a[2]*b[0]-a[0]*b[2];
    const k=a[0]*b[1]-a[1]*b[0];
    return [i,j,k];
}
function dot(a:Vec3,b:Vec3):number
{
    return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
}
async function readFile (file:Blob) {
    const buffer= await file.arrayBuffer();
    return new Uint8Array(buffer);
}
export async function parseFile (file:Blob, onReadError?:()=>void):Promise<Slice|null>
{
    let fileBytes:Uint8Array;
    try {
        fileBytes = await readFile(file);
    } catch (err) {
        // browser can fail to read files with >260 char paths on Windows
        onReadError?.();
        console.warn('read failed:', err);
        return null;
    }
    let fileDataset:DataSet;
    try {
        fileDataset=dicomParser.parseDicom(fileBytes);

    }
    catch(err) {console.log('parse failed:', err); return null;}
    const classUID=fileDataset.string("x00080016");
    if(classUID!==PET_CLASS_UID && classUID!==CT_CLASS_UID)
    {
        // console.log("Class is neither CT or PET.UID:",classUID);
        return null;
    }
    if (!fileDataset.elements.x7fe00010) {
        // console.log('no pixel data');
        return null;
    }

    const positionStr = fileDataset.string('x00200032');
    if (!positionStr) {
        // console.log('no position', {
        //     sopClass: fileDataset.string('x00080016'),
        //     imageType: fileDataset.string('x00080008'),
        //     frames: fileDataset.string('x00280008'),
        //     hasPerFrame: !!fileDataset.elements.x52009230,
        //     sliceLocation: fileDataset.string('x00201041'),
        // });
        return null;
    }
    const position=positionStr.split('\\').map(Number);
    const modality = fileDataset.string('x00080060');
    if(!modality){return null;}
    const rows = fileDataset.uint16('x00280010');
    if(!rows){return null;}
    const columns = fileDataset.uint16('x00280011');
    if(!columns){return null;}
    const signed = fileDataset.uint16('x00280103') === 1;
    const slope = fileDataset.floatString('x00281053') ?? 1;
    const seriesUID=fileDataset.string('x0020000e');
    if(!seriesUID){return null;}
    const frameOfRefUID=fileDataset.string("x00200052");
    const pixelSpacingStr=fileDataset.string("x00280030")
    if(!pixelSpacingStr) {
        return null;
    }
    const pixelSpacing=pixelSpacingStr.split('\\').map(Number);
    const orientationStr=fileDataset.string("x00200037");
    if(!orientationStr) {
        return null;
    }
    const orientation=orientationStr.split('\\').map(Number);
    const intercept=fileDataset.floatString("x00281052")??0;

    const bitsAllocated = fileDataset.uint16('x00280100');
    if(!bitsAllocated){return null;}
    return {data:fileBytes,dataset:fileDataset,signed,slope,position,modality,rows,seriesUID,frameOfRefUID,pixelSpacing,orientation,intercept,columns,bitsAllocated};
}
export function groupBySeries(slices:Slice[])
{
    const map=new Map<string,Slice[]>();
    for(const s of slices)
    {
        let group = map.get(s.seriesUID);
        if (!group) {
            group = [];
            map.set(s.seriesUID, group);
        }
        group.push(s);

    }

    return map;
}


export function zRange(series:Slice[])
{
    let minZ=series[0].position[2];
    let maxZ=series[0].position[2];
    for(const s of series)
    {
        if(s.position[2]>maxZ)
        {
            maxZ=s.position[2];
        }
        if(s.position[2]<minZ)
        {
            minZ=s.position[2];
        }

    }
    return {maxZ,minZ};
}
export function findOverlap(ct:Slice[],pet:Slice[])
{
    const { maxZ: maxZCT, minZ: minZCT } = zRange(ct);
    const { maxZ: maxZPET, minZ: minZPET } = zRange(pet);
    const end=Math.min(maxZPET,maxZCT);
    const start=Math.max(minZCT,minZPET);
    return Math.max(0,end-start);
}
export function pickPetCt(slicesMap:Map<string,Slice[]>):{pet:Slice[];ct?:Slice[],ctSameFrame:boolean}|null
{
    const petScans:Slice[][]=[];
    const ctScans:Slice[][]=[];
    for (const group of slicesMap.values())
    {
        if(group[0].modality==="PT")
        {
            petScans.push(group)
        }
        else if(group[0].modality==="CT")
        {
            ctScans.push(group)
        }
    }
    if(petScans.length===0)
    {
        console.log("No petScans found.");
        return null;
    }

    let pet;
    if(petScans.length>1)
    {
        let largestSize=petScans[0].length;
        let largestIdx=0;
        for(const [idx,petScan] of petScans.entries())
        {
            if(petScan.length>largestSize)
            {
                largestSize=petScan.length;
                largestIdx=idx;
            }
        }
        pet=petScans[largestIdx];
    }
    else
    {
        pet=petScans[0];
    }
    const frameOfRefUID=pet[0].frameOfRefUID;
    let ct;
    let viableCTs:Slice[][]=[]
    for(const ctScan of ctScans)
    {
        if(ctScan[0].frameOfRefUID===frameOfRefUID)
        {
            viableCTs.push(ctScan);
        }
    }
    const ctSameFrame = viableCTs.length > 0

    if(viableCTs.length===0)
    {
        viableCTs=ctScans
    }
    if(viableCTs.length>1)
    {

        let maxOverlap=findOverlap(viableCTs[0],pet);
        ct=viableCTs[0];
        for(const ctScan of viableCTs)
        {
            const overlap=findOverlap(ctScan,pet);
            if(overlap>maxOverlap)
            {
                maxOverlap=overlap;
                ct=ctScan;
            }
        }

    }
    else
    {
        ct=viableCTs[0];
    }

    return {pet,ct,ctSameFrame};
}
type SliceDist = { slice: Slice; dist: number };
function distSort(a: SliceDist, b:SliceDist):number
{
    return a.dist-b.dist;
}
export function sortSlices(series:Slice[]):{slices:Slice[],normal:Vec3,gaps:number[],minGap:number,maxGap:number,avgGap:number}
{
    if(series.length<2)
    {
        throw new Error("Slices is less than 2.");
    }
    const s0=series[0];
    const o=s0.orientation;
    const rowDir:Vec3=[o[0],o[1],o[2]];
    const colDir:Vec3=[o[3],o[4],o[5]];
    const normal=cross(rowDir,colDir);

    const pairs:SliceDist[] = series.map((s) => ({ slice: s, dist: dot(s.position as Vec3, normal) }));
    pairs.sort(distSort);
    const gaps:number[]=[];
    let totalGap:number=0;

    let minGap:number=pairs[1].dist-pairs[0].dist;
    let maxGap:number=pairs[1].dist-pairs[0].dist;
    for(let i=0;i<pairs.length-1;i++)
    {
        let gap=pairs[i+1].dist-pairs[i].dist;
        gaps.push(gap);
        if(gap>maxGap)
        {
            maxGap=gap;
        }
        if(gap<minGap)
        {
            minGap=gap;
        }
        totalGap+=gap;


    }
    const avgGap=totalGap/gaps.length;
    if(avgGap<1e-10)
    {
        throw new Error("Slices have no gap");
    }
    const allowedTolerance=avgGap*GAP_TOLERANCE;
    for(let i=0;i<gaps.length;i++)
    {
        if(Math.abs(gaps[i]-avgGap)>allowedTolerance)
        {
            throw new Error(`${series[0].modality} series: irregular slice spacing between z = ${pairs[i].dist} and z = ${pairs[i+1].dist} mm`);
        }
    }

    return {slices:pairs.map((p) => p.slice),normal,gaps,minGap,maxGap,avgGap};




}

export function readPixels(slice:Slice):ArrayLike<number>
{
    const dataSet=slice.dataset;
    const element = dataSet.elements.x7fe00010;
    const signed=slice.signed;
    const bitsAllocated=slice.bitsAllocated;
    const offset=element.dataOffset;
    const expectedSize=(slice.rows*slice.columns*bitsAllocated)/8;
    if(expectedSize!==element.length) {
        throw new Error(`Expected Size (${expectedSize}) is not equal to actual size (${element.length})`);

    }
    const dataStart=slice.data.byteOffset+offset;
    const dataEnd=dataStart+element.length;
    const pixelBuffer = slice.data.buffer.slice(dataStart, dataEnd);

    switch(bitsAllocated) {
        case 8:
            return signed ? new Int8Array(pixelBuffer) : new Uint8Array(pixelBuffer);
        case 16:
            return signed ? new Int16Array(pixelBuffer) : new Uint16Array(pixelBuffer);
        case 32:
            return signed ? new Int32Array(pixelBuffer) : new Uint32Array(pixelBuffer);
        default:
            throw new Error(`Unsupported Bits Allocated: ${bitsAllocated}`);
    }


}
export function buildVolume(slices:Slice[],normal:Vec3,avgGap:number):{scalars:Float32Array;geometry:VolumeGeometry}
{
    const firstSlice=slices[0];
    const firstSliceRows=firstSlice.rows;
    const firstSliceCols=firstSlice.columns;
    const firstSliceSize=firstSliceRows*firstSliceCols;

    const scalars=new Float32Array(firstSliceSize*slices.length);
    for(let i=0;i<slices.length; i++)
    {

        const slice=slices[i];
        if(slice.rows!==firstSliceRows || slice.columns!==firstSliceCols)
        {
            throw new Error(`${slice.modality} Slice Size mismatch: First Slice:${firstSliceRows}x${firstSliceCols} vs Current Slice ${slice.rows}x${slice.columns}`);
        }

        const pixelData=readPixels(slice);
        const dataPos=i*firstSliceSize;
        const slope=slice.slope;
        const intercept=slice.intercept;
        for (let k = 0; k < pixelData.length; k++)
        {
            scalars[dataPos+k]=pixelData[k]*slope+intercept;
        }




    }
    const dimensions:Vec3=[firstSlice.columns,firstSlice.rows,slices.length];
    const spacing:Vec3=[firstSlice.pixelSpacing[1],firstSlice.pixelSpacing[0],avgGap];
    const origin:Vec3=[firstSlice.position[0],firstSlice.position[1],firstSlice.position[2]];
    const direction:number[]=[...firstSlice.orientation,...normal];
    const geometry:VolumeGeometry={dimensions,spacing,origin,direction};
    return {scalars,geometry};

}
function dicomTimeToSeconds(t:string):number
{
    const hours=Number(t.slice(0,2));
    const minutes=Number(t.slice(2,4));
    const seconds=Number(t.slice(4));
    return hours*3600+minutes*60+seconds;

}

export interface SuvDerivation {
    rawUnits?: string;
    decayCorrection?: string;
    patientWeightKg?: number;
    injectedDoseBq?: number;
    halfLifeSec?: number;
    injectionTime?: string;
    seriesTime?: string;
    elapsedSec?: number;
    decayedDoseBq?: number;
    factor: number | null;
    reason?: string;
}

export function extractSuvDerivation(slice:Slice):SuvDerivation
{
    const dataset=slice.dataset;
    const rawUnits=dataset.string('x00541001');
    const decayCorrection=dataset.string('x00541102');
    const patientWeightKg=dataset.floatString('x00101030');
    const seriesTime=dataset.string('x00080031');
    const radInfoData = dataset.elements.x00540016?.items?.[0]?.dataSet;
    const injectedDoseBq=radInfoData?.floatString('x00181074');
    const halfLifeSec=radInfoData?.floatString('x00181075');
    const injectionTime=radInfoData?.string('x00181072');

    const base:SuvDerivation={
        rawUnits,
        decayCorrection,
        patientWeightKg,
        injectedDoseBq,
        halfLifeSec,
        injectionTime,
        seriesTime,
        factor:null,
    };

    if(rawUnits !== 'BQML') return {...base, reason:`Unsupported PET units (${rawUnits ?? 'missing'})`};
    if(decayCorrection !== 'START') return {...base, reason:`Decay correction is ${decayCorrection ?? 'missing'} (requires START)`};
    if(!patientWeightKg) return {...base, reason:'Missing patient weight (0010,1030)'};
    if(!seriesTime) return {...base, reason:'Missing series time (0008,0031)'};
    if(!radInfoData) return {...base, reason:'Missing radiopharmaceutical sequence (0054,0016)'};
    if(!injectedDoseBq) return {...base, reason:'Missing total injected dose (0018,1074)'};
    if(!halfLifeSec) return {...base, reason:'Missing radionuclide half-life (0018,1075)'};
    if(!injectionTime) return {...base, reason:'Missing injection start time (0018,1072)'};

    const injectionSeconds=dicomTimeToSeconds(injectionTime);
    const seriesSeconds=dicomTimeToSeconds(seriesTime);
    let elapsedSec=seriesSeconds-injectionSeconds;
    if(elapsedSec<0) elapsedSec+=24*3600;
    if(elapsedSec<0||elapsedSec>24*3600)
    {
        return {...base, elapsedSec, reason:'Elapsed decay time out of range'};
    }
    const decayedDoseBq=injectedDoseBq*Math.exp(-Math.log(2)*(elapsedSec/halfLifeSec));
    const factor=(patientWeightKg*1000)/decayedDoseBq;
    return {...base, elapsedSec, decayedDoseBq, factor};
}

export function computeSuvFactor(slice:Slice):number|null
{
    return extractSuvDerivation(slice).factor;
}

// Common DICOM tag names for the metadata inspector table
const DICOM_TAG_NAMES: Record<string, string> = {
    x00080005: 'SpecificCharacterSet',
    x00080008: 'ImageType',
    x00080016: 'SOPClassUID',
    x00080018: 'SOPInstanceUID',
    x00080020: 'StudyDate',
    x00080021: 'SeriesDate',
    x00080022: 'AcquisitionDate',
    x00080023: 'ContentDate',
    x00080030: 'StudyTime',
    x00080031: 'SeriesTime',
    x00080032: 'AcquisitionTime',
    x00080033: 'ContentTime',
    x00080050: 'AccessionNumber',
    x00080060: 'Modality',
    x00080070: 'Manufacturer',
    x00080080: 'InstitutionName',
    x00081030: 'StudyDescription',
    x0008103e: 'SeriesDescription',
    x00081090: 'ManufacturerModelName',
    x00100010: 'PatientName',
    x00100020: 'PatientID',
    x00100030: 'PatientBirthDate',
    x00100040: 'PatientSex',
    x00101010: 'PatientAge',
    x00101020: 'PatientSize',
    x00101030: 'PatientWeight',
    x00180015: 'BodyPartExamined',
    x00180050: 'SliceThickness',
    x00180060: 'KVP',
    x00181020: 'SoftwareVersions',
    x00181071: 'RadiopharmaceuticalVolume',
    x00181072: 'RadiopharmaceuticalStartTime',
    x00181074: 'RadionuclideTotalDose',
    x00181075: 'RadionuclideHalfLife',
    x00181076: 'RadionuclidePositronFraction',
    x00181078: 'RadiopharmaceuticalStartDateTime',
    x00181150: 'ExposureTime',
    x00181151: 'XRayTubeCurrent',
    x00181210: 'ConvolutionKernel',
    x00185100: 'PatientPosition',
    x0020000d: 'StudyInstanceUID',
    x0020000e: 'SeriesInstanceUID',
    x00200010: 'StudyID',
    x00200011: 'SeriesNumber',
    x00200013: 'InstanceNumber',
    x00200032: 'ImagePositionPatient',
    x00200037: 'ImageOrientationPatient',
    x00200052: 'FrameOfReferenceUID',
    x00201041: 'SliceLocation',
    x00280002: 'SamplesPerPixel',
    x00280004: 'PhotometricInterpretation',
    x00280010: 'Rows',
    x00280011: 'Columns',
    x00280030: 'PixelSpacing',
    x00280100: 'BitsAllocated',
    x00280101: 'BitsStored',
    x00280102: 'HighBit',
    x00280103: 'PixelRepresentation',
    x00281050: 'WindowCenter',
    x00281051: 'WindowWidth',
    x00281052: 'RescaleIntercept',
    x00281053: 'RescaleSlope',
    x00281054: 'RescaleType',
    x00540016: 'RadiopharmaceuticalInformationSequence',
    x00540081: 'NumberOfSlices',
    x00541000: 'SeriesType',
    x00541001: 'Units',
    x00541002: 'CountsSource',
    x00541100: 'RandomsCorrectionMethod',
    x00541101: 'AttenuationCorrectionMethod',
    x00541102: 'DecayCorrection',
    x00541103: 'ReconstructionMethod',
    x00541300: 'FrameReferenceTime',
    x00541321: 'DecayFactor',
};

function formatTagKey(key: string): string {
    const clean = key.replace(/^x/i, '').toUpperCase();
    return clean.length === 8 ? `(${clean.slice(0, 4)},${clean.slice(4)})` : key;
}

function readElementValue(dataset: DataSet, key: string, vr: string, length: number): string {
    if (key === 'x7fe00010') return `<PixelData, ${length.toLocaleString()} bytes>`;
    if (vr === 'SQ') return `<Sequence>`;
    if (vr === 'OB' || vr === 'OW' || vr === 'OF' || vr === 'OD' || vr === 'UN') {
        return `<${vr}, ${length.toLocaleString()} bytes>`;
    }
    if (vr === 'US') return String(dataset.uint16(key) ?? '');
    if (vr === 'SS') return String(dataset.int16(key) ?? '');
    if (vr === 'UL') return String(dataset.uint32(key) ?? '');
    if (vr === 'SL') return String(dataset.int32(key) ?? '');
    if (vr === 'FL') return String(dataset.float(key) ?? '');
    if (vr === 'FD') return String(dataset.double(key) ?? '');
    if (length > 512) return `<${vr || 'data'}, ${length.toLocaleString()} bytes>`;
    const str = dataset.string(key);
    if (str === undefined) return '';
    // strip non-printable bytes if a private/implicit tag wasn't text
    return str.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim();
}

function extractDicomTags(dataset: DataSet, prefix = ''): DicomTagEntry[] {
    const entries: DicomTagEntry[] = [];
    const keys = Object.keys(dataset.elements).sort();
    for (const key of keys) {
        const el = dataset.elements[key];
        const vr = el.vr ?? '';
        const name = DICOM_TAG_NAMES[key] ?? (parseInt(key.slice(1, 5), 16) % 2 === 1 ? 'PrivateTag' : 'Unknown');
        if (el.items && el.items.length > 0) {
            entries.push({
                tag: `${prefix}${formatTagKey(key)}`,
                name,
                vr: vr || 'SQ',
                value: `${el.items.length} item${el.items.length === 1 ? '' : 's'}`,
            });
            // expand radiopharmaceutical sequence so SUV tags appear in the searchable table
            if (key === 'x00540016' && el.items[0]?.dataSet) {
                entries.push(...extractDicomTags(el.items[0].dataSet, '↳ '));
            }
            continue;
        }
        entries.push({
            tag: `${prefix}${formatTagKey(key)}`,
            name,
            vr,
            value: readElementValue(dataset, key, vr, el.length),
        });
    }
    return entries;
}
function buildSeriesVolume(series:Slice[]):{sortedSlices:Slice[],geometry:VolumeGeometry,scalars:Float32Array}
{
    const {slices:sortedSlices,normal,gaps,minGap,maxGap,avgGap}=sortSlices(series);
    const{scalars,geometry}=buildVolume(sortedSlices,normal,avgGap);
    return {sortedSlices,geometry,scalars};

}
export interface SeriesInfo {
    seriesUID: string;
    modality: 'PT' | 'CT';
    description: string;
    sliceCount: number;
    frameOfRefUID: string | undefined;
    minZ: number;
    maxZ: number;
    slices: Slice[];
}

export interface ParsedDicomFolder {
    petSeries: SeriesInfo[];
    ctSeries: SeriesInfo[];
    defaultPetUID: string;
    defaultCtUID: string | undefined;
    fileNames: string[];
}

function summarizeSeries(series: Slice[], modality: 'PT' | 'CT'): SeriesInfo {
    const { minZ, maxZ } = zRange(series);
    const desc = series[0].dataset.string('x0008103e')?.trim();
    return {
        seriesUID: series[0].seriesUID,
        modality,
        description: desc || `${modality} series`,
        sliceCount: series.length,
        frameOfRefUID: series[0].frameOfRefUID,
        minZ,
        maxZ,
        slices: series,
    };
}

//parse all dicom files once and return all discovered PET and CT series
export async function parseDicomFolder(files: Blob[]): Promise<ParsedDicomFolder> {
    let unreadableCount = 0;
    const promisedSlices = files.map((file) => parseFile(file, () => { unreadableCount++; }));
    const results = await Promise.all(promisedSlices);
    const slices = results.filter((slice) => slice !== null);

    if (unreadableCount > 0) {
        console.warn(`${unreadableCount} of ${files.length} files could not be read (on Windows, paths over 260 characters can fail to open).`);
    }
    if (slices.length === 0) {
        if (unreadableCount > 0) {
            throw new Error(
                `Could not read ${unreadableCount} of ${files.length} files. On Windows, move the DICOM folder to a shorter path (e.g. C:\\dicom) to avoid the 260-character path limit.`
            );
        }
        throw new Error('No CT or PET image slices found in the dropped files.');
    }
    const groups = groupBySeries(slices);
    const pickedSeries = pickPetCt(groups);
    if (!pickedSeries) {
        const hint = unreadableCount > 0
            ? ` (${unreadableCount} files could not be read — on Windows, try moving the folder to a shorter path like C:\\dicom.)`
            : '';
        throw new Error(`No PET series found in the dropped files.${hint}`);
    }

    const petSeries: SeriesInfo[] = [];
    const ctSeries: SeriesInfo[] = [];
    for (const group of groups.values()) {
        if (group[0].modality === 'PT') {
            petSeries.push(summarizeSeries(group, 'PT'));
        } else if (group[0].modality === 'CT') {
            ctSeries.push(summarizeSeries(group, 'CT'));
        }
    }

    petSeries.sort((a, b) => b.sliceCount - a.sliceCount);
    ctSeries.sort((a, b) => b.sliceCount - a.sliceCount);

    return {
        petSeries,
        ctSeries,
        defaultPetUID: pickedSeries.pet[0].seriesUID,
        defaultCtUID: pickedSeries.ct?.[0].seriesUID,
        fileNames: files.map((f) => (f instanceof File ? f.name : '')),
    };
}

//build a VolumeStudy from already-parsed slices using the user's chosen PET and CT series
export function buildStudyFromSelection(
    folder: ParsedDicomFolder,
    petUID: string,
    ctUID?: string
): VolumeStudy {
    const petInfo = folder.petSeries.find((s) => s.seriesUID === petUID);
    if (!petInfo) {
        throw new Error(`Selected PET series not found: ${petUID}`);
    }
    const petSeries = petInfo.slices;
    const ctInfo = ctUID ? folder.ctSeries.find((s) => s.seriesUID === ctUID) : undefined;
    const ctSeries = ctInfo?.slices;
    const ctSameFrame =
        ctInfo !== undefined &&
        petInfo.frameOfRefUID !== undefined &&
        ctInfo.frameOfRefUID === petInfo.frameOfRefUID;

    const { sortedSlices: petSortedSlices, geometry: petGeometry, scalars: petScalars } =
        buildSeriesVolume(petSeries);
    const suv = extractSuvDerivation(petSortedSlices[0]);
    const suvFactor = suv.factor;
    let petUnits: ScalarUnits;
    if (suvFactor !== null) {
        for (let i = 0; i < petScalars.length; i++) {
            petScalars[i] *= suvFactor;
        }
        petUnits = 'SUVbw';
    } else {
        petUnits = 'Bq/ml';
    }
    const petMetadata: Record<string, string | number> = {
        seriesDescription: petInfo.description,
        seriesUID: petInfo.seriesUID,
        studyUID: petSeries[0].dataset.string('x0020000d') ?? 'unknown',
        frameOfReferenceUID: petSeries[0].frameOfRefUID ?? 'unknown',
        ...(suv.rawUnits !== undefined && { suvRawUnits: suv.rawUnits }),
        ...(suv.decayCorrection !== undefined && { suvDecayCorrection: suv.decayCorrection }),
        ...(suv.patientWeightKg !== undefined && { suvPatientWeightKg: suv.patientWeightKg }),
        ...(suv.injectedDoseBq !== undefined && { suvInjectedDoseBq: suv.injectedDoseBq }),
        ...(suv.halfLifeSec !== undefined && { suvHalfLifeSec: suv.halfLifeSec }),
        ...(suv.injectionTime !== undefined && { suvInjectionTime: suv.injectionTime }),
        ...(suv.seriesTime !== undefined && { suvSeriesTime: suv.seriesTime }),
        ...(suv.elapsedSec !== undefined && { suvElapsedSec: suv.elapsedSec }),
        ...(suv.decayedDoseBq !== undefined && { suvDecayedDoseBq: suv.decayedDoseBq }),
        ...(suv.factor !== null && { suvFactor: suv.factor }),
        ...(suv.reason !== undefined && { suvReason: suv.reason }),
    };
    const petChannel = createChannel({
        modality: 'PT',
        geometry: petGeometry,
        scalars: petScalars,
        units: petUnits,
        metadata: petMetadata,
        dicomTags: extractDicomTags(petSortedSlices[0].dataset),
    });

    let ctChannel: VolumeChannel | undefined;
    try {
        if (ctSeries && ctInfo) {
            if (!ctSameFrame) {
                console.warn('different exam, alignment not guaranteed');
            }
            const { sortedSlices: ctSortedSlices, geometry: ctGeometry, scalars: ctScalars } = buildSeriesVolume(ctSeries);
            const ctMetadata = {
                seriesDescription: ctInfo.description,
                seriesUID: ctInfo.seriesUID,
                sameFrameAsPet: ctSameFrame ? 'yes' : 'no',
                studyUID: ctSeries[0].dataset.string('x0020000d') ?? 'unknown',
                frameOfReferenceUID: ctSeries[0].frameOfRefUID ?? 'unknown',
            };
            ctChannel = createChannel({
                modality: 'CT',
                geometry: ctGeometry,
                scalars: ctScalars,
                units: 'HU',
                metadata: ctMetadata,
                dicomTags: extractDicomTags(ctSortedSlices[0].dataset),
            });
        }
    } catch (err) {
        console.warn('CT skipped: ' + (err instanceof Error ? err.message : String(err)));
    }

    return createStudy({
        pet: petChannel,
        ct: ctChannel,
        source: { format: 'dicom', files: folder.fileNames },
    });
}

export async function load(files: Blob[]): Promise<VolumeStudy> {
    const folder = await parseDicomFolder(files);
    return buildStudyFromSelection(folder, folder.defaultPetUID, folder.defaultCtUID);
}
