-- =============================================================================
-- Zomba Flood Scenario — Full Re-seed
-- Run this in Supabase SQL Editor to replace the minimal sample data with a
-- realistic multi-zone flood scenario for Zomba District, Malawi.
--
-- Geography key:
--   • Likangala River runs roughly N→S through the lower town valley
--   • Zomba Plateau rises steeply to the west (high ground = safe)
--   • Central valley + eastern lowlands = flood-prone
--   • Elevated northern ridge + western plateau edge = safe zones
-- =============================================================================

SET search_path TO public, extensions;

-- Wipe existing data cleanly
TRUNCATE TABLE incidents   CASCADE;
TRUNCATE TABLE shelters    CASCADE;
TRUNCATE TABLE settlements CASCADE;
TRUNCATE TABLE roads       CASCADE;
TRUNCATE TABLE rivers      CASCADE;
TRUNCATE TABLE flood_zones CASCADE;
DROP TABLE IF EXISTS roads_vertices_pgr CASCADE;

-- -------------------------------------------------------------------------
-- 1. FLOOD ZONES
--    Two HIGH-risk polygons (valley floor + eastern depression)
--    Two MEDIUM-risk polygons (plateau drainage + northern approach buffer)
--    All coordinates in WGS84, stored in EPSG:32736 (UTM Zone 36S)
-- -------------------------------------------------------------------------
INSERT INTO flood_zones (risk_level, source, geom) VALUES

-- HIGH: Likangala River Main Floodplain (central valley floor)
('high', 'Likangala Valley Floodplain',
 ST_Transform(ST_GeomFromText(
   'POLYGON((35.3155 -15.3820,
             35.3250 -15.3820,
             35.3255 -15.3960,
             35.3155 -15.3960,
             35.3155 -15.3820))',
   4326), 32736)),

-- HIGH: Chikanda Eastern Depression (overflow/backwater area)
('high', 'Chikanda Eastern Depression',
 ST_Transform(ST_GeomFromText(
   'POLYGON((35.3240 -15.3850,
             35.3330 -15.3850,
             35.3330 -15.3990,
             35.3240 -15.3990,
             35.3240 -15.3850))',
   4326), 32736)),

-- MEDIUM: Northern Valley Approach (flash-flood buffer from plateau)
('medium', 'Northern Approach Buffer',
 ST_Transform(ST_GeomFromText(
   'POLYGON((35.3100 -15.3760,
             35.3360 -15.3760,
             35.3360 -15.3822,
             35.3100 -15.3822,
             35.3100 -15.3760))',
   4326), 32736)),

-- MEDIUM: Western Plateau Drainage Slope
('medium', 'Plateau Drainage Slope',
 ST_Transform(ST_GeomFromText(
   'POLYGON((35.3085 -15.3820,
             35.3158 -15.3820,
             35.3158 -15.3970,
             35.3085 -15.3970,
             35.3085 -15.3820))',
   4326), 32736));

-- -------------------------------------------------------------------------
-- 2. RIVERS
-- -------------------------------------------------------------------------
INSERT INTO rivers (name, geom) VALUES

-- Likangala River — main channel draining from plateau northward
('Likangala River',
 ST_Transform(ST_GeomFromText(
   'LINESTRING(35.3190 -15.3755,
               35.3200 -15.3800,
               35.3215 -15.3840,
               35.3225 -15.3885,
               35.3220 -15.3930,
               35.3215 -15.3980)',
   4326), 32736)),

-- Sadzi Stream — western tributary joining from plateau
('Sadzi Stream',
 ST_Transform(ST_GeomFromText(
   'LINESTRING(35.3080 -15.3870,
               35.3120 -15.3880,
               35.3160 -15.3892,
               35.3200 -15.3900)',
   4326), 32736)),

-- Naperi Drain — southern outlet channel
('Naperi Drain',
 ST_Transform(ST_GeomFromText(
   'LINESTRING(35.3220 -15.3930,
               35.3240 -15.3970,
               35.3250 -15.4020,
               35.3260 -15.4060)',
   4326), 32736));

-- -------------------------------------------------------------------------
-- 3. ROAD NETWORK — 4×4 grid (16 E-W + 12 N-S segments = 28 roads)
--    Grid longitudes : 35.311, 35.317, 35.323, 35.329
--    Grid latitudes  : -15.380, -15.385, -15.390, -15.396
--    Bridges over rivers won't be marked flooded even inside flood zones.
-- -------------------------------------------------------------------------
INSERT INTO roads (name, highway, is_bridge, geom) VALUES

-- ═══ EAST–WEST ROADS (rows) ═══

-- Row 1: M3 Northern Corridor (lat -15.380) — high ground, all safe
('M3 Corridor West',       'primary',      FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.311 -15.380, 35.317 -15.380)', 4326), 32736)),
('M3 Corridor Centre',     'primary',      FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.317 -15.380, 35.323 -15.380)', 4326), 32736)),
('M3 Corridor East',       'primary',      FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.323 -15.380, 35.329 -15.380)', 4326), 32736)),

-- Row 2: Chikanda Road (lat -15.385)
('Chikanda Rd West',       'secondary',    FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.311 -15.385, 35.317 -15.385)', 4326), 32736)),
('Chikanda Rd Centre',     'secondary',    FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.317 -15.385, 35.323 -15.385)', 4326), 32736)),
('Chikanda Rd East',       'secondary',    FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.323 -15.385, 35.329 -15.385)', 4326), 32736)),

-- Row 3: Sadzi Valley Road (lat -15.390) — centre & east pass through flood zone
('Sadzi Valley Rd West',   'secondary',    FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.311 -15.390, 35.317 -15.390)', 4326), 32736)),
('Sadzi Valley Rd Centre', 'residential',  FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.317 -15.390, 35.323 -15.390)', 4326), 32736)),
('Sadzi Valley Rd East',   'residential',  FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.323 -15.390, 35.329 -15.390)', 4326), 32736)),

-- Row 4: Naperi South Road (lat -15.396) — through deep flood zone
('Naperi South Rd West',   'residential',  FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.311 -15.396, 35.317 -15.396)', 4326), 32736)),
('Naperi South Rd Centre', 'residential',  FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.317 -15.396, 35.323 -15.396)', 4326), 32736)),
('Naperi South Rd East',   'residential',  FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.323 -15.396, 35.329 -15.396)', 4326), 32736)),

-- ═══ NORTH–SOUTH ROADS (columns) ═══

-- Col 1: Plateau Link Road (lon 35.311) — western high ground, all safe
('Plateau Link Rd North',  'secondary',    FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.311 -15.380, 35.311 -15.385)', 4326), 32736)),
('Plateau Link Rd Mid',    'secondary',    FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.311 -15.385, 35.311 -15.390)', 4326), 32736)),
('Plateau Link Rd South',  'secondary',    FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.311 -15.390, 35.311 -15.396)', 4326), 32736)),

-- Col 2: Matawale Road (lon 35.317) — enters flood zone south of -15.385
('Matawale Rd North',      'secondary',    FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.317 -15.380, 35.317 -15.385)', 4326), 32736)),
('Matawale Rd Mid',        'residential',  FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.317 -15.385, 35.317 -15.390)', 4326), 32736)),
('Matawale Rd South',      'residential',  FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.317 -15.390, 35.317 -15.396)', 4326), 32736)),

-- Col 3: Likangala Road (lon 35.323) — runs alongside river, deeply flooded
--         Bridge where it crosses Likangala River at ~-15.384
('Likangala Rd North',     'secondary',    FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.323 -15.380, 35.323 -15.385)', 4326), 32736)),
('Likangala Bridge',       'primary',      TRUE,  ST_Transform(ST_GeomFromText('LINESTRING(35.323 -15.385, 35.323 -15.390)', 4326), 32736)),
('Likangala Rd South',     'residential',  FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.323 -15.390, 35.323 -15.396)', 4326), 32736)),

-- Col 4: Chinamwali Road (lon 35.329) — eastern side, partially flooded east zone
('Chinamwali Rd North',    'secondary',    FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.329 -15.380, 35.329 -15.385)', 4326), 32736)),
('Chinamwali Rd Mid',      'residential',  FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.329 -15.385, 35.329 -15.390)', 4326), 32736)),
('Chinamwali Rd South',    'residential',  FALSE, ST_Transform(ST_GeomFromText('LINESTRING(35.329 -15.390, 35.329 -15.396)', 4326), 32736));

-- Compute road lengths and mark flooded (flooded if inside a HIGH flood zone AND not a bridge)
UPDATE roads
SET
  length_m  = ST_Length(geom),
  is_flooded = (
    NOT is_bridge AND
    EXISTS (
      SELECT 1 FROM flood_zones f
      WHERE f.risk_level = 'high'
        AND ST_Intersects(f.geom, roads.geom)
    )
  );

-- Build pgRouting topology
SELECT pgr_createTopology('roads', 0.5, 'geom', 'id');

-- -------------------------------------------------------------------------
-- 4. SHELTERS
--    5 shelters: 3 on high ground (safe), 2 inside flood zones (unsafe demo)
-- -------------------------------------------------------------------------
INSERT INTO shelters (name, type, is_open, geom) VALUES

-- Safe shelters (high ground, west of flood zone)
('Zomba City Hall Assembly Point', 'community_hall', TRUE,
  ST_Transform(ST_GeomFromText('POINT(35.3112 -15.3845)', 4326), 32736)),

('Zomba Gymkhana Club (Evacuation Hub)', 'community_hall', TRUE,
  ST_Transform(ST_GeomFromText('POINT(35.3105 -15.3808)', 4326), 32736)),

('St. Mary''s Secondary School', 'school', TRUE,
  ST_Transform(ST_GeomFromText('POINT(35.3290 -15.3815)', 4326), 32736)),

-- Unsafe shelters (inside flood zones — for demonstration)
('Valley Clinic (⚠ Flood Zone)', 'health_centre', TRUE,
  ST_Transform(ST_GeomFromText('POINT(35.3200 -15.3900)', 4326), 32736)),

('Chikanda Community Hall (⚠ Flood Zone)', 'community_hall', FALSE,
  ST_Transform(ST_GeomFromText('POINT(35.3270 -15.3920)', 4326), 32736));

-- Auto-compute is_safe (true if NOT inside any flood zone)
UPDATE shelters
SET is_safe = NOT EXISTS (
  SELECT 1 FROM flood_zones f WHERE ST_Intersects(f.geom, shelters.geom)
);

-- -------------------------------------------------------------------------
-- 5. SETTLEMENTS
--    6 settlements with varied risk levels
-- -------------------------------------------------------------------------
INSERT INTO settlements (name, population, geom) VALUES
('Chikanda Lowlands',   2850, ST_Transform(ST_GeomFromText('POINT(35.3200 -15.3875)', 4326), 32736)),
('Sadzi West',          1420, ST_Transform(ST_GeomFromText('POINT(35.3140 -15.3918)', 4326), 32736)),
('Matawale Ridge',      1180, ST_Transform(ST_GeomFromText('POINT(35.3148 -15.3835)', 4326), 32736)),
('Chinamwali East',     1950, ST_Transform(ST_GeomFromText('POINT(35.3268 -15.3895)', 4326), 32736)),
('Plateau View',         890, ST_Transform(ST_GeomFromText('POINT(35.3108 -15.3862)', 4326), 32736)),
('Naperi Valley',       2100, ST_Transform(ST_GeomFromText('POINT(35.3230 -15.3955)', 4326), 32736));

UPDATE settlements
SET risk_class = CASE
  WHEN EXISTS (SELECT 1 FROM flood_zones f WHERE f.risk_level = 'high' AND ST_Intersects(f.geom, settlements.geom)) THEN 'high'
  WHEN EXISTS (SELECT 1 FROM flood_zones f WHERE f.risk_level = 'medium' AND ST_Intersects(f.geom, settlements.geom))
    OR EXISTS (SELECT 1 FROM rivers r WHERE ST_DWithin(r.geom, settlements.geom, 250)) THEN 'medium'
  ELSE 'low'
END;

-- -------------------------------------------------------------------------
-- 6. SAMPLE INCIDENTS (2 — one on a flooded road, one at a blocked bridge)
-- -------------------------------------------------------------------------
INSERT INTO incidents (type, description, status, geom) VALUES
('flooded_road',      'Water over road reported by residents — Sadzi Valley Rd Centre impassable', 'confirmed',
  ST_Transform(ST_GeomFromText('POINT(35.3200 -15.3900)', 4326), 32736)),
('damaged_bridge',    'Debris accumulation on bridge reported — inspection needed', 'reported',
  ST_Transform(ST_GeomFromText('POINT(35.3230 -15.3875)', 4326), 32736));

-- -------------------------------------------------------------------------
-- Quick verification — run SELECT after to confirm
-- -------------------------------------------------------------------------
SELECT 'flood_zones'  AS tbl, COUNT(*), string_agg(DISTINCT risk_level, ', ') AS levels FROM flood_zones
UNION ALL SELECT 'rivers',      COUNT(*), NULL FROM rivers
UNION ALL SELECT 'roads',       COUNT(*), NULL FROM roads
UNION ALL SELECT 'shelters',    COUNT(*), string_agg(DISTINCT CASE WHEN is_safe THEN 'safe' ELSE 'unsafe' END, ', ') FROM shelters
UNION ALL SELECT 'settlements', COUNT(*), string_agg(DISTINCT risk_class, ', ') FROM settlements
UNION ALL SELECT 'incidents',   COUNT(*), string_agg(DISTINCT status, ', ') FROM incidents;
