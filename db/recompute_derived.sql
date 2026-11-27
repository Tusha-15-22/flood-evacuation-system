-- Run this script after replacing sample rows in flood_zones, rivers, roads,
-- shelters, and settlements from QGIS (EPSG:32736).
BEGIN;

SET LOCAL search_path TO public, extensions;

UPDATE roads SET
    length_m = ST_Length(geom),
    is_flooded = EXISTS (
        SELECT 1 FROM flood_zones f WHERE ST_Intersects(f.geom, roads.geom)
    );

SELECT pgr_createTopology('roads', 0.5, 'geom', 'id', clean := true);

UPDATE shelters SET
    is_safe = NOT EXISTS (
        SELECT 1 FROM flood_zones f WHERE ST_Intersects(f.geom, shelters.geom)
    );

UPDATE settlements SET
    risk_class = CASE
        WHEN EXISTS (SELECT 1 FROM flood_zones f WHERE ST_Intersects(f.geom, settlements.geom)) THEN 'high'
        WHEN EXISTS (SELECT 1 FROM rivers r WHERE ST_DWithin(r.geom, settlements.geom, 250)) THEN 'medium'
        ELSE 'low'
    END;

COMMIT;
