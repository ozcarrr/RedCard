-- RedCard! — runs once, as the bootstrap superuser, when the data volume is
-- first initialised (docker-entrypoint-initdb.d). Re-running requires
-- `docker compose down -v`.
--
-- The app role is deliberately NOT a superuser (containment, see SECURITY.md):
-- no COPY ... TO/FROM PROGRAM, no pg_read_file()/server files, no CREATE ROLE.
-- CREATEDB stays so the test suite can create its own databases.
CREATE ROLE redcard
  LOGIN PASSWORD 'redcard'
  NOSUPERUSER NOCREATEROLE CREATEDB NOREPLICATION NOBYPASSRLS;

-- Owner of the app database. On PostgreSQL 15+ the `public` schema belongs to
-- pg_database_owner, so the owner can DROP/CREATE it (npm run db:reset).
CREATE DATABASE redcard OWNER redcard;
