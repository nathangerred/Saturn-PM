-- Census tract centers of population: counts people where they live, so a mountain
-- footprint is not credited with the valley city's residents (county area-weighting was).
CREATE TABLE population_points (
  geoid       text PRIMARY KEY,           -- state+county+tract FIPS
  population  integer NOT NULL CHECK (population >= 0),
  geom        geometry(Point, 4326) NOT NULL,
  source      text NOT NULL
);
CREATE INDEX population_points_geom_gix ON population_points USING gist (geom);
