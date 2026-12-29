-- A container may use a database that lives on another repository's PostgreSQL
-- server. The grant is per user, off for everyone until an admin switches it on.
ALTER TABLE app_user ADD COLUMN cross_repository_database boolean NOT NULL DEFAULT false;

-- Which repository's server holds the container's database when it is not the
-- image repository's own. NULL keeps the old meaning: same as `repository`, so
-- the drop on expiration of every existing row still goes where it always did.
ALTER TABLE container_expiration ADD COLUMN database_repository text;
