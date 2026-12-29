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
        service.terminalImageMaxSizeMbDefault = 10;
        service.terminalFileAttachmentEnabledDefault = false;
        service.terminalFileAttachmentMaxSizeMbDefault = 25;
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

        assertEquals(20, described.size());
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
            assertEquals(expectedCategory.get(key), entry.get("category"), key);
            assertNull(entry.get("disabledByProperty"), key);
            String parent = (String) entry.get("dependsOn");
            if (parent != null) {
                assertTrue(order.indexOf(parent) < order.indexOf(key), key + " must follow its parent " + parent);
            }
        });
    }

    @Test
    void describe_flagsAuditRetentionWhileAuditIsDisabled() {
        service.auditEnabled = false;

        List<Map<String, Object>> described = service.describe();

        assertEquals(20, described.size());
        described.forEach(e -> {
            Object gate = e.get("disabledByProperty");
            if ("auditRetentionDays".equals(e.get("key"))) assertEquals("audit.enabled", gate);
            else assertNull(gate, (String) e.get("key"));
        });
    }
}
