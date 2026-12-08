-- Bootstrap non-superuser runtime role with NOBYPASSRLS so PostgreSQL Row-Level Security
-- strictly constrains every authenticated tenant & branch query.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'chick_city_app') THEN
    CREATE ROLE chick_city_app LOGIN PASSWORD 'chick_city_app_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;
  END IF;
END
$$;

GRANT CONNECT ON DATABASE chick_city_erp TO chick_city_app;
GRANT USAGE ON SCHEMA public TO chick_city_app;
