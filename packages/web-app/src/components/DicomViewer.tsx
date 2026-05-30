import { Component, createSignal, onMount, onCleanup } from 'solid-js';
import { DicomRenderer, RoiAnnotationTool, type RoiAnnotation, SeriesViewportStateManager, type DicomSeriesState, ProgressiveDicomLoader, type SliceInfo } from '@medimage/dicom-renderer';
import type { WebAnnotation } from '@medimage/shared';
import { getAnnotationsBySop, createAnnotation as saveAnnotation, deleteAnnotation } from '../services/annotation-api';
import { acquireWebLock, releaseWebLock } from '../services/web-lock';

const MOCK_DICOM_PATIENT = {
  studyInstanceUid: '1.2.840.113619.2.55.3.2831164356.981.1592827201.717',
  seriesInstanceUid: '1.2.840.113619.2.55.3.2831164356.981.1592827201.718',
  sopInstanceUid: '1.2.840.113619.2.55.3.2831164356.981.1592827201.719',
};

const MOCK_SERIES: Array<{
  seriesInstanceUid: string;
  seriesNumber: number;
  seriesDescription: string;
  modality: string;
  numberOfInstances: number;
  defaultCenter?: number;
  defaultWidth?: number;
}> = [
  {
    seriesInstanceUid: '1.2.840.113619.2.55.3.2831164356.981.1592827201.718',
    seriesNumber: 1,
    seriesDescription: 'T1-weighted',
    modality: 'MRI',
    numberOfInstances: 120,
    defaultCenter: 500,
    defaultWidth: 1000,
  },
  {
    seriesInstanceUid: '1.2.840.113619.2.55.3.2831164356.981.1592827201.720',
    seriesNumber: 2,
    seriesDescription: 'T2-weighted',
    modality: 'MRI',
    numberOfInstances: 120,
    defaultCenter: 1000,
    defaultWidth: 2000,
  },
  {
    seriesInstanceUid: '1.2.840.113619.2.55.3.2831164356.981.1592827201.722',
    seriesNumber: 3,
    seriesDescription: 'FLAIR',
    modality: 'MRI',
    numberOfInstances: 120,
    defaultCenter: 800,
    defaultWidth: 1800,
  },
  {
    seriesInstanceUid: '1.2.840.113619.2.55.3.2831164356.981.1592827201.724',
    seriesNumber: 4,
    seriesDescription: 'T1 Gd-Enhanced',
    modality: 'MRI',
    numberOfInstances: 120,
    defaultCenter: 600,
    defaultWidth: 1200,
  },
  {
    seriesInstanceUid: '1.2.840.113619.2.55.3.2831164356.981.1592827201.726',
    seriesNumber: 5,
    seriesDescription: 'DWI',
    modality: 'MRI',
    numberOfInstances: 40,
    defaultCenter: 700,
    defaultWidth: 1400,
  },
];

const generateMockPixelData = (width: number, height: number, seriesType: string): Int16Array => {
  const data = new Int16Array(width * height);
  const centerX = width / 2;
  const centerY = height / 2;
  const maxRadius = Math.min(width, height) / 2;

  const baseIntensity: Record<string, number> = {
    'T1-weighted': 300,
    'T2-weighted': 800,
    'FLAIR': 600,
    'T1 Gd-Enhanced': 400,
    'DWI': 500,
  };
  const base = baseIntensity[seriesType] || 400;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - centerX;
      const dy = y - centerY;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist > maxRadius) {
        data[y * width + x] = 0;
      } else if (dist > maxRadius * 0.85) {
        data[y * width + x] = base - 200 + Math.random() * 100;
      } else if (dist > maxRadius * 0.7) {
        data[y * width + x] = base - 100 + Math.random() * 200;
      } else {
        const angle = Math.atan2(dy, dx);
        const noise = Math.sin(angle * 10) * 50 + Math.random() * 30;
        data[y * width + x] = base + noise;
      }
    }
  }

  const noduleX = centerX - 60;
  const noduleY = centerY - 40;
  const brightNodule = seriesType === 'T2-weighted' || seriesType === 'FLAIR' || seriesType === 'DWI';
  for (let y = Math.max(0, noduleY - 15); y < Math.min(height, noduleY + 15); y++) {
    for (let x = Math.max(0, noduleX - 15); x < Math.min(width, noduleX + 15); x++) {
      const dx = x - noduleX;
      const dy = y - noduleY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 12) {
        data[y * width + x] = brightNodule ? base + 400 + Math.random() * 100 : base - 200 + Math.random() * 50;
      }
    }
  }

  return data;
};

export const DicomViewer: Component = () => {
  const [canvasRef, setCanvasRef] = createSignal<HTMLCanvasElement | null>(null);
  const [renderer, setRenderer] = createSignal<DicomRenderer | null>(null);
  const [roiTool, setRoiTool] = createSignal<RoiAnnotationTool | null>(null);
  const [toolType, setToolType] = createSignal<RoiAnnotation['type']>('rectangle');
  const [toolColor, setToolColor] = createSignal('#ff0000');
  const [selectedAnnotation, setSelectedAnnotation] = createSignal<RoiAnnotation | null>(null);
  const [annotations, setAnnotations] = createSignal<WebAnnotation[]>([]);
  const [loadingAnnotations, setLoadingAnnotations] = createSignal(true);
  const [seriesManager, setSeriesManager] = createSignal<SeriesViewportStateManager | null>(null);
  const [activeSeries, setActiveSeries] = createSignal<DicomSeriesState | null>(null);
  const [allSeries, setAllSeries] = createSignal<DicomSeriesState[]>([]);
  const [currentSliceIndex, setCurrentSliceIndex] = createSignal(0);
  const [totalSlices, setTotalSlices] = createSignal(0);
  const [isLoadingSlice, setIsLoadingSlice] = createSignal(false);
  const [sliceLoader, setSliceLoader] = createSignal<ProgressiveDicomLoader | null>(null);
  const [cacheSize, setCacheSize] = createSignal(0);
  const [cacheMaxSize, setCacheMaxSize] = createSignal(50);

  let cleanupFns: Array<() => void> = [];

  const generateSlicesForSeries = (series: typeof MOCK_SERIES[0]): SliceInfo[] => {
    const slices: SliceInfo[] = [];
    for (let i = 0; i < series.numberOfInstances; i++) {
      slices.push({
        sopInstanceUid: `${series.seriesInstanceUid}.${i + 1}`,
        url: `/api/dicom/instances/${series.seriesInstanceUid}/${i + 1}`,
        instanceNumber: i + 1,
        sliceLocation: -100 + i * 1.5,
      });
    }
    return slices;
  };

  onMount(async () => {
    const canvas = canvasRef();
    if (!canvas) return;

    const dr = new DicomRenderer(canvas);
    setRenderer(dr);

    const sm = new SeriesViewportStateManager();
    setSeriesManager(sm);

    for (const s of MOCK_SERIES) {
      sm.addSeries(s);
    }

    setAllSeries(sm.getAllSeries());
    const active = sm.setActiveSeries(MOCK_SERIES[0].seriesInstanceUid);
    setActiveSeries(active);

    const slices = generateSlicesForSeries(MOCK_SERIES[0]);
    const loader = new ProgressiveDicomLoader(slices, { preloadWindow: 10 });
    setSliceLoader(loader);
    setTotalSlices(slices.length);
    setCurrentSliceIndex(0);

    cleanupFns.push(
      loader.on('sliceLoading', () => {
        setIsLoadingSlice(true);
      })
    );

    cleanupFns.push(
      loader.on('sliceLoaded', (e) => {
        setIsLoadingSlice(false);
        if (e.slice.sopInstanceUid === loader.getCurrentSlice()?.sopInstanceUid) {
          dr.setPixelData(e.pixelData as Int16Array, e.metadata.columns, e.metadata.rows);
          if (active) {
            dr.setWindowLevel(e.metadata.windowCenter || active.currentViewport.windowCenter, e.metadata.windowWidth || active.currentViewport.windowWidth);
          }
        }
      })
    );

    cleanupFns.push(
      loader.on('cacheStats', (e) => {
        setCacheSize(e.stats.size);
        setCacheMaxSize(e.stats.maxSize);
      })
    );

    cleanupFns.push(
      loader.on('currentSliceChanged', (e) => {
        setCurrentSliceIndex(e.index);
        const current = loader.getCurrentSlice();
        if (current && loader.isLoaded(current.sopInstanceUid)) {
          const width = 512;
          const height = 512;
          const pixelData = generateMockPixelData(width, height, active?.seriesDescription || 'T1-weighted');
          dr.setPixelData(pixelData, width, height);
          if (active) {
            dr.setWindowLevel(active.currentViewport.windowCenter, active.currentViewport.windowWidth);
          }
        }
      })
    );

    const width = 512;
    const height = 512;
    const pixelData = generateMockPixelData(width, height, active?.seriesDescription || 'T1-weighted');
    dr.setPixelData(pixelData, width, height);

    if (active) {
      dr.setWindowLevel(active.currentViewport.windowCenter, active.currentViewport.windowWidth);
    }

    const roi = new RoiAnnotationTool(canvas);
    setRoiTool(roi);

    roi.setOnAnnotationCreated((ann: RoiAnnotation) => {
      handleAnnotationCreated(ann);
    });

    roi.setOnAnnotationSelected((ann: RoiAnnotation | null) => {
      setSelectedAnnotation(ann);
    });

    sm.onChange((seriesUid: string, state: DicomSeriesState) => {
      if (seriesUid === sm.getActiveSeries()?.seriesInstanceUid) {
        setActiveSeries({ ...state });
        dr.setWindowLevel(state.currentViewport.windowCenter, state.currentViewport.windowWidth);
      }
    });

    try {
      const anns = await getAnnotationsBySop(MOCK_DICOM_PATIENT.sopInstanceUid);
      setAnnotations(anns);
    } catch {
    } finally {
      setLoadingAnnotations(false);
    }
  });

  onCleanup(() => {
    roiTool()?.destroy();
    seriesManager()?.clear();
    sliceLoader()?.dispose();
    for (const fn of cleanupFns) {
      try {
        fn();
      } catch (e) {
        console.error('Cleanup error:', e);
      }
    }
  });

  const handlePrevSlice = () => {
    const loader = sliceLoader();
    if (!loader) return;
    loader.prevSlice();
  };

  const handleNextSlice = () => {
    const loader = sliceLoader();
    if (!loader) return;
    loader.nextSlice();
  };

  const handleSliceInput = (e: Event) => {
    const target = e.target as HTMLInputElement;
    const idx = parseInt(target.value, 10) - 1;
    const loader = sliceLoader();
    if (!loader || isNaN(idx)) return;
    loader.goToSlice(Math.max(0, Math.min(totalSlices() - 1, idx)));
  };

  const handleSeriesChange = (seriesInstanceUid: string) => {
    const sm = seriesManager();
    const dr = renderer();
    if (!sm || !dr) return;

    const active = sm.setActiveSeries(seriesInstanceUid);
    setActiveSeries(active);

    const seriesData = MOCK_SERIES.find(s => s.seriesInstanceUid === seriesInstanceUid);
    if (seriesData) {
      const slices = generateSlicesForSeries(seriesData);
      const oldLoader = sliceLoader();
      if (oldLoader) {
        oldLoader.dispose();
      }
      const loader = new ProgressiveDicomLoader(slices, { preloadWindow: 10 });
      setSliceLoader(loader);
      setTotalSlices(slices.length);
      setCurrentSliceIndex(0);

      cleanupFns.push(
        loader.on('sliceLoaded', (e) => {
          setIsLoadingSlice(false);
          if (e.slice.sopInstanceUid === loader.getCurrentSlice()?.sopInstanceUid) {
            dr.setPixelData(e.pixelData as Int16Array, e.metadata.columns, e.metadata.rows);
            if (active) {
              dr.setWindowLevel(e.metadata.windowCenter || active.currentViewport.windowCenter, e.metadata.windowWidth || active.currentViewport.windowWidth);
            }
          }
        })
      );

      cleanupFns.push(
        loader.on('currentSliceChanged', (e) => {
          setCurrentSliceIndex(e.index);
          const current = loader.getCurrentSlice();
          if (current && loader.isLoaded(current.sopInstanceUid)) {
            const width = 512;
            const height = 512;
            const pixelData = generateMockPixelData(width, height, active?.seriesDescription || 'T1-weighted');
            dr.setPixelData(pixelData, width, height);
            if (active) {
              dr.setWindowLevel(active.currentViewport.windowCenter, active.currentViewport.windowWidth);
            }
          }
        })
      );

      cleanupFns.push(
        loader.on('sliceLoading', () => {
          setIsLoadingSlice(true);
        })
      );

      cleanupFns.push(
        loader.on('cacheStats', (e) => {
          setCacheSize(e.stats.size);
          setCacheMaxSize(e.stats.maxSize);
        })
      );
    }

    const width = 512;
    const height = 512;
    const pixelData = generateMockPixelData(width, height, active?.seriesDescription || 'T1-weighted');
    dr.setPixelData(pixelData, width, height);

    if (active) {
      dr.setWindowLevel(active.currentViewport.windowCenter, active.currentViewport.windowWidth);
    }
  };

  const handleToolTypeChange = (type: RoiAnnotation['type']) => {
    setToolType(type);
    roiTool()?.setAnnotationType(type);
  };

  const handlePreset = (presetName: string) => {
    const sm = seriesManager();
    const active = activeSeries();
    if (!sm || !active) return;

    sm.applyPreset(active.seriesInstanceUid, presetName);
  };

  const handleResetToDefault = () => {
    const sm = seriesManager();
    const active = activeSeries();
    if (!sm || !active) return;

    sm.resetToDefault(active.seriesInstanceUid);
  };

  const handleAnnotationCreated = async (roi: RoiAnnotation) => {
    const active = activeSeries();
    const sopUid = MOCK_DICOM_PATIENT.sopInstanceUid;
    const lockResource = `annotation:${sopUid}`;

    try {
      const lock = await acquireWebLock(lockResource, { timeoutMs: 10000 });

      try {
        const result = await saveAnnotation({
          studyInstanceUid: MOCK_DICOM_PATIENT.studyInstanceUid,
          seriesInstanceUid: active?.seriesInstanceUid || MOCK_DICOM_PATIENT.seriesInstanceUid,
          sopInstanceUid: sopUid,
          body: {
            type: 'TextualBody',
            value: roi.label,
            format: 'text/plain',
            severity: roi.severity,
            findingType: roi.findingType,
          },
          target: {
            source: sopUid,
            selector: {
              type: 'SvgSelector',
              conformsTo: 'http://www.w3.org/TR/SVG/',
              value: JSON.stringify({ type: roi.type, points: roi.points }),
            },
          },
          creator: {
            id: 'dr-user-001',
            name: 'Doctor User',
            type: 'Person',
          },
        });

        if ('etag' in result) {
          roi.etag = result.etag;
        }
        setAnnotations(prev => [...prev, result.annotation]);
      } catch (err: any) {
        if (err.conflict) {
          alert(`保存冲突：该影像的标注已被其他用户修改。\n${err.message || ''}`);
        } else {
          console.error('保存标注失败:', err);
          alert(`保存标注失败: ${err.message || '未知错误'}`);
        }
      } finally {
        await lock.release();
      }
    } catch (lockErr: any) {
      console.error('获取锁失败:', lockErr);
      alert(`无法获取标注锁，请稍后重试。\n原因: ${lockErr.message || '获取锁超时'}`);
    }
  };

  const handleDeleteAnnotation = async (id: string) => {
    try {
      await deleteAnnotation(id);
      roiTool()?.removeAnnotation(id);
      setSelectedAnnotation(null);
    } catch (err) {
      console.error('Failed to delete annotation:', err);
    }
  };

  const handleZoom = (delta: number) => {
    const sm = seriesManager();
    const dr = renderer();
    const active = activeSeries();
    if (!sm || !dr || !active) return;

    const current = active.currentViewport;
    const newScale = Math.max(0.1, Math.min(10, current.scale + delta));
    sm.updateViewport(active.seriesInstanceUid, { scale: newScale });
  };

  const availablePresets = () => {
    const active = activeSeries();
    if (!active) return [];
    return Object.keys(active.presetViewports);
  };

  return (
    <div class="flex h-full bg-slate-900">
      <div class="w-64 border-r border-slate-700 overflow-y-auto">
        <div class="sticky top-0 bg-slate-900 border-b border-slate-700 p-4">
          <h2 class="text-lg font-bold text-white">序列</h2>
        </div>
        <div class="p-4">
          <div class="space-y-1">
            {allSeries().map((series) => (
              <button
                class={`w-full text-left rounded p-3 transition-colors ${
                  activeSeries()?.seriesInstanceUid === series.seriesInstanceUid
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
                onClick={() => handleSeriesChange(series.seriesInstanceUid)}
              >
                <div class="flex items-center justify-between">
                  <span class="text-sm font-medium">
                    {series.seriesNumber}. {series.seriesDescription}
                  </span>
                  <span class="text-[10px] opacity-70">{series.modality}</span>
                </div>
                <div class="mt-1 text-[10px] opacity-60">
                  {series.numberOfInstances} images
                </div>
                {activeSeries()?.seriesInstanceUid === series.seriesInstanceUid && (
                  <div class="mt-2 pt-2 border-t border-white/20 text-[10px]">
                    <div>WC: {Math.round(series.currentViewport.windowCenter)}</div>
                    <div>WW: {Math.round(series.currentViewport.windowWidth)}</div>
                  </div>
                )}
              </button>
            ))}
          </div>

          <div class="mt-6">
            <h3 class="text-sm font-medium text-slate-300">标注类型</h3>
            <div class="mt-2 flex flex-wrap gap-2">
              {(['rectangle', 'circle', 'polygon', 'freehand'] as const).map((type) => (
                <button
                  class={`rounded px-3 py-1 text-xs ${
                    toolType() === type
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                  }`}
                  onClick={() => handleToolTypeChange(type)}
                >
                  {type === 'rectangle' ? '矩形' : type === 'circle' ? '圆形' : type === 'polygon' ? '多边形' : '自由绘制'}
                </button>
              ))}
            </div>
          </div>

          <div class="mt-4">
            <h3 class="text-sm font-medium text-slate-300">颜色</h3>
            <div class="mt-2 flex gap-2">
              {['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff'].map((color) => (
                <button
                  class={`h-6 w-6 rounded-full border-2 ${
                    toolColor() === color ? 'border-white' : 'border-transparent'
                  }`}
                  style={{ 'background-color': color }}
                  onClick={() => {
                    setToolColor(color);
                    roiTool()?.setColor(color);
                  }}
                />
              ))}
            </div>
          </div>

          <div class="mt-4">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-medium text-slate-300">窗宽窗位</h3>
              {activeSeries() && (
                <button
                  class="text-xs text-blue-400 hover:text-blue-300"
                  onClick={handleResetToDefault}
                >
                  重置
                </button>
              )}
            </div>
            {activeSeries() && (
              <div class="mt-2 text-xs text-slate-400 space-y-1">
                <div>当前 WC: {Math.round(activeSeries()!.currentViewport.windowCenter)}</div>
                <div>当前 WW: {Math.round(activeSeries()!.currentViewport.windowWidth)}</div>
                <div>默认 WC: {Math.round(activeSeries()!.defaultViewport.windowCenter)}</div>
                <div>默认 WW: {Math.round(activeSeries()!.defaultViewport.windowWidth)}</div>
              </div>
            )}
            <div class="mt-2 grid grid-cols-2 gap-2">
              {availablePresets().map((preset) => (
                <button
                  class="rounded bg-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-600 capitalize"
                  onClick={() => handlePreset(preset)}
                >
                  {preset === 't1' ? 'T1'
                    : preset === 't2' ? 'T2'
                    : preset === 'flair' ? 'FLAIR'
                    : preset === 'contrast' ? '增强'
                    : preset}
                </button>
              ))}
            </div>
          </div>

          <div class="mt-4">
            <h3 class="text-sm font-medium text-slate-300">缩放</h3>
            <div class="mt-2 flex gap-2">
              <button
                class="flex-1 rounded bg-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-600"
                onClick={() => handleZoom(0.2)}
              >
                + 放大
              </button>
              <button
                class="flex-1 rounded bg-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-600"
                onClick={() => handleZoom(-0.2)}
              >
                - 缩小
              </button>
            </div>
            {activeSeries() && (
              <div class="mt-1 text-xs text-slate-400">
                缩放: {Math.round(activeSeries()!.currentViewport.scale * 100)}%
              </div>
            )}
          </div>

          <div class="mt-6 border-t border-slate-700 pt-4">
            <h3 class="text-sm font-medium text-slate-300">标注列表</h3>
            <div class="mt-2 space-y-2">
              {loadingAnnotations() ? (
                <div class="text-xs text-slate-500">加载中...</div>
              ) : annotations().length === 0 ? (
                <div class="text-xs text-slate-500">暂无标注</div>
              ) : (
                annotations().map((ann) => (
                  <div
                    class={`rounded bg-slate-800 p-2 text-xs ${
                      selectedAnnotation()?.id === ann.id ? 'ring-1 ring-blue-500' : ''
                    }`}
                  >
                    <div class="flex items-center justify-between">
                      <span class="truncate text-slate-300">{ann.body.value}</span>
                      <button
                        class="text-red-400 hover:text-red-300"
                        onClick={() => handleDeleteAnnotation(ann.id)}
                      >
                        ✕
                      </button>
                    </div>
                    <div class="text-slate-500">{ann.creator.name}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

        <div class="flex-1 flex flex-col">
          <header class="border-b border-slate-700 px-6 py-4">
            <div class="flex items-center justify-between">
              <div>
                <h1 class="text-xl font-bold text-white">DICOM 影像查看器</h1>
                <p class="text-sm text-slate-400">Study: {MOCK_DICOM_PATIENT.studyInstanceUid}</p>
              </div>
              {activeSeries() && (
                <div class="text-right">
                  <div class="text-sm text-slate-300">
                    当前序列: {activeSeries()!.seriesDescription}
                  </div>
                  <div class="text-xs text-slate-500">
                    {activeSeries()!.modality} · {activeSeries()!.numberOfInstances} images
                  </div>
                </div>
              )}
            </div>
          </header>

          <div class="flex-1 flex flex-col items-center justify-center p-4">
            {isLoadingSlice() && (
              <div class="mb-4 rounded bg-amber-900/30 px-4 py-2 text-sm text-amber-300">
                ⏳ 加载切片 {currentSliceIndex() + 1}/{totalSlices()}...
              </div>
            )}
            <canvas
              ref={setCanvasRef}
              class="border border-slate-600"
              style={{ 'image-rendering': 'pixelated' }}
            />

            <div class="mt-4 flex items-center gap-4">
              <button
                class={`rounded bg-slate-700 px-4 py-2 text-sm text-white hover:bg-slate-600 disabled:opacity-50 disabled:cursor-not-allowed`}
                disabled={currentSliceIndex() <= 0 || isLoadingSlice()}
                onClick={handlePrevSlice}
              >
                ← 上一张
              </button>

              <div class="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={totalSlices()}
                  value={currentSliceIndex() + 1}
                  onInput={handleSliceInput}
                  class="w-20 rounded bg-slate-800 px-3 py-2 text-center text-sm text-white border border-slate-600 focus:border-blue-500 focus:outline-none"
                />
                <span class="text-sm text-slate-400">/ {totalSlices()}</span>
              </div>

              <button
                class={`rounded bg-slate-700 px-4 py-2 text-sm text-white hover:bg-slate-600 disabled:opacity-50 disabled:cursor-not-allowed`}
                disabled={currentSliceIndex() >= totalSlices() - 1 || isLoadingSlice()}
                onClick={handleNextSlice}
              >
                下一张 →
              </button>
            </div>

            <div class="mt-3 flex items-center gap-6 text-xs text-slate-500">
              <div>缓存: {cacheSize()}/{cacheMaxSize()} 张</div>
              <div>预加载窗口: ±10 张</div>
              <div>渐进式加载已启用</div>
            </div>
          </div>
        </div>

      <div class="w-64 border-l border-slate-700 p-4 overflow-y-auto">
        <h2 class="text-lg font-bold text-white">影像信息</h2>

        <div class="mt-4 space-y-3 text-sm">
          <div class="border-b border-slate-700 pb-2">
            <div class="text-slate-500">患者 ID</div>
            <div class="text-slate-200">PAT001234</div>
          </div>
          <div class="border-b border-slate-700 pb-2">
            <div class="text-slate-500">患者姓名</div>
            <div class="text-slate-200">张三</div>
          </div>
          <div class="border-b border-slate-700 pb-2">
            <div class="text-slate-500">检查日期</div>
            <div class="text-slate-200">2024-01-15</div>
          </div>
          <div class="border-b border-slate-700 pb-2">
            <div class="text-slate-500">序列描述</div>
            <div class="text-slate-200">{activeSeries()?.seriesDescription || '-'}</div>
          </div>
          <div class="border-b border-slate-700 pb-2">
            <div class="text-slate-500">模态</div>
            <div class="text-slate-200">{activeSeries()?.modality || '-'}</div>
          </div>
          <div class="border-b border-slate-700 pb-2">
            <div class="text-slate-500">图像尺寸</div>
            <div class="text-slate-200">512 × 512</div>
          </div>
          <div class="border-b border-slate-700 pb-2">
            <div class="text-slate-500">窗位 (WC)</div>
            <div class="text-slate-200">{Math.round(activeSeries()?.currentViewport.windowCenter || 0)}</div>
          </div>
          <div class="border-b border-slate-700 pb-2">
            <div class="text-slate-500">窗宽 (WW)</div>
            <div class="text-slate-200">{Math.round(activeSeries()?.currentViewport.windowWidth || 0)}</div>
          </div>
        </div>

        {selectedAnnotation() && (
          <div class="mt-6 rounded-lg bg-slate-800 p-3">
            <h3 class="text-sm font-medium text-white">选中的标注</h3>
            <div class="mt-2 text-xs text-slate-300 space-y-1">
              <div>ID: {selectedAnnotation()!.id}</div>
              <div>类型: {selectedAnnotation()!.type}</div>
              <div>标签: {selectedAnnotation()!.label}</div>
              {selectedAnnotation()!.severity && (
                <div>严重程度: {selectedAnnotation()!.severity}</div>
              )}
            </div>
          </div>
        )}

        <div class="mt-6 rounded-lg bg-blue-900/30 p-3 text-xs text-blue-300">
          <p class="font-medium">使用提示</p>
          <ul class="mt-2 list-disc pl-4 space-y-1">
            <li>左侧选择不同序列查看</li>
            <li>每个序列有独立的 WW/WC 设置</li>
            <li>使用预设快速切换窗宽窗位</li>
            <li>选择类型后点击画布绘制 ROI</li>
          </ul>
        </div>

        <div class="mt-4 rounded-lg bg-amber-900/30 p-3 text-xs text-amber-300">
          <p class="font-medium">序列级状态</p>
          <div class="mt-2 space-y-1">
            <div>T1: WC=500, WW=1000</div>
            <div>T2: WC=1000, WW=2000</div>
            <div>FLAIR: WC=800, WW=1800</div>
            <div>每个序列独立管理</div>
          </div>
        </div>
      </div>
    </div>
  );
};
