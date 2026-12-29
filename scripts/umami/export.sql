-- Turns the history of one Umami site (version 2 or 3, on PostgreSQL) into the file `vigie import` reads:
--   psql -d umami -qAt -v ON_ERROR_STOP=1 -v website=example.com -f export.sql > history.jsonl
-- It only reads. The site is given by its domain or its id.
--
-- What Umami calls a session is a visitor, its id is the device; its visit is the session of Vigie.
-- Left out on purpose: country, region, city, page titles, queries, and `distinct_id`, which may name someone.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

-- An unknown site must not pass for an empty one: the text is no number, which stops everything and shows it.
SELECT (CASE count(*) WHEN 1 THEN '1' ELSE count(*) || ' sites found, 1 expected' END)::int
FROM website WHERE :'website' IN (domain, website_id::text) \g /dev/null

WITH site AS (
  SELECT website_id FROM website WHERE :'website' IN (domain, website_id::text)
),
events AS (
  SELECT e.*, floor(extract(epoch FROM e.created_at) * 1000)::bigint AS at,
    row_number() OVER (PARTITION BY e.visit_id ORDER BY e.created_at, e.event_id) AS rank
  FROM website_event e JOIN site USING (website_id)
  -- 1: page view, 2: event of the application. The others (links, pixels) have no equivalent.
  WHERE e.event_type IN (1, 2) AND e.created_at IS NOT NULL
),
visits AS (
  SELECT visit_id, session_id AS visitor, min(at) AS first, max(at) AS last, max(rank) AS events
  FROM events GROUP BY visit_id, session_id
),
signals AS (
  SELECT v.first AS at, 0 AS step, v.visit_id, v.visitor, 'session_start' AS name,
    jsonb_strip_nulls(jsonb_build_object(
      'browser', CASE
        WHEN s.browser LIKE 'edge%' THEN 'edge'
        WHEN s.browser LIKE 'opera%' THEN 'opera'
        WHEN s.browser IN ('firefox', 'fxios') THEN 'firefox'
        WHEN s.browser IN ('chrome', 'crios', 'chromium-webview') THEN 'chrome'
        WHEN s.browser IN ('safari', 'ios', 'ios-webview') THEN 'safari'
        ELSE s.browser END,
      'os', CASE
        WHEN s.os LIKE 'Windows%' THEN 'windows'
        WHEN s.os LIKE 'Android%' THEN 'android'
        WHEN s.os = 'Mac OS' THEN 'macos'
        WHEN s.os = 'iOS' THEN 'ios'
        WHEN s.os IN ('Linux', 'Chrome OS') THEN 'linux'
        ELSE lower(s.os) END,
      'lang', s.language,
      'touch', CASE WHEN s.device IN ('mobile', 'tablet') THEN true
        WHEN s.device IN ('desktop', 'laptop') THEN false END,
      -- Never an IP address, not even that of a site.
      'referrer', CASE WHEN r.host !~ '^[0-9.]+$|^\[' THEN r.host END)) AS data
  FROM visits v
  JOIN events e ON e.visit_id = v.visit_id AND e.session_id = v.visitor AND e.at = v.first AND e.rank = 1
  LEFT JOIN session s ON s.session_id = v.visitor
  CROSS JOIN LATERAL (
    SELECT CASE WHEN e.referrer_domain IS DISTINCT FROM e.hostname THEN nullif(e.referrer_domain, '') END AS host
  ) r
  UNION ALL
  SELECT at, 1, visit_id, session_id, 'page_view', jsonb_build_object('path', url_path)
  FROM events WHERE event_type = 1
  UNION ALL
  SELECT e.at, 1, e.visit_id, e.session_id, coalesce(nullif(e.event_name, ''), 'event'),
    jsonb_build_object('path', e.url_path) || coalesce((
      SELECT jsonb_object_agg(
        -- The names Vigie accepts: `cart.total` becomes `cart_total`.
        left(regexp_replace(regexp_replace(d.data_key, '[^A-Za-z0-9_]', '_', 'g'), '^([^A-Za-z])', 'x\1'), 32),
        CASE d.data_type
          WHEN 2 THEN to_jsonb(d.number_value)
          WHEN 3 THEN to_jsonb(d.string_value = 'true')
          WHEN 4 THEN to_jsonb(d.date_value)
          ELSE to_jsonb(d.string_value) END)
      FROM event_data d WHERE d.website_event_id = e.event_id), '{}')
  FROM events e WHERE event_type = 2
  UNION ALL
  -- A visit of one event has no known duration: Umami counts 0 s, which would pull the median down.
  SELECT last, 2, visit_id, visitor, 'session_end', jsonb_build_object('secs', round((last - first) / 1000.0))
  FROM visits WHERE events > 1
)
-- `vigie import` looks for the first `"received_at":` of the line, and an event may have its own.
SELECT '{"received_at":' || at || ',' || substr(jsonb_build_object('t', at, 'release', 'umami', 'source', 'browser',
  'kind', 'event', 'name', name, 'device', visitor, 'session', visit_id, 'data', data)::text, 2) AS line
FROM signals ORDER BY at, visit_id, step;

COMMIT;
