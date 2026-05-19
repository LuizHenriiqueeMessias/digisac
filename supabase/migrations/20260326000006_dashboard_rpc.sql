-- ============================================================
-- Migration: 20260326000006_dashboard_rpc.sql
-- Phase 8: Dashboard Metrics — first_response_time_stats RPC
-- ============================================================

CREATE OR REPLACE FUNCTION first_response_time_stats(
  p_period text,
  p_squad_id uuid DEFAULT NULL,
  p_agent_name text DEFAULT NULL
)
RETURNS TABLE(agent_name text, avg_minutes numeric, message_count bigint)
LANGUAGE sql STABLE
AS $$
  WITH period_start AS (
    SELECT
      CASE p_period
        WHEN 'day'   THEN date_trunc('day', NOW() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'
        WHEN 'week'  THEN NOW() - INTERVAL '7 days'
        ELSE              NOW() - INTERVAL '30 days'
      END AS since
  ),
  first_inbound AS (
    SELECT m.conversation_id, MIN(m.created_at) AS first_inbound_at
    FROM messages m
    WHERE m.direction = 'inbound'
      AND m.created_at >= (SELECT since FROM period_start)
    GROUP BY m.conversation_id
  ),
  first_outbound AS (
    SELECT m.conversation_id, m.sender_name, MIN(m.created_at) AS first_outbound_at
    FROM messages m
    WHERE m.direction = 'outbound'
      AND m.sender_name IS NOT NULL
    GROUP BY m.conversation_id, m.sender_name
  ),
  response_times AS (
    SELECT
      fo.sender_name AS agent_name,
      EXTRACT(EPOCH FROM (fo.first_outbound_at - fi.first_inbound_at)) / 60.0 AS response_minutes
    FROM first_outbound fo
    JOIN first_inbound fi ON fo.conversation_id = fi.conversation_id
    JOIN conversations c  ON c.id = fo.conversation_id
    WHERE fo.first_outbound_at > fi.first_inbound_at
      AND (p_squad_id IS NULL OR c.squad_id = p_squad_id)
      AND (p_agent_name IS NULL OR fo.sender_name = p_agent_name)
  )
  SELECT
    rt.agent_name,
    ROUND(AVG(rt.response_minutes)::numeric, 1) AS avg_minutes,
    COUNT(*) AS message_count
  FROM response_times rt
  GROUP BY rt.agent_name
  ORDER BY avg_minutes ASC;
$$;
