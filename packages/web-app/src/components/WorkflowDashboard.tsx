import { Component, createSignal, createEffect, For, onMount, onCleanup } from 'solid-js';
import type { WorkflowInfo } from '../services/temporal-client';
import { temporalService } from '../services/temporal-client';
import type { SagaStep, ActivityProgress } from '@medimage/shared';

const STEP_LABELS: Record<SagaStep, string> = {
  virus_scan: '病毒扫描',
  metadata_extract: '元数据提取',
  ai_diagnosis: 'AI 辅助诊断',
  pacs_archive: 'PACS 归档',
};

const STATUS_COLORS: Record<string, string> = {
  RUNNING: '#3b82f6',
  COMPLETED: '#22c55e',
  FAILED: '#ef4444',
  CANCELED: '#f59e0b',
  TERMINATED: '#f59e0b',
  TIMED_OUT: '#f59e0b',
  CONTINUED_AS_NEW: '#8b5cf6',
};

const STATUS_LABELS: Record<string, string> = {
  RUNNING: '运行中',
  COMPLETED: '已完成',
  FAILED: '失败',
  CANCELED: '已取消',
  TERMINATED: '已终止',
  TIMED_OUT: '超时',
  CONTINUED_AS_NEW: '继续',
};

const ProgressBar: Component<{ progress: ActivityProgress | undefined; isCompleted: boolean; isFailed: boolean }> = (props) => {
  const pct = () => {
    if (props.isCompleted) return 100;
    if (props.isFailed) return 100;
    if (!props.progress) return 0;
    return Math.round((props.progress.progress / props.progress.total) * 100);
  };

  const color = () => {
    if (props.isFailed) return 'bg-red-500';
    if (props.isCompleted) return 'bg-green-500';
    return 'bg-blue-500';
  };

  return (
    <div class="w-full">
      <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-700">
        <div
          class={`h-full ${color()} transition-all duration-300`}
          style={{ width: `${pct()}%` }}
        />
      </div>
      {props.progress && !props.isCompleted && !props.isFailed && (
        <div class="mt-1 text-[10px] text-slate-400">
          {props.progress.currentItem || `${props.progress.progress}/${props.progress.total}`}
        </div>
      )}
    </div>
  );
};

export const WorkflowDashboard: Component = () => {
  const [workflows, setWorkflows] = createSignal<WorkflowInfo[]>([]);
  const [selected, setSelected] = createSignal<WorkflowInfo | null>(null);
  const [filter, setFilter] = createSignal<string>('ALL');
  const [progressMap, setProgressMap] = createSignal<Record<string, ActivityProgress>>({});

  const loadWorkflows = async () => {
    try {
      const data = await temporalService.listWorkflows(50);
      setWorkflows(data);
      if (selected()) {
        const updated = data.find(w => w.workflowId === selected()!.workflowId);
        if (updated) setSelected({ ...updated, progress: progressMap() });
      }
    } finally {
      // loading removed
    }
  };

  onMount(() => {
    const unsubscribe = temporalService.subscribeToProgress(null, (progress) => {
      setProgressMap(prev => ({
        ...prev,
        [`${progress.workflowId}-${progress.activityType}`]: progress,
      }));

      setWorkflows(prev => prev.map(wf => {
        if (wf.workflowId === progress.workflowId) {
          return {
            ...wf,
            progress: {
              ...wf.progress,
              [progress.activityType]: progress,
            },
          };
        }
        return wf;
      }));

      if (selected() && selected()!.workflowId === progress.workflowId) {
        setSelected(prev => prev ? {
          ...prev,
          progress: {
            ...prev.progress,
            [progress.activityType]: progress,
          },
        } : null);
      }
    });

    onCleanup(() => {
      unsubscribe();
      temporalService.unsubscribeProgress();
    });
  });

  createEffect(() => {
    loadWorkflows();
    const interval = setInterval(loadWorkflows, 15000);
    return () => clearInterval(interval);
  });

  const filtered = () => {
    if (filter() === 'ALL') return workflows();
    return workflows().filter(w => w.status === filter());
  };

  const getProgressFor = (workflow: WorkflowInfo, step: SagaStep): ActivityProgress | undefined => {
    const key = `${workflow.workflowId}-${step}`;
    return progressMap()[key] || workflow.progress[step];
  };

  return (
    <div class="flex h-full flex-col bg-slate-900 text-slate-100">
      <header class="border-b border-slate-700 px-6 py-4">
        <div class="flex items-center justify-between">
          <div>
            <h1 class="text-xl font-bold text-white">工作流实时状态看板</h1>
            <p class="text-sm text-slate-400">DICOM 影像处理 Saga 工作流 · 实时进度订阅</p>
          </div>
          <div class="flex items-center gap-3">
            <div class="flex items-center gap-2 rounded-lg bg-green-900/30 px-3 py-1.5">
              <div class="h-2 w-2 rounded-full bg-green-500 animate-pulse" />
              <span class="text-xs text-green-400">SSE 已连接</span>
            </div>
            <select
              class="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm"
              value={filter()}
              onInput={(e) => setFilter(e.currentTarget.value)}
            >
              <option value="ALL">全部状态</option>
              <option value="RUNNING">运行中</option>
              <option value="COMPLETED">已完成</option>
              <option value="FAILED">失败</option>
            </select>
            <button
              class="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium hover:bg-blue-700"
              onClick={loadWorkflows}
            >
              刷新
            </button>
          </div>
        </div>
      </header>

      <div class="flex flex-1 overflow-hidden">
        <div class="w-1/2 overflow-auto border-r border-slate-700">
          <div class="divide-y divide-slate-700">
            <For each={filtered()}>
              {(wf) => (
                <div
                  class={`cursor-pointer p-4 transition-colors hover:bg-slate-800 ${
                    selected()?.workflowId === wf.workflowId ? 'bg-slate-800' : ''
                  }`}
                  onClick={() => setSelected(wf)}
                >
                  <div class="flex items-start justify-between">
                    <div>
                      <div class="font-mono text-sm text-slate-300">{wf.workflowId}</div>
                      <div class="mt-1 text-xs text-slate-500">{wf.runId}</div>
                    </div>
                    <span
                  class="rounded-full px-2 py-0.5 text-xs font-medium"
                  style={{
                    'background-color': `${STATUS_COLORS[wf.status]}20`,
                    color: STATUS_COLORS[wf.status],
                  }}
                >
                      {STATUS_LABELS[wf.status]}
                    </span>
                  </div>

                  <div class="mt-4 space-y-3">
                    {(['virus_scan', 'metadata_extract', 'ai_diagnosis', 'pacs_archive'] as SagaStep[]).map((step) => {
                      const isCompleted = wf.sagaState?.completedSteps?.includes(step);
                      const isCurrent = wf.sagaState?.currentStep === step && wf.status === 'RUNNING';
                      const isFailed = wf.status === 'FAILED' && wf.sagaState?.currentStep === step;
                      const progress = getProgressFor(wf, step);

                      return (
                        <div>
                          <div class="mb-1 flex items-center justify-between text-xs">
                            <div class="flex items-center gap-2">
                              <div
                                class={`h-2 w-2 rounded-full ${
                                  isCompleted ? 'bg-green-500'
                                    : isFailed ? 'bg-red-500'
                                    : isCurrent ? 'bg-blue-500 animate-pulse'
                                    : 'bg-slate-600'
                                }`}
                              />
                              <span class={isCompleted || isCurrent ? 'text-slate-200' : 'text-slate-500'}>
                                {STEP_LABELS[step]}
                              </span>
                            </div>
                            {progress && (isCurrent || isCompleted) && (
                              <span class="text-slate-400">
                                {progress.progress}/{progress.total}
                              </span>
                            )}
                          </div>
                          {(isCurrent || isFailed) && (
                            <ProgressBar
                              progress={progress}
                              isCompleted={isCompleted || false}
                              isFailed={isFailed || false}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div class="mt-3 text-xs text-slate-500">
                    开始: {new Date(wf.startedAt).toLocaleString('zh-CN')}
                  </div>
                </div>
              )}
            </For>
          </div>
        </div>

        <div class="w-1/2 overflow-auto p-6">
          {selected() ? (
            <div>
              <h2 class="text-lg font-bold text-white">工作流详情</h2>
              <div class="mt-4 space-y-3 font-mono text-sm">
                <div class="flex justify-between py-2 border-b border-slate-700">
                  <span class="text-slate-400">Workflow ID</span>
                  <span>{selected()!.workflowId}</span>
                </div>
                <div class="flex justify-between py-2 border-b border-slate-700">
                  <span class="text-slate-400">Run ID</span>
                  <span class="truncate max-w-[200px]">{selected()!.runId}</span>
                </div>
                <div class="flex justify-between py-2 border-b border-slate-700">
                  <span class="text-slate-400">状态</span>
                  <span style={{ color: STATUS_COLORS[selected()!.status] }}>
                    {STATUS_LABELS[selected()!.status]}
                  </span>
                </div>
                <div class="flex justify-between py-2 border-b border-slate-700">
                  <span class="text-slate-400">当前步骤</span>
                  <span>{STEP_LABELS[selected()!.sagaState?.currentStep || 'virus_scan']}</span>
                </div>
              </div>

              <h3 class="mt-6 text-md font-semibold text-white">详细进度</h3>
              <div class="mt-3 space-y-4">
                {(['virus_scan', 'metadata_extract', 'ai_diagnosis', 'pacs_archive'] as SagaStep[]).map((step) => {
                  const isCompleted = selected()!.sagaState?.completedSteps?.includes(step);
                  const isCurrent = selected()!.sagaState?.currentStep === step && selected()!.status === 'RUNNING';
                  const isFailed = selected()!.status === 'FAILED' && selected()!.sagaState?.currentStep === step;
                  const progress = getProgressFor(selected()!, step);

                  return (
                    <div class="rounded-lg bg-slate-800 p-4">
                      <div class="mb-2 flex items-center justify-between">
                        <div class="flex items-center gap-2">
                          <div
                            class={`h-3 w-3 rounded-full ${
                              isCompleted ? 'bg-green-500'
                                : isFailed ? 'bg-red-500'
                                : isCurrent ? 'bg-blue-500 animate-pulse'
                                : 'bg-slate-600'
                            }`}
                          />
                          <span class="font-medium">{STEP_LABELS[step]}</span>
                        </div>
                        {progress && (
                          <span class="text-sm text-slate-400">
                            {Math.round((progress.progress / progress.total) * 100)}%
                          </span>
                        )}
                      </div>
                      <ProgressBar
                        progress={progress}
                        isCompleted={isCompleted || false}
                        isFailed={isFailed || false}
                      />
                      {progress?.message && (
                        <div class="mt-2 text-xs text-slate-400">{progress.message}</div>
                      )}
                    </div>
                  );
                })}
              </div>

              <h3 class="mt-6 text-md font-semibold text-white">执行记录</h3>
              <div class="mt-3 space-y-2">
                <For each={selected()!.events}>
                  {(event) => (
                    <div class="flex items-start gap-3 rounded-lg bg-slate-800 p-3 text-sm">
                      <div
                        class={`mt-0.5 h-3 w-3 rounded-full ${
                          event.status === 'completed'
                            ? 'bg-green-500'
                            : event.status === 'failed'
                            ? 'bg-red-500'
                            : event.status === 'compensating'
                            ? 'bg-yellow-500'
                            : 'bg-blue-500'
                        }`}
                      />
                      <div class="flex-1">
                        <div class="font-medium">{STEP_LABELS[event.step]}</div>
                        <div class="text-xs text-slate-400">
                          {event.status === 'completed' ? '已完成' : event.status === 'failed' ? '失败' : event.status === 'compensating' ? '补偿中' : '已补偿'}
                          {' · '}{new Date(event.timestamp).toLocaleString('zh-CN')}
                        </div>
                        {event.details && <div class="mt-1 text-xs text-slate-500">{event.details}</div>}
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </div>
          ) : (
            <div class="flex h-full items-center justify-center text-slate-500">
              选择左侧工作流查看详情
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
