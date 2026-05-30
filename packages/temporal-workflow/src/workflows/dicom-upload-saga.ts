import type {
  DicomUploadInput,
  VirusScanResult,
  DicomMetadata,
  AiDiagnosisResult,
  PacsArchiveResult,
  SagaState,
  SagaStep,
  WorkflowEvent,
  CompensationStrategy,
} from '@medimage/shared';
import { proxyActivities, setHandler, defineQuery, defineSignal, sleep, ApplicationFailure } from '@temporalio/workflow';
import { TimeoutFailure } from '@temporalio/common';

const TASK_QUEUE = 'dicom-saga';

const virusScanActivities = proxyActivities({
  scheduleToStartTimeout: '1 minute',
  startToCloseTimeout: '45 seconds',
  scheduleToCloseTimeout: '2 minutes',
  heartbeatTimeout: '10 seconds',
  retry: { maximumAttempts: 1 },
  taskQueue: TASK_QUEUE,
});

const metadataExtractActivities = proxyActivities({
  scheduleToStartTimeout: '1 minute',
  startToCloseTimeout: '1 minute',
  scheduleToCloseTimeout: '2 minutes',
  heartbeatTimeout: '20 seconds',
  retry: { maximumAttempts: 1 },
  taskQueue: TASK_QUEUE,
});

const aiDiagnosisActivities = proxyActivities({
  scheduleToStartTimeout: '1 minute',
  startToCloseTimeout: '5 minutes',
  scheduleToCloseTimeout: '10 minutes',
  heartbeatTimeout: '30 seconds',
  retry: { maximumAttempts: 1 },
  taskQueue: TASK_QUEUE,
});

const pacsArchiveActivities = proxyActivities({
  scheduleToStartTimeout: '1 minute',
  startToCloseTimeout: '10 minutes',
  scheduleToCloseTimeout: '15 minutes',
  heartbeatTimeout: '1 minute',
  retry: { maximumAttempts: 1 },
  taskQueue: TASK_QUEUE,
});

const commonActivities = proxyActivities({
  scheduleToStartTimeout: '30 seconds',
  startToCloseTimeout: '1 minute',
  retry: { maximumAttempts: 3 },
  taskQueue: TASK_QUEUE,
});

export const getSagaState = defineQuery<SagaState>('sagaState');
export const getWorkflowEvents = defineQuery<WorkflowEvent[]>('workflowEvents');
export const getCompensationStrategies = defineQuery<Record<string, CompensationStrategy> | null>('compensationStrategies');
export const cancelWorkflow = defineSignal('cancel');

const handleActivityError = (step: SagaStep, err: unknown): string => {
  if (err instanceof TimeoutFailure) {
    const timeoutType = (err as any).timeoutType || 'UNKNOWN';
    return `Timeout (${timeoutType}): Activity exceeded time limit`;
  }
  if (err instanceof ApplicationFailure) {
    return `Application failure: ${(err as any).message || String(err)}`;
  }
  return String(err);
};

async function executeWithStrategy(
  step: SagaStep,
  strategy: CompensationStrategy,
  executeFn: () => Promise<any>,
  compensateFn: () => Promise<void>,
  addEvent: (step: SagaStep, status: WorkflowEvent['status'], details?: string | null) => void,
  input: DicomUploadInput
): Promise<any> {
  addEvent(step, 'started');

  const maxRetries = strategy.strategyType === 'retry' ? strategy.maxRetries : 0;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      if (attempt > 0) {
        addEvent(step, 'started', `Retry ${attempt}/${maxRetries}`);
        if (strategy.retryDelayMs > 0) {
          await sleep(strategy.retryDelayMs);
        }
      }

      const result = await executeFn();
      addEvent(step, 'completed');
      return result;
    } catch (err) {
      lastError = err;
      const errorMsg = handleActivityError(step, err);
      addEvent(step, 'failed', `${errorMsg} (attempt ${attempt + 1}/${maxRetries + 1})`);

      if (attempt < maxRetries && strategy.strategyType === 'retry') {
        continue;
      }

      switch (strategy.strategyType) {
        case 'retry':
          break;

        case 'skip':
          addEvent(step, 'completed', 'Skipped due to strategy configuration');
          return null;

        case 'manual_review':
          addEvent(step, 'compensating', 'Manual review required');
          await compensateFn();
          addEvent(step, 'compensated', 'Marked for manual review');
          throw new Error(`Manual review required for ${step}: ${errorMsg}`);

        case 'compensate':
        default:
          addEvent(step, 'compensating', 'Executing compensation');
          try {
            await compensateFn();
            addEvent(step, 'compensated', 'Compensation completed');
          } catch (compErr) {
            addEvent(step, 'failed', `Compensation failed: ${compErr}`);
          }
          throw err;
      }
    }
  }

  throw lastError;
}

export async function dicomUploadSaga(input: DicomUploadInput): Promise<SagaState> {
  const state: SagaState = {
    currentStep: 'virus_scan',
    completedSteps: [],
    virusScanResult: null,
    metadata: null,
    aiResult: null,
    pacsResult: null,
    status: 'running',
    error: null,
  };

  const events: WorkflowEvent[] = [];
  let cancelled = false;

  let compensationStrategies: Record<string, CompensationStrategy> = {};

  try {
    compensationStrategies = await commonActivities.getCompensationStrategies(input.facilityId);
  } catch (err) {
    console.warn(`[Workflow] Failed to load compensation strategies for facility ${input.facilityId}:`, err);
  }

  const getStrategy = (step: SagaStep): CompensationStrategy => {
    return compensationStrategies[step] || {
      id: `default-${step}`,
      facilityId: input.facilityId,
      activityType: step,
      strategyType: 'compensate',
      maxRetries: 0,
      retryDelayMs: 0,
      isEnabled: true,
      priority: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  };

  const addEvent = (step: SagaStep, status: WorkflowEvent['status'], details: string | null = null) => {
    events.push({
      step,
      status,
      timestamp: new Date().toISOString(),
      details,
    });
  };

  setHandler(getSagaState, () => ({ ...state }));
  setHandler(getWorkflowEvents, () => [...events]);
  setHandler(getCompensationStrategies, () => ({ ...compensationStrategies }));
  setHandler(defineQuery<boolean>('isCancelled'), () => cancelled);

  const compensate = async () => {
    state.status = 'compensating';
    const completed = [...state.completedSteps].reverse();

    for (const step of completed) {
      const strategy = getStrategy(step);
      addEvent(step, 'compensating');
      try {
        switch (step) {
          case 'pacs_archive':
            await pacsArchiveActivities.pacsArchiveCompensate(input);
            break;
          case 'ai_diagnosis':
            await aiDiagnosisActivities.aiDiagnosisCompensate(input);
            break;
          case 'metadata_extract':
            await metadataExtractActivities.extractMetadataCompensate(input);
            break;
          case 'virus_scan':
            await virusScanActivities.virusScanCompensate(input);
            break;
        }
        addEvent(step, 'compensated', `Strategy: ${strategy.strategyType}`);
      } catch (compErr) {
        addEvent(step, 'failed', `Compensation failed: ${compErr}`);
      }
    }
  };

  try {
    state.currentStep = 'virus_scan';
    const virusStrategy = getStrategy('virus_scan');
    const scanResult: VirusScanResult = await executeWithStrategy(
      'virus_scan',
      virusStrategy,
      async () => {
        const result = await virusScanActivities.virusScan(input);
        if (!result.isClean) {
          throw new Error(`Virus detected: ${result.threatName}`);
        }
        return result;
      },
      () => virusScanActivities.virusScanCompensate(input),
      addEvent,
      input
    );

    state.virusScanResult = scanResult;
    state.completedSteps.push('virus_scan');

    state.currentStep = 'metadata_extract';
    const metadataStrategy = getStrategy('metadata_extract');
    try {
      const metadata: DicomMetadata = await executeWithStrategy(
        'metadata_extract',
        metadataStrategy,
        () => metadataExtractActivities.extractMetadata(input),
        () => metadataExtractActivities.extractMetadataCompensate(input),
        addEvent,
        input
      );
      state.metadata = metadata;
      state.completedSteps.push('metadata_extract');
    } catch (err) {
      if (metadataStrategy.strategyType !== 'skip') {
        await compensate();
        state.status = 'failed';
        state.error = `Metadata extraction failed: ${err}`;
        return state;
      }
    }

    state.currentStep = 'ai_diagnosis';
    const aiStrategy = getStrategy('ai_diagnosis');
    try {
      const aiResult: AiDiagnosisResult = await executeWithStrategy(
        'ai_diagnosis',
        aiStrategy,
        () => aiDiagnosisActivities.aiDiagnosis(input),
        () => aiDiagnosisActivities.aiDiagnosisCompensate(input),
        addEvent,
        input
      );
      state.aiResult = aiResult;
      state.completedSteps.push('ai_diagnosis');
    } catch (err) {
      if (aiStrategy.strategyType !== 'skip') {
        await compensate();
        state.status = 'failed';
        state.error = `AI diagnosis failed: ${err}`;
        return state;
      }
    }

    state.currentStep = 'pacs_archive';
    const pacsStrategy = getStrategy('pacs_archive');
    try {
      const pacsResult: PacsArchiveResult = await executeWithStrategy(
        'pacs_archive',
        pacsStrategy,
        () => pacsArchiveActivities.pacsArchive(input),
        () => pacsArchiveActivities.pacsArchiveCompensate(input),
        addEvent,
        input
      );
      state.pacsResult = pacsResult;
      state.completedSteps.push('pacs_archive');
    } catch (err) {
      if (pacsStrategy.strategyType !== 'skip') {
        await compensate();
        state.status = 'failed';
        state.error = `PACS archive failed: ${err}`;
        return state;
      }
    }

    state.status = 'completed';
    state.currentStep = state.completedSteps[state.completedSteps.length - 1];
    return state;
  } catch (err) {
    if (state.status !== 'failed') {
      await compensate();
      state.status = 'failed';
      state.error = String(err);
    }
    return state;
  }
}
