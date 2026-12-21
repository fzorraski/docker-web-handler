-- Runtime overrides for how many screen events, HTTP 500 requests and transaction contention
-- incidents one log analysis keeps (0 = no limit). NULL keeps the application.properties default.
ALTER TABLE runtime_settings ADD COLUMN log_analyzer_screen_metrics_max_events integer;
ALTER TABLE runtime_settings ADD COLUMN log_analyzer_http_errors_max_events integer;
ALTER TABLE runtime_settings ADD COLUMN log_analyzer_contention_max_events integer;
