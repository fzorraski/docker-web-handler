-- Runtime setting overrides as key/value pairs, so a new setting needs no column.
-- Keys are those of RuntimeSettingKey; a missing row means "no override" and the
-- application.properties value applies. The older settings stay in runtime_settings.
CREATE TABLE runtime_setting_values (
    key        text PRIMARY KEY,
    value      text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
