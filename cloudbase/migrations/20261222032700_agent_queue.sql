CREATE TABLE IF NOT EXISTS public.cloudbase_agent_queue (
  id text PRIMARY KEY,
  payload jsonb NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done')),
  attempts integer NOT NULL DEFAULT 0,
  available_at bigint NOT NULL,
  locked_at bigint,
  lease_token text,
  last_error text,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL,
  completed_at bigint
);
CREATE INDEX IF NOT EXISTS cloudbase_agent_queue_ready ON public.cloudbase_agent_queue(state, available_at, updated_at);
