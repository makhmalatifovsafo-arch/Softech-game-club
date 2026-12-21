-- Run after 20261224_booking_audience.sql. Existing visitors keep their anonymous counts.
BEGIN;
SET LOCAL search_path = public;
ALTER TABLE booking_audience ADD COLUMN IF NOT EXISTS username text
  CHECK (username IS NULL OR username ~ '^[A-Za-z0-9_]{1,32}$');
ALTER TABLE booking_audience ADD COLUMN IF NOT EXISTS username_seen bigint;
ALTER TABLE booking_membership ADD COLUMN IF NOT EXISTS last_visit bigint;
CREATE INDEX IF NOT EXISTS booking_audience_first ON booking_audience(first_seen,visitor);

-- Preserve the original RPC signature for old cloud deployments. The visitor
-- row is locked by the original upsert until this transaction finishes.
CREATE OR REPLACE FUNCTION softech_booking_named_visit(
 p_visitor text,p_at bigint,p_opened integer,p_club bigint,p_player text,p_username text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
 PERFORM softech_booking_visit(p_visitor,p_at,p_opened,p_club,p_player);
 IF p_club IS NOT NULL THEN
  UPDATE booking_membership SET last_visit=p_at WHERE club_id=p_club AND player=p_player
    AND (last_visit IS NULL OR last_visit<p_at);
 END IF;
 UPDATE booking_audience SET username=p_username, username_seen=p_at
 WHERE visitor=p_visitor AND last_seen<=p_at AND (username_seen IS NULL OR username_seen<p_at);
END $$;

CREATE OR REPLACE FUNCTION softech_booking_people(p_offset integer)
RETURNS TABLE(username text,observed boolean,opened integer,role_rank integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT a.username,a.username_seen IS NOT NULL,a.opened,
   coalesce((SELECT max(CASE WHEN m.staff_role='club_owner' THEN 2 ELSE 1 END)
     FROM booking_membership m WHERE m.visitor=a.visitor AND m.staff_role IS NOT NULL),0)
 FROM booking_audience a ORDER BY a.first_seen,a.visitor
 LIMIT 25 OFFSET greatest(0,p_offset)
$$;
CREATE OR REPLACE FUNCTION softech_booking_dashboard(p_now bigint,p_offset integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 WITH live AS (
   SELECT c.id,c.name,coalesce(a.last_seen>to_timestamp(p_now/1000.0)-interval '35 seconds'
     AND a.public_key->'onlineBooking'='true'::jsonb,false) AS accepting
   FROM clubs c LEFT JOIN mobile_agents a ON a.club_id=c.id
   WHERE c.status IN ('ACTIVE','TRIAL') AND c.license_expires_at>to_timestamp(p_now/1000.0)
 ), visits AS (
   SELECT club_id,max(last_visit) AS recent FROM booking_membership GROUP BY club_id
 ), list AS (
   SELECT l.*,(SELECT count(*) FROM booking_membership m WHERE m.club_id=l.id AND m.staff_role IS NOT NULL) AS staff_count,
    (SELECT jsonb_agg(s) FROM (
       SELECT u.username,m.staff_role FROM booking_membership m JOIN booking_audience u ON m.visitor=u.visitor
       WHERE m.club_id=l.id AND m.staff_role IS NOT NULL
       ORDER BY m.staff_role DESC,m.player LIMIT 2
    ) s) AS staff
   FROM live l ORDER BY l.id LIMIT 5 OFFSET greatest(0,p_offset)
 )
 SELECT jsonb_build_object(
  'counts',softech_booking_stats(p_now-86400000,p_now-2592000000),
  'new_day',(SELECT count(*) FROM booking_audience WHERE first_seen>=p_now-86400000),
  'licensed',(SELECT count(*) FROM live),
  'accepting',(SELECT count(*) FROM live WHERE accepting),
  'linked',(SELECT count(DISTINCT club_id) FROM booking_membership WHERE staff_role IS NOT NULL),
  'day_clubs',(SELECT count(*) FROM visits WHERE recent>=p_now-86400000),
  'month_clubs',(SELECT count(*) FROM visits WHERE recent>=p_now-2592000000),
  'all_clubs',(SELECT count(*) FROM visits),
  'clubs',coalesce((SELECT jsonb_agg(list ORDER BY id) FROM list),'[]'::jsonb)
 )
$$;
REVOKE ALL ON FUNCTION softech_booking_named_visit(text,bigint,integer,bigint,text,text),
 softech_booking_dashboard(bigint,integer),softech_booking_people(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION softech_booking_named_visit(text,bigint,integer,bigint,text,text),
 softech_booking_dashboard(bigint,integer),softech_booking_people(integer) TO service_role;
COMMIT;
