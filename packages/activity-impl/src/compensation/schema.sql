CREATE TABLE IF NOT EXISTS compensation_strategies (
    id VARCHAR(64) PRIMARY KEY,
    facility_id VARCHAR(64) NOT NULL,
    activity_type VARCHAR(32) NOT NULL,
    strategy_type VARCHAR(32) NOT NULL,
    max_retries INTEGER DEFAULT 0,
    retry_delay_ms INTEGER DEFAULT 0,
    is_enabled BOOLEAN DEFAULT true,
    priority INTEGER DEFAULT 0,
    config JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT chk_strategy_type CHECK (strategy_type IN ('retry', 'compensate', 'manual_review', 'skip')),
    CONSTRAINT chk_activity_type CHECK (activity_type IN ('virus_scan', 'metadata_extract', 'ai_diagnosis', 'pacs_archive')),

    UNIQUE (facility_id, activity_type)
);

CREATE INDEX IF NOT EXISTS idx_compensation_facility ON compensation_strategies(facility_id);
CREATE INDEX IF NOT EXISTS idx_compensation_activity ON compensation_strategies(activity_type);

INSERT INTO compensation_strategies (id, facility_id, activity_type, strategy_type, max_retries, retry_delay_ms, priority, config)
VALUES
    ('strat-fac-a-virus', 'FACILITY_A', 'virus_scan', 'compensate', 0, 0, 10, '{"delete_file": true}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO compensation_strategies (id, facility_id, activity_type, strategy_type, max_retries, retry_delay_ms, priority, config)
VALUES
    ('strat-fac-a-meta', 'FACILITY_A', 'metadata_extract', 'compensate', 1, 2000, 10, '{"retry_on_timeout": true}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO compensation_strategies (id, facility_id, activity_type, strategy_type, max_retries, retry_delay_ms, priority, config)
VALUES
    ('strat-fac-a-ai', 'FACILITY_A', 'ai_diagnosis', 'manual_review', 0, 0, 10, '{"escalate_to": "radiologist"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO compensation_strategies (id, facility_id, activity_type, strategy_type, max_retries, retry_delay_ms, priority, config)
VALUES
    ('strat-fac-a-pacs', 'FACILITY_A', 'pacs_archive', 'retry', 3, 2000, 10, '{"alert_on_failure": true}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO compensation_strategies (id, facility_id, activity_type, strategy_type, max_retries, retry_delay_ms, priority, config)
VALUES
    ('strat-fac-b-ai', 'FACILITY_B', 'ai_diagnosis', 'retry', 2, 5000, 10, '{"retry_model": "alternative_model"}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO compensation_strategies (id, facility_id, activity_type, strategy_type, max_retries, retry_delay_ms, priority, config)
VALUES
    ('strat-fac-b-pacs', 'FACILITY_B', 'pacs_archive', 'manual_review', 0, 0, 10, '{}')
ON CONFLICT (id) DO NOTHING;
