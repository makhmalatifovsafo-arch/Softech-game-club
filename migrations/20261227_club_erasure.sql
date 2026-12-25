-- Apply after the mobile / booking migrations. Never expose this RPC to browsers.
BEGIN;
CREATE TABLE IF NOT EXISTS public.softech_erasure_receipts (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  target bigint, device text, owner_revision bigint, club_label text,
  phase text NOT NULL CHECK (phase IN ('authorized','erased','sending','sent')),
  created_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz, lease_id uuid
);
ALTER TABLE public.softech_erasure_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.softech_erasure_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.softech_erase_club(p_action text,p_hash text,p_target bigint,p_device text,p_revision bigint,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 r public.softech_erasure_receipts%ROWTYPE;
 c public.clubs%ROWTYPE;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid receipt'; END IF;
 IF p_action='authorize' THEN
   DELETE FROM public.softech_erasure_receipts WHERE
      (phase='authorized' AND created_at<now()-interval '1 day') OR
      (phase='sent' AND created_at<now()-interval '30 days');
   IF p_target IS NULL OR p_target<1 OR p_revision IS NULL OR coalesce(p_device,'')='' THEN RAISE EXCEPTION 'Invalid owner'; END IF;
   INSERT INTO public.softech_erasure_receipts(token_hash,target,device,owner_revision,phase)
      VALUES(p_hash,p_target,p_device,p_revision,'authorized');
   RETURN jsonb_build_object('phase','authorized');
 END IF;
 SELECT * INTO r FROM public.softech_erasure_receipts WHERE token_hash=p_hash FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('phase','missing'); END IF;
 IF p_action='commit' AND r.phase='authorized' THEN
   IF r.created_at < now()-interval '5 minutes' THEN RETURN jsonb_build_object('phase','expired'); END IF;
   SELECT * INTO c FROM public.clubs WHERE id=r.target FOR UPDATE;
   IF NOT FOUND OR c.hardware_fingerprint IS DISTINCT FROM r.device OR c.status NOT IN ('ACTIVE','TRIAL')
     OR c.license_expires_at IS NULL OR c.license_expires_at<=now() OR coalesce(c.occupied_pcs,0)>0
     OR (SELECT id FROM public.remote_commands WHERE club_id=r.target AND command_type='RESET_ADMIN_PASSWORD'
       AND payload->>'action'='PROVISION_MANAGER' ORDER BY id DESC LIMIT 1) IS DISTINCT FROM r.owner_revision
     OR NOT EXISTS (SELECT 1 FROM public.remote_commands WHERE id=r.owner_revision AND club_id=r.target AND status='EXECUTED')
     THEN RETURN jsonb_build_object('phase','blocked'); END IF;
   -- Membership is per club. Global Telegram identities and other clubs are independent.
   DELETE FROM public.booking_membership WHERE club_id=r.target;
   DELETE FROM public.mobile_dashboard_sessions WHERE club_id=r.target;
   DELETE FROM public.mobile_dashboard_data WHERE club_id=r.target;
   DELETE FROM public.mobile_requests WHERE club_id=r.target;
   DELETE FROM public.mobile_agents WHERE club_id=r.target;
   DELETE FROM public.club_server_diagnostics WHERE club_id=r.target;
   DELETE FROM public.club_workstations_cache WHERE club_id=r.target;
   DELETE FROM public.club_metrics WHERE club_id=r.target;
   DELETE FROM public.subscription_payments WHERE club_id=r.target;
   DELETE FROM public.remote_commands WHERE club_id=r.target;
   DELETE FROM public.clubs WHERE id=r.target;
   IF NOT FOUND THEN RAISE EXCEPTION 'Club not deleted'; END IF;
   DELETE FROM public.softech_erasure_receipts WHERE target=r.target AND phase='authorized' AND token_hash<>p_hash;
   UPDATE public.softech_erasure_receipts SET phase='erased',device=NULL,owner_revision=NULL,club_label=left(c.name,100) WHERE token_hash=p_hash;
   RETURN jsonb_build_object('phase','erased');
 ELSIF p_action='claim' AND p_lease IS NOT NULL AND
       (r.phase='erased' OR (r.phase='sending' AND r.lease_until<now())) THEN
   UPDATE public.softech_erasure_receipts SET phase='sending',lease_until=now()+interval '60 seconds',lease_id=p_lease WHERE token_hash=p_hash;
   RETURN jsonb_build_object('phase','claimed','target',r.target,'name',r.club_label);
 ELSIF p_action IN ('ack','retry') AND r.phase='sending' AND p_lease=r.lease_id THEN
   UPDATE public.softech_erasure_receipts SET phase=CASE WHEN p_action='ack' THEN 'sent' ELSE 'erased' END,
      target=CASE WHEN p_action='ack' THEN NULL ELSE target END,
      club_label=CASE WHEN p_action='ack' THEN NULL ELSE club_label END,lease_id=NULL,lease_until=NULL
      WHERE token_hash=p_hash RETURNING * INTO r;
 ELSIF p_action='cancel' AND r.phase='authorized' THEN
   DELETE FROM public.softech_erasure_receipts WHERE token_hash=p_hash;
   RETURN jsonb_build_object('phase','cancelled');
 END IF;
 RETURN jsonb_build_object('phase',r.phase);
END $$;
REVOKE ALL ON FUNCTION public.softech_erase_club(text,text,bigint,text,bigint,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.softech_erase_club(text,text,bigint,text,bigint,uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
