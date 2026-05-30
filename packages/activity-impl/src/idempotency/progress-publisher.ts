import type { ActivityProgress, SagaStep } from '@medimage/shared';
import { getRedis } from './redis-dedup';

const PROGRESS_CHANNEL = 'activity:progress';

export interface ProgressHeartbeat {
  workflowId: string;
  runId: string;
  activityType: SagaStep;
  progress: number;
  total: number;
  currentItem?: string;
  message?: string;
}

export async function publishProgress(
  heartbeat: ProgressHeartbeat
): Promise<void> {
  const redis = getRedis();
  const progress: ActivityProgress = {
    workflowId: heartbeat.workflowId,
    runId: heartbeat.runId,
    activityId: `${heartbeat.workflowId}-${heartbeat.activityType}-${Date.now()}`,
    activityType: heartbeat.activityType,
    progress: heartbeat.progress,
    total: heartbeat.total,
    currentItem: heartbeat.currentItem || null,
    message: heartbeat.message || null,
    timestamp: new Date().toISOString(),
  };

  try {
    await redis.publish(PROGRESS_CHANNEL, JSON.stringify(progress));
  } catch (err) {
    console.warn('Failed to publish progress:', err);
  }
}

export async function subscribeToProgress(
  callback: (progress: ActivityProgress) => void
): Promise<() => void> {
  const subscriber = getRedis().duplicate();
  await subscriber.subscribe(PROGRESS_CHANNEL);

  subscriber.on('message', (_channel: string, message: string) => {
    try {
      const progress = JSON.parse(message) as ActivityProgress;
      callback(progress);
    } catch (err) {
      console.warn('Failed to parse progress message:', err);
    }
  });

  return () => {
    subscriber.unsubscribe(PROGRESS_CHANNEL);
    subscriber.quit();
  };
}

export function getProgressChannel(): string {
  return PROGRESS_CHANNEL;
}
