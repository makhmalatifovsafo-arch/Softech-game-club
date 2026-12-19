BEGIN;
SET LOCAL search_path = public;
CREATE TABLE IF NOT EXISTS booking_audience (
  visitor TEXT PRIMARY KEY, first_seen BIGINT NOT NULL, last_seen BIGINT NOT NULL,
  opened INTEGER NOT NULL CHECK(opened IN (0,1)), started INTEGER NOT NULL CHECK(started IN (0,1))
);
CREATE TABLE IF NOT EXISTS booking_membership (
  club_id BIGINT NOT NULL, player TEXT NOT NULL,
  visitor TEXT NOT NULL REFERENCES booking_audience(visitor) ON DELETE CASCADE,
  staff_role TEXT CHECK(staff_role IN ('club_owner','administrator')),
  PRIMARY KEY(club_id,player)
);
CREATE INDEX IF NOT EXISTS booking_audience_link ON booking_membership(visitor);
ALTER TABLE booking_audience ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_membership ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON booking_audience,booking_membership FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON booking_audience,booking_membership TO service_role;

CREATE OR REPLACE FUNCTION softech_booking_visit(p_visitor text,p_at bigint,p_opened integer,p_club bigint,p_player text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
 INSERT INTO booking_audience(visitor,first_seen,last_seen,opened,started)
VALUES(p_visitor,p_at,p_at,p_opened,1-p_opened)
ON CONFLICT(visitor) DO UPDATE SET
 first_seen=least(booking_audience.first_seen,excluded.first_seen),
 last_seen=greatest(booking_audience.last_seen,excluded.last_seen),
 opened=greatest(booking_audience.opened,excluded.opened),
 started=greatest(booking_audience.started,excluded.started);
 IF p_club IS NOT NULL THEN
   INSERT INTO booking_membership(club_id,player,visitor) VALUES(p_club,p_player,p_visitor)
 ON CONFLICT(club_id,player) DO UPDATE SET visitor=excluded.visitor WHERE booking_membership.visitor<>excluded.visitor;
 END IF;
END $$;

-- This snapshot is used only for reporting. The cashier enforces permissions.
CREATE OR REPLACE FUNCTION softech_booking_roles(p_club bigint,p_staff jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
 UPDATE booking_membership
 SET staff_role=p_staff->>player
 WHERE club_id=p_club AND staff_role IS DISTINCT FROM (p_staff->>player);
END $$;

CREATE OR REPLACE FUNCTION softech_booking_stats(p_today bigint,p_since bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
 SELECT to_jsonb(metrics) FROM (
 WITH roles AS (
  SELECT visitor, MAX(CASE WHEN staff_role='club_owner' THEN 2 ELSE 1 END) AS rank_no
  FROM booking_membership WHERE staff_role IS NOT NULL GROUP BY visitor
)
SELECT count(*) AS total, count(*) FILTER(WHERE started=1) AS starts,
  count(*) FILTER(WHERE opened=1) AS mini,
  count(*) FILTER(WHERE opened=0) AS start_only,
  count(*) FILTER(WHERE opened=1 AND rank_no IS NULL) AS customers,
  count(*) FILTER(WHERE rank_no=1) AS admins,
  count(*) FILTER(WHERE rank_no=2) AS owners,
  count(*) FILTER(WHERE last_seen>=p_today) AS today,
  count(*) FILTER(WHERE last_seen>=p_since) AS active,
  count(*) FILTER(WHERE first_seen>=p_since) AS fresh
FROM booking_audience LEFT JOIN roles USING(visitor)
 ) AS metrics;
$$;
REVOKE ALL ON FUNCTION softech_booking_visit(text,bigint,integer,bigint,text),
 softech_booking_roles(bigint,jsonb),softech_booking_stats(bigint,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION softech_booking_visit(text,bigint,integer,bigint,text),
 softech_booking_roles(bigint,jsonb),softech_booking_stats(bigint,bigint) TO service_role;
COMMIT;
