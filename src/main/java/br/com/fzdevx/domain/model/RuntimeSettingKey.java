package br.com.fzdevx.domain.model;

import br.com.fzdevx.domain.shared.InputValidator;

import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * The registry of runtime-editable settings stored as key/value pairs
 * ({@link RuntimeSettings#getValues()}). One constant is all a new setting needs: no column,
 * no migration, no getter. Each one names the {@code application.properties} property it
 * overrides, the default that property has in code, how a new value is validated, and where
 * the Settings tab shows it.
 *
 * <p>The older settings keep their dedicated fields in {@link RuntimeSettings}; they are not
 * listed here.
 */
public enum RuntimeSettingKey {

    CONTAINER_DEFAULT_EXPIRATION_MINUTES("containerDefaultExpirationMinutes",
            "container.default-expiration-minutes", "480", Category.CONTAINERS, null, null,
            integer(1, 525_600)),
    CONTAINER_MEMORY_GUARD_ENABLED("containerMemoryGuardEnabled",
            "container.memory-guard.enabled", "false", Category.CONTAINERS, null, null, bool()),
    CONTAINER_MEMORY_GUARD_THRESHOLD_MB("containerMemoryGuardThresholdMb",
            "container.memory-guard.threshold-mb", "2048", Category.CONTAINERS,
            "containerMemoryGuardEnabled", null, integer(1, 1_048_576)),
    CONTAINER_MEMORY_LIMIT_ENABLED("containerMemoryLimitEnabled",
            "container.memory-limit.enabled", "false", Category.CONTAINERS, null, null, bool()),
    CONTAINER_MEMORY_LIMIT_MAX_MB("containerMemoryLimitMaxMb",
            "container.memory-limit.max-mb", "65536", Category.CONTAINERS,
            "containerMemoryLimitEnabled", null, integer(1, 4_194_304)),
    CONTAINER_LOG_ROTATION_ENABLED("containerLogRotationEnabled",
            "container.log-rotation.enabled", "true", Category.CONTAINERS, null, null, bool()),
    /** Docker's json-file {@code max-size}: a number and a unit, e.g. 10m. */
    CONTAINER_LOG_ROTATION_MAX_SIZE("containerLogRotationMaxSize",
            "container.log-rotation.max-size", "10m", Category.CONTAINERS,
            "containerLogRotationEnabled", null,
            pattern("[1-9][0-9]{0,5}[kmg]", "expects a size such as 10m (a number followed by k, m or g).")),
    CONTAINER_LOG_ROTATION_MAX_FILES("containerLogRotationMaxFiles",
            "container.log-rotation.max-files", "3", Category.CONTAINERS,
            "containerLogRotationEnabled", null, integer(1, 100)),

    TERMINAL_DEFAULT_SHELL("terminalDefaultShell",
            "container.terminal.default-shell", "/bin/bash", Category.TERMINAL, "terminalEnabled", null,
            pattern("/[A-Za-z0-9/_.-]{1,254}", "expects the absolute path of a shell, such as /bin/bash.")),
    TERMINAL_UPLOAD_DEFAULT_PATH("terminalUploadDefaultPath",
            "container.terminal.upload.default-path", "/tmp", Category.TERMINAL, "terminalUploadEnabled", null,
            Kind.STRING, null,
            value -> InputValidator.validateContainerPath(value).map(error -> "is not a valid container path: " + error)),
    TERMINAL_IMAGE_MAX_SIZE_MB("terminalImageMaxSizeMb",
            "container.terminal.upload.image.max-size-mb", "10", Category.TERMINAL,
            "terminalImageUploadEnabled", null, integer(1, 1_024)),
    TERMINAL_FILE_ATTACHMENT_MAX_SIZE_MB("terminalFileAttachmentMaxSizeMb",
            "container.terminal.upload.attachment.max-size-mb", "25", Category.TERMINAL,
            "terminalFileAttachmentEnabled", null, integer(1, 5_000)),

    /** Total size of the dump storage, not of one upload. */
    DATABASE_DUMP_MAX_SIZE_MB("databaseDumpMaxSizeMb",
            "database.dump.max-size-mb", "500", Category.DATABASE, null, "database.dump.enabled",
            integer(1, 10_000_000)),
    /** Total size of the snapshot storage. */
    DATABASE_SNAPSHOT_MAX_SIZE_MB("databaseSnapshotMaxSizeMb",
            "database.snapshot.max-size-mb", "1500", Category.DATABASE, null, null,
            integer(1, 10_000_000)),
    DATABASE_QUERY_TIMEOUT_SECONDS("databaseQueryTimeoutSeconds",
            "database.query.timeout-seconds", "30", Category.DATABASE, null, "database.query.enabled",
            integer(1, 3_600)),
    DATABASE_QUERY_MAX_PAGE_SIZE("databaseQueryMaxPageSize",
            "database.query.max-page-size", "500", Category.DATABASE, null, "database.query.enabled",
            integer(1, 10_000)),
    /** Optional scripts only: a mandatory script that fails always ends the restore. */
    POST_RESTORE_SCRIPTS_ON_FAILURE("postRestoreScriptsOnFailure",
            "post-restore-scripts.on-failure", "stop", Category.DATABASE, null, "post-restore-scripts.enabled",
            choice("stop", "continue")),

    CI_DEFAULT_TTL_MINUTES("ciDefaultTtlMinutes",
            "ci.default-ttl-minutes", "120", Category.CI, null, "ci.api.enabled", integer(1, 525_600)),
    CI_MAX_TTL_MINUTES("ciMaxTtlMinutes",
            "ci.max-ttl-minutes", "480", Category.CI, null, "ci.api.enabled", integer(1, 525_600));

    /** How the value is edited and transported; the names are the {@code type} the UI receives. */
    public enum Kind { BOOLEAN, INTEGER, STRING, CHOICE }

    public static final class Category {
        public static final String CONTAINERS = "containers";
        public static final String TERMINAL = "terminal";
        public static final String DATABASE = "database";
        public static final String CI = "ci";

        private Category() {
        }
    }

    /** Kind, choice options and the check of a candidate value (already in stored text form). */
    private record Rule(Kind kind, List<String> options, Function<String, Optional<String>> check) {}

    private static final Map<String, RuntimeSettingKey> BY_KEY = Arrays.stream(values())
            .collect(Collectors.toUnmodifiableMap(RuntimeSettingKey::key, setting -> setting));

    private final String key;
    private final String property;
    private final String builtInDefault;
    private final String category;
    private final String dependsOn;
    private final String requiresProperty;
    private final Rule rule;

    RuntimeSettingKey(String key, String property, String builtInDefault, String category,
                      String dependsOn, String requiresProperty, Rule rule) {
        this.key = key;
        this.property = property;
        this.builtInDefault = builtInDefault;
        this.category = category;
        this.dependsOn = dependsOn;
        this.requiresProperty = requiresProperty;
        this.rule = rule;
    }

    RuntimeSettingKey(String key, String property, String builtInDefault, String category,
                      String dependsOn, String requiresProperty, Kind kind, List<String> options,
                      Function<String, Optional<String>> check) {
        this(key, property, builtInDefault, category, dependsOn, requiresProperty,
                new Rule(kind, options, check));
    }

    public static Optional<RuntimeSettingKey> byKey(String key) {
        return Optional.ofNullable(BY_KEY.get(key));
    }

    /** The name the REST API and the Settings tab use, e.g. {@code ciMaxTtlMinutes}. */
    public String key() { return key; }

    /** The {@code application.properties} property (or env var) this setting overrides. */
    public String property() { return property; }

    /** The default the property has in code, used when it is not configured at all. */
    public String builtInDefault() { return builtInDefault; }

    public String category() { return category; }

    /** Key of the setting that gates this one, a registry key or one of the older settings; null for a root. */
    public String dependsOn() { return dependsOn; }

    /** A restart-only boolean property that must be true for this setting to have any effect, or null. */
    public String requiresProperty() { return requiresProperty; }

    public Kind kind() { return rule.kind(); }

    /** The values a {@link Kind#CHOICE} accepts; null for the other kinds. */
    public List<String> options() { return rule.options(); }

    /**
     * Turns a value received from the API into its stored text, or throws
     * {@link IllegalArgumentException} with a message that completes "Setting 'x' ...".
     */
    public String toStored(Object value) {
        String text = switch (rule.kind()) {
            case BOOLEAN -> {
                if (value instanceof Boolean bool) yield bool.toString();
                throw new IllegalArgumentException("expects a boolean value.");
            }
            case INTEGER -> {
                if (value instanceof Number number && number.doubleValue() == number.longValue()) {
                    yield Long.toString(number.longValue());
                }
                throw new IllegalArgumentException("expects an integer value.");
            }
            case STRING, CHOICE -> {
                if (value instanceof String string) yield string.trim();
                throw new IllegalArgumentException("expects a text value.");
            }
        };
        rule.check().apply(text).ifPresent(error -> {
            throw new IllegalArgumentException(error);
        });
        return text;
    }

    /** Whether a text read from the properties or from storage is a value this setting can take. */
    public boolean accepts(String text) {
        return text != null && rule.check().apply(text).isEmpty();
    }

    private static Rule bool() {
        return new Rule(Kind.BOOLEAN, null,
                text -> "true".equals(text) || "false".equals(text)
                        ? Optional.empty() : Optional.of("expects a boolean value."));
    }

    private static Rule integer(long min, long max) {
        return new Rule(Kind.INTEGER, null, text -> {
            try {
                long value = Long.parseLong(text.trim());
                if (value >= min && value <= max) return Optional.empty();
            } catch (NumberFormatException e) {
                // reported below
            }
            return Optional.of("expects an integer between " + min + " and " + max + ".");
        });
    }

    private static Rule pattern(String regex, String message) {
        Pattern compiled = Pattern.compile(regex);
        return new Rule(Kind.STRING, null,
                text -> compiled.matcher(text).matches() ? Optional.empty() : Optional.of(message));
    }

    private static Rule choice(String... options) {
        List<String> allowed = List.of(options);
        return new Rule(Kind.CHOICE, allowed,
                text -> allowed.contains(text)
                        ? Optional.empty() : Optional.of("expects one of: " + String.join(", ", allowed) + "."));
    }
}
