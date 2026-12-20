export const SCHEMA_VERSION = 3;
// 对话、方案和版本指针随同一个项目原子更新，图片仍只存放在 OSS。
export const AGENT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS agent_projects (
    space_id text NOT NULL REFERENCES account_spaces(space_id), id text NOT NULL,
    data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
    etag text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(space_id,id)
  )`,
  'CREATE INDEX IF NOT EXISTS agent_projects_recent ON agent_projects(space_id,updated_at DESC,id)',
];
export const DATABASE_SCHEMA = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now(), details jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  id text PRIMARY KEY, username text NOT NULL UNIQUE CHECK (username = lower(username)),
  display_name text NOT NULL, role text NOT NULL CHECK (role IN ('admin','member')),
  password_salt text NOT NULL, password_hash text NOT NULL, auth_version text NOT NULL,
  disabled boolean NOT NULL DEFAULT false, status_revision text,
  must_change_password boolean NOT NULL DEFAULT false, created_at bigint NOT NULL,
  extra jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS account_spaces (
  space_id text PRIMARY KEY, account_id text REFERENCES accounts(id), position integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS account_spaces_owner ON account_spaces(account_id, position);
${AGENT_SCHEMA.join(';\n')};
CREATE TABLE IF NOT EXISTS invitations (
  id text PRIMARY KEY, code text NOT NULL, label text NOT NULL DEFAULT '', enabled boolean NOT NULL,
  created_at bigint NOT NULL, deleted boolean NOT NULL DEFAULT false, extra jsonb NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS invitations_available_code ON invitations(code) WHERE NOT deleted;
CREATE TABLE IF NOT EXISTS invitation_bindings (
  account_id text PRIMARY KEY REFERENCES accounts(id), invitation_id text REFERENCES invitations(id),
  code text NOT NULL, source text NOT NULL DEFAULT 'registration', legacy boolean NOT NULL DEFAULT false,
  extra jsonb NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS invitation_single_account ON invitation_bindings(invitation_id) WHERE NOT legacy;
CREATE UNIQUE INDEX IF NOT EXISTS invitation_single_code ON invitation_bindings(code) WHERE NOT legacy;
CREATE INDEX IF NOT EXISTS invitation_bindings_code ON invitation_bindings(code);
CREATE OR REPLACE FUNCTION gs_binding_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION USING MESSAGE = 'invite_binding_immutable'; END $$;
DROP TRIGGER IF EXISTS invitation_binding_immutable ON invitation_bindings;
CREATE TRIGGER invitation_binding_immutable BEFORE UPDATE OR DELETE ON invitation_bindings
  FOR EACH ROW EXECUTE FUNCTION gs_binding_immutable();
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY, account_id text NOT NULL REFERENCES accounts(id), auth_version text NOT NULL,
  expires bigint NOT NULL, extra jsonb NOT NULL DEFAULT '{}', etag text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS tasks (
  space_id text NOT NULL REFERENCES account_spaces(space_id), id text NOT NULL, data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  kind text GENERATED ALWAYS AS (coalesce(data->>'kind','image')) STORED,
  state text GENERATED ALWAYS AS (coalesce(data->>'state','queued')) STORED,
  model text GENERATED ALWAYS AS (data->>'model') STORED,
  started_at bigint GENERATED ALWAYS AS (coalesce((data->>'started')::bigint,0)) STORED,
  etag text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(space_id,id)
);
CREATE INDEX IF NOT EXISTS tasks_owner_recent ON tasks(space_id, started_at DESC, id);
CREATE INDEX IF NOT EXISTS tasks_owner_active ON tasks(space_id, started_at DESC) WHERE state IN ('queued','running','saving');
CREATE TABLE IF NOT EXISTS task_slots (
  account_id text NOT NULL REFERENCES accounts(id), kind text NOT NULL CHECK (kind IN ('image','analysis')),
  slot integer NOT NULL CHECK (slot BETWEEN 1 AND 3), request_id text NOT NULL, token text NOT NULL,
  expires bigint NOT NULL, PRIMARY KEY(account_id,kind,slot), UNIQUE(account_id,kind,request_id),
  CHECK (kind <> 'analysis' OR slot = 1)
);
CREATE TABLE IF NOT EXISTS works (
  space_id text NOT NULL REFERENCES account_spaces(space_id), id text NOT NULL, data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  model text GENERATED ALWAYS AS (data->>'model') STORED,
  batch_id text GENERATED ALWAYS AS (data->>'batchId') STORED,
  created_at bigint GENERATED ALWAYS AS (coalesce((data->>'timestamp')::bigint,0)) STORED,
  favorite boolean GENERATED ALWAYS AS (coalesce((data->>'favorite')::boolean,false)) STORED,
  file_bytes bigint GENERATED ALWAYS AS ((data->>'fileBytes')::bigint) STORED CHECK (file_bytes >= 0),
  etag text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(space_id,id)
);
CREATE INDEX IF NOT EXISTS works_owner_recent ON works(space_id, created_at DESC, id);
CREATE TABLE IF NOT EXISTS work_history (
  space_id text NOT NULL REFERENCES account_spaces(space_id), id text NOT NULL, data jsonb NOT NULL,
  model text GENERATED ALWAYS AS (data->>'model') STORED, batch_id text GENERATED ALWAYS AS (data->>'batchId') STORED,
  etag text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(space_id,id)
);
CREATE INDEX IF NOT EXISTS work_history_owner_recent ON work_history(space_id,
  (CASE WHEN data->>'timestamp' ~ '^-?[0-9]+$' THEN (data->>'timestamp')::bigint ELSE 0 END) DESC,id);
CREATE TABLE IF NOT EXISTS usage_events (
  space_id text NOT NULL REFERENCES account_spaces(space_id), id text NOT NULL, data jsonb NOT NULL,
  kind text GENERATED ALWAYS AS (coalesce(data->>'kind','image')) STORED,
  model text GENERATED ALWAYS AS (data->>'model') STORED,
  image_count integer GENERATED ALWAYS AS ((data->>'count')::integer) STORED CHECK (image_count >= 0),
  cost_usd numeric GENERATED ALWAYS AS ((data->>'costUsd')::numeric) STORED CHECK (cost_usd >= 0),
  started_at bigint GENERATED ALWAYS AS ((data->>'startedAt')::bigint) STORED,
  etag text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(space_id,id)
);
CREATE INDEX IF NOT EXISTS usage_owner_model ON usage_events(space_id,model);
CREATE INDEX IF NOT EXISTS usage_calibration ON usage_events(started_at) INCLUDE(cost_usd,image_count);
CREATE TABLE IF NOT EXISTS shared_posts (
  id text PRIMARY KEY, account_id text NOT NULL REFERENCES accounts(id), space_id text NOT NULL,
  data jsonb NOT NULL, shared_at bigint GENERATED ALWAYS AS ((data->>'sharedAt')::bigint) STORED,
  FOREIGN KEY (space_id,id) REFERENCES works(space_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS shared_posts_recent ON shared_posts(shared_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS shared_posts_owner ON shared_posts(account_id);
CREATE TABLE IF NOT EXISTS app_settings (
  name text PRIMARY KEY, value jsonb NOT NULL, etag text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS rate_limits (
  key text PRIMARY KEY, count integer NOT NULL CHECK (count >= 0), expires bigint NOT NULL,
  etag text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rate_limits_expiry ON rate_limits(expires);
CREATE TABLE IF NOT EXISTS resource_locks (
  name text PRIMARY KEY, value jsonb NOT NULL, expires bigint GENERATED ALWAYS AS ((value->>'expires')::bigint) STORED,
  etag text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION gs_account(wanted text) RETURNS jsonb LANGUAGE sql STABLE AS $$
SELECT a.extra || jsonb_build_object('id',a.id,'username',a.username,'displayName',a.display_name,'role',a.role,
  'password',jsonb_build_object('salt',a.password_salt,'hash',a.password_hash),'version',a.auth_version,
  'disabled',a.disabled,'statusRevision',a.status_revision,'mustChangePassword',a.must_change_password,'createdAt',a.created_at,
  'spaces',coalesce((SELECT jsonb_agg(space_id ORDER BY position,space_id) FROM account_spaces WHERE account_id=a.id AND space_id<>a.id),'[]'))
  || coalesce((SELECT jsonb_build_object('registrationInvite',b.extra || jsonb_build_object('id',b.invitation_id,'code',b.code,'source',b.source))
      FROM invitation_bindings b WHERE b.account_id=a.id),'{}')
FROM accounts a WHERE a.id=wanted $$;

CREATE OR REPLACE FUNCTION gs_insert_account(u jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO accounts(id,username,display_name,role,password_salt,password_hash,auth_version,disabled,status_revision,must_change_password,created_at,extra)
  VALUES(u->>'id',u->>'username',u->>'displayName',u->>'role',u->'password'->>'salt',u->'password'->>'hash',u->>'version',
    coalesce((u->>'disabled')::boolean,false),u->>'statusRevision',coalesce((u->>'mustChangePassword')::boolean,false),(u->>'createdAt')::bigint,
    u-ARRAY['id','username','displayName','role','password','version','disabled','statusRevision','mustChangePassword','createdAt','spaces','registrationInvite']);
  INSERT INTO account_spaces(space_id,account_id) VALUES(u->>'id',u->>'id');
END $$;

CREATE OR REPLACE FUNCTION gs_claim_space(owner_id text, legacy_id text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  IF legacy_id IS NULL OR legacy_id='' OR legacy_id=owner_id THEN RETURN; END IF;
  PERFORM 1 FROM accounts WHERE id=owner_id FOR UPDATE;
  SELECT count(*)::integer INTO n FROM account_spaces WHERE account_id=owner_id AND space_id<>owner_id;
  IF n>=20 THEN RETURN; END IF;
  INSERT INTO account_spaces(space_id,account_id,position) VALUES(legacy_id,owner_id,n+1)
  ON CONFLICT(space_id) DO UPDATE SET account_id=excluded.account_id,position=excluded.position WHERE account_spaces.account_id IS NULL;
END $$;

CREATE OR REPLACE FUNCTION gs_register(u jsonb, invite_code text, legacy_id text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE inv invitations%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(804128,1);
  IF EXISTS(SELECT 1 FROM invitation_bindings WHERE code=invite_code) THEN RAISE EXCEPTION USING MESSAGE='invite_used'; END IF;
  SELECT * INTO inv FROM invitations WHERE code=invite_code AND NOT deleted FOR UPDATE;
  IF NOT FOUND OR NOT inv.enabled THEN RAISE EXCEPTION USING MESSAGE='invalid_code'; END IF;
  IF EXISTS(SELECT 1 FROM invitation_bindings WHERE invitation_id=inv.id) THEN RAISE EXCEPTION USING MESSAGE='invite_used'; END IF;
  IF EXISTS(SELECT 1 FROM accounts WHERE username=u->>'username') THEN RAISE EXCEPTION USING MESSAGE='username_taken'; END IF;
  PERFORM gs_insert_account(u);
  INSERT INTO invitation_bindings(account_id,invitation_id,code) VALUES(u->>'id',inv.id,inv.code);
  PERFORM gs_claim_space(u->>'id',legacy_id);
  RETURN gs_account(u->>'id');
END $$;

CREATE OR REPLACE FUNCTION gs_login(owner_id text, expected_version text, legacy_id text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM accounts WHERE id=owner_id AND auth_version=expected_version AND NOT disabled FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='invalid_credentials'; END IF;
  PERFORM gs_claim_space(owner_id,legacy_id);
  RETURN gs_account(owner_id);
END $$;

CREATE OR REPLACE FUNCTION gs_account_status(actor_id text, actor_version text, target_id text, enabled boolean, expected_revision text, next_revision text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE target accounts%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(804128,2);
  PERFORM 1 FROM accounts WHERE id=actor_id AND auth_version=actor_version AND role='admin' AND NOT disabled FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='admin_required'; END IF;
  SELECT * INTO target FROM accounts WHERE id=target_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='not_found'; END IF;
  IF actor_id=target_id THEN RAISE EXCEPTION USING MESSAGE='self_status_change'; END IF;
  IF target.status_revision IS DISTINCT FROM expected_revision THEN RAISE EXCEPTION USING MESSAGE='account_state_conflict'; END IF;
  IF NOT enabled AND target.role='admin' AND NOT EXISTS(SELECT 1 FROM accounts WHERE id<>target_id AND role='admin' AND NOT disabled)
    THEN RAISE EXCEPTION USING MESSAGE='last_admin'; END IF;
  IF target.disabled IS DISTINCT FROM NOT enabled THEN
    UPDATE accounts SET disabled=NOT enabled,status_revision=next_revision,auth_version=next_revision WHERE id=target_id;
  END IF;
  RETURN gs_account(target_id);
END $$;

CREATE OR REPLACE FUNCTION gs_change_invites(expected_revision text, target_id text, remove_row boolean, patch jsonb, additions jsonb, next_revision text, now_ms bigint)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE inv invitations%ROWTYPE; item jsonb; new_code text;
BEGIN
  PERFORM pg_advisory_xact_lock(804128,1);
  PERFORM 1 FROM app_settings WHERE name='invitations' AND value->>'revision'=expected_revision FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='invite_conflict'; END IF;
  IF target_id IS NOT NULL THEN
    SELECT * INTO inv FROM invitations WHERE id=target_id AND NOT deleted FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='not_found'; END IF;
    new_code=coalesce(patch->>'code',inv.code);
    IF new_code<>inv.code THEN
      IF EXISTS(SELECT 1 FROM invitation_bindings WHERE invitation_id=inv.id OR code=inv.code) THEN RAISE EXCEPTION USING MESSAGE='invite_bound'; END IF;
      IF EXISTS(SELECT 1 FROM invitation_bindings WHERE code=new_code) THEN RAISE EXCEPTION USING MESSAGE='invite_used'; END IF;
      IF EXISTS(SELECT 1 FROM invitations WHERE id<>inv.id AND code=new_code AND NOT deleted) THEN RAISE EXCEPTION USING MESSAGE='duplicate_invite'; END IF;
    END IF;
    UPDATE invitations SET deleted=remove_row,code=new_code,label=coalesce(patch->>'label',label),enabled=coalesce((patch->>'enabled')::boolean,enabled) WHERE id=target_id;
  ELSE
    FOR item IN SELECT value FROM jsonb_array_elements(additions) LOOP
      IF EXISTS(SELECT 1 FROM invitation_bindings WHERE code=item->>'code') THEN RAISE EXCEPTION USING MESSAGE='invite_used'; END IF;
      IF EXISTS(SELECT 1 FROM invitations WHERE code=item->>'code' AND NOT deleted) THEN RAISE EXCEPTION USING MESSAGE='duplicate_invite'; END IF;
      INSERT INTO invitations(id,code,label,enabled,created_at) VALUES(item->>'id',item->>'code',coalesce(patch->>'label',''),true,now_ms);
    END LOOP;
  END IF;
  UPDATE app_settings SET value=value || jsonb_build_object('revision',next_revision,'updatedAt',now_ms),etag=next_revision,updated_at=now() WHERE name='invitations';
END $$;

CREATE OR REPLACE FUNCTION gs_reserve_task(owner_id text, task_kind text, request text, lease_token text, now_ms bigint, until_ms bigint)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE cap integer; occupied integer; free_slot integer; old_lock integer;
BEGIN
  PERFORM 1 FROM accounts WHERE id=owner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE='account_not_found'; END IF;
  DELETE FROM task_slots WHERE account_id=owner_id AND kind=task_kind AND expires<=now_ms;
  IF EXISTS(SELECT 1 FROM task_slots WHERE account_id=owner_id AND kind=task_kind AND request_id=request) THEN RAISE EXCEPTION USING MESSAGE='duplicate_request'; END IF;
  cap=CASE WHEN task_kind='analysis' THEN 1 ELSE 3 END;
  SELECT count(*)::integer INTO occupied FROM task_slots WHERE account_id=owner_id AND kind=task_kind;
  SELECT count(*)::integer INTO old_lock FROM resource_locks WHERE name=owner_id AND expires>now_ms AND task_kind='image';
  IF occupied+old_lock>=cap THEN RAISE EXCEPTION USING MESSAGE=CASE WHEN task_kind='analysis' THEN 'analysis_busy' ELSE 'task_limit' END; END IF;
  SELECT s INTO free_slot FROM generate_series(1,cap) s WHERE NOT EXISTS(SELECT 1 FROM task_slots WHERE account_id=owner_id AND kind=task_kind AND slot=s) ORDER BY s LIMIT 1;
  INSERT INTO task_slots(account_id,kind,slot,request_id,token,expires) VALUES(owner_id,task_kind,free_slot,request,lease_token,until_ms);
END $$;
`;
