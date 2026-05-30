import Pool from 'pg-pool';
import type { CompensationStrategy, SagaStep } from '@medimage/shared';
import { v4 as uuidv4 } from 'uuid';

const DB_HOST = process.env.DB_HOST || 'localhost';
const DB_PORT = parseInt(process.env.DB_PORT || '5432', 10);
const DB_USER = process.env.DB_USER || 'postgres';
const DB_PASSWORD = process.env.DB_PASSWORD || 'postgres';
const DB_NAME = process.env.DB_NAME || 'medimage';

let pool: any = null;

function getPool() {
  if (!pool) {
    pool = new Pool({
      host: DB_HOST,
      port: DB_PORT,
      user: DB_USER,
      password: DB_PASSWORD,
      database: DB_NAME,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
    });
  }
  return pool;
}

export async function getCompensationStrategiesByFacility(
  facilityId: string
): Promise<Map<SagaStep, CompensationStrategy>> {
  const client = await getPool().connect();
  try {
    const result = await client.query(
      `SELECT * FROM compensation_strategies 
       WHERE facility_id = $1 AND is_enabled = true
       ORDER BY priority DESC`,
      [facilityId]
    );

    const strategies = new Map<SagaStep, CompensationStrategy>();
    for (const row of result.rows) {
      strategies.set(row.activity_type, {
        id: row.id,
        facilityId: row.facility_id,
        activityType: row.activity_type,
        strategyType: row.strategy_type,
        maxRetries: row.max_retries,
        retryDelayMs: row.retry_delay_ms,
        isEnabled: row.is_enabled,
        priority: row.priority,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        ...row.config,
      });
    }
    return strategies;
  } finally {
    client.release();
  }
}

export async function getCompensationStrategy(
  facilityId: string,
  activityType: SagaStep
): Promise<CompensationStrategy | null> {
  const client = await getPool().connect();
  try {
    const result = await client.query(
      `SELECT * FROM compensation_strategies 
       WHERE facility_id = $1 AND activity_type = $2 AND is_enabled = true`,
      [facilityId, activityType]
    );

    if (result.rows.length === 0) return null;

    const row = result.rows[0];
    return {
      id: row.id,
      facilityId: row.facility_id,
      activityType: row.activity_type,
      strategyType: row.strategy_type,
      maxRetries: row.max_retries,
      retryDelayMs: row.retry_delay_ms,
      isEnabled: row.is_enabled,
      priority: row.priority,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      ...row.config,
    };
  } finally {
    client.release();
  }
}

export async function getAllCompensationStrategies(): Promise<CompensationStrategy[]> {
  const client = await getPool().connect();
  try {
    const result = await client.query(
      `SELECT * FROM compensation_strategies ORDER BY facility_id, priority DESC`
    );

    return result.rows.map((row: any) => ({
      id: row.id,
      facilityId: row.facility_id,
      activityType: row.activity_type,
      strategyType: row.strategy_type,
      maxRetries: row.max_retries,
      retryDelayMs: row.retry_delay_ms,
      isEnabled: row.is_enabled,
      priority: row.priority,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      ...row.config,
    }));
  } finally {
    client.release();
  }
}

export async function upsertCompensationStrategy(
  strategy: Omit<CompensationStrategy, 'id' | 'createdAt' | 'updatedAt'>
): Promise<CompensationStrategy> {
  const client = await getPool().connect();
  try {
    const result = await client.query(
      `INSERT INTO compensation_strategies 
       (id, facility_id, activity_type, strategy_type, max_retries, retry_delay_ms, is_enabled, priority, config)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (facility_id, activity_type) DO UPDATE SET
         strategy_type = EXCLUDED.strategy_type,
         max_retries = EXCLUDED.max_retries,
         retry_delay_ms = EXCLUDED.retry_delay_ms,
         is_enabled = EXCLUDED.is_enabled,
         priority = EXCLUDED.priority,
         config = EXCLUDED.config,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        `strat-${strategy.facilityId}-${strategy.activityType}-${Date.now()}`,
        strategy.facilityId,
        strategy.activityType,
        strategy.strategyType,
        strategy.maxRetries,
        strategy.retryDelayMs,
        strategy.isEnabled,
        strategy.priority,
        JSON.stringify({
          delete_file: (strategy as any).delete_file,
          retry_on_timeout: (strategy as any).retry_on_timeout,
          escalate_to: (strategy as any).escalate_to,
          alert_on_failure: (strategy as any).alert_on_failure,
          retry_model: (strategy as any).retry_model,
        }),
      ]
    );

    const row = result.rows[0];
    return {
      id: row.id,
      facilityId: row.facility_id,
      activityType: row.activity_type,
      strategyType: row.strategy_type,
      maxRetries: row.max_retries,
      retryDelayMs: row.retry_delay_ms,
      isEnabled: row.is_enabled,
      priority: row.priority,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      ...row.config,
    };
  } finally {
    client.release();
  }
}

export async function deleteCompensationStrategy(id: string): Promise<boolean> {
  const client = await getPool().connect();
  try {
    const result = await client.query(
      `DELETE FROM compensation_strategies WHERE id = $1`,
      [id]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}

export async function initializeDatabase(): Promise<void> {
  const fs = await import('fs');
  const path = await import('path');
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf8');

  const client = await getPool().connect();
  try {
    await client.query(schema);
    console.log('[Compensation] Database initialized successfully');
  } catch (err) {
    console.warn('[Compensation] Database init (may already exist):', (err as Error).message);
  } finally {
    client.release();
  }
}

export function getDefaultStrategy(activityType: SagaStep): CompensationStrategy {
  const defaults: Record<SagaStep, Omit<CompensationStrategy, 'id' | 'facilityId' | 'createdAt' | 'updatedAt'>> = {
    virus_scan: {
      activityType: 'virus_scan',
      strategyType: 'compensate',
      maxRetries: 0,
      retryDelayMs: 0,
      isEnabled: true,
      priority: 0,
    },
    metadata_extract: {
      activityType: 'metadata_extract',
      strategyType: 'compensate',
      maxRetries: 0,
      retryDelayMs: 0,
      isEnabled: true,
      priority: 0,
    },
    ai_diagnosis: {
      activityType: 'ai_diagnosis',
      strategyType: 'manual_review',
      maxRetries: 0,
      retryDelayMs: 0,
      isEnabled: true,
      priority: 0,
    },
    pacs_archive: {
      activityType: 'pacs_archive',
      strategyType: 'retry',
      maxRetries: 3,
      retryDelayMs: 2000,
      isEnabled: true,
      priority: 0,
    },
  };

  return {
    id: `default-${activityType}`,
    facilityId: 'DEFAULT',
    ...defaults[activityType],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export async function getEffectiveStrategy(
  facilityId: string,
  activityType: SagaStep
): Promise<CompensationStrategy> {
  try {
    const strategy = await getCompensationStrategy(facilityId, activityType);
    if (strategy) return strategy;
  } catch (err) {
    console.warn(`[Compensation] Failed to load strategy for ${facilityId}/${activityType}:`, (err as Error).message);
  }
  return getDefaultStrategy(activityType);
}
