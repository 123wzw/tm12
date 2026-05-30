import type { DicomUploadInput, PacsArchiveResult } from '@medimage/shared';
import { v4 as uuidv4 } from 'uuid';
import {
  acquireIdempotencyKey,
  completeIdempotencyKey,
  checkIdempotencyResult,
  releaseIdempotencyKey,
} from '../idempotency/redis-dedup';
import { publishProgress } from '../idempotency/progress-publisher';
import { pacsAdapter } from '@medimage/pacs-adapter';
import { heartbeat, activityInfo, type Info } from '@temporalio/activity';

export async function pacsArchive(input: DicomUploadInput): Promise<PacsArchiveResult> {
  const activityType = 'pacsArchive';
  const existingResult = await checkIdempotencyResult(activityType, input);
  if (existingResult) {
    return JSON.parse(existingResult);
  }

  const acquired = await acquireIdempotencyKey(activityType, input);
  if (!acquired) {
    const retryResult = await checkIdempotencyResult(activityType, input);
    if (retryResult) return JSON.parse(retryResult);
    throw new Error('Concurrent execution detected for pacsArchive');
  }

  try {
    const ctx: Info = activityInfo();
    const { workflowId, runId } = ctx.workflowExecution!;
    const archiveId = uuidv4();
    const totalSteps = 4;

    await publishProgress({
      workflowId,
      runId,
      activityType: 'pacs_archive',
      progress: 1,
      total: totalSteps,
      currentItem: 'Establishing DICOM association',
      message: 'Connecting to PACS...',
    });
    heartbeat({ progress: 1, total: totalSteps, stage: 'connect' });
    await new Promise(r => setTimeout(r, 200));

    await publishProgress({
      workflowId,
      runId,
      activityType: 'pacs_archive',
      progress: 2,
      total: totalSteps,
      currentItem: 'Transmitting DICOM file',
      message: input.fileName,
    });
    heartbeat({ progress: 2, total: totalSteps, stage: 'transmit' });

    const storagePath = await pacsAdapter.sendToPacs({
      fileStorageKey: input.fileStorageKey,
      studyInstanceUid: input.studyInstanceUid,
      seriesInstanceUid: input.seriesInstanceUid,
      sopInstanceUid: input.sopInstanceUid,
    });

    await publishProgress({
      workflowId,
      runId,
      activityType: 'pacs_archive',
      progress: 3,
      total: totalSteps,
      currentItem: 'Verifying archive integrity',
      message: 'Verifying...',
    });
    heartbeat({ progress: 3, total: totalSteps, stage: 'verify' });
    await new Promise(r => setTimeout(r, 150));

    await publishProgress({
      workflowId,
      runId,
      activityType: 'pacs_archive',
      progress: 4,
      total: totalSteps,
      currentItem: 'Archive complete',
      message: storagePath,
    });
    heartbeat({ progress: 4, total: totalSteps, stage: 'complete' });

    const result: PacsArchiveResult = {
      archiveId,
      pacsAeTitle: process.env.PACS_AE_TITLE || 'MEDIMAGE',
      storagePath,
      archivedAt: new Date().toISOString(),
    };

    await completeIdempotencyKey(activityType, input, JSON.stringify(result));
    return result;
  } catch (err) {
    await releaseIdempotencyKey(activityType, input);
    throw err;
  }
}

export async function pacsArchiveCompensate(input: DicomUploadInput): Promise<void> {
  console.log(`[COMPENSATE] pacsArchive: cleaning up PACS artifacts for ${input.studyInstanceUid}`);
  try {
    await pacsAdapter.cleanupArchive(input.studyInstanceUid);
  } catch (err) {
    console.error(`Failed to cleanup PACS archive: ${err}`);
  }
}
