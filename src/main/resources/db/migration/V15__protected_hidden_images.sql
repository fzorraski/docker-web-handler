-- Runtime overrides for protected.images and hidden.images: comma-separated image names.
-- NULL keeps the application.properties default; an empty string means "no image".
ALTER TABLE runtime_settings ADD COLUMN protected_images text;
ALTER TABLE runtime_settings ADD COLUMN hidden_images text;
