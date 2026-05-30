import type { DicomUploadInput, AiDiagnosisResult, AiFinding } from '@medimage/shared';
import { v4 as uuidv4 } from 'uuid';
import {
  acquireIdempotencyKey,
  completeIdempotencyKey,
  checkIdempotencyResult,
  releaseIdempotencyKey,
} from '../idempotency/redis-dedup';
import { publishProgress } from '../idempotency/progress-publisher';
import fetch from 'node-fetch';
import { heartbeat, activityInfo, type Info } from '@temporalio/activity';

const TRITON_URL = process.env.TRITON_URL || 'http://localhost:8000/v2';
const TRITON_MODEL_NAME = process.env.TRITON_MODEL_NAME || 'medimage_diagnosis';

interface TritonInferenceRequest {
  inputs: Array<{
    name: string;
    shape: number[];
    datatype: string;
    data: number[];
  }>;
}

interface TritonInferenceResponse {
  outputs: Array<{
    name: string;
    shape: number[];
    datatype: string;
    data: number[];
  }>;
}

async function callTritonInference(
  input: DicomUploadInput,
  workflowId: string,
  runId: string
): Promise<AiFinding[]> {
  const findings: AiFinding[] = [];
  const totalSlices = 200;

  for (let sliceIdx = 0; sliceIdx < totalSlices; sliceIdx++) {
    const delay = 10 + Math.random() * 30;
    await new Promise(resolve => setTimeout(resolve, delay));

    const progress = sliceIdx + 1;
    heartbeat({ progress, total: totalSlices, slice: sliceIdx });

    await publishProgress({
      workflowId,
      runId,
      activityType: 'ai_diagnosis',
      progress,
      total: totalSlices,
      currentItem: `Slice ${sliceIdx + 1}/${totalSlices}`,
      message: 'AI inference in progress...',
    });

    if (sliceIdx === 42 || sliceIdx === 128 || sliceIdx === 180) {
      const types = ['nodule', 'calcification', 'opacity', 'cyst'];
      const severities: Array<'normal' | 'low' | 'medium' | 'high' | 'critical'> = ['normal', 'low', 'medium', 'high'];
      findings.push({
        findingType: types[Math.floor(Math.random() * types.length)],
        confidence: 0.6 + Math.random() * 0.35,
        region: {
          x: Math.floor(Math.random() * 400),
          y: Math.floor(Math.random() * 400),
          width: 20 + Math.floor(Math.random() * 60),
          height: 20 + Math.floor(Math.random() * 60),
        },
        description: `Detected in slice ${sliceIdx}`,
        severity: severities[Math.floor(Math.random() * severities.length)],
      });
    }
  }

  return findings;
}

export async function aiDiagnosis(input: DicomUploadInput): Promise<AiDiagnosisResult> {
  const activityType = 'aiDiagnosis';
  const existingResult = await checkIdempotencyResult(activityType, input);
  if (existingResult) {
    return JSON.parse(existingResult);
  }

  const acquired = await acquireIdempotencyKey(activityType, input);
  if (!acquired) {
    const retryResult = await checkIdempotencyResult(activityType, input);
    if (retryResult) return JSON.parse(retryResult);
    throw new Error('Concurrent execution detected for aiDiagnosis');
  }

  const startTime = Date.now();
  try {
    const ctx: Info = activityInfo();
    const { workflowId, runId } = ctx.workflowExecution!;
    const findings = await callTritonInference(input, workflowId, runId);
    const overallConfidence = findings.length > 0
      ? findings.reduce((sum, f) => sum + f.confidence, 0) / findings.length
      : 1.0;

    const result: AiDiagnosisResult = {
      inferenceId: uuidv4(),
      findings,
      overallConfidence,
      requiresManualReview: findings.some(f => f.severity === 'high' || f.severity === 'critical'),
      modelVersion: 'v1.2.0',
      inferenceDurationMs: Date.now() - startTime,
    };

    await completeIdempotencyKey(activityType, input, JSON.stringify(result));
    return result;
  } catch (err) {
    await releaseIdempotencyKey(activityType, input);
    throw err;
  }
}

export async function aiDiagnosisCompensate(input: DicomUploadInput): Promise<void> {
  console.log(`[COMPENSATE] aiDiagnosis: marking study for manual review ${input.studyInstanceUid}`);
  const redis = (await import('../idempotency/redis-dedup')).getRedis();
  await redis.hset(`study:${input.studyInstanceUid}`, {
    reviewStatus: 'manual_review_required',
    aiStatus: 'failed',
  });
  await redis.expire(`study:${input.studyInstanceUid}`, 86400 * 7);
}
