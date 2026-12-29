package br.com.fzdevx.infrastructure.persistence.jdbc;

import br.com.fzdevx.application.port.SettingsRepository;
import br.com.fzdevx.domain.model.RuntimeSettings;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Typed;
import jakarta.inject.Inject;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/** Runtime setting overrides in the single-row runtime_settings table. */
@ApplicationScoped
@Typed(PgSettingsRepository.class)
public class PgSettingsRepository implements SettingsRepository {

    @Inject
    JdbcSupport jdbc;

    @Override
    public RuntimeSettings get() {
        RuntimeSettings settings = jdbc.queryOne("""
                SELECT terminal_enabled, terminal_max_sessions, terminal_idle_timeout_minutes,
                       terminal_upload_enabled, terminal_upload_max_size_mb, terminal_image_upload_enabled,
                       terminal_image_upload_path, terminal_image_path_template,
                       terminal_file_attachment_enabled, terminal_init_commands,
                       terminal_init_command_delay_ms, log_analyzer_enabled,
                       log_analyzer_wildfly_request_per_thread, log_analyzer_max_analyses,
                       log_analyzer_max_file_size_mb,
                       log_analyzer_screen_metrics_max_events, log_analyzer_http_errors_max_events,
                       log_analyzer_contention_max_events, protected_images, hidden_images,
                       session_timeout_minutes, audit_retention_days
                FROM runtime_settings WHERE id = 1
                """, PgSettingsRepository::map)
                .orElseGet(RuntimeSettings::new);
        Map<String, String> values = new LinkedHashMap<>();
        jdbc.query("SELECT key, value FROM runtime_setting_values ORDER BY key",
                rs -> values.put(rs.getString("key"), rs.getString("value")));
        settings.setValues(values);
        return settings;
    }

    @Override
    public void save(RuntimeSettings settings) {
        // One transaction: a reader must never see the row of one save with the values of another.
        jdbc.inTransaction(connection -> {
            saveRow(connection, settings);
            jdbc.update(connection, "DELETE FROM runtime_setting_values");
            Instant now = Instant.now();
            for (Map.Entry<String, String> value : settings.getValues().entrySet()) {
                jdbc.update(connection,
                        "INSERT INTO runtime_setting_values (key, value, updated_at) VALUES (?, ?, ?)",
                        value.getKey(), value.getValue(), now);
            }
            return null;
        });
    }

    private void saveRow(Connection connection, RuntimeSettings settings) throws SQLException {
        jdbc.update(connection, """
                INSERT INTO runtime_settings (id, terminal_enabled, terminal_max_sessions,
                    terminal_idle_timeout_minutes, terminal_upload_enabled, terminal_upload_max_size_mb,
                    terminal_image_upload_enabled, terminal_image_upload_path, terminal_image_path_template,
                    terminal_file_attachment_enabled, terminal_init_commands, terminal_init_command_delay_ms,
                    log_analyzer_enabled, log_analyzer_wildfly_request_per_thread, log_analyzer_max_analyses,
                    log_analyzer_max_file_size_mb,
                    log_analyzer_screen_metrics_max_events, log_analyzer_http_errors_max_events,
                    log_analyzer_contention_max_events,
                    protected_images, hidden_images,
                    session_timeout_minutes, audit_retention_days, updated_at)
                VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET
                    terminal_enabled = EXCLUDED.terminal_enabled,
                    terminal_max_sessions = EXCLUDED.terminal_max_sessions,
                    terminal_idle_timeout_minutes = EXCLUDED.terminal_idle_timeout_minutes,
                    terminal_upload_enabled = EXCLUDED.terminal_upload_enabled,
                    terminal_upload_max_size_mb = EXCLUDED.terminal_upload_max_size_mb,
                    terminal_image_upload_enabled = EXCLUDED.terminal_image_upload_enabled,
                    terminal_image_upload_path = EXCLUDED.terminal_image_upload_path,
                    terminal_image_path_template = EXCLUDED.terminal_image_path_template,
                    terminal_file_attachment_enabled = EXCLUDED.terminal_file_attachment_enabled,
                    terminal_init_commands = EXCLUDED.terminal_init_commands,
                    terminal_init_command_delay_ms = EXCLUDED.terminal_init_command_delay_ms,
                    log_analyzer_enabled = EXCLUDED.log_analyzer_enabled,
                    log_analyzer_wildfly_request_per_thread = EXCLUDED.log_analyzer_wildfly_request_per_thread,
                    log_analyzer_max_analyses = EXCLUDED.log_analyzer_max_analyses,
                    log_analyzer_max_file_size_mb = EXCLUDED.log_analyzer_max_file_size_mb,
                    log_analyzer_screen_metrics_max_events = EXCLUDED.log_analyzer_screen_metrics_max_events,
                    log_analyzer_http_errors_max_events = EXCLUDED.log_analyzer_http_errors_max_events,
                    log_analyzer_contention_max_events = EXCLUDED.log_analyzer_contention_max_events,
                    protected_images = EXCLUDED.protected_images,
                    hidden_images = EXCLUDED.hidden_images,
                    session_timeout_minutes = EXCLUDED.session_timeout_minutes,
                    audit_retention_days = EXCLUDED.audit_retention_days,
                    updated_at = EXCLUDED.updated_at
                """,
                settings.getTerminalEnabled(), settings.getTerminalMaxSessions(),
                settings.getTerminalIdleTimeoutMinutes(), settings.getTerminalUploadEnabled(),
                settings.getTerminalUploadMaxSizeMb(), settings.getTerminalImageUploadEnabled(),
                settings.getTerminalImageUploadPath(), settings.getTerminalImagePathTemplate(),
                settings.getTerminalFileAttachmentEnabled(),
                settings.getTerminalInitCommands(), settings.getTerminalInitCommandDelayMs(),
                settings.getLogAnalyzerEnabled(), settings.getLogAnalyzerWildflyRequestPerThread(),
                settings.getLogAnalyzerMaxAnalyses(), settings.getLogAnalyzerMaxFileSizeMb(),
                settings.getLogAnalyzerScreenMetricsMaxEvents(), settings.getLogAnalyzerHttpErrorsMaxEvents(),
                settings.getLogAnalyzerContentionMaxEvents(),
                settings.getProtectedImages(), settings.getHiddenImages(),
                settings.getSessionTimeoutMinutes(), settings.getAuditRetentionDays(),
                Instant.now());
    }

    private static RuntimeSettings map(ResultSet rs) throws SQLException {
        RuntimeSettings settings = new RuntimeSettings();
        settings.setTerminalEnabled(rs.getObject("terminal_enabled", Boolean.class));
        settings.setTerminalMaxSessions(rs.getObject("terminal_max_sessions", Integer.class));
        settings.setTerminalIdleTimeoutMinutes(rs.getObject("terminal_idle_timeout_minutes", Integer.class));
        settings.setTerminalUploadEnabled(rs.getObject("terminal_upload_enabled", Boolean.class));
        settings.setTerminalUploadMaxSizeMb(rs.getObject("terminal_upload_max_size_mb", Integer.class));
        settings.setTerminalImageUploadEnabled(rs.getObject("terminal_image_upload_enabled", Boolean.class));
        settings.setTerminalImageUploadPath(rs.getString("terminal_image_upload_path"));
        settings.setTerminalImagePathTemplate(rs.getString("terminal_image_path_template"));
        settings.setTerminalFileAttachmentEnabled(rs.getObject("terminal_file_attachment_enabled", Boolean.class));
        settings.setTerminalInitCommands(rs.getString("terminal_init_commands"));
        settings.setTerminalInitCommandDelayMs(rs.getObject("terminal_init_command_delay_ms", Integer.class));
        settings.setLogAnalyzerEnabled(rs.getObject("log_analyzer_enabled", Boolean.class));
        settings.setLogAnalyzerWildflyRequestPerThread(
                rs.getObject("log_analyzer_wildfly_request_per_thread", Boolean.class));
        settings.setLogAnalyzerMaxAnalyses(rs.getObject("log_analyzer_max_analyses", Integer.class));
        settings.setLogAnalyzerMaxFileSizeMb(rs.getObject("log_analyzer_max_file_size_mb", Integer.class));
        settings.setLogAnalyzerScreenMetricsMaxEvents(
                rs.getObject("log_analyzer_screen_metrics_max_events", Integer.class));
        settings.setLogAnalyzerHttpErrorsMaxEvents(
                rs.getObject("log_analyzer_http_errors_max_events", Integer.class));
        settings.setLogAnalyzerContentionMaxEvents(
                rs.getObject("log_analyzer_contention_max_events", Integer.class));
        settings.setProtectedImages(rs.getString("protected_images"));
        settings.setHiddenImages(rs.getString("hidden_images"));
        settings.setSessionTimeoutMinutes(rs.getObject("session_timeout_minutes", Integer.class));
        settings.setAuditRetentionDays(rs.getObject("audit_retention_days", Integer.class));
        return settings;
    }
}
