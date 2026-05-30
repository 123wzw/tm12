import Redis from 'ioredis';

let redis: Redis | null = null;

export function getRedis(): Redis {
  if (!redis) {
    redis = new Redis({
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
      db: parseInt(process.env.REDIS_DB || '0', 10),
      maxRetriesPerRequest: 3,
    });
  }
  return redis;
}

export async function acquireIdempotencyKey(
  activityType: string,
  input: { fileStorageKey: string; studyInstanceUid: string }
): Promise<boolean> {
  const r = getRedis();
  const key = `idempotency:${activityType}:${input.fileStorageKey}:${input.studyInstanceUid}`;
  const result = await r.set(key, 'processing', 'EX', 600, 'NX');
  return result === 'OK';
}

export async function completeIdempotencyKey(
  activityType: string,
  input: { fileStorageKey: string; studyInstanceUid: string },
  resultHash: string
): Promise<void> {
  const r = getRedis();
  const key = `idempotency:${activityType}:${input.fileStorageKey}:${input.studyInstanceUid}`;
  await r.set(key, resultHash, 'EX', 86400);
}

export async function checkIdempotencyResult(
  activityType: string,
  input: { fileStorageKey: string; studyInstanceUid: string }
): Promise<string | null> {
  const r = getRedis();
  const key = `idempotency:${activityType}:${input.fileStorageKey}:${input.studyInstanceUid}`;
  const val = await r.get(key);
  if (val && val !== 'processing') {
    return val;
  }
  return null;
}

export async function releaseIdempotencyKey(
  activityType: string,
  input: { fileStorageKey: string; studyInstanceUid: string }
): Promise<void> {
  const r = getRedis();
  const key = `idempotency:${activityType}:${input.fileStorageKey}:${input.studyInstanceUid}`;
  await r.del(key);
}
