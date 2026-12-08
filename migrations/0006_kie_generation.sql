ALTER TABLE generation_jobs ADD COLUMN provider TEXT CHECK (provider = 'kie');
ALTER TABLE generation_jobs ADD COLUMN provider_state TEXT
  CHECK (provider_state IN ('preparing', 'submitting', 'processing'));
ALTER TABLE generation_jobs ADD COLUMN provider_task_id TEXT;
ALTER TABLE generation_jobs ADD COLUMN provider_poll_after INTEGER NOT NULL DEFAULT 0;
ALTER TABLE generation_jobs ADD COLUMN provider_settings TEXT;
ALTER TABLE generation_jobs ADD COLUMN provider_error TEXT;

CREATE UNIQUE INDEX generation_kie_task ON generation_jobs(provider_task_id)
  WHERE provider_task_id IS NOT NULL;
