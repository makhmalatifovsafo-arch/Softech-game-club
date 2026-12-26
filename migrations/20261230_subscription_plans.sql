-- After 20261031_cloud_audit.sql. Existing clubs and payments deliberately stay NULL.
BEGIN;
ALTER TABLE public.clubs ADD COLUMN IF NOT EXISTS subscription_plan text CHECK(subscription_plan IN ('TRIAL','STANDARD','BUSINESS'));
ALTER TABLE public.subscription_payments
 ADD COLUMN IF NOT EXISTS subscription_plan text CHECK(subscription_plan IN ('STANDARD','BUSINESS')),
 ADD COLUMN IF NOT EXISTS licensed_pcs integer,
 ADD COLUMN IF NOT EXISTS term_days integer,
 ADD COLUMN IF NOT EXISTS discount_percent integer;
-- Preserve seven-argument callers for grandfathered contracts, never for a new plan.
DROP FUNCTION IF EXISTS public.softech_record_subscription_payment(bigint,numeric,text,integer,text,text,uuid);
CREATE OR REPLACE FUNCTION public.softech_record_subscription_payment(
 p_club_id bigint,p_amount numeric,p_method text,p_months integer,p_notes text,p_recorded_by text,p_request_id uuid,
 p_plan text DEFAULT NULL,p_seats integer DEFAULT NULL,p_expected_expiry timestamptz DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE c public.clubs%ROWTYPE; p public.subscription_payments%ROWTYPE;
 next_expiry timestamptz; duration integer; discount integer; price integer;
BEGIN
 IF p_request_id IS NULL OR p_club_id IS NULL OR p_amount IS NULL OR p_amount<=0 OR p_amount>1000000000000
 OR p_months IS NULL OR p_months NOT BETWEEN 1 AND 36 OR p_method IS NULL OR p_method NOT IN ('CASH','CLICK','PAYME','BANK_TRANSFER') THEN
  RAISE EXCEPTION 'To‘lov ma’lumotlari xato' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text,0));
 SELECT * INTO c FROM public.clubs WHERE id=p_club_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Klub topilmadi' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM public.subscription_payments WHERE request_id=p_request_id;
 IF FOUND THEN
  IF p.club_id<>p_club_id OR p.amount<>p_amount OR p.months_added<>p_months OR p.payment_method<>p_method
    OR p.subscription_plan IS DISTINCT FROM p_plan OR p.licensed_pcs IS DISTINCT FROM p_seats
    OR (p_plan IS NOT NULL AND p.previous_expiry_date IS DISTINCT FROM p_expected_expiry)
    THEN RAISE EXCEPTION 'Bu ID boshqa to‘lov uchun ishlatilgan' USING ERRCODE='22023'; END IF;
 ELSE
  IF c.status NOT IN ('ACTIVE','TRIAL','OFFLINE','SUSPENDED_PAYMENT') OR c.license_expires_at >= '9999-12-31'::timestamptz THEN
   RAISE EXCEPTION 'Klub holatini tekshiring' USING ERRCODE='22023';
  END IF;
  IF c.subscription_plan IS NULL THEN
   IF p_plan IS NOT NULL OR p_seats IS NOT NULL THEN RAISE EXCEPTION 'Eski shartlar saqlanadi' USING ERRCODE='22023'; END IF;
   duration:=p_months*30;
  ELSE
   price:=CASE p_plan WHEN 'STANDARD' THEN 20000 WHEN 'BUSINESS' THEN 30000 END;
   duration:=CASE p_months WHEN 1 THEN 30 WHEN 3 THEN 90 WHEN 6 THEN 180 WHEN 12 THEN 365 END;
   discount:=CASE p_months WHEN 1 THEN 0 WHEN 3 THEN 5 WHEN 6 THEN 10 WHEN 12 THEN 15 END;
   IF price IS NULL OR duration IS NULL OR p_seats IS DISTINCT FROM c.total_workstations OR p_seats NOT BETWEEN 1 AND 10000
    OR p_expected_expiry IS NULL OR c.license_expires_at IS DISTINCT FROM p_expected_expiry
    OR (c.subscription_plan NOT IN ('TRIAL',p_plan) AND c.license_expires_at>now())
    OR p_amount<>price::numeric*p_seats*p_months*(100-discount)/100 THEN
    RAISE EXCEPTION 'Tarif, summa yoki muddat mos emas. Sahifani yangilang.' USING ERRCODE='22023';
   END IF;
  END IF;
  next_expiry:=greatest(c.license_expires_at,now())+duration*interval '24 hours';
  INSERT INTO public.subscription_payments(club_id,amount,payment_method,months_added,previous_expiry_date,new_expiry_date,notes,recorded_by,request_id,subscription_plan,licensed_pcs,term_days,discount_percent)
   VALUES(p_club_id,round(p_amount,2),p_method,p_months,coalesce(c.license_expires_at,now()),next_expiry,left(coalesce(p_notes,''),2000),p_recorded_by,p_request_id,p_plan,p_seats,duration,discount) RETURNING * INTO p;
  UPDATE public.clubs SET license_expires_at=next_expiry,status='ACTIVE',block_reason=NULL,updated_at=now(),
    subscription_plan=p_plan,tariff_price_per_pc=coalesce(price,tariff_price_per_pc) WHERE id=p_club_id;
 END IF;
 RETURN jsonb_build_object('success',true,'paymentId',p.id,'clubId',p.club_id,'clubName',c.name,'amount',p.amount,'paymentMethod',p.payment_method,'monthsAdded',p.months_added,'previousExpiryDate',p.previous_expiry_date,'newExpiryDate',p.new_expiry_date,'status',c.status,'plan',p.subscription_plan,'days',p.term_days);
END $$;
REVOKE ALL ON FUNCTION public.softech_record_subscription_payment(bigint,numeric,text,integer,text,text,uuid,text,integer,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.softech_record_subscription_payment(bigint,numeric,text,integer,text,text,uuid,text,integer,timestamptz) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
