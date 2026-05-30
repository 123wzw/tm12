import type { DicomUploadInput, CompensationStrategy, SagaStep } from '@medimage/shared';
import {
  getCompensationStrategiesByFacility,
  getDefaultStrategy,
} from '../compensation/strategy-service';

export async function getCompensationStrategies(
  facilityId: string
): Promise<Record<string, CompensationStrategy>> {
  const result: Record<string, CompensationStrategy> = {};

  try {
    const strategies = await getCompensationStrategiesByFacility(facilityId);
    for (const [activityType, strategy] of strategies.entries()) {
      result[activityType] = strategy;
    }
  } catch (err) {
    console.warn(`[Compensation] Failed to load strategies for ${facilityId}, using defaults:`, (err as Error).message);
  }

  const allSteps: SagaStep[] = ['virus_scan', 'metadata_extract', 'ai_diagnosis', 'pacs_archive'];
  for (const step of allSteps) {
    if (!result[step]) {
      result[step] = getDefaultStrategy(step);
    }
  }

  return result;
}

export {
  getCompensationStrategy,
  getEffectiveStrategy,
  upsertCompensationStrategy,
  getAllCompensationStrategies,
  deleteCompensationStrategy,
  initializeDatabase,
} from '../compensation/strategy-service';
