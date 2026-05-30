export interface ImageViewportState {
  windowCenter: number;
  windowWidth: number;
  scale: number;
  translation: { x: number; y: number };
}

export { ProgressiveDicomLoader } from './progressive-loader';

export interface DicomSeriesState {
  seriesInstanceUid: string;
  seriesNumber: number;
  seriesDescription: string;
  modality: string;
  numberOfInstances: number;
  currentViewport: ImageViewportState;
  defaultViewport: ImageViewportState;
  presetViewports: Record<string, ImageViewportState>;
  isDerived: boolean;
}

export interface DicomMetadata {
  patientId: string;
  patientName: string;
  studyDate: string;
  modality: string;
  rows: number;
  columns: number;
  bitsAllocated: number;
  photometricInterpretation: string;
  sliceLocation: number | null;
  sliceThickness: number | null;
}

export interface LoadedImage {
  imageId: string;
  metadata: DicomMetadata;
  pixelData: Uint16Array | Int16Array | Uint8Array;
  minPixelValue: number;
  maxPixelValue: number;
}

const MODALITY_PRESETS: Record<string, Record<string, { center: number; width: number }>> = {
  CT: {
    lung: { center: -600, width: 1500 },
    mediastinal: { center: 40, width: 350 },
    bone: { center: 400, width: 2000 },
    brain: { center: 40, width: 80 },
  },
  MRI: {
    t1: { center: 500, width: 1000 },
    t2: { center: 1000, width: 2000 },
    flair: { center: 800, width: 1800 },
    contrast: { center: 600, width: 1200 },
  },
  XR: {
    default: { center: 1024, width: 2048 },
  },
};

export class SeriesViewportStateManager {
  private seriesStates = new Map<string, DicomSeriesState>();
  private activeSeriesUid: string | null = null;
  private listeners: Array<(seriesUid: string, state: DicomSeriesState) => void> = [];

  addSeries(series: Omit<DicomSeriesState, 'currentViewport' | 'defaultViewport' | 'presetViewports' | 'isDerived'> & {
    defaultCenter?: number;
    defaultWidth?: number;
  }): DicomSeriesState {
    const modality = series.modality.toUpperCase();
    const defaultCenter = series.defaultCenter ?? (MODALITY_PRESETS[modality]?.mediastinal?.center || MODALITY_PRESETS[modality]?.t1?.center || 128);
    const defaultWidth = series.defaultWidth ?? (MODALITY_PRESETS[modality]?.mediastinal?.width || MODALITY_PRESETS[modality]?.t1?.width || 256);

    const presetViewports: Record<string, ImageViewportState> = {};
    const presets = MODALITY_PRESETS[modality] || {};
    for (const [name, preset] of Object.entries(presets)) {
      presetViewports[name] = {
        windowCenter: preset.center,
        windowWidth: preset.width,
        scale: 1.0,
        translation: { x: 0, y: 0 },
      };
    }

    const state: DicomSeriesState = {
      seriesInstanceUid: series.seriesInstanceUid,
      seriesNumber: series.seriesNumber,
      seriesDescription: series.seriesDescription,
      modality: series.modality,
      numberOfInstances: series.numberOfInstances,
      isDerived: series.modality === 'SEG' || series.modality === 'RTSTRUCT' || false,
      defaultViewport: {
        windowCenter: defaultCenter,
        windowWidth: defaultWidth,
        scale: 1.0,
        translation: { x: 0, y: 0 },
      },
      currentViewport: {
        windowCenter: defaultCenter,
        windowWidth: defaultWidth,
        scale: 1.0,
        translation: { x: 0, y: 0 },
      },
      presetViewports,
    };

    this.seriesStates.set(series.seriesInstanceUid, state);
    return state;
  }

  removeSeries(seriesInstanceUid: string): boolean {
    return this.seriesStates.delete(seriesInstanceUid);
  }

  getSeries(seriesInstanceUid: string): DicomSeriesState | undefined {
    return this.seriesStates.get(seriesInstanceUid);
  }

  getAllSeries(): DicomSeriesState[] {
    return Array.from(this.seriesStates.values()).sort((a, b) => a.seriesNumber - b.seriesNumber);
  }

  setActiveSeries(seriesInstanceUid: string): DicomSeriesState | null {
    if (!this.seriesStates.has(seriesInstanceUid)) return null;
    this.activeSeriesUid = seriesInstanceUid;
    const state = this.seriesStates.get(seriesInstanceUid)!;
    this.notifyListeners(seriesInstanceUid, state);
    return state;
  }

  getActiveSeries(): DicomSeriesState | null {
    return this.activeSeriesUid ? this.seriesStates.get(this.activeSeriesUid) || null : null;
  }

  updateViewport(seriesInstanceUid: string, updates: Partial<ImageViewportState>): DicomSeriesState | null {
    const state = this.seriesStates.get(seriesInstanceUid);
    if (!state) return null;

    state.currentViewport = { ...state.currentViewport, ...updates };
    this.notifyListeners(seriesInstanceUid, state);
    return state;
  }

  applyPreset(seriesInstanceUid: string, presetName: string): DicomSeriesState | null {
    const state = this.seriesStates.get(seriesInstanceUid);
    if (!state) return null;

    const preset = state.presetViewports[presetName];
    if (!preset) return null;

    state.currentViewport = { ...preset, scale: state.currentViewport.scale, translation: { ...state.currentViewport.translation } };
    this.notifyListeners(seriesInstanceUid, state);
    return state;
  }

  resetToDefault(seriesInstanceUid: string): DicomSeriesState | null {
    const state = this.seriesStates.get(seriesInstanceUid);
    if (!state) return null;

    state.currentViewport = { ...state.defaultViewport };
    this.notifyListeners(seriesInstanceUid, state);
    return state;
  }

  onChange(callback: (seriesUid: string, state: DicomSeriesState) => void): () => void {
    this.listeners.push(callback);
    return () => {
      const idx = this.listeners.indexOf(callback);
      if (idx >= 0) this.listeners.splice(idx, 1);
    };
  }

  private notifyListeners(seriesUid: string, state: DicomSeriesState): void {
    for (const listener of this.listeners) {
      listener(seriesUid, state);
    }
  }

  clear(): void {
    this.seriesStates.clear();
    this.activeSeriesUid = null;
    this.listeners = [];
  }
}

declare global {
  interface Window {
    cornerstone: any;
    cornerstoneWADOImageLoader: any;
    dicomParser: any;
  }
}

let initialized = false;

export function initCornerstone(): void {
  if (initialized || typeof window === 'undefined') return;

  import('cornerstone-core').then((cornerstone) => {
    import('cornerstone-wado-image-loader').then((wadoLoader) => {
      import('dicom-parser').then((dicomParser) => {
        (window as any).cornerstone = cornerstone.default || cornerstone;
        (window as any).cornerstoneWADOImageLoader = wadoLoader.default || wadoLoader;
        (window as any).dicomParser = dicomParser.default || dicomParser;

        (window as any).cornerstoneWADOImageLoader.external.cornerstone = (window as any).cornerstone;
        (window as any).cornerstoneWADOImageLoader.external.dicomParser = (window as any).dicomParser;

        (window as any).cornerstoneWADOImageLoader.configure({
          useWebWorkers: true,
          webWorkerPath: '/cornerstone-wado-image-loader.worker.js',
        });

        initialized = true;
      });
    });
  });
}

export function createImageIdFromBlob(blob: Blob): string {
  const blobUrl = URL.createObjectURL(blob);
  return `wadouri:${blobUrl}`;
}

export function parseDicomMetadata(arrayBuffer: ArrayBuffer): DicomMetadata {
  if (typeof window !== 'undefined' && (window as any).dicomParser) {
    try {
      const dataSet = (window as any).dicomParser.parseDicom(arrayBuffer);
      return {
        patientId: dataSet.string('x00100020') || '',
        patientName: dataSet.string('x00100010') || '',
        studyDate: dataSet.string('x00080020') || '',
        modality: dataSet.string('x00080060') || '',
        rows: parseInt(dataSet.uint16('x00280010') || '0', 10),
        columns: parseInt(dataSet.uint16('x00280011') || '0', 10),
        bitsAllocated: parseInt(dataSet.uint16('x00280100') || '16', 10),
        photometricInterpretation: dataSet.string('x00280004') || 'MONOCHROME2',
        sliceLocation: parseFloat(dataSet.floatString('x00201041') || '0') || null,
        sliceThickness: parseFloat(dataSet.floatString('x00180050') || '0') || null,
      };
    } catch {
    }
  }

  return {
    patientId: '',
    patientName: '',
    studyDate: '',
    modality: '',
    rows: 512,
    columns: 512,
    bitsAllocated: 16,
    photometricInterpretation: 'MONOCHROME2',
    sliceLocation: null,
    sliceThickness: null,
  };
}

export function applyWindowLevel(pixelData: Int16Array, width: number, height: number,
  windowCenter: number, windowWidth: number): Uint8ClampedArray {
  const output = new Uint8ClampedArray(width * height * 4);
  const minValue = windowCenter - windowWidth / 2;
  const maxValue = windowCenter + windowWidth / 2;

  for (let i = 0; i < width * height; i++) {
    let pixel = pixelData[i];
    if (pixel < minValue) pixel = minValue;
    if (pixel > maxValue) pixel = maxValue;
    const normalized = ((pixel - minValue) / windowWidth) * 255;
    const idx = i * 4;
    output[idx] = normalized;
    output[idx + 1] = normalized;
    output[idx + 2] = normalized;
    output[idx + 3] = 255;
  }

  return output;
}

export class DicomRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private imageData: ImageData | null = null;
  private pixelData: Int16Array | null = null;
  private width = 0;
  private height = 0;

  private viewportState: ImageViewportState = {
    windowCenter: 128,
    windowWidth: 256,
    scale: 1.0,
    translation: { x: 0, y: 0 },
  };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to get canvas context');
    this.ctx = ctx;
  }

  setPixelData(pixelData: Int16Array, width: number, height: number): void {
    this.pixelData = pixelData;
    this.width = width;
    this.height = height;

    let min = Infinity, max = -Infinity;
    for (let i = 0; i < pixelData.length; i++) {
      min = Math.min(min, pixelData[i]);
      max = Math.max(max, pixelData[i]);
    }

    this.viewportState.windowCenter = (min + max) / 2;
    this.viewportState.windowWidth = max - min || 1;

    this.render();
  }

  setWindowLevel(center: number, width: number): void {
    this.viewportState.windowCenter = center;
    this.viewportState.windowWidth = width;
    this.render();
  }

  setScale(scale: number): void {
    this.viewportState.scale = scale;
    this.render();
  }

  translate(dx: number, dy: number): void {
    this.viewportState.translation.x += dx;
    this.viewportState.translation.y += dy;
    this.render();
  }

  getViewportState(): ImageViewportState {
    return { ...this.viewportState };
  }

  private render(): void {
    if (!this.pixelData || !this.width || !this.height) return;

    const rendered = applyWindowLevel(
      this.pixelData,
      this.width,
      this.height,
      this.viewportState.windowCenter,
      this.viewportState.windowWidth
    );

    this.canvas.width = this.width;
    this.canvas.height = this.height;

    const imgData = this.ctx.createImageData(this.width, this.height);
    imgData.data.set(rendered);
    this.ctx.putImageData(imgData, 0, 0);
  }
}
