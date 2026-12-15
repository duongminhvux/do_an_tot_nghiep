ALTER TABLE public.learning_mistake_analysis
  ADD COLUMN target_score integer CHECK (target_score BETWEEN 10 AND 990 AND target_score % 5 = 0),
  ADD COLUMN goal_version integer NOT NULL DEFAULT 0;
