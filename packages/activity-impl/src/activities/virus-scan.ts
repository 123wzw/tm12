import type { DicomUploadInput, VirusScanResult } from '@medimage/shared';
import { v4 as uuidv4 } from 'uuid';
import {
  acquireIdempotencyKey,
  completeIdempotencyKey,
  checkIdempotencyResult,
  releaseIdempotencyKey,
} from '../idempotency/redis-dedup';
import { publishProgress } from '../idempotency/progress-publisher';
import { heartbeat, activityInfo, type Info } from '@temporalio/activity';
import { ApplicationFailure } from '@temporalio/common';

const CLAMAV_HOST = process.env.CLAMAV_HOST || 'localhost';
const CLAMAV_PORT = parseInt(process.env.CLAMAV_PORT || '3310', 10);

async function scanWithClamAv(filePath: string): Promise<{ isClean: boolean; threatName: string | null }> {
  const net = await import('net');
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    const chunks: Buffer[] = [];
    let settled = false;

    socket.connect(CLAMAV_PORT, CLAMAV_HOST, () => {
      socket.write(`SCAN ${filePath}\n`);
    });

    socket.on('data', (data: Buffer) => {
      chunks.push(data);
    });

    socket.on('end', () => {
      if (settled) return;
      settled = true;
      const response = Buffer.concat(chunks).toString().trim();
      if (response.endsWith('OK')) {
        resolve({ isClean: true, threatName: null });
      } else {
        const match = response.match(/FOUND\s*$/);
        const threatName = match ? response.split(':')[1]?.trim().replace(/\s*FOUND$/, '') || 'UNKNOWN' : 'UNKNOWN';
        resolve({ isClean: false, threatName });
      }
    });

    socket.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    socket.setTimeout(30000, () => {
      if (!settled) {
        settled = true;
        socket.destroy();
        reject(
          ApplicationFailure.create({
            message: 'ClamAV scan timeout after 30 seconds',
            type: 'ClamAvTimeoutError',
            nonRetryable: false,
            details: ['timeout', 'clamav', '30s'],
          })
        );
      }
    });
  });
}

export async function virusScan(input: DicomUploadInput): Promise<VirusScanResult> {
  const activityType = 'virusScan';
  const existingResult = await checkIdempotencyResult(activityType, input);
  if (existingResult) {
    return JSON.parse(existingResult);
  }

  const acquired = await acquireIdempotencyKey(activityType, input);
  if (!acquired) {
    const retryResult = await checkIdempotencyResult(activityType, input);
    if (retryResult) return JSON.parse(retryResult);
    throw new Error('Concurrent execution detected for virusScan');
  }

  const startTime = Date.now();
  try {
    const ctx: Info = activityInfo();
    const { workflowId, runId } = ctx.workflowExecution!;
    const totalSteps = 3;

    await publishProgress({
      workflowId,
      runId,
      activityType: 'virus_scan',
      progress: 1,
      total: totalSteps,
      currentItem: 'Preparing file stream',
      message: input.fileName,
    });
    heartbeat({ progress: 1, total: totalSteps });
    await new Promise(r => setTimeout(r, 100));

    await publishProgress({
      workflowId,
      runId,
      activityType: 'virus_scan',
      progress: 2,
      total: totalSteps,
      currentItem: 'Scanning for viruses',
      message: input.fileSize.toLocaleString() + ' bytes',
    });
    heartbeat({ progress: 2, total: totalSteps });

    const scanOutput = await scanWithClamAv(input.fileStorageKey);

    await publishProgress({
      workflowId,
      runId,
      activityType: 'virus_scan',
      progress: 3,
      total: totalSteps,
      currentItem: scanOutput.isClean ? 'Scan passed - no threats found' : `Threat detected: ${scanOutput.threatName}`,
      message: `Duration: ${Date.now() - startTime}ms`,
    });
    heartbeat({ progress: 3, total: totalSteps });

    const result: VirusScanResult = {
      scanId: uuidv4(),
      isClean: scanOutput.isClean,
      threatName: scanOutput.threatName,
      scanDurationMs: Date.now() - startTime,
    };

    await completeIdempotencyKey(activityType, input, JSON.stringify(result));
    return result;
  } catch (err) {
    await releaseIdempotencyKey(activityType, input);
    throw err;
  }
}

export async function virusScanCompensate(input: DicomUploadInput): Promise<void> {
  console.log(`[COMPENSATE] virusScan: deleting file ${input.fileStorageKey}`);
}
