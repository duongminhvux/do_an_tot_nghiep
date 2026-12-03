CREATE TABLE public.media_archive_jobs (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  owner_name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('export', 'import')),
  status text NOT NULL CHECK (status IN ('UPLOADING','QUEUED','RUNNING','PREVIEW','COMPLETED','FAILED')),
  scope jsonb NOT NULL,
  phase text NOT NULL CHECK (phase IN ('export', 'preview', 'import')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  progress jsonb NOT NULL DEFAULT '{}',
  error text,
  attempts integer NOT NULL DEFAULT 0,
  artifact_deleted boolean NOT NULL DEFAULT false
);
CREATE INDEX media_archive_jobs_owner_idx ON public.media_archive_jobs (owner_id, created_at DESC);
CREATE INDEX media_archive_jobs_work_idx ON public.media_archive_jobs (status, created_at);

CREATE TABLE public.media_archive_results (
  job_id uuid NOT NULL REFERENCES public.media_archive_jobs (id) ON DELETE CASCADE,
  object_key text NOT NULL,
  result text NOT NULL CHECK (result IN ('imported','existing','conflict','failed')),
  PRIMARY KEY (job_id, object_key)
);
