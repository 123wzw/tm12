import type { SagaState, WorkflowEvent, ActivityProgress } from '@medimage/shared';

export interface WorkflowInfo {
  workflowId: string;
  runId: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'TIMED_OUT' | 'TERMINATED' | 'CANCELED' | 'CONTINUED_AS_NEW';
  sagaState: SagaState | null;
  events: WorkflowEvent[];
  startedAt: string;
  updatedAt: string;
  progress: Record<string, ActivityProgress>;
}

export interface StartWorkflowOptions {
  workflowId: string;
  taskQueue?: string;
}

class TemporalService {
  private progressEventSource: EventSource | null = null;
  private progressListeners = new Map<string, (progress: ActivityProgress) => void>();
  private globalProgressListeners: Array<(progress: ActivityProgress) => void> = [];

  constructor() {
    // All URLs are hardcoded for mock implementation
  }

  subscribeToProgress(workflowId: string | null, callback: (progress: ActivityProgress) => void): () => void {
    this.ensureProgressConnection(workflowId);

    if (workflowId) {
      this.progressListeners.set(workflowId, callback);
      return () => {
        this.progressListeners.delete(workflowId);
      };
    } else {
      this.globalProgressListeners.push(callback);
      return () => {
        const idx = this.globalProgressListeners.indexOf(callback);
        if (idx >= 0) this.globalProgressListeners.splice(idx, 1);
      };
    }
  }

  private ensureProgressConnection(workflowId: string | null) {
    if (this.progressEventSource && this.progressEventSource.readyState === EventSource.OPEN) {
      return;
    }

    const url = workflowId
      ? `/api/progress/stream?workflowId=${encodeURIComponent(workflowId)}`
      : `/api/progress/stream`;

    this.progressEventSource = new EventSource(url);

    this.progressEventSource.addEventListener('progress', (event: MessageEvent) => {
      try {
        const progress = JSON.parse(event.data) as ActivityProgress;

        const workflowListener = this.progressListeners.get(progress.workflowId);
        if (workflowListener) {
          workflowListener(progress);
        }

        for (const listener of this.globalProgressListeners) {
          listener(progress);
        }
      } catch (err) {
        console.warn('Failed to parse progress event:', err);
      }
    });

    this.progressEventSource.addEventListener('connected', (event: MessageEvent) => {
      console.log('[SSE] Progress stream connected:', event.data);
    });

    this.progressEventSource.onerror = (err) => {
      console.warn('[SSE] Progress stream error, will reconnect:', err);
    };
  }

  unsubscribeProgress(): void {
    if (this.progressEventSource) {
      this.progressEventSource.close();
      this.progressEventSource = null;
    }
    this.progressListeners.clear();
    this.globalProgressListeners = [];
  }

  async listWorkflows(_limit: number = 50): Promise<WorkflowInfo[]> {
    const mockWorkflows: WorkflowInfo[] = [];
    const statuses: WorkflowInfo['status'][] = ['RUNNING', 'COMPLETED', 'FAILED'];
    const steps = ['virus_scan', 'metadata_extract', 'ai_diagnosis', 'pacs_archive'];

    for (let i = 0; i < 15; i++) {
      const status = statuses[Math.floor(Math.random() * statuses.length)];
      const completedSteps = status === 'COMPLETED'
        ? steps.slice()
        : steps.slice(0, Math.floor(Math.random() * 4));
      const currentStep = status === 'COMPLETED'
        ? 'pacs_archive'
        : steps[completedSteps.length] || 'virus_scan';

      mockWorkflows.push({
        workflowId: `dicom-upload-${1000 + i}`,
        runId: `run-${Math.random().toString(36).substr(2, 24)}`,
        status,
        startedAt: new Date(Date.now() - Math.random() * 3600000 * 24).toISOString(),
        updatedAt: new Date().toISOString(),
        events: completedSteps.map(step => ({
          step: step as any,
          status: 'completed' as any,
          timestamp: new Date().toISOString(),
          details: null,
        })),
        progress: {},
        sagaState: {
          currentStep: currentStep as any,
          completedSteps: completedSteps as any,
          virusScanResult: completedSteps.includes('virus_scan') ? {
            scanId: `scan-${i}`,
            isClean: true,
            threatName: null,
            scanDurationMs: 1200,
          } : null,
          metadata: completedSteps.includes('metadata_extract') ? {
            patientId: `P${100000 + i}`,
            patientName: `Patient ${i}`,
            patientBirthDate: '1980-01-01',
            studyDate: '2024-01-15',
            studyDescription: 'CT Chest w/ Contrast',
            modality: 'CT',
            manufacturer: 'GE Healthcare',
            sliceThickness: 1.25,
            pixelSpacing: [0.68359375, 0.68359375],
            rows: 512,
            columns: 512,
            bitsAllocated: 16,
            windowCenter: 40,
            windowWidth: 350,
          } : null,
          aiResult: completedSteps.includes('ai_diagnosis') ? {
            inferenceId: `inf-${i}`,
            findings: [],
            overallConfidence: 0.89,
            requiresManualReview: false,
            modelVersion: 'v1.2.0',
            inferenceDurationMs: 2500,
          } : null,
          pacsResult: completedSteps.includes('pacs_archive') ? {
            archiveId: `arc-${i}`,
            pacsAeTitle: 'MEDIMAGE',
            storagePath: `/pacs/studies/study-${i}`,
            archivedAt: new Date().toISOString(),
          } : null,
          status: status === 'RUNNING' ? 'running' : status === 'COMPLETED' ? 'completed' : 'failed',
          error: status === 'FAILED' ? 'Some error occurred' : null,
        },
      });
    }

    return mockWorkflows.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  }

  async getWorkflow(workflowId: string, _runId?: string): Promise<WorkflowInfo | null> {
    const all = await this.listWorkflows(100);
    return all.find(w => w.workflowId === workflowId) || null;
  }

  async startWorkflow(input: any, options: StartWorkflowOptions): Promise<{ workflowId: string; runId: string }> {
    console.log('[Temporal] Starting workflow:', options.workflowId, input);
    return {
      workflowId: options.workflowId,
      runId: `run-${Date.now()}-${Math.random().toString(36).substr(2, 12)}`,
    };
  }

  async queryWorkflow(workflowId: string, queryType: string): Promise<any> {
    const workflow = await this.getWorkflow(workflowId);
    if (!workflow) return null;

    if (queryType === 'sagaState') return workflow.sagaState;
    if (queryType === 'workflowEvents') return workflow.events;
    return null;
  }

  async cancelWorkflow(workflowId: string): Promise<void> {
    console.log('[Temporal] Cancelling workflow:', workflowId);
  }
}

export const temporalService = new TemporalService();
