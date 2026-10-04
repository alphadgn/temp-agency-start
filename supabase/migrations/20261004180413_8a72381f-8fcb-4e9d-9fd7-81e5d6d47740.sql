ALTER TABLE public.risk_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.risk_reviews FROM anon;
REVOKE ALL ON public.risk_reviews FROM authenticated;
REVOKE ALL ON public.risk_reviews FROM PUBLIC;

GRANT SELECT ON public.risk_reviews TO authenticated;
GRANT ALL ON public.risk_reviews TO service_role;

-- Future tables created by the migration role start closed by default:
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM authenticated;