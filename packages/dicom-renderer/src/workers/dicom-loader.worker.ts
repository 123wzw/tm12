/// <reference lib="webworker" />

export interface DicomSliceRequest {
  type: 'loadSlice';
  sopInstanceUid: string;
  url: string;
  priority: 'high' | 'low';
}

export interface DicomSliceResponse {
  type: 'sliceLoaded';
  sopInstanceUid: string;
  pixelData: Uint16Array | Int16Array | Uint8Array;
  metadata: {
    rows: number;
    columns: number;
    bitsAllocated: number;
    minPixelValue: number;
    maxPixelValue: number;
    windowCenter: number;
    windowWidth: number;
  };
}

export interface CacheStats {
  type: 'cacheStats';
  size: number;
  maxSize: number;
  hits: number;
  misses: number;
}

interface CacheEntry {
  sopInstanceUid: string;
  pixelData: Uint16Array | Int16Array | Uint8Array;
  metadata: any;
  lastAccessed: number;
  size: number;
}

const MAX_CACHE_SIZE = 50;
const cache = new Map<string, CacheEntry>();
let stats = { hits: 0, misses: 0 };

const lru = {
  get(sopInstanceUid: string): CacheEntry | undefined {
    const entry = cache.get(sopInstanceUid);
    if (entry) {
      entry.lastAccessed = Date.now();
      stats.hits++;
      return entry;
    }
    stats.misses++;
    return undefined;
  },

  set(entry: CacheEntry): void {
    if (cache.size >= MAX_CACHE_SIZE) {
      this.evictLRU();
    }
    cache.set(entry.sopInstanceUid, entry);
  },

  evictLRU(): void {
    let oldestKey = '';
    let oldestTime = Infinity;
    for (const [key, entry] of cache.entries()) {
      if (entry.lastAccessed < oldestTime) {
        oldestTime = entry.lastAccessed;
        oldestKey = key;
      }
    }
    if (oldestKey) {
      cache.delete(oldestKey);
    }
  },

  getStats(): CacheStats {
    return {
      type: 'cacheStats',
      size: cache.size,
      maxSize: MAX_CACHE_SIZE,
      hits: stats.hits,
      misses: stats.misses,
    };
  },

  clear(): void {
    cache.clear();
    stats = { hits: 0, misses: 0 };
  },
};

function estimateSize(pixelData: any): number {
  return pixelData.byteLength || 0;
}

async function decodeDicom(url: string): Promise<{ pixelData: any; metadata: any }> {
  const response = await fetch(url);
  const arrayBuffer = await response.arrayBuffer();

  const dicomParser = await import('dicom-parser');
  const dataSet = dicomParser.default.parseDicom(new Uint8Array(arrayBuffer));

  const rows = dataSet.uint16('x00280010') || 512;
  const columns = dataSet.uint16('x00280011') || 512;
  const bitsAllocated = dataSet.uint16('x00280100') || 16;
  const pixelDataElement = dataSet.elements.x7fe00010;
  const pixelDataOffset = pixelDataElement.dataOffset;

  let pixelData: any;
  const pixelDataArray = new Uint8Array(arrayBuffer, pixelDataOffset, pixelDataElement.length);

  if (bitsAllocated === 16) {
    pixelData = new Int16Array(pixelDataArray.buffer, pixelDataArray.byteOffset, pixelDataArray.length / 2);
  } else if (bitsAllocated === 8) {
    pixelData = new Uint8Array(pixelDataArray);
  } else {
    pixelData = new Uint16Array(pixelDataArray.buffer, pixelDataArray.byteOffset, pixelDataArray.length / 2);
  }

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < pixelData.length; i++) {
    const val = pixelData[i];
    if (val < min) min = val;
    if (val > max) max = val;
  }

  const windowCenter = parseInt(String(dataSet.floatString('x00281050') || (min + max) / 2), 10);
  const windowWidth = parseInt(String(dataSet.floatString('x00281051') || (max - min || 1)), 10);

  return {
    pixelData,
    metadata: {
      rows,
      columns,
      bitsAllocated,
      minPixelValue: min,
      maxPixelValue: max,
      windowCenter,
      windowWidth,
    },
  };
}

const loadQueue: Array<DicomSliceRequest> = [];
let isProcessing = false;

async function processQueue() {
  if (isProcessing) return;
  isProcessing = true;

  while (loadQueue.length > 0) {
    loadQueue.sort((a, b) => (a.priority === 'high' ? -1 : 1) - (b.priority === 'high' ? -1 : 1));

    const request = loadQueue.shift();
    if (!request) break;

    const cached = lru.get(request.sopInstanceUid);
    if (cached) {
      const response: DicomSliceResponse = {
        type: 'sliceLoaded',
        sopInstanceUid: request.sopInstanceUid,
        pixelData: cached.pixelData,
        metadata: cached.metadata,
      };
      postMessage(response, [cached.pixelData.buffer]);
      continue;
    }

    try {
      const result = await decodeDicom(request.url);
      const entry: CacheEntry = {
        sopInstanceUid: request.sopInstanceUid,
        pixelData: result.pixelData,
        metadata: result.metadata,
        lastAccessed: Date.now(),
        size: estimateSize(result.pixelData),
      };
      lru.set(entry);

      const response: DicomSliceResponse = {
        type: 'sliceLoaded',
        sopInstanceUid: request.sopInstanceUid,
        pixelData: result.pixelData.slice(),
        metadata: result.metadata,
      };
      postMessage(response);
    } catch (error) {
      postMessage({
        type: 'error',
        sopInstanceUid: request.sopInstanceUid,
        error: String(error),
      });
    }
  }

  isProcessing = false;
  postMessage(lru.getStats());
}

self.onmessage = (e: MessageEvent) => {
  const data = e.data;

  switch (data.type) {
    case 'loadSlice': {
      const existingIdx = loadQueue.findIndex(r => r.sopInstanceUid === data.sopInstanceUid);
      if (existingIdx >= 0) {
        loadQueue[existingIdx].priority = data.priority;
      } else {
        loadQueue.push(data as DicomSliceRequest);
      }
      processQueue();
      break;
    }

    case 'preloadSlices': {
      const requests = data.sopInstanceUids.map((uid: string) => ({
        type: 'loadSlice',
        sopInstanceUid: uid,
        url: data.urls[uid],
        priority: 'low' as const,
      }));
      loadQueue.push(...requests);
      processQueue();
      break;
    }

    case 'clearCache': {
      lru.clear();
      loadQueue.length = 0;
      postMessage(lru.getStats());
      break;
    }

    case 'getStats': {
      postMessage(lru.getStats());
      break;
    }

    case 'cancelLoad': {
      const idx = loadQueue.findIndex(r => r.sopInstanceUid === data.sopInstanceUid);
      if (idx >= 0) {
        loadQueue.splice(idx, 1);
      }
      break;
    }
  }
};
