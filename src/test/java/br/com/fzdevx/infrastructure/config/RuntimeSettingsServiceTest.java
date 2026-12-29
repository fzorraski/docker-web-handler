package br.com.fzdevx.infrastructure.config;

import br.com.fzdevx.application.port.SettingsRepository;
import br.com.fzdevx.domain.model.RuntimeSettings;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class RuntimeSettingsServiceTest {

    RuntimeSettingsService service;
    RuntimeSettings stored;
    int repositoryReads;

    @BeforeEach
    void setUp() {
        stored = new RuntimeSettings();
        repositoryReads = 0;
        service = new RuntimeSettingsService();
        service.settingsRepository = new SettingsRepository() {
            @Override
            public RuntimeSettings get() {
                repositoryReads++;
                return stored;
            }

            @Override
            public void save(RuntimeSettings settings) {
                stored = settings;
            }
        };
        service.terminalEnabledDefault = false;
        service.terminalMaxSessionsDefault = 5;
        service.terminalIdleTimeoutMinutesDefault = 30;
        service.terminalUploadEnabledDefault = false;
        service.terminalUploadMaxSizeMbDefault = 100;
        service.terminalImageUploadEnabledDefault = false;
        service.terminalImageUploadPathDefault = "/tmp";
        service.terminalImagePathTemplateDefault = java.util.Optional.of("{path}");
        service.terminalFileAttachmentEnabledDefault = false;
        service.terminalInitCommandDelayMsDefault = 300;
        service.logAnalyzerEnabledDefault = false;
        service.protectedImagesDefault = java.util.Optional.of(List.of("postgres", " myorg/app:1.0 "));
        service.hiddenImagesDefault = java.util.Optional.empty();
        service.logAnalyzerWildflyRequestPerThreadDefault = true;
        service.logAnalyzerMaxAnalysesDefault = 5;
        service.logAnalyzerMaxFileSizeMbDefault = 500;
        service.logAnalyzerScreenMetricsMaxEventsDefault = 15_000;
        service.logAnalyzerHttpErrorsMaxEventsDefault = 50_000;
        service.logAnalyzerContentionMaxEventsDefault = 50_000;
        service.sessionTimeoutMinutesDefault = 480;
        service.auditRetentionDaysDefault = 0;
        service.auditEnabled = true;
    }

    @Test
    void gettersFallBackToPropertyDefaults() {
        assertFalse(service.isTerminalEnabled());
        assertEquals(5, service.getTerminalMaxSessions());
        assertEquals(30, service.getTerminalIdleTimeoutMinutes());
        assertFalse(service.isTerminalUploadEnabled());
        assertEquals(100, service.getTerminalUploadMaxSizeMb());
        assertFalse(service.isTerminalImageUploadEnabled());
        assertEquals("/tmp", service.getTerminalImageUploadPath());
        assertEquals("{path}", service.getTerminalImagePathTemplate());
        assertEquals(10, service.getTerminalImageMaxSizeMb());
        assertFalse(service.isLogAnalyzerEnabled());
        assertEquals(480, service.getSessionTimeoutMinutes());
        assertEquals(0, service.getAuditRetentionDays());
    }

    @Test
    void overridesWinOverDefaults() {
        stored.setTerminalEnabled(true);
        stored.setSessionTimeoutMinutes(60);

        assertTrue(service.isTerminalEnabled());
        assertEquals(60, service.getSessionTimeoutMinutes());
        // untouched settings keep their defaults
        assertEquals(5, service.getTerminalMaxSessions());
    }

    @Test
    void imagePathTemplateDefault_absentNoneAndInvalidValues() {
        service.terminalImagePathTemplateDefault = java.util.Optional.empty();
        assertEquals("{path}", service.getTerminalImagePathTemplate(), "absent property keeps the standard template");

        service.terminalImagePathTemplateDefault = java.util.Optional.of(" NONE ");
        assertEquals("", service.getTerminalImagePathTemplate(), "'none' means type nothing");

        service.terminalImagePathTemplateDefault = java.util.Optional.of("image: ");
        assertEquals("{path}", service.getTerminalImagePathTemplate(), "a default without the placeholder is ignored");
        assertEquals("{path}", service.describe().stream()
                .filter(e -> "terminalImagePathTemplate".equals(e.get("key"))).findFirst().orElseThrow().get("defaultValue"));
    }

    @Test
    void emptyImagePathTemplateOverride_isHonoredNotDefaulted() {
        stored.setTerminalImagePathTemplate("");
        assertEquals("", service.getTerminalImagePathTemplate());
    }

    @Test
    void overridesAreCachedUntilInvalidated() {
        service.isTerminalEnabled();
        service.getSessionTimeoutMinutes();
        service.getTerminalMaxSessions();
        assertEquals(1, repositoryReads);

        RuntimeSettings updated = new RuntimeSettings();
        updated.setTerminalEnabled(true);
        stored = updated;
        assertFalse(service.isTerminalEnabled(), "stale cache expected before invalidate");

        service.invalidate();
        assertTrue(service.isTerminalEnabled());
        assertEquals(2, repositoryReads);
    }

    @Test
    void fileAttachmentFlag_overrideWinsOverPropertyDefault() {
        assertFalse(service.isTerminalFileAttachmentEnabled());
        assertEquals(25, service.getTerminalFileAttachmentMaxSizeMb());

        stored.setTerminalFileAttachmentEnabled(true);
        service.invalidate();
        assertTrue(service.isTerminalFileAttachmentEnabled());

        service.terminalFileAttachmentEnabledDefault = true;
        stored.setTerminalFileAttachmentEnabled(false);
        service.invalidate();
        assertFalse(service.isTerminalFileAttachmentEnabled());
    }

    @Test
    void describe_reportsValueDefaultAndOverriddenFlag() {
        stored.setTerminalMaxSessions(12);

        List<Map<String, Object>> described = service.describe();

        assertEquals(22 + br.com.fzdevx.domain.model.RuntimeSettingKey.values().length, described.size());
        Map<String, Object> maxSessions = described.stream()
                .filter(e -> "terminalMaxSessions".equals(e.get("key")))
                .findFirst().orElseThrow();
        assertEquals(12, maxSessions.get("value"));
        assertEquals(5, maxSessions.get("defaultValue"));
        assertEquals(true, maxSessions.get("overridden"));
        assertEquals("integer", maxSessions.get("type"));

        Map<String, Object> terminalEnabled = described.stream()
                .filter(e -> "terminalEnabled".equals(e.get("key")))
                .findFirst().orElseThrow();
        assertEquals(false, terminalEnabled.get("overridden"));
        assertEquals("boolean", terminalEnabled.get("type"));
    }

    @Test
    void describe_reportsCategoryAndParentPerKey() {
        List<Map<String, Object>> described = service.describe();
        Map<String, Map<String, Object>> byKey = new java.util.LinkedHashMap<>();
        described.forEach(e -> byKey.put((String) e.get("key"), e));

        Map<String, String> expectedParent = new java.util.HashMap<>();
        expectedParent.put("terminalEnabled", null);
        expectedParent.put("terminalMaxSessions", "terminalEnabled");
        expectedParent.put("terminalIdleTimeoutMinutes", "terminalEnabled");
        expectedParent.put("terminalUploadEnabled", "terminalEnabled");
        expectedParent.put("terminalUploadMaxSizeMb", "terminalUploadEnabled");
        expectedParent.put("terminalImageUploadEnabled", "terminalEnabled");
        expectedParent.put("terminalFileAttachmentEnabled", "terminalEnabled");
        // Shared by image and file attachments, so neither flag is their parent.
        expectedParent.put("terminalImageUploadPath", "terminalEnabled");
        expectedParent.put("terminalImagePathTemplate", "terminalEnabled");
        expectedParent.put("terminalInitCommands", "terminalEnabled");
        expectedParent.put("terminalInitCommandDelayMs", "terminalEnabled");
        expectedParent.put("protectedImages", null);
        expectedParent.put("hiddenImages", null);
        expectedParent.put("logAnalyzerEnabled", null);
        expectedParent.put("logAnalyzerWildflyRequestPerThread", "logAnalyzerEnabled");
        expectedParent.put("logAnalyzerMaxAnalyses", "logAnalyzerEnabled");
        expectedParent.put("logAnalyzerMaxFileSizeMb", "logAnalyzerEnabled");
        expectedParent.put("logAnalyzerScreenMetricsMaxEvents", "logAnalyzerEnabled");
        expectedParent.put("logAnalyzerHttpErrorsMaxEvents", "logAnalyzerEnabled");
        expectedParent.put("logAnalyzerContentionMaxEvents", "logAnalyzerEnabled");
        expectedParent.put("sessionTimeoutMinutes", null);
        expectedParent.put("auditRetentionDays", null);
        for (var setting : br.com.fzdevx.domain.model.RuntimeSettingKey.values()) {
            expectedParent.put(setting.key(), setting.dependsOn());
        }
        assertEquals(expectedParent.keySet(), byKey.keySet());

        Map<String, String> expectedCategory = Map.ofEntries(
                Map.entry("terminalEnabled", "terminal"),
                Map.entry("terminalMaxSessions", "terminal"),
                Map.entry("terminalIdleTimeoutMinutes", "terminal"),
                Map.entry("terminalUploadEnabled", "terminal"),
                Map.entry("terminalUploadMaxSizeMb", "terminal"),
                Map.entry("terminalImageUploadEnabled", "terminal"),
                Map.entry("terminalFileAttachmentEnabled", "terminal"),
                Map.entry("terminalImageUploadPath", "terminal"),
                Map.entry("terminalImagePathTemplate", "terminal"),
                Map.entry("terminalInitCommands", "terminal"),
                Map.entry("terminalInitCommandDelayMs", "terminal"),
                Map.entry("protectedImages", "containers"),
                Map.entry("hiddenImages", "containers"),
                Map.entry("logAnalyzerEnabled", "logAnalyzer"),
                Map.entry("logAnalyzerWildflyRequestPerThread", "logAnalyzer"),
                Map.entry("logAnalyzerMaxAnalyses", "logAnalyzer"),
                Map.entry("logAnalyzerMaxFileSizeMb", "logAnalyzer"),
                Map.entry("logAnalyzerScreenMetricsMaxEvents", "logAnalyzer"),
                Map.entry("logAnalyzerHttpErrorsMaxEvents", "logAnalyzer"),
                Map.entry("logAnalyzerContentionMaxEvents", "logAnalyzer"),
                Map.entry("sessionTimeoutMinutes", "session"),
                Map.entry("auditRetentionDays", "audit"));

        List<String> order = new java.util.ArrayList<>(byKey.keySet());
        byKey.forEach((key, entry) -> {
            assertEquals(expectedParent.get(key), entry.get("dependsOn"), key);
            assertEquals(br.com.fzdevx.domain.model.RuntimeSettingKey.byKey(key)
                    .map(br.com.fzdevx.domain.model.RuntimeSettingKey::category)
                    .orElseGet(() -> expectedCategory.get(key)), entry.get("category"), key);
            assertNull(entry.get("disabledByProperty"), key);
            String parent = (String) entry.get("dependsOn");
            if (parent != null) {
                assertTrue(order.indexOf(parent) < order.indexOf(key), key + " must follow its parent " + parent);
            }
        });
    }

    @Test
    void registrySetting_usesOverrideThenPropertyThenBuiltInDefault() {
        var key = br.com.fzdevx.domain.model.RuntimeSettingKey.CI_MAX_TTL_MINUTES;
        assertEquals(480, service.intValue(key), "no Config: the default the property has in code");

        org.eclipse.microprofile.config.Config config = org.mockito.Mockito.mock(org.eclipse.microprofile.config.Config.class);
        org.mockito.Mockito.when(config.getOptionalValue(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.any()))
                .thenReturn(java.util.Optional.empty());
        org.mockito.Mockito.when(config.getOptionalValue("ci.max-ttl-minutes", String.class))
                .thenReturn(java.util.Optional.of(" 900 "));
        service.config = config;
        assertEquals(900, service.intValue(key));

        stored.getValues().put(key.key(), "60");
        service.invalidate();
        assertEquals(60, service.intValue(key));

        stored.getValues().put(key.key(), "not a number");
        service.invalidate();
        assertEquals(900, service.intValue(key), "an invalid stored value falls back to the property");

        org.mockito.Mockito.when(config.getOptionalValue("ci.max-ttl-minutes", String.class))
                .thenReturn(java.util.Optional.of("soon"));
        assertEquals(480, service.intValue(key), "a property that is not a number falls back to the built-in default");
    }

    @Test
    void registryBoolean_readsThePropertyThroughTheConfigConverter() {
        var key = br.com.fzdevx.domain.model.RuntimeSettingKey.CONTAINER_LOG_ROTATION_ENABLED;
        org.eclipse.microprofile.config.Config config = org.mockito.Mockito.mock(org.eclipse.microprofile.config.Config.class);
        // what the converter yields for CONTAINER_LOG_ROTATION_ENABLED=on; as text it would parse as false
        org.mockito.Mockito.when(config.getOptionalValue("container.log-rotation.enabled", Boolean.class))
                .thenReturn(java.util.Optional.of(true));
        org.mockito.Mockito.when(config.getOptionalValue("container.log-rotation.enabled", String.class))
                .thenReturn(java.util.Optional.of("on"));
        service.config = config;
        assertTrue(service.booleanValue(key));

        stored.getValues().put(key.key(), "false");
        service.invalidate();
        assertFalse(service.booleanValue(key));
    }

    @Test
    void describe_registrySetting_carriesOptionsAndTheRestartOnlyGate() {
        org.eclipse.microprofile.config.Config config = org.mockito.Mockito.mock(org.eclipse.microprofile.config.Config.class);
        org.mockito.Mockito.when(config.getOptionalValue(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.any()))
                .thenReturn(java.util.Optional.empty());
        org.mockito.Mockito.when(config.getOptionalValue("database.query.enabled", Boolean.class))
                .thenReturn(java.util.Optional.of(true));
        service.config = config;

        Map<String, Map<String, Object>> byKey = new java.util.HashMap<>();
        service.describe().forEach(e -> byKey.put((String) e.get("key"), e));

        Map<String, Object> onFailure = byKey.get("postRestoreScriptsOnFailure");
        assertEquals("choice", onFailure.get("type"));
        assertEquals(List.of("stop", "continue"), onFailure.get("options"));
        assertEquals("post-restore-scripts.enabled", onFailure.get("disabledByProperty"));
        assertNull(byKey.get("databaseQueryTimeoutSeconds").get("disabledByProperty"));
        assertEquals(30L, byKey.get("databaseQueryTimeoutSeconds").get("value"));
        assertEquals(false, byKey.get("containerMemoryGuardEnabled").get("value"));
    }

    @Test
    void describe_flagsAuditRetentionWhileAuditIsDisabled() {
        service.auditEnabled = false;

        List<Map<String, Object>> described = service.describe();

        assertEquals(22 + br.com.fzdevx.domain.model.RuntimeSettingKey.values().length, described.size());
        described.forEach(e -> {
            Object gate = e.get("disabledByProperty");
            if ("auditRetentionDays".equals(e.get("key"))) assertEquals("audit.enabled", gate);
            else assertNull(gate, (String) e.get("key"));
        });
    }
}
