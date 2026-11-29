-- =============================================================================
-- Supabase RPC Functions for Flood Evacuation Planner
-- Run this in Supabase SQL Editor AFTER supabase_init.sql
-- All functions use SECURITY DEFINER + explicit search_path so they work
-- with the anon/publishable key (no service-role key needed).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Health check
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_health()
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT json_build_object(
    'postgis',   PostGIS_Version(),
    'pgrouting', pgr_version()
  );
$$;

-- ---------------------------------------------------------------------------
-- 2. All map layers as GeoJSON FeatureCollections
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_layers()
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT json_build_object(
    'flood_zones', (
      SELECT json_build_object(
        'type', 'FeatureCollection',
        'features', COALESCE(json_agg(
          json_build_object(
            'type', 'Feature',
            'geometry', ST_AsGeoJSON(ST_Transform(geom,4326))::json,
            'properties', json_build_object('id',id,'risk_level',risk_level,'source',source)
          )
        ), '[]'::json)
      ) FROM public.flood_zones
    ),
    'rivers', (
      SELECT json_build_object(
        'type', 'FeatureCollection',
        'features', COALESCE(json_agg(
          json_build_object(
            'type', 'Feature',
            'geometry', ST_AsGeoJSON(ST_Transform(geom,4326))::json,
            'properties', json_build_object('id',id,'name',name)
          )
        ), '[]'::json)
      ) FROM public.rivers
    ),
    'shelters', (
      SELECT json_build_object(
        'type', 'FeatureCollection',
        'features', COALESCE(json_agg(
          json_build_object(
            'type', 'Feature',
            'geometry', ST_AsGeoJSON(ST_Transform(geom,4326))::json,
            'properties', json_build_object(
              'id',id,'name',name,'type',type,'is_safe',is_safe,'is_open',is_open
            )
          ) ORDER BY id
        ), '[]'::json)
      ) FROM public.shelters
    ),
    'settlements', (
      SELECT json_build_object(
        'type', 'FeatureCollection',
        'features', COALESCE(json_agg(
          json_build_object(
            'type', 'Feature',
            'geometry', ST_AsGeoJSON(ST_Transform(geom,4326))::json,
            'properties', json_build_object(
              'id',id,'name',name,'population',population,'risk_class',risk_class
            )
          ) ORDER BY name
        ), '[]'::json)
      ) FROM public.settlements
    ),
    'incidents', (
      SELECT json_build_object(
        'type', 'FeatureCollection',
        'features', COALESCE(json_agg(
          json_build_object(
            'type', 'Feature',
            'geometry', ST_AsGeoJSON(ST_Transform(geom,4326))::json,
            'properties', json_build_object(
              'id',id,'type',type,'description',description,'status',status,
              'created_at', to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI UTC')
            )
          ) ORDER BY created_at DESC, id DESC
        ), '[]'::json)
      ) FROM public.incidents WHERE status IN ('reported','confirmed')
    ),
    'blocked_roads', (
      SELECT json_build_object(
        'type', 'FeatureCollection',
        'features', COALESCE(json_agg(
          json_build_object(
            'type', 'Feature',
            'geometry', ST_AsGeoJSON(ST_Transform(r.geom,4326))::json,
            'properties', json_build_object(
              'id',r.id,'name',r.name,'is_flooded',r.is_flooded,'is_bridge',r.is_bridge,
              'blocked_by_incident',
              EXISTS(SELECT 1 FROM public.incidents i
                     WHERE i.status='confirmed' AND ST_DWithin(r.geom,i.geom,20.0))
            )
          )
        ), '[]'::json)
      )
      FROM public.roads r
      WHERE (r.is_flooded AND NOT r.is_bridge)
         OR EXISTS(SELECT 1 FROM public.incidents i
                   WHERE i.status='confirmed' AND ST_DWithin(r.geom,i.geom,20.0))
    )
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. Evacuation routing (full pgRouting logic as a single RPC call)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_evacuate(p_lat float8, p_lon float8)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  c_block_m     float8 := 20.0;
  c_max_snap_m  float8 := 15000.0;
  c_walk_kmh    float8 := 4.5;
  c_knn         int    := 10;
  c_river_med_m float8 := 250.0;
  c_passable    text;

  v_pt              geometry(Point,32736);
  v_in_flood_zone   boolean;
  v_river_dist      float8;
  v_risk_level      text;

  v_start_id    bigint;
  v_snap_dist   float8;
  v_snap_lon    float8;
  v_snap_lat    float8;

  v_sid         int;
  v_sname       text;
  v_stype       text;
  v_slon        float8;
  v_slat        float8;
  v_end_vid     bigint;
  v_route_cost  float8;
  v_shel_snap   float8;

  v_total_dist  float8;
  v_walk_min    int;
  v_coords      jsonb;
  v_seg_arr     geometry[];
BEGIN
  c_passable :=
    'SELECT r.id, r.source, r.target, r.length_m AS cost, r.length_m AS reverse_cost '
    'FROM public.roads r '
    'WHERE NOT (r.is_flooded AND NOT r.is_bridge) '
    'AND NOT EXISTS ('
    '  SELECT 1 FROM public.incidents i '
    '  WHERE i.status = ''confirmed'' AND ST_DWithin(r.geom, i.geom, 20.0))';

  v_pt := ST_Transform(ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326), 32736);

  -- 1. Flood zone + river distance
  SELECT
    EXISTS(SELECT 1 FROM public.flood_zones f WHERE ST_Intersects(f.geom, v_pt)),
    COALESCE(
      (SELECT ST_Distance(r.geom, v_pt) FROM public.rivers r ORDER BY r.geom <-> v_pt LIMIT 1),
      -1
    )
  INTO v_in_flood_zone, v_river_dist;

  v_risk_level := CASE
    WHEN v_in_flood_zone                                   THEN 'high'
    WHEN v_river_dist >= 0 AND v_river_dist <= c_river_med_m THEN 'medium'
    ELSE 'low'
  END;

  -- 2. Snap to nearest passable road vertex
  SELECT v.id,
         ST_Distance(v.the_geom, v_pt),
         ST_X(ST_Transform(v.the_geom, 4326)),
         ST_Y(ST_Transform(v.the_geom, 4326))
  INTO v_start_id, v_snap_dist, v_snap_lon, v_snap_lat
  FROM public.roads_vertices_pgr v
  WHERE EXISTS (
    SELECT 1 FROM public.roads r
    WHERE (r.source = v.id OR r.target = v.id)
      AND NOT (r.is_flooded AND NOT r.is_bridge)
      AND NOT EXISTS (
          SELECT 1 FROM public.incidents i
          WHERE i.status = 'confirmed' AND ST_DWithin(r.geom, i.geom, c_block_m)
      )
  )
  ORDER BY v.the_geom <-> v_pt
  LIMIT 1;

  IF v_start_id IS NULL OR v_snap_dist > c_max_snap_m THEN
    RETURN json_build_object(
      'in_study_area', false,
      'risk', json_build_object(
        'risk_level',      v_risk_level,
        'in_flood_zone',   v_in_flood_zone,
        'river_distance_m', CASE WHEN v_river_dist >= 0 THEN round(v_river_dist::numeric,1) END
      ),
      'route_found', false,
      'message', 'Selected location is outside the loaded road network study area.'
    );
  END IF;

  -- 3. Find best reachable shelter via one-to-many Dijkstra
  WITH candidates AS (
    SELECT s.id AS sid, s.name AS sname, s.type AS stype,
           ST_X(ST_Transform(s.geom,4326)) AS slon,
           ST_Y(ST_Transform(s.geom,4326)) AS slat,
           cv.id AS vid,
           ST_Distance(s.geom, cv.the_geom) AS shel_snap
    FROM public.shelters s
    CROSS JOIN LATERAL (
      SELECT v2.id, v2.the_geom
      FROM public.roads_vertices_pgr v2
      WHERE EXISTS (
        SELECT 1 FROM public.roads r2
        WHERE (r2.source = v2.id OR r2.target = v2.id)
          AND NOT (r2.is_flooded AND NOT r2.is_bridge)
          AND NOT EXISTS (
              SELECT 1 FROM public.incidents i2
              WHERE i2.status = 'confirmed' AND ST_DWithin(r2.geom, i2.geom, c_block_m)
          )
      )
      ORDER BY v2.the_geom <-> s.geom
      LIMIT 1
    ) cv
    WHERE s.is_safe = TRUE AND s.is_open = TRUE
    ORDER BY s.geom <-> v_pt
    LIMIT c_knn
  ),
  direct_hit AS (
    SELECT sid, sname, stype, slon, slat, vid, shel_snap, 0::float8 AS route_cost
    FROM candidates WHERE vid = v_start_id
  ),
  target_vids AS (
    SELECT array_agg(DISTINCT vid) AS vids
    FROM candidates
    WHERE vid != v_start_id
    HAVING count(DISTINCT vid) > 0
  ),
  routed AS (
    SELECT c.sid, c.sname, c.stype, c.slon, c.slat, c.vid, c.shel_snap, dj.agg_cost AS route_cost
    FROM target_vids tv
    CROSS JOIN LATERAL pgr_dijkstra(
      c_passable,
      v_start_id,
      tv.vids,
      directed := false
    ) dj
    JOIN candidates c ON c.vid = dj.end_vid AND dj.edge = -1
  ),
  best AS (
    SELECT * FROM (
      SELECT * FROM direct_hit
      UNION ALL
      SELECT * FROM routed
    ) combined
    ORDER BY route_cost + shel_snap
    LIMIT 1
  )
  SELECT sid, sname, stype, slon, slat, vid, shel_snap, route_cost
  INTO v_sid, v_sname, v_stype, v_slon, v_slat, v_end_vid, v_shel_snap, v_route_cost
  FROM best;

  IF v_sid IS NULL THEN
    RETURN json_build_object(
      'in_study_area', true,
      'risk', json_build_object(
        'risk_level',      v_risk_level,
        'in_flood_zone',   v_in_flood_zone,
        'river_distance_m', CASE WHEN v_river_dist >= 0 THEN round(v_river_dist::numeric,1) END
      ),
      'route_found', false,
      'message', CASE
        WHEN NOT EXISTS (SELECT 1 FROM public.shelters WHERE is_safe AND is_open)
          THEN 'No open, safe shelters are currently available.'
        ELSE 'All routes to nearby safe shelters are currently flooded or blocked.'
      END
    );
  END IF;

  -- 4. Build route geometry coordinates
  IF v_end_vid != v_start_id THEN
    -- Collect oriented road segments in route order
    SELECT array_agg(
      ST_Transform(
        CASE WHEN r.source = p.node THEN r.geom ELSE ST_Reverse(r.geom) END,
        4326
      ) ORDER BY p.path_seq
    )
    INTO v_seg_arr
    FROM pgr_dijkstra(c_passable, v_start_id, v_end_vid, directed := false) p
    JOIN public.roads r ON r.id = p.edge
    WHERE p.edge != -1;

    -- Merge into one linestring and extract coords as jsonb
    SELECT (ST_AsGeoJSON(ST_MakeLine(v_seg_arr))::jsonb -> 'coordinates')
    INTO v_coords;

    -- Prepend user start point and append shelter end point
    v_coords :=
      jsonb_build_array(jsonb_build_array(p_lon, p_lat))
      || v_coords
      || jsonb_build_array(jsonb_build_array(v_slon, v_slat));
  ELSE
    v_coords := jsonb_build_array(
      jsonb_build_array(p_lon, p_lat),
      jsonb_build_array(v_snap_lon, v_snap_lat),
      jsonb_build_array(v_slon, v_slat)
    );
  END IF;

  v_total_dist := v_snap_dist + v_route_cost + v_shel_snap;
  v_walk_min   := GREATEST(1, round((v_total_dist / 1000.0 / c_walk_kmh * 60.0)::numeric)::int);

  RETURN json_build_object(
    'in_study_area', true,
    'risk', json_build_object(
      'risk_level',      v_risk_level,
      'in_flood_zone',   v_in_flood_zone,
      'river_distance_m', CASE WHEN v_river_dist >= 0 THEN round(v_river_dist::numeric,1) END
    ),
    'route_found', true,
    'shelter', json_build_object(
      'id',v_sid,'name',v_sname,'type',v_stype,'lat',v_slat,'lon',v_slon
    ),
    'route', json_build_object(
      'distance_m',          round(v_total_dist::numeric,1),
      'estimated_walk_min',  v_walk_min,
      'geometry', json_build_object('type','LineString','coordinates',v_coords)
    ),
    'message', 'Safe evacuation route found.'
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Statistics
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_stats()
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT json_build_object(
    'risk_by_class', (
      -- Pre-aggregate in a subquery to avoid nesting aggregates inside json_agg
      SELECT json_agg(
        json_build_object(
          'risk_class',       risk_class,
          'settlement_count', cnt,
          'population',       pop
        )
        ORDER BY CASE risk_class WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
      )
      FROM (
        SELECT risk_class,
               COUNT(*)::int                    AS cnt,
               COALESCE(SUM(population),0)::int AS pop
        FROM public.settlements
        GROUP BY risk_class
      ) s
    ),
    'shelters', (
      SELECT json_build_object(
        'open_safe_shelters', COUNT(*) FILTER (WHERE is_safe AND is_open)::int,
        'unsafe_shelters',    COUNT(*) FILTER (WHERE NOT is_safe)::int,
        'total_shelters',     COUNT(*)::int
      ) FROM public.shelters
    ),
    'incidents', (
      SELECT json_build_object(
        'pending_incidents',   COUNT(*) FILTER (WHERE status='reported')::int,
        'confirmed_incidents', COUNT(*) FILTER (WHERE status='confirmed')::int
      ) FROM public.incidents
    )
  );
$$;

-- ---------------------------------------------------------------------------
-- 5. List incidents (needs ST_X/Y, so an RPC is cleaner than table select)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_list_incidents()
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT COALESCE(json_agg(
    json_build_object(
      'id',          id,
      'type',        type,
      'description', description,
      'status',      status,
      'created_at',  to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI UTC'),
      'lat',         ST_Y(ST_Transform(geom,4326)),
      'lon',         ST_X(ST_Transform(geom,4326))
    )
    ORDER BY created_at DESC, id DESC
  ), '[]'::json)
  FROM public.incidents;
$$;

-- ---------------------------------------------------------------------------
-- 6. Create incident (needs ST_MakePoint)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_create_incident(
  p_lat         float8,
  p_lon         float8,
  p_type        text,
  p_description text
)
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  INSERT INTO public.incidents (type, description, status, geom)
  VALUES (
    p_type,
    p_description,
    'reported',
    ST_Transform(ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326), 32736)
  )
  RETURNING json_build_object(
    'id',          id,
    'type',        type,
    'description', description,
    'status',      status,
    'created_at',  to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI UTC')
  );
$$;

-- ---------------------------------------------------------------------------
-- 7. Update incident status
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_update_incident_status(p_id int, p_status text)
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  UPDATE public.incidents
  SET status = p_status
  WHERE id = p_id
  RETURNING json_build_object('id',id,'type',type,'description',description,'status',status);
$$;

-- ---------------------------------------------------------------------------
-- 8. Create shelter (needs ST_MakePoint + flood zone check for is_safe)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_create_shelter(
  p_lat     float8,
  p_lon     float8,
  p_name    text,
  p_type    text,
  p_is_open boolean
)
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  WITH new_pt AS (
    SELECT ST_Transform(ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326), 32736) AS geom
  )
  INSERT INTO public.shelters (name, type, is_safe, is_open, geom)
  SELECT
    p_name,
    p_type,
    NOT EXISTS (SELECT 1 FROM public.flood_zones f WHERE ST_Intersects(f.geom, new_pt.geom)),
    p_is_open,
    new_pt.geom
  FROM new_pt
  RETURNING json_build_object(
    'id',      id,
    'name',    name,
    'type',    type,
    'is_safe', is_safe,
    'is_open', is_open,
    'lat',     ST_Y(ST_Transform(geom,4326)),
    'lon',     ST_X(ST_Transform(geom,4326))
  );
$$;

-- ---------------------------------------------------------------------------
-- 9. Update shelter
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_update_shelter(
  p_id      int,
  p_is_open boolean DEFAULT NULL,
  p_name    text    DEFAULT NULL,
  p_type    text    DEFAULT NULL
)
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  UPDATE public.shelters
  SET
    is_open = COALESCE(p_is_open, is_open),
    name    = COALESCE(p_name,    name),
    type    = COALESCE(p_type,    type)
  WHERE id = p_id
  RETURNING json_build_object('id',id,'name',name,'type',type,'is_safe',is_safe,'is_open',is_open);
$$;

-- ---------------------------------------------------------------------------
-- 10. Delete shelter
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION api_delete_shelter(p_id int)
RETURNS json
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  DELETE FROM public.shelters WHERE id = p_id
  RETURNING json_build_object('id', id);
$$;

-- Grant execute to anon role (called via publishable/anon key)
GRANT EXECUTE ON FUNCTION api_health()                                        TO anon;
GRANT EXECUTE ON FUNCTION api_layers()                                        TO anon;
GRANT EXECUTE ON FUNCTION api_evacuate(float8, float8)                        TO anon;
GRANT EXECUTE ON FUNCTION api_stats()                                         TO anon;
GRANT EXECUTE ON FUNCTION api_list_incidents()                                TO anon;
GRANT EXECUTE ON FUNCTION api_create_incident(float8,float8,text,text)        TO anon;
GRANT EXECUTE ON FUNCTION api_update_incident_status(int,text)                TO anon;
GRANT EXECUTE ON FUNCTION api_create_shelter(float8,float8,text,text,boolean) TO anon;
GRANT EXECUTE ON FUNCTION api_update_shelter(int,boolean,text,text)           TO anon;
GRANT EXECUTE ON FUNCTION api_delete_shelter(int)                             TO anon;
