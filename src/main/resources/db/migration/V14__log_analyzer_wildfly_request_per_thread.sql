-- Runtime override for the WildFly log preset rule that treats a worker thread as serving one
-- request at a time when pairing API calls. NULL keeps the application.properties default.
ALTER TABLE runtime_settings ADD COLUMN log_analyzer_wildfly_request_per_thread boolean;
