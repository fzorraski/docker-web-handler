-- Runtime overrides for the commands typed into a terminal when it connects.
-- terminal_init_commands: one "<image short name>=<command>[;<command>...]" line per image;
--   an image listed here wins over terminal.init-command.<image>. NULL = properties only.
-- terminal_init_command_delay_ms: NULL keeps container.terminal.init-command.delay-ms.
ALTER TABLE runtime_settings ADD COLUMN terminal_init_commands text;
ALTER TABLE runtime_settings ADD COLUMN terminal_init_command_delay_ms integer;
