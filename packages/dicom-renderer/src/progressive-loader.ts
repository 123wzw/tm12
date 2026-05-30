import type { DicomSliceResponse, CacheStats } from './workers/dicom-loader.worker';

export interface SliceInfo {
  sopInstanceUid: string;
  url: string;
  instanceNumber: number;
  sliceLocation?: number;
}

export interface LoaderOptions {
  preloadWindow?: number;
  maxCacheSize?: number;
  baseUrl?: string;
}

export type LoaderEvent =
  | { type: 'sliceLoaded'; slice: SliceInfo; pixelData: any; metadata: any }
  | { type: 'sliceLoading'; slice: SliceInfo }
  | { type: 'error'; slice: SliceInfo; error: string }
  | { type: 'cacheStats'; stats: CacheStats }
  | { type: 'currentSliceChanged'; index: number; slice: SliceInfo };

let workerInstance: Worker | null = null;

function getWorker(): Worker {
  if (!workerInstance && typeof window !== 'undefined') {
    const workerUrl = new URL(
      './workers/dicom-loader.worker.js',
      import.meta.url
    );
    workerInstance = new Worker(workerUrl, { type: 'module' });
  }
  return workerInstance!;
}

export class ProgressiveDicomLoader {
  private slices: SliceInfo[] = [];
  private currentIndex = 0;
  private preloadWindow = 10;
  private listeners = new Map<string, Array<(event: LoaderEvent) => void>>();
  private loadedSlices = new Set<string>();
  private loadingSlices = new Set<string>();
  private worker: Worker | null = null;
  private baseUrl = '';

  constructor(slices: SliceInfo[], options: LoaderOptions = {}) {
    this.slices = slices.sort((a, b) => a.instanceNumber - b.instanceNumber);
    this.preloadWindow = options.preloadWindow || 10;
    this.baseUrl = options.baseUrl || '';

    if (typeof window !== 'undefined') {
      this.initWorker();
    }
  }

  private initWorker(): void {
    this.worker = getWorker();
    this.worker.onmessage = (e: MessageEvent) => {
      const data = e.data;

      if (data.type === 'sliceLoaded') {
        const response = data as DicomSliceResponse;
        this.loadedSlices.add(response.sopInstanceUid);
        this.loadingSlices.delete(response.sopInstanceUid);

        const slice = this.slices.find(s => s.sopInstanceUid === response.sopInstanceUid);
        if (slice) {
          this.emit('sliceLoaded', {
            type: 'sliceLoaded',
            slice,
            pixelData: response.pixelData,
            metadata: response.metadata,
          });
        }
      } else if (data.type === 'error') {
        const slice = this.slices.find(s => s.sopInstanceUid === data.sopInstanceUid);
        if (slice) {
          this.loadingSlices.delete(data.sopInstanceUid);
          this.emit('error', { type: 'error', slice, error: data.error });
        }
      } else if (data.type === 'cacheStats') {
        this.emit('cacheStats', { type: 'cacheStats', stats: data });
      }
    };
  }

  setSlices(slices: SliceInfo[]): void {
    this.slices = slices.sort((a, b) => a.instanceNumber - b.instanceNumber);
    this.loadedSlices.clear();
    this.loadingSlices.clear();
    if (this.currentIndex >= this.slices.length) {
      this.currentIndex = 0;
    }
    this.loadCurrentSlice();
  }

  getCurrentIndex(): number {
    return this.currentIndex;
  }

  getCurrentSlice(): SliceInfo | null {
    return this.slices[this.currentIndex] || null;
  }

  getTotalSlices(): number {
    return this.slices.length;
  }

  getSlice(index: number): SliceInfo | null {
    return this.slices[index] || null;
  }

  isLoaded(sopInstanceUid: string): boolean {
    return this.loadedSlices.has(sopInstanceUid);
  }

  isLoading(sopInstanceUid: string): boolean {
    return this.loadingSlices.has(sopInstanceUid);
  }

  goToSlice(index: number): SliceInfo | null {
    if (index < 0 || index >= this.slices.length) return null;
    this.currentIndex = index;

    const slice = this.slices[index];
    this.emit('currentSliceChanged', { type: 'currentSliceChanged', index, slice });

    this.loadCurrentSlice();
    this.preloadAdjacentSlices();

    return slice;
  }

  nextSlice(): SliceInfo | null {
    return this.goToSlice(this.currentIndex + 1);
  }

  prevSlice(): SliceInfo | null {
    return this.goToSlice(this.currentIndex - 1);
  }

  private loadCurrentSlice(): void {
    const slice = this.slices[this.currentIndex];
    if (!slice) return;

    if (this.loadedSlices.has(slice.sopInstanceUid)) return;

    this.loadSlice(slice, 'high');
  }

  private preloadAdjacentSlices(): void {
    const start = Math.max(0, this.currentIndex - this.preloadWindow);
    const end = Math.min(this.slices.length - 1, this.currentIndex + this.preloadWindow);

    const preloadUids: string[] = [];
    const urls: Record<string, string> = {};

    for (let i = start; i <= end; i++) {
      const slice = this.slices[i];
      if (!slice) continue;
      if (this.loadedSlices.has(slice.sopInstanceUid)) continue;
      if (this.loadingSlices.has(slice.sopInstanceUid)) continue;

      preloadUids.push(slice.sopInstanceUid);
      urls[slice.sopInstanceUid] = this.baseUrl ? `${this.baseUrl}/${slice.url}` : slice.url;
    }

    if (preloadUids.length > 0 && this.worker) {
      this.worker.postMessage({
        type: 'preloadSlices',
        sopInstanceUids: preloadUids,
        urls,
      });
    }
  }

  private loadSlice(slice: SliceInfo, priority: 'high' | 'low'): void {
    if (!this.worker) return;

    this.loadingSlices.add(slice.sopInstanceUid);
    this.emit('sliceLoading', { type: 'sliceLoading', slice });

    const url = this.baseUrl ? `${this.baseUrl}/${slice.url}` : slice.url;

    this.worker.postMessage({
      type: 'loadSlice',
      sopInstanceUid: slice.sopInstanceUid,
      url,
      priority,
    });
  }

  on(event: 'sliceLoaded', callback: (e: { type: 'sliceLoaded'; slice: SliceInfo; pixelData: any; metadata: any }) => void): () => void;
  on(event: 'sliceLoading', callback: (e: { type: 'sliceLoading'; slice: SliceInfo }) => void): () => void;
  on(event: 'error', callback: (e: { type: 'error'; slice: SliceInfo; error: string }) => void): () => void;
  on(event: 'cacheStats', callback: (e: { type: 'cacheStats'; stats: CacheStats }) => void): () => void;
  on(event: 'currentSliceChanged', callback: (e: { type: 'currentSliceChanged'; index: number; slice: SliceInfo }) => void): () => void;
  on(event: string, callback: (e: any) => void): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event)!.push(callback);
    return () => {
      const arr = this.listeners.get(event);
      if (arr) {
        const idx = arr.indexOf(callback);
        if (idx >= 0) arr.splice(idx, 1);
      }
    };
  }

  private emit(event: string, data: LoaderEvent): void {
    const callbacks = this.listeners.get(event) || [];
    for (const cb of callbacks) {
      try {
        cb(data);
      } catch (err) {
        console.error(`[ProgressiveDicomLoader] Listener error for ${event}:`, err);
      }
    }
  }

  clearCache(): void {
    this.loadedSlices.clear();
    this.loadingSlices.clear();
    if (this.worker) {
      this.worker.postMessage({ type: 'clearCache' });
    }
  }

  getStats(): void {
    if (this.worker) {
      this.worker.postMessage({ type: 'getStats' });
    }
  }

  dispose(): void {
    this.listeners.clear();
    this.loadedSlices.clear();
    this.loadingSlices.clear();
    if (this.worker) {
      this.worker.postMessage({ type: 'clearCache' });
    }
  }
}
