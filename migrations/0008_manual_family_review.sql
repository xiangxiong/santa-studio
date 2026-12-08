ALTER TABLE generation_jobs ADD COLUMN manual_stage TEXT
  CHECK (manual_stage IN ('staging', 'input', 'input_approved', 'output', 'approved', 'rejected'));
ALTER TABLE generation_jobs ADD COLUMN manual_photo_count INTEGER
  CHECK (manual_photo_count BETWEEN 1 AND 4);
ALTER TABLE generation_jobs ADD COLUMN manual_created_at INTEGER;
ALTER TABLE generation_jobs ADD COLUMN manual_output_key TEXT;
ALTER TABLE generation_jobs ADD COLUMN manual_pending_result TEXT;

CREATE INDEX generation_manual_queue ON generation_jobs(manual_created_at, id)
  WHERE state = 'running' AND manual_stage IS NOT NULL;
