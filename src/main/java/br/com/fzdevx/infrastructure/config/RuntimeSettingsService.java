package br.com.fzdevx.infrastructure.config;

import br.com.fzdevx.application.port.SettingsRepository;
import br.com.fzdevx.domain.model.RuntimeSettingKey;
import br.com.fzdevx.domain.model.RuntimeSettings;
import br.com.fzdevx.domain.shared.InputValidator;
import br.com.fzdevx.domain.shared.TerminalInitCommands;
import io.quarkus.logging.Log;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.Config;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Layered settings lookup: a value overridden at runtime (the runtime_settings
 * row, or data/settings.json on the file backend) wins, otherwise the
 * application.properties (or env var) default applies. The
 * overrides snapshot is cached; {@link #invalidate()} is called after every
 * settings write so changes apply without restart.
 */
@ApplicationScoped
public class RuntimeSettingsService {

    @Inject
    SettingsRepository settingsRepository;

    /** Source of the property defaults of the {@link RuntimeSettingKey} settings; null in plain unit tests. */
    @Inject
    Config config;

    @ConfigProperty(name = "container.terminal.enabled", defaultValue = "false")
    boolean terminalEnabledDefault;

    @ConfigProperty(name = "container.terminal.max-sessions", defaultValue = "5")
    int terminalMaxSessionsDefault;

    @ConfigProperty(name = "container.terminal.idle-timeout-minutes", defaultValue = "30")
    int terminalIdleTimeoutMinutesDefault;

    @ConfigProperty(name = "container.terminal.upload.enabled", defaultValue = "false")
    boolean terminalUploadEnabledDefault;

    @ConfigProperty(name = "container.terminal.upload.max-size-mb", defaultValue = "100")
    int terminalUploadMaxSizeMbDefault;

    @ConfigProperty(name = "container.terminal.upload.image.enabled", defaultValue = "false")
    boolean terminalImageUploadEnabledDefault;

    @ConfigProperty(name = "container.terminal.upload.image.path", defaultValue = "/tmp")
    String terminalImageUploadPathDefault;

    /**
     * How the uploaded image's path is typed into the prompt; {@code {path}} is replaced.
     * Optional because an empty property value reads as absent; the literal {@code none}
     * means "type nothing" when configured through properties or the environment.
     */
    @ConfigProperty(name = "container.terminal.upload.image.path-template")
    Optional<String> terminalImagePathTemplateDefault;

    @ConfigProperty(name = "container.terminal.upload.attachment.enabled", defaultValue = "false")
    boolean terminalFileAttachmentEnabledDefault;

    @ConfigProperty(name = "container.terminal.init-command.delay-ms", defaultValue = "300")
    int terminalInitCommandDelayMsDefault;

    @ConfigProperty(name = "log.analyzer.enabled", defaultValue = "false")
    boolean logAnalyzerEnabledDefault;

    @ConfigProperty(name = "log.analyzer.preset.wildfly.request-per-thread", defaultValue = "true")
    boolean logAnalyzerWildflyRequestPerThreadDefault;

    @ConfigProperty(name = "log.analyzer.max-files", defaultValue = "5")
    int logAnalyzerMaxAnalysesDefault;

    @ConfigProperty(name = "log.analyzer.max-file-size-mb", defaultValue = "500")
    int logAnalyzerMaxFileSizeMbDefault;

    @ConfigProperty(name = "log.analyzer.screen-metrics.max-events", defaultValue = "15000")
    int logAnalyzerScreenMetricsMaxEventsDefault;

    @ConfigProperty(name = "log.analyzer.http-errors.max-events", defaultValue = "50000")
    int logAnalyzerHttpErrorsMaxEventsDefault;

    @ConfigProperty(name = "log.analyzer.transaction-contention.max-events", defaultValue = "50000")
    int logAnalyzerContentionMaxEventsDefault;

    @ConfigProperty(name = "protected.images")
    Optional<List<String>> protectedImagesDefault;

    @ConfigProperty(name = "hidden.images")
    Optional<List<String>> hiddenImagesDefault;

    @ConfigProperty(name = "app.auth.session-timeout-minutes", defaultValue = "480")
    int sessionTimeoutMinutesDefault;

    @ConfigProperty(name = "audit.retention-days", defaultValue = "0")
    int auditRetentionDaysDefault;

    /** Restart-only gate for the retention setting; surfaced so the Settings UI can say the row is inactive. */
    @ConfigProperty(name = "audit.enabled", defaultValue = "true")
    boolean auditEnabled;

    static final String CATEGORY_TERMINAL = "terminal";
    static final String CATEGORY_CONTAINERS = "containers";
    static final String CATEGORY_LOG_ANALYZER = "logAnalyzer";
    static final String CATEGORY_SESSION = "session";
    static final String CATEGORY_AUDIT = "audit";
    static final String AUDIT_ENABLED_PROPERTY = "audit.enabled";

    private volatile RuntimeSettings cached;

    /** The image lists parsed from one overrides snapshot; rebuilt when the snapshot changes. */
    private record ImageLists(RuntimeSettings source, List<String> protectedImages, List<String> hiddenImages) {}

    private volatile ImageLists imageLists;

    public boolean isTerminalEnabled() {
        Boolean override = overrides().getTerminalEnabled();
        return override != null ? override : terminalEnabledDefault;
    }

    public int getTerminalMaxSessions() {
        Integer override = overrides().getTerminalMaxSessions();
        return override != null ? override : terminalMaxSessionsDefault;
    }

    public int getTerminalIdleTimeoutMinutes() {
        Integer override = overrides().getTerminalIdleTimeoutMinutes();
        return override != null ? override : terminalIdleTimeoutMinutesDefault;
    }

    public boolean isTerminalUploadEnabled() {
        Boolean override = overrides().getTerminalUploadEnabled();
        return override != null ? override : terminalUploadEnabledDefault;
    }

    public int getTerminalUploadMaxSizeMb() {
        Integer override = overrides().getTerminalUploadMaxSizeMb();
        return override != null ? override : terminalUploadMaxSizeMbDefault;
    }

    /** Paste/drop image attachments in the terminal; independent of the generic file upload. */
    public boolean isTerminalImageUploadEnabled() {
        Boolean override = overrides().getTerminalImageUploadEnabled();
        return override != null ? override : terminalImageUploadEnabledDefault;
    }

    /**
     * Paste/drop/attach any file in the terminal; independent of the generic upload and of
     * image attachments. Shares the attachments directory and the prompt template with images.
     */
    public boolean isTerminalFileAttachmentEnabled() {
        Boolean override = overrides().getTerminalFileAttachmentEnabled();
        return override != null ? override : terminalFileAttachmentEnabledDefault;
    }

    /** Size cap for files attached to the terminal. */
    public int getTerminalFileAttachmentMaxSizeMb() {
        return intValue(RuntimeSettingKey.TERMINAL_FILE_ATTACHMENT_MAX_SIZE_MB);
    }

    /** Directory inside the container where pasted/dropped images and attached files are stored. */
    public String getTerminalImageUploadPath() {
        String override = overrides().getTerminalImageUploadPath();
        return override != null && !override.isBlank() ? override : terminalImageUploadPathDefault;
    }

    /**
     * Text typed into the prompt after an image upload, with {@code {path}} standing for the
     * container path. Empty (not null) means nothing is typed: an override of "" is honored.
     */
    public String getTerminalImagePathTemplate() {
        String override = overrides().getTerminalImagePathTemplate();
        return override != null ? override : defaultImagePathTemplate();
    }

    /** The property default after the same rules the Settings tab applies; an invalid value falls back to {@code {path}}. */
    String defaultImagePathTemplate() {
        String raw = terminalImagePathTemplateDefault == null ? "{path}" : terminalImagePathTemplateDefault.orElse("{path}");
        if ("none".equalsIgnoreCase(raw.trim())) return "";
        Optional<String> error = InputValidator.validateImagePathTemplate(raw);
        if (error.isPresent()) {
            Log.warnf("container.terminal.upload.image.path-template '%s' ignored: %s Using {path}.", raw, error.get());
            return "{path}";
        }
        return raw;
    }

    /** Size cap for pasted/dropped images; read from here so the UI and the endpoint agree. */
    public int getTerminalImageMaxSizeMb() {
        return intValue(RuntimeSettingKey.TERMINAL_IMAGE_MAX_SIZE_MB);
    }

    // ---- settings of the RuntimeSettingKey registry ----

    /**
     * The effective value in stored text form: the runtime override, else the property (or its
     * env var), else the default the property has in code. A stored value the setting cannot
     * take (saved by a version with other limits) is skipped with a warning.
     */
    public String stringValue(RuntimeSettingKey setting) {
        String override = overrides().getValues().get(setting.key());
        if (override != null) {
            if (setting.accepts(override)) return override;
            Log.warnf("Stored runtime setting %s='%s' is not valid and is ignored.", setting.key(), override);
        }
        return defaultValue(setting);
    }

    /** The valid runtime override alone, or null: for a caller that holds its own property default. */
    public String overrideOf(RuntimeSettingKey setting) {
        String override = overrides().getValues().get(setting.key());
        return override != null && setting.accepts(override) ? override : null;
    }

    public int intValue(RuntimeSettingKey setting) {
        return Math.toIntExact(longValue(setting));
    }

    public long longValue(RuntimeSettingKey setting) {
        return Long.parseLong(stringValue(setting).trim());
    }

    public boolean booleanValue(RuntimeSettingKey setting) {
        return Boolean.parseBoolean(stringValue(setting));
    }

    /** The value that applies with no runtime override. */
    String defaultValue(RuntimeSettingKey setting) {
        if (config == null) return setting.builtInDefault();
        if (setting.kind() == RuntimeSettingKey.Kind.BOOLEAN) {
            // Through the config converter, as the @ConfigProperty boolean fields these settings
            // replaced: it also takes 1, yes, on and y, which parseBoolean would read as false.
            return config.getOptionalValue(setting.property(), Boolean.class)
                    .map(String::valueOf).orElse(setting.builtInDefault());
        }
        String configured = config.getOptionalValue(setting.property(), String.class)
                .map(value -> normalized(setting, value.trim())).orElse(null);
        if (configured == null || configured.isEmpty()) return setting.builtInDefault();
        // A property is the operator's own choice and may sit outside the limits of the Settings
        // tab, so only its shape is checked: the callers parse it.
        if (setting.kind() == RuntimeSettingKey.Kind.INTEGER && !configured.matches("-?\\d{1,18}")) {
            Log.warnf("%s='%s' is not a number and is ignored: using %s.",
                    setting.property(), configured, setting.builtInDefault());
            return setting.builtInDefault();
        }
        return configured;
    }

    /** Properties are more lenient than the Settings tab about case (TRUE, Stop). */
    private static String normalized(RuntimeSettingKey setting, String value) {
        return switch (setting.kind()) {
            case BOOLEAN, CHOICE -> value.toLowerCase(java.util.Locale.ROOT);
            default -> value;
        };
    }

    private Object typed(RuntimeSettingKey setting, String value) {
        return switch (setting.kind()) {
            case BOOLEAN -> Boolean.parseBoolean(value);
            case INTEGER -> Long.parseLong(value.trim());
            default -> value;
        };
    }

    private Map<String, Object> entry(RuntimeSettingKey setting, RuntimeSettings overrides) {
        Map<String, Object> entry = entry(setting.key(), setting.kind().name().toLowerCase(java.util.Locale.ROOT),
                typed(setting, stringValue(setting)), typed(setting, defaultValue(setting)),
                overrides.getValues().containsKey(setting.key()),
                setting.category(), setting.dependsOn());
        if (setting.options() != null) entry.put("options", setting.options());
        String gate = setting.requiresProperty();
        if (gate != null && config != null && !config.getOptionalValue(gate, Boolean.class).orElse(false)) {
            entry.put("disabledByProperty", gate);
        }
        return entry;
    }

    private void addRegistry(List<Map<String, Object>> settings, RuntimeSettings overrides, String category) {
        for (RuntimeSettingKey setting : RuntimeSettingKey.values()) {
            if (setting.category().equals(category)) settings.add(entry(setting, overrides));
        }
    }

    /**
     * Init commands set at runtime, by image short name. An image present here wins over its
     * {@code terminal.init-command.<image>} property, an empty value included (run nothing);
     * an image absent from the map keeps its property.
     */
    public Map<String, String> getTerminalInitCommandOverrides() {
        return TerminalInitCommands.parse(overrides().getTerminalInitCommands());
    }

    /** Wait before the init commands are typed, so the shell prompt is ready; 0 = no wait. */
    public int getTerminalInitCommandDelayMs() {
        Integer override = overrides().getTerminalInitCommandDelayMs();
        return override != null ? override : terminalInitCommandDelayMsDefault;
    }

    public boolean isLogAnalyzerEnabled() {
        Boolean override = overrides().getLogAnalyzerEnabled();
        return override != null ? override : logAnalyzerEnabledDefault;
    }

    /**
     * WildFly preset pairing rule: a worker thread serves one request at a time, so the same
     * endpoint starting again on a thread closes the call still open on it as an orphan.
     */
    public boolean isLogAnalyzerWildflyRequestPerThread() {
        Boolean override = overrides().getLogAnalyzerWildflyRequestPerThread();
        return override != null ? override : logAnalyzerWildflyRequestPerThreadDefault;
    }

    /**
     * Analyses kept in memory at once, for all users. A new analysis beyond it evicts the oldest
     * one; lowering it evicts nothing by itself.
     */
    public int getLogAnalyzerMaxAnalyses() {
        Integer override = overrides().getLogAnalyzerMaxAnalyses();
        return override != null ? override : logAnalyzerMaxAnalysesDefault;
    }

    /**
     * Largest log file accepted in an upload, in MB. Per file: an analysis of several files may
     * be larger, up to the request cap ({@code quarkus.http.limits.max-body-size}).
     */
    public int getLogAnalyzerMaxFileSizeMb() {
        Integer override = overrides().getLogAnalyzerMaxFileSizeMb();
        return override != null ? override : logAnalyzerMaxFileSizeMbDefault;
    }

    /**
     * Web-client screen events kept per analysis (0 = no limit). Like the two limits below, it is
     * read while an analysis is made: analyses already made keep what they were cut to.
     */
    public int getLogAnalyzerScreenMetricsMaxEvents() {
        Integer override = overrides().getLogAnalyzerScreenMetricsMaxEvents();
        return override != null ? override : logAnalyzerScreenMetricsMaxEventsDefault;
    }

    /** HTTP 500 requests kept per analysis (0 = no limit). */
    public int getLogAnalyzerHttpErrorsMaxEvents() {
        Integer override = overrides().getLogAnalyzerHttpErrorsMaxEvents();
        return override != null ? override : logAnalyzerHttpErrorsMaxEventsDefault;
    }

    /** Transaction contention incidents kept per analysis (0 = no limit). */
    public int getLogAnalyzerContentionMaxEvents() {
        Integer override = overrides().getLogAnalyzerContentionMaxEvents();
        return override != null ? override : logAnalyzerContentionMaxEventsDefault;
    }

    /**
     * Images whose containers cannot be stopped or removed ({@code protected.images}). A runtime
     * override replaces the property list entirely; an empty override protects nothing.
     */
    public List<String> getProtectedImages() {
        return imageLists().protectedImages();
    }

    /** Images whose containers are hidden from the UI ({@code hidden.images}); same override rule. */
    public List<String> getHiddenImages() {
        return imageLists().hiddenImages();
    }

    /**
     * Checked on every container of every listing, so the split is done once per settings change.
     * Listings, stop/remove, expiration and schedules all pass through here: when the settings
     * store cannot be read, the last lists known (or the property lists) keep them working.
     */
    private ImageLists imageLists() {
        ImageLists lists = imageLists;
        RuntimeSettings overrides;
        try {
            overrides = overrides();
        } catch (RuntimeException e) {
            Log.warnf("Runtime settings unreadable, keeping the %s protected/hidden image lists: %s",
                    lists != null ? "last known" : "application.properties", e.getMessage());
            return lists != null ? lists : new ImageLists(null,
                    imageList(null, protectedImagesDefault), imageList(null, hiddenImagesDefault));
        }
        if (lists == null || lists.source() != overrides) {
            lists = new ImageLists(overrides,
                    imageList(overrides.getProtectedImages(), protectedImagesDefault),
                    imageList(overrides.getHiddenImages(), hiddenImagesDefault));
            imageLists = lists;
        }
        return lists;
    }

    private static List<String> imageList(String override, Optional<List<String>> propertyDefault) {
        List<String> raw = override != null
                ? List.of(override.split(","))
                : propertyDefault == null ? List.of() : propertyDefault.orElse(List.of());
        return raw.stream().filter(s -> s != null && !s.isBlank()).map(String::trim).toList();
    }

    private static String joined(Optional<List<String>> propertyDefault) {
        return String.join(",", imageList(null, propertyDefault));
    }

    public int getSessionTimeoutMinutes() {
        Integer override = overrides().getSessionTimeoutMinutes();
        return override != null ? override : sessionTimeoutMinutesDefault;
    }

    /** Audit entries older than this many days are deleted; 0 keeps them forever. */
    public int getAuditRetentionDays() {
        Integer override = overrides().getAuditRetentionDays();
        return override != null ? override : auditRetentionDaysDefault;
    }

    /**
     * Effective settings with metadata, for the admin Settings UI. Each entry carries its
     * {@code category} and the key of the setting it {@code dependsOn} (null for roots), so the
     * UI can group rows and nest children under the flag that gates them. Parents are listed
     * before their children. {@code disabledByProperty} names a restart-only property that
     * currently switches the setting off, or is null.
     */
    public List<Map<String, Object>> describe() {
        RuntimeSettings overrides = overrides();
        List<Map<String, Object>> settings = new ArrayList<>();
        settings.add(entry("terminalEnabled", "boolean", isTerminalEnabled(),
                terminalEnabledDefault, overrides.getTerminalEnabled() != null,
                CATEGORY_TERMINAL, null));
        settings.add(entry("terminalMaxSessions", "integer", getTerminalMaxSessions(),
                terminalMaxSessionsDefault, overrides.getTerminalMaxSessions() != null,
                CATEGORY_TERMINAL, "terminalEnabled"));
        settings.add(entry("terminalIdleTimeoutMinutes", "integer", getTerminalIdleTimeoutMinutes(),
                terminalIdleTimeoutMinutesDefault, overrides.getTerminalIdleTimeoutMinutes() != null,
                CATEGORY_TERMINAL, "terminalEnabled"));
        settings.add(entry("terminalUploadEnabled", "boolean", isTerminalUploadEnabled(),
                terminalUploadEnabledDefault, overrides.getTerminalUploadEnabled() != null,
                CATEGORY_TERMINAL, "terminalEnabled"));
        settings.add(entry("terminalUploadMaxSizeMb", "integer", getTerminalUploadMaxSizeMb(),
                terminalUploadMaxSizeMbDefault, overrides.getTerminalUploadMaxSizeMb() != null,
                CATEGORY_TERMINAL, "terminalUploadEnabled"));
        // Image attachments need the terminal, not the generic file upload (see docs/container-terminal.md).
        settings.add(entry("terminalImageUploadEnabled", "boolean", isTerminalImageUploadEnabled(),
                terminalImageUploadEnabledDefault, overrides.getTerminalImageUploadEnabled() != null,
                CATEGORY_TERMINAL, "terminalEnabled"));
        settings.add(entry("terminalFileAttachmentEnabled", "boolean", isTerminalFileAttachmentEnabled(),
                terminalFileAttachmentEnabledDefault, overrides.getTerminalFileAttachmentEnabled() != null,
                CATEGORY_TERMINAL, "terminalEnabled"));
        // The folder and the template serve both attachment flags, so they hang off the terminal
        // itself: under either flag they would read as inactive while the other one is on.
        settings.add(entry("terminalImageUploadPath", "string", getTerminalImageUploadPath(),
                terminalImageUploadPathDefault, overrides.getTerminalImageUploadPath() != null,
                CATEGORY_TERMINAL, "terminalEnabled"));
        settings.add(entry("terminalImagePathTemplate", "string", getTerminalImagePathTemplate(),
                defaultImagePathTemplate(), overrides.getTerminalImagePathTemplate() != null,
                CATEGORY_TERMINAL, "terminalEnabled"));
        // Per image, so there is no single property default to show: the lines here are merged
        // over terminal.init-command.<image>, and the default is always "no runtime line".
        String initCommands = overrides.getTerminalInitCommands();
        settings.add(entry("terminalInitCommands", "text", initCommands != null ? initCommands : "",
                "", initCommands != null,
                CATEGORY_TERMINAL, "terminalEnabled"));
        settings.add(entry("terminalInitCommandDelayMs", "integer", getTerminalInitCommandDelayMs(),
                terminalInitCommandDelayMsDefault, overrides.getTerminalInitCommandDelayMs() != null,
                CATEGORY_TERMINAL, "terminalEnabled"));
        addRegistry(settings, overrides, CATEGORY_TERMINAL);
        settings.add(entry("protectedImages", "string", String.join(",", getProtectedImages()),
                joined(protectedImagesDefault), overrides.getProtectedImages() != null,
                CATEGORY_CONTAINERS, null));
        settings.add(entry("hiddenImages", "string", String.join(",", getHiddenImages()),
                joined(hiddenImagesDefault), overrides.getHiddenImages() != null,
                CATEGORY_CONTAINERS, null));
        addRegistry(settings, overrides, CATEGORY_CONTAINERS);
        addRegistry(settings, overrides, RuntimeSettingKey.Category.DATABASE);
        addRegistry(settings, overrides, RuntimeSettingKey.Category.CI);
        settings.add(entry("logAnalyzerEnabled", "boolean", isLogAnalyzerEnabled(),
                logAnalyzerEnabledDefault, overrides.getLogAnalyzerEnabled() != null,
                CATEGORY_LOG_ANALYZER, null));
        settings.add(entry("logAnalyzerWildflyRequestPerThread", "boolean", isLogAnalyzerWildflyRequestPerThread(),
                logAnalyzerWildflyRequestPerThreadDefault, overrides.getLogAnalyzerWildflyRequestPerThread() != null,
                CATEGORY_LOG_ANALYZER, "logAnalyzerEnabled"));
        settings.add(entry("logAnalyzerMaxAnalyses", "integer", getLogAnalyzerMaxAnalyses(),
                logAnalyzerMaxAnalysesDefault, overrides.getLogAnalyzerMaxAnalyses() != null,
                CATEGORY_LOG_ANALYZER, "logAnalyzerEnabled"));
        settings.add(entry("logAnalyzerMaxFileSizeMb", "integer", getLogAnalyzerMaxFileSizeMb(),
                logAnalyzerMaxFileSizeMbDefault, overrides.getLogAnalyzerMaxFileSizeMb() != null,
                CATEGORY_LOG_ANALYZER, "logAnalyzerEnabled"));
        settings.add(entry("logAnalyzerScreenMetricsMaxEvents", "integer", getLogAnalyzerScreenMetricsMaxEvents(),
                logAnalyzerScreenMetricsMaxEventsDefault, overrides.getLogAnalyzerScreenMetricsMaxEvents() != null,
                CATEGORY_LOG_ANALYZER, "logAnalyzerEnabled"));
        settings.add(entry("logAnalyzerHttpErrorsMaxEvents", "integer", getLogAnalyzerHttpErrorsMaxEvents(),
                logAnalyzerHttpErrorsMaxEventsDefault, overrides.getLogAnalyzerHttpErrorsMaxEvents() != null,
                CATEGORY_LOG_ANALYZER, "logAnalyzerEnabled"));
        settings.add(entry("logAnalyzerContentionMaxEvents", "integer", getLogAnalyzerContentionMaxEvents(),
                logAnalyzerContentionMaxEventsDefault, overrides.getLogAnalyzerContentionMaxEvents() != null,
                CATEGORY_LOG_ANALYZER, "logAnalyzerEnabled"));
        settings.add(entry("sessionTimeoutMinutes", "integer", getSessionTimeoutMinutes(),
                sessionTimeoutMinutesDefault, overrides.getSessionTimeoutMinutes() != null,
                CATEGORY_SESSION, null));
        Map<String, Object> retention = entry("auditRetentionDays", "integer", getAuditRetentionDays(),
                auditRetentionDaysDefault, overrides.getAuditRetentionDays() != null,
                CATEGORY_AUDIT, null);
        if (!auditEnabled) retention.put("disabledByProperty", AUDIT_ENABLED_PROPERTY);
        settings.add(retention);
        return settings;
    }

    /**
     * Synchronised on the same monitor as {@link #overrides()}: clearing the
     * field outside it is lost when it lands mid-rebuild, leaving the old
     * settings cached indefinitely.
     */
    public synchronized void invalidate() {
        cached = null;
    }

    private RuntimeSettings overrides() {
        RuntimeSettings snapshot = cached;
        if (snapshot == null) {
            synchronized (this) {
                snapshot = cached;
                if (snapshot == null) {
                    snapshot = settingsRepository.get();
                    cached = snapshot;
                }
            }
        }
        return snapshot;
    }

    private static Map<String, Object> entry(String key, String type, Object value,
                                             Object defaultValue, boolean overridden,
                                             String category, String dependsOn) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("key", key);
        map.put("type", type);
        map.put("value", value);
        map.put("defaultValue", defaultValue);
        map.put("overridden", overridden);
        map.put("category", category);
        map.put("dependsOn", dependsOn);
        map.put("disabledByProperty", null);
        return map;
    }
}
