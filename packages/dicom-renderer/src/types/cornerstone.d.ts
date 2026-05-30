declare module 'cornerstone-core' {
  export interface Image {
    imageId: string;
    minPixelValue: number;
    maxPixelValue: number;
    slope: number;
    intercept: number;
    windowCenter: number;
    windowWidth: number;
    getPixelData: () => Uint8Array | Int16Array | Uint16Array;
    rows: number;
    columns: number;
    height: number;
    width: number;
    color: boolean;
    rgba: boolean;
    sizeInBytes: number;
    stats: {
      lastGetPixelDataTime?: number;
      lastStoredPixelDataToCanvasImageDataTime?: number;
      lastPutImageDataTime?: number;
      lastRenderTime?: number;
    };
  }

  export interface Viewport {
    scale: number;
    translation: { x: number; y: number };
    voi: { windowCenter: number; windowWidth: number };
    invert: boolean;
    pixelReplication: boolean;
    rotation: number;
    hflip: boolean;
    vflip: boolean;
    modalityLUT?: any;
    voiLUT?: any;
    displayedArea?: any;
  }

  export interface EnabledElement {
    element: HTMLElement;
    canvas: HTMLCanvasElement;
    image?: Image;
    viewport: Viewport;
    data: any;
  }

  export function enable(element: HTMLElement, options?: any): void;
  export function disable(element: HTMLElement): void;
  export function displayImage(element: HTMLElement, image: Image, viewport?: Partial<Viewport>): void;
  export function resize(element: HTMLElement, force?: boolean): void;
  export function updateImage(element: HTMLElement): void;
  export function render(element: HTMLElement): void;
  export function setViewport(element: HTMLElement, viewport: Partial<Viewport>): void;
  export function getViewport(element: HTMLElement): Viewport;
  export function resetViewport(element: HTMLElement): void;
  export function getEnabledElement(element: HTMLElement): EnabledElement;
  export function getEnabledElementsByImageId(imageId: string): EnabledElement[];
  export function loadImage(imageId: string): Promise<Image>;
  export function loadAndCacheImage(imageId: string): Promise<Image>;
  export function getImageLoadObject(imageId: string): any;
  export function putImageLoadObject(imageId: string, imageLoadObject: any): void;
  export function removeFromCache(imageId: string): void;
  export function getImageCache(): any;
  export function getPixelData(image: Image): Uint8Array | Int16Array | Uint16Array;
  export function getStoredPixelDataToCanvasImageData(image: Image): any;
  export function storedColorPixelDataToCanvasImageData(image: Image, colorBuffer: Uint8Array, canvasData: Uint8ClampedArray): void;
  export function storedPixelDataToCanvasImageData(image: Image, lut: any, canvasData: Uint8ClampedArray): void;
  export function voidCachedImage(imageId: string): void;
  export function getCanvas(element: HTMLElement): HTMLCanvasElement;
  export function convertToImageSpace(enabledElement: EnabledElement, pt: { x: number; y: number }): { x: number; y: number };
  export function convertToPixelSpace(enabledElement: EnabledElement, pt: { x: number; y: number }): { x: number; y: number };
  export function pageToPixel(element: HTMLElement, pageX: number, pageY: number): { x: number; y: number };
  export function transform(enabledElement: EnabledElement, matrix: any): void;
  export function updateLayer(element: HTMLElement, layerId: string): void;
  export function getLayers(element: HTMLElement): any[];
  export function getActiveLayer(element: HTMLElement): any;
  export function addLayer(element: HTMLElement): { layerId: string };
  export function removeLayer(element: HTMLElement, layerId: string): void;
  export function setActiveLayer(element: HTMLElement, layerId: string): void;
  export function reset(element: HTMLElement): void;
  export function draw(element: HTMLElement): void;
  export function generateLut(image: Image, windowWidth: number, windowCenter: number, invert: boolean): any;
  export function getDefaultViewportForImage(element: HTMLElement, image: Image): Viewport;
  export const metaData: any;
  export const pixelData: any;
  export const webWorkerManager: any;
  export const renderingEngine: any;
  export const events: Record<string, string>;
  export const EVENTS: Record<string, string>;
}

declare module 'cornerstone-wado-image-loader' {
  export function configure(options: any): void;
  export function register(cornerstone: any): void;
  export function createImageId(file: File, index?: number): string;
  export function decodeJPEGBaseline8Bit(data: Uint8Array, width: number, height: number, pixelData?: Uint8Array): Uint8Array;
  export function decodeJPEGBaseline12Bit(data: Uint8Array, width: number, height: number, pixelData?: Uint16Array): Uint16Array;
  export function decodeJPEGLossless(data: Uint8Array, width: number, height: number, pixelData?: any): any;
  export function decodeJPEGLS(data: Uint8Array, width: number, height: number, pixelData?: any): any;
  export function decodeRLE(data: Uint8Array, width: number, height: number, bitsAllocated: number, pixelData?: any): any;
  export function decodeLittleEndian(data: Uint8Array, bitsAllocated: number, pixelData?: any): any;
  export function decodeBigEndian(data: Uint8Array, bitsAllocated: number, pixelData?: any): any;
  export function getPixelSpacing(metaData00280030: any, metaData00180088?: any, metaData00181164?: any): { rowPixelSpacing: number; colPixelSpacing: number };
  export function getOrientationString(orientation: number[]): string;
  export function getNumberValues(value: any, expectedLength?: number): number[];
  export function getModalityLUTOutputPixelRange(imageFrame: any): any;
  export function generateLUTs(imageFrame: any, windowWidth: number, windowCenter: number, invert: boolean, modalityLUT?: any, voiLUT?: any): any;
  export function getViewport(imageFrame: any, windowWidth?: number, windowCenter?: number): { windowWidth: number; windowCenter: number };
  export function convertColor(imageFrame: any, rgbaBuffer: Uint8ClampedArray): void;
  export function toCanvasImageData(imageFrame: any, rgbaBuffer: Uint8ClampedArray, lutArray: any, canvasImageDataData: Uint8ClampedArray): void;
  export function storedColorPixelDataToCanvasImageData(imageFrame: any, lut: any, canvasImageDataData: Uint8ClampedArray): void;
  export function storedPixelDataToCanvasImageDataColor(imageFrame: any, lut: any, canvasImageDataData: Uint8ClampedArray): void;
  export const external: {
    cornerstone?: any;
  };
}
