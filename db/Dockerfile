# RedCard! — PostgreSQL for the app.
# The stock image makes POSTGRES_USER a SUPERUSER. A superuser can run
# `COPY ... TO PROGRAM` (shell commands in the db container) and read server
# files, which would turn the intended SQL-injection challenge into command
# execution. So the bootstrap superuser is `postgres` (never used by the app),
# and init/01-app-role.sql creates the unprivileged `redcard` role the app uses.
# The init script is baked into the image (no host bind mount).
FROM postgres:17-alpine
COPY --chmod=0444 init/ /docker-entrypoint-initdb.d/
