BEGIN;
CREATE TABLE IF NOT EXISTS public.booking_subscribers (
 visitor text PRIMARY KEY, box text, joined bigint NOT NULL, stamp bigint NOT NULL, msg bigint NOT NULL, rev uuid NOT NULL
);
CREATE TABLE IF NOT EXISTS public.booking_broadcast (
 id text PRIMARY KEY, rev uuid NOT NULL, job jsonb NOT NULL
);
ALTER TABLE public.booking_subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_broadcast ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_subscribers, public.booking_broadcast FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.booking_subscribers, public.booking_broadcast TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
