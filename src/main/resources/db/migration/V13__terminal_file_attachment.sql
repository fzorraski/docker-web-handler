-- Runtime override for the flag that lets users paste, drop or attach any file (not only
-- images) into the terminal. NULL keeps the application.properties default.
ALTER TABLE runtime_settings ADD COLUMN terminal_file_attachment_enabled boolean;
