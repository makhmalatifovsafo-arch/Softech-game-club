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
