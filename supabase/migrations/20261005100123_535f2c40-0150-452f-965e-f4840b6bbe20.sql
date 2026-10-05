ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS display_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS approval_email_verified boolean NOT NULL DEFAULT false;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_display_name_len CHECK (char_length(display_name) <= 60);

-- Holders may read their own new columns (row filtered by the existing own-row policy).
-- Writes go only through server functions; no UPDATE grant on these columns.
REVOKE ALL (display_name, approval_email_verified) ON public.profiles FROM anon;
GRANT SELECT (display_name, approval_email_verified) ON public.profiles TO authenticated;