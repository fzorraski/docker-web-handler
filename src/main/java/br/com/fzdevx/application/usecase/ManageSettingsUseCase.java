package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.port.AuditLogger;
import br.com.fzdevx.application.port.SettingsRepository;
import br.com.fzdevx.domain.exception.InvalidInputException;
import br.com.fzdevx.domain.model.RuntimeSettings;
import br.com.fzdevx.domain.shared.InputValidator;
import br.com.fzdevx.infrastructure.config.RuntimeSettingsService;
import br.com.fzdevx.infrastructure.persistence.AuditRetentionService;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.util.List;
import java.util.Map;

@ApplicationScoped
public class ManageSettingsUseCase {

    private static final int MIN_INT_VALUE = 1;
    private static final int MAX_INT_VALUE = 100_000;
    /** Events of one kind kept per log analysis: they stay in memory for as long as the analysis does. */
    private static final int MAX_ANALYSIS_EVENTS = 1_000_000;
    /** Log analyses kept in memory at once: each one holds its lines and events. */
    private static final int MAX_LOG_ANALYSES = 50;

    /** Upload size of one log file, in MB: under the 5 GB the whole request may carry. */
    private static final int MAX_LOG_FILE_SIZE_MB = 5_000;

    @Inject
    SettingsRepository settingsRepository;

    @Inject
    RuntimeSettingsService runtimeSettingsService;

    @Inject
    AuditLogger auditLogger;

    @Inject
    AuditRetentionService auditRetentionService;

    public List<Map<String, Object>> describe() {
        return runtimeSettingsService.describe();
    }

    /** Applies a partial update; only the keys present in the map change. Synchronized: concurrent read-modify-write of the settings file would silently drop one admin's change. */
    public synchronized List<Map<String, Object>> update(Map<String, Object> changes) {
        if (changes == null || changes.isEmpty()) {
            throw new InvalidInputException("No settings provided.");
        }
        RuntimeSettings settings = settingsRepository.get();
        String imageListsBefore = imageListsSnapshot(changes.keySet());
        for (Map.Entry<String, Object> change : changes.entrySet()) {
            apply(settings, change.getKey(), change.getValue());
        }
        settingsRepository.save(settings);
        runtimeSettingsService.invalidate();
        auditLogger.log("SETTINGS_UPDATE", String.join(",", changes.keySet()),
                imageListsChange(imageListsBefore, changes.keySet()));
        if (changes.containsKey("auditRetentionDays")) {
            auditRetentionService.cleanupNow();
        }
        return runtimeSettingsService.describe();
    }

    /** Removes an override so the application.properties default applies again. */
    public synchronized List<Map<String, Object>> reset(String key) {
        RuntimeSettings settings = settingsRepository.get();
        String imageListsBefore = imageListsSnapshot(List.of(key));
        apply(settings, key, null);
        settingsRepository.save(settings);
        runtimeSettingsService.invalidate();
        auditLogger.log("SETTINGS_RESET", key, imageListsChange(imageListsBefore, List.of(key)));
        return runtimeSettingsService.describe();
    }

    /**
     * The effective protected/hidden image lists, when one of them is among the keys being
     * changed; null otherwise. Unlike a toggle, a list change cannot be read back from the key
     * name alone, and clearing one exposes infrastructure containers.
     */
    private String imageListsSnapshot(java.util.Collection<String> keys) {
        StringBuilder out = new StringBuilder();
        if (keys.contains("protectedImages")) {
            out.append("protectedImages=[").append(String.join(",", runtimeSettingsService.getProtectedImages())).append(']');
        }
        if (keys.contains("hiddenImages")) {
            if (!out.isEmpty()) out.append(' ');
            out.append("hiddenImages=[").append(String.join(",", runtimeSettingsService.getHiddenImages())).append(']');
        }
        return out.isEmpty() ? null : out.toString();
    }

    private String imageListsChange(String before, java.util.Collection<String> keys) {
        return before == null ? null : before + " -> " + imageListsSnapshot(keys);
    }

    private void apply(RuntimeSettings settings, String key, Object value) {
        switch (key) {
            case "terminalEnabled" -> settings.setTerminalEnabled(asBoolean(key, value));
            case "terminalMaxSessions" -> settings.setTerminalMaxSessions(asInteger(key, value));
            case "terminalIdleTimeoutMinutes" -> settings.setTerminalIdleTimeoutMinutes(asInteger(key, value));
            case "terminalUploadEnabled" -> settings.setTerminalUploadEnabled(asBoolean(key, value));
            case "terminalUploadMaxSizeMb" -> settings.setTerminalUploadMaxSizeMb(asInteger(key, value));
            case "terminalImageUploadEnabled" -> settings.setTerminalImageUploadEnabled(asBoolean(key, value));
            case "terminalImageUploadPath" -> settings.setTerminalImageUploadPath(asContainerPath(key, value));
            case "terminalImagePathTemplate" -> settings.setTerminalImagePathTemplate(asPathTemplate(key, value));
            case "terminalFileAttachmentEnabled" -> settings.setTerminalFileAttachmentEnabled(asBoolean(key, value));
            case "logAnalyzerEnabled" -> settings.setLogAnalyzerEnabled(asBoolean(key, value));
            case "logAnalyzerWildflyRequestPerThread" ->
                    settings.setLogAnalyzerWildflyRequestPerThread(asBoolean(key, value));
            case "logAnalyzerMaxAnalyses" ->
                    settings.setLogAnalyzerMaxAnalyses(asInteger(key, value, MIN_INT_VALUE, MAX_LOG_ANALYSES));
            case "logAnalyzerMaxFileSizeMb" ->
                    settings.setLogAnalyzerMaxFileSizeMb(asInteger(key, value, MIN_INT_VALUE, MAX_LOG_FILE_SIZE_MB));
            // 0 = no limit, as in application.properties
            case "logAnalyzerScreenMetricsMaxEvents" ->
                    settings.setLogAnalyzerScreenMetricsMaxEvents(asInteger(key, value, 0, MAX_ANALYSIS_EVENTS));
            case "logAnalyzerHttpErrorsMaxEvents" ->
                    settings.setLogAnalyzerHttpErrorsMaxEvents(asInteger(key, value, 0, MAX_ANALYSIS_EVENTS));
            case "logAnalyzerContentionMaxEvents" ->
                    settings.setLogAnalyzerContentionMaxEvents(asInteger(key, value, 0, MAX_ANALYSIS_EVENTS));
            case "protectedImages" -> settings.setProtectedImages(asImageList(key, value));
            case "hiddenImages" -> settings.setHiddenImages(asImageList(key, value));
            case "sessionTimeoutMinutes" -> settings.setSessionTimeoutMinutes(asInteger(key, value));
            // 0 = keep audit entries forever
            case "auditRetentionDays" -> settings.setAuditRetentionDays(asInteger(key, value, 0));
            default -> throw new InvalidInputException("Unknown setting: " + key);
        }
    }

    private Boolean asBoolean(String key, Object value) {
        if (value == null) return null;
        if (value instanceof Boolean bool) return bool;
        throw new InvalidInputException("Setting '" + key + "' expects a boolean value.");
    }

    private Integer asInteger(String key, Object value) {
        return asInteger(key, value, MIN_INT_VALUE);
    }

    /**
     * Free text that must mention {@code {path}}, typed verbatim into a terminal, so keep it
     * short. An empty value is allowed and means "upload, but type nothing into the prompt".
     */
    private String asPathTemplate(String key, Object value) {
        if (value == null) return null;
        if (value instanceof String text) {
            if (text.isBlank()) return "";
            InputValidator.validateImagePathTemplate(text).ifPresent(error -> {
                throw new InvalidInputException("Setting '" + key + "': " + error);
            });
            return text;
        }
        throw new InvalidInputException("Setting '" + key + "' expects a text value.");
    }

    /**
     * Comma-separated image names, stored trimmed and without duplicates. An empty value is
     * allowed and means "no image", overriding a list set in application.properties.
     */
    private String asImageList(String key, Object value) {
        if (value == null) return null;
        if (value instanceof String text) {
            InputValidator.validateImageList(text).ifPresent(error -> {
                throw new InvalidInputException("Setting '" + key + "': " + error);
            });
            return java.util.Arrays.stream(text.split(","))
                    .map(String::trim).filter(entry -> !entry.isEmpty()).distinct()
                    .collect(java.util.stream.Collectors.joining(","));
        }
        throw new InvalidInputException("Setting '" + key + "' expects a text value.");
    }

    /** An absolute directory path inside a container; same rules as upload destinations. */
    private String asContainerPath(String key, Object value) {
        if (value == null) return null;
        if (value instanceof String text) {
            String trimmed = text.trim();
            InputValidator.validateContainerPath(trimmed).ifPresent(error -> {
                throw new InvalidInputException("Setting '" + key + "': " + error);
            });
            return trimmed;
        }
        throw new InvalidInputException("Setting '" + key + "' expects a text value.");
    }

    private Integer asInteger(String key, Object value, int minValue) {
        return asInteger(key, value, minValue, MAX_INT_VALUE);
    }

    private Integer asInteger(String key, Object value, int minValue, int maxValue) {
        if (value == null) return null;
        if (value instanceof Number number) {
            double raw = number.doubleValue();
            int intValue = number.intValue();
            if (raw != intValue || intValue < minValue || intValue > maxValue) {
                throw new InvalidInputException("Setting '" + key + "' expects an integer between "
                        + minValue + " and " + maxValue + ".");
            }
            return intValue;
        }
        throw new InvalidInputException("Setting '" + key + "' expects an integer value.");
    }
}
