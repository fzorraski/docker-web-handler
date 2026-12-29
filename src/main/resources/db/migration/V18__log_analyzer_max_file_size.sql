-- Runtime override for the largest log file accepted in a log analyzer upload, in MB.
-- NULL keeps the application.properties default (log.analyzer.max-file-size-mb).
ALTER TABLE runtime_settings ADD COLUMN log_analyzer_max_file_size_mb integer;
