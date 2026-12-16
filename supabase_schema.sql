-- ==============================================================================
-- SOFTECH GAME CLUB — SUPER ADMIN & CLOUD LICENSING POSTGRESQL SCHEMA
-- Engine: Supabase Free Tier (PostgreSQL 15+ with Realtime Replication)
-- Location: SoftechCloudAdmin/supabase_schema.sql
-- ==============================================================================

-- 1. SUPER ADMINS JADVALI (Mobil PWA & Web Cockpit Kirish Uchun)
CREATE TABLE IF NOT EXISTS public.super_admins (
    id BIGSERIAL PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    pin_code TEXT NOT NULL CHECK(length(pin_code) = 4),
    full_name TEXT DEFAULT 'Softech Super Admin',
    phone TEXT DEFAULT '+998 95 222 06 44',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. CLUBS JADVALI (Filiallar, Litsenziyalar va Jonli Telemetriya)
CREATE TABLE IF NOT EXISTS public.clubs (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT UNIQUE,
    owner_name TEXT NOT NULL DEFAULT 'Filial Menejeri',
    owner_phone TEXT NOT NULL DEFAULT '+998 90 123 45 67',
    city TEXT NOT NULL DEFAULT 'Toshkent',
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'BLOCKED', 'SUSPENDED', 'SUSPENDED_PAYMENT', 'TRIAL', 'PENDING', 'OFFLINE')),
    api_secret_token TEXT UNIQUE,
    hardware_fingerprint TEXT,
    license_expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '30 days'),
    total_workstations INTEGER NOT NULL DEFAULT 16,
    online_pcs INTEGER DEFAULT 0,
    occupied_pcs INTEGER DEFAULT 0,
    today_revenue NUMERIC(15, 2) DEFAULT 0.00,
    server_lan_ip TEXT DEFAULT '192.168.1.100',
    server_version TEXT DEFAULT '1.0.1',
    tariff_type TEXT DEFAULT 'PER_PC' CHECK(tariff_type IN ('PER_PC', 'FIXED_MONTHLY')),
    tariff_price_per_pc NUMERIC(12, 2) DEFAULT 20000.00,
    tariff_fixed_price NUMERIC(12, 2) DEFAULT 500000.00,
    last_heartbeat TIMESTAMPTZ DEFAULT NOW(),
    last_heartbeat_at TIMESTAMPTZ DEFAULT NOW(),
    block_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. CLUB METRICS JADVALI (Kunlik Kassa va O'yin Tarixi)
CREATE TABLE IF NOT EXISTS public.club_metrics (
    id BIGSERIAL PRIMARY KEY,
    club_id BIGINT REFERENCES public.clubs(id) ON DELETE CASCADE,
    record_date DATE NOT NULL DEFAULT CURRENT_DATE,
    total_daily_revenue NUMERIC(15, 2) DEFAULT 0.00,
    total_sessions_count INTEGER DEFAULT 0,
    total_play_hours NUMERIC(10, 2) DEFAULT 0.00,
    bar_revenue NUMERIC(15, 2) DEFAULT 0.00,
    peak_concurrent_pcs INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(club_id, record_date)
);

-- 4. CLUB WORKSTATIONS CACHE JADVALI (Jonli Zal Matritsasi)
CREATE TABLE IF NOT EXISTS public.club_workstations_cache (
    id BIGSERIAL PRIMARY KEY,
    club_id BIGINT REFERENCES public.clubs(id) ON DELETE CASCADE,
    pc_number TEXT NOT NULL,
    zone_name TEXT DEFAULT 'STANDARD',
    status TEXT NOT NULL DEFAULT 'OFFLINE' CHECK(status IN ('AVAILABLE', 'OCCUPIED', 'OFFLINE', 'MAINTENANCE')),
    active_gamer_name TEXT,
    minutes_left INTEGER DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(club_id, pc_number)
);

-- 5. REMOTE COMMANDS JADVALI (Navbatdagi Buyruqlar & Kill-Switch)
CREATE TABLE IF NOT EXISTS public.remote_commands (
    id BIGSERIAL PRIMARY KEY,
    club_id BIGINT REFERENCES public.clubs(id) ON DELETE CASCADE,
    command TEXT NOT NULL, -- 'LOCK_DOWN', 'UNLOCK', 'RESTART_SERVER', 'RESET_PASSWORD', 'BROADCAST_ANNOUNCEMENT'
    command_type TEXT,
    payload JSONB DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'EXECUTED', 'FAILED', 'CANCELLED')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    executed_at TIMESTAMPTZ
);

-- 6. SUBSCRIPTION PAYMENTS JADVALI (SaaS Obuna To'lovlari)
CREATE TABLE IF NOT EXISTS public.subscription_payments (
    id BIGSERIAL PRIMARY KEY,
    club_id BIGINT REFERENCES public.clubs(id) ON DELETE CASCADE,
    amount NUMERIC(15, 2) NOT NULL,
    payment_method TEXT NOT NULL CHECK(payment_method IN ('CASH', 'CLICK', 'PAYME', 'BANK_TRANSFER')),
    months_added INTEGER NOT NULL DEFAULT 1,
    previous_expiry_date TIMESTAMPTZ NOT NULL,
    new_expiry_date TIMESTAMPTZ NOT NULL,
    notes TEXT,
    recorded_by TEXT DEFAULT 'superadmin',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ==============================================================================
-- 7. YUQORI UNUMDORLIK INDEKSLARI
-- ==============================================================================
CREATE INDEX IF NOT EXISTS idx_clubs_status ON public.clubs(status);
CREATE INDEX IF NOT EXISTS idx_clubs_heartbeat ON public.clubs(last_heartbeat_at);
CREATE INDEX IF NOT EXISTS idx_clubs_token ON public.clubs(api_secret_token);
CREATE INDEX IF NOT EXISTS idx_remote_commands_club_status ON public.remote_commands(club_id, status);
CREATE INDEX IF NOT EXISTS idx_workstations_club ON public.club_workstations_cache(club_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_club ON public.subscription_payments(club_id, created_at);
CREATE INDEX IF NOT EXISTS idx_metrics_club_date ON public.club_metrics(club_id, record_date);

-- ==============================================================================
-- 8. ROW LEVEL SECURITY (RLS) & SIYOSATLAR
-- ==============================================================================
ALTER TABLE public.super_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clubs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_workstations_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remote_commands ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_payments ENABLE ROW LEVEL SECURITY;

-- Anon va Service Role kalitlari uchun ruxsatnomalar
DROP POLICY IF EXISTS "Public access for super_admins" ON public.super_admins;

DROP POLICY IF EXISTS "Public access for clubs" ON public.clubs;

DROP POLICY IF EXISTS "Public access for club_metrics" ON public.club_metrics;

DROP POLICY IF EXISTS "Public access for club_workstations_cache" ON public.club_workstations_cache;

DROP POLICY IF EXISTS "Public access for remote_commands" ON public.remote_commands;

DROP POLICY IF EXISTS "Public access for subscription_payments" ON public.subscription_payments;

-- ==============================================================================
-- 9. SUPABASE REALTIME REPLIKATSIYASI (KILL-SWITCH & JONLI TELEMETRIYA)
-- ==============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' AND tablename = 'clubs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.clubs;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' AND tablename = 'remote_commands'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.remote_commands;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' AND tablename = 'club_workstations_cache'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.club_workstations_cache;
  END IF;
END $$;

-- ==============================================================================
-- 10. BOSHLANG'ICH (SEED) MA'LUMOTLAR
-- ==============================================================================

-- Create your private super admin with scripts/prepare-cloud-admin.mjs. No shared default account.

-- One server per hardware fingerprint; required for activation upserts.
CREATE UNIQUE INDEX IF NOT EXISTS idx_clubs_hardware_unique ON public.clubs(hardware_fingerprint);

-- Central tables are accessed only by the server-side service role.
REVOKE ALL ON public.super_admins,public.clubs,public.club_metrics,public.club_workstations_cache,public.remote_commands,public.subscription_payments FROM anon,authenticated;

-- Apply before deploying the new control API. No existing history is rewritten.
ALTER TABLE public.clubs ADD COLUMN IF NOT EXISTS recovery_health jsonb;
ALTER TABLE public.remote_commands ADD COLUMN IF NOT EXISTS request_id text;
CREATE UNIQUE INDEX IF NOT EXISTS remote_request_once ON public.remote_commands(club_id,request_id);
CREATE OR REPLACE FUNCTION public.softech_dispatch(p_club bigint,p_action text,p_options jsonb,p_actor text,p_request text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE c public.clubs%ROWTYPE; r public.remote_commands%ROWTYPE;
  target text; deadline timestamptz; days integer; args jsonb; kind text;
BEGIN
  IF coalesce(p_actor,'')='' OR p_request IS NULL OR p_request !~ '^[a-zA-Z0-9_-]{16,80}$'
    THEN RAISE EXCEPTION 'Invalid request'; END IF;
  SELECT * INTO c FROM public.clubs WHERE id=p_club FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Klub topilmadi'; END IF;
  SELECT * INTO r FROM public.remote_commands WHERE club_id=p_club AND request_id=p_request;
  IF FOUND THEN
    IF r.payload->>'operation' IS DISTINCT FROM p_action OR r.payload->>'actor' IS DISTINCT FROM p_actor
       OR r.payload->'options' IS DISTINCT FROM p_options THEN RAISE EXCEPTION 'Request ID conflict'; END IF;
    RETURN to_jsonb(r);
  END IF;
  kind:=p_action; target:=c.status; deadline:=c.license_expires_at;
  IF p_action='LOCK' THEN
    kind:='LOCK_CLUB_LICENSE'; target:='BLOCKED';
    UPDATE public.remote_commands SET status='CANCELLED',executed_at=now(),
      payload=payload||jsonb_build_object('result',jsonb_build_object('message','Keyingi bloklash buyrug‘i bilan bekor qilindi.'))
      WHERE club_id=p_club AND status='PENDING' AND command_type IN ('RECOVER_CLUB','SYNC_LICENSE','UNLOCK_CLUB_LICENSE');
  ELSIF p_action IN ('UNLOCK','ACTIVATE') THEN
    IF p_action='ACTIVATE' AND c.status NOT IN ('PENDING','TRIAL','OFFLINE','ACTIVE') THEN RAISE EXCEPTION 'Avval blokdan chiqaring'; END IF;
    IF p_action='UNLOCK' AND c.status NOT IN ('BLOCKED','SUSPENDED','SUSPENDED_PAYMENT') THEN RAISE EXCEPTION 'Klub bloklanmagan'; END IF;
    IF deadline IS NULL OR deadline<=now() THEN RAISE EXCEPTION 'Avval litsenziya muddatini uzaytiring'; END IF;
    IF coalesce(c.hardware_fingerprint,'')='' THEN RAISE EXCEPTION 'HWID biriktirilmagan'; END IF;
    kind:='UNLOCK_CLUB_LICENSE'; target:='ACTIVE';
  ELSIF p_action='EXTEND' THEN
    days:=(p_options->>'days')::integer;
    IF days IS NULL OR days NOT BETWEEN 1 AND 3650 THEN RAISE EXCEPTION 'Kunlar soni noto‘g‘ri'; END IF;
    deadline:=greatest(deadline,now())+make_interval(days=>days);
    kind:='SYNC_LICENSE';
  ELSIF p_action NOT IN ('DIAGNOSE_SERVER','SYNC_LICENSE','RECOVER_CLUB','RESTART_SERVER','FORCE_UPDATE','FORCE_CLIENT_UPDATE','BROADCAST_ANNOUNCEMENT')
    THEN RAISE EXCEPTION 'Unknown action';
  END IF;
  IF p_action IN ('ACTIVATE','UNLOCK','LOCK','EXTEND') THEN
    UPDATE public.clubs SET status=target,license_expires_at=deadline,updated_at=now(),
      block_reason=CASE WHEN p_action='LOCK' THEN left(p_options->>'reason',500)
        WHEN p_action='EXTEND' THEN c.block_reason ELSE NULL END WHERE id=p_club;
  END IF;
  args:=jsonb_build_object('requireDismiss',p_options->'requireDismiss','actor',p_actor,'operation',p_action,'options',p_options,
    'previousStatus',c.status,'status',target,'previousExpiry',c.license_expires_at,'expiresAt',deadline,
    'validUntil',now()+interval '24 hours','phase','QUEUED');
  INSERT INTO public.remote_commands(club_id,command,command_type,payload,request_id)
    VALUES(p_club,kind,kind,args,p_request) RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;
REVOKE ALL ON FUNCTION public.softech_dispatch(bigint,text,jsonb,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.softech_dispatch(bigint,text,jsonb,text,text) TO service_role;
