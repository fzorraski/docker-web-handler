-- Runtime override for how many log analyses are kept in memory at once.
-- NULL keeps the application.properties default (log.analyzer.max-files).
ALTER TABLE runtime_settings ADD COLUMN log_analyzer_max_analyses integer;
