CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgrouting;

-- All spatial data is stored in UTM Zone 36S (EPSG:32736) for accurate meter calculations.

CREATE TABLE IF NOT EXISTS flood_zones (
    id SERIAL PRIMARY KEY,
    risk_level VARCHAR(20) NOT NULL DEFAULT 'high',
    source VARCHAR(100) NOT NULL DEFAULT 'Zomba Sample Flood Extent',
    geom GEOMETRY(Polygon, 32736) NOT NULL
);

CREATE TABLE IF NOT EXISTS rivers (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    geom GEOMETRY(LineString, 32736) NOT NULL
);

CREATE TABLE IF NOT EXISTS roads (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL DEFAULT 'Unnamed Road',
    highway VARCHAR(50) NOT NULL DEFAULT 'residential',
    length_m DOUBLE PRECISION NOT NULL DEFAULT 0,
    source BIGINT,
    target BIGINT,
    is_flooded BOOLEAN NOT NULL DEFAULT FALSE,
    is_bridge BOOLEAN NOT NULL DEFAULT FALSE,
    geom GEOMETRY(LineString, 32736) NOT NULL
);

CREATE TABLE IF NOT EXISTS shelters (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    type VARCHAR(50) NOT NULL DEFAULT 'school',
    is_safe BOOLEAN NOT NULL DEFAULT TRUE,
    is_open BOOLEAN NOT NULL DEFAULT TRUE,
    geom GEOMETRY(Point, 32736) NOT NULL
);

CREATE TABLE IF NOT EXISTS settlements (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    population INTEGER NOT NULL DEFAULT 0,
    risk_class VARCHAR(20) NOT NULL DEFAULT 'low',
    geom GEOMETRY(Point, 32736) NOT NULL
);

CREATE TABLE IF NOT EXISTS incidents (
    id SERIAL PRIMARY KEY,
    type VARCHAR(50) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'reported',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    geom GEOMETRY(Point, 32736) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_flood_zones_geom ON flood_zones USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_rivers_geom ON rivers USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_roads_geom ON roads USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_shelters_geom ON shelters USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_settlements_geom ON settlements USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_incidents_geom ON incidents USING GIST (geom);

-- ---------------------------------------------------------------------------
-- Seed Sample Zomba Data (only when tables are empty)
-- Coordinates are written in WGS84 (EPSG:4326) and transformed to EPSG:32736.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM roads) THEN
        -- 1. Flood Zone (low-lying central valley)
        INSERT INTO flood_zones (risk_level, source, geom) VALUES
        (
            'high',
            'Sample Zomba Valley Extent',
            ST_Transform(
                ST_GeomFromText(
                    'POLYGON((35.3165 -15.3845, 35.3215 -15.3845, 35.3235 -15.3910, 35.3185 -15.3910, 35.3165 -15.3845))',
                    4326
                ),
                32736
            )
        );

        -- 2. River running through the valley
        INSERT INTO rivers (name, geom) VALUES
        (
            'Likangala Tributary (Sample)',
            ST_Transform(
                ST_GeomFromText(
                    'LINESTRING(35.3170 -15.3795, 35.3182 -15.3845, 35.3210 -15.3880, 35.3235 -15.3930)',
                    4326
                ),
                32736
            )
        );

        -- 3. Connected 3x3 Road Network Grid around Zomba Town
        INSERT INTO roads (name, highway, is_bridge, geom) VALUES
        -- North East-West (dry; N1 includes a bridge over the river)
        ('M3 North (Bridge Crossing)', 'primary', TRUE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.314 -15.382, 35.320 -15.382)', 4326), 32736)),
        ('M3 North East', 'primary', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.320 -15.382, 35.326 -15.382)', 4326), 32736)),
        -- Central East-West (enters flood zone)
        ('Chikanda Valley Rd West', 'secondary', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.314 -15.386, 35.320 -15.386)', 4326), 32736)),
        ('Chikanda Valley Rd East', 'secondary', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.320 -15.386, 35.326 -15.386)', 4326), 32736)),
        -- South East-West (enters flood zone)
        ('Sadzi South Rd West', 'residential', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.314 -15.390, 35.320 -15.390)', 4326), 32736)),
        ('Sadzi South Rd East', 'residential', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.320 -15.390, 35.326 -15.390)', 4326), 32736)),
        -- West North-South (dry)
        ('Matawale West Rd North', 'secondary', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.314 -15.382, 35.314 -15.386)', 4326), 32736)),
        ('Matawale West Rd South', 'secondary', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.314 -15.386, 35.314 -15.390)', 4326), 32736)),
        -- Middle North-South (inside flood zone)
        ('Riverfront Rd North', 'residential', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.320 -15.382, 35.320 -15.386)', 4326), 32736)),
        ('Riverfront Rd South', 'residential', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.320 -15.386, 35.320 -15.390)', 4326), 32736)),
        -- East North-South (dry)
        ('Chinamwali East Rd North', 'secondary', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.326 -15.382, 35.326 -15.386)', 4326), 32736)),
        ('Chinamwali East Rd South', 'secondary', FALSE,
            ST_Transform(ST_GeomFromText('LINESTRING(35.326 -15.386, 35.326 -15.390)', 4326), 32736));

        -- Compute road lengths and flood overlap
        UPDATE roads
        SET length_m = ST_Length(geom),
            is_flooded = EXISTS (
                SELECT 1 FROM flood_zones f WHERE ST_Intersects(f.geom, roads.geom)
            );

        -- Build pgRouting topology
        PERFORM pgr_createTopology('roads', 0.5, 'geom', 'id');

        -- 4. Shelters (one inside flood zone -> unsafe; two outside -> safe)
        INSERT INTO shelters (name, type, is_open, geom) VALUES
        ('Zomba Community Hall', 'community_hall', TRUE,
            ST_Transform(ST_GeomFromText('POINT(35.3142 -15.3822)', 4326), 32736)),
        ('Chinamwali Primary School', 'school', TRUE,
            ST_Transform(ST_GeomFromText('POINT(35.3258 -15.3860)', 4326), 32736)),
        ('Valley Clinic (Flooded Zone)', 'health_centre', TRUE,
            ST_Transform(ST_GeomFromText('POINT(35.3198 -15.3872)', 4326), 32736));

        UPDATE shelters
        SET is_safe = NOT EXISTS (
            SELECT 1 FROM flood_zones f WHERE ST_Intersects(f.geom, shelters.geom)
        );

        -- 5. Settlements
        INSERT INTO settlements (name, population, geom) VALUES
        ('Chikanda Lowlands', 1850,
            ST_Transform(ST_GeomFromText('POINT(35.3195 -15.3865)', 4326), 32736)),
        ('Sadzi West', 1200,
            ST_Transform(ST_GeomFromText('POINT(35.3145 -15.3895)', 4326), 32736)),
        ('Matawale Ridge', 950,
            ST_Transform(ST_GeomFromText('POINT(35.3148 -15.3832)', 4326), 32736)),
        ('Chinamwali East', 1420,
            ST_Transform(ST_GeomFromText('POINT(35.3255 -15.3885)', 4326), 32736));

        UPDATE settlements
        SET risk_class = CASE
            WHEN EXISTS (SELECT 1 FROM flood_zones f WHERE ST_Intersects(f.geom, settlements.geom)) THEN 'high'
            WHEN EXISTS (SELECT 1 FROM rivers r WHERE ST_DWithin(r.geom, settlements.geom, 250)) THEN 'medium'
            ELSE 'low'
        END;

        -- 6. Sample reported incident (unconfirmed until admin approves)
        INSERT INTO incidents (type, description, status, geom) VALUES
        ('flooded_road', 'Water over culvert reported by resident', 'reported',
            ST_Transform(ST_GeomFromText('POINT(35.3230 -15.3820)', 4326), 32736));
    END IF;
END $$;
