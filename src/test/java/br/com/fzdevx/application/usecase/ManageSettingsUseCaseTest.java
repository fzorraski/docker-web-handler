package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.port.AuditLogger;
import br.com.fzdevx.domain.exception.InvalidInputException;
import br.com.fzdevx.domain.model.RuntimeSettings;
import br.com.fzdevx.infrastructure.config.RuntimeSettingsService;
import br.com.fzdevx.infrastructure.persistence.AuditRetentionService;
import br.com.fzdevx.infrastructure.persistence.FileAuditLogger;
import br.com.fzdevx.infrastructure.persistence.JsonFileSettingsRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.lang.reflect.Field;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class ManageSettingsUseCaseTest {

    @TempDir Path tempDir;

    ManageSettingsUseCase useCase;
    JsonFileSettingsRepository repository;
    RuntimeSettingsService service;
    FileAuditLogger fileAuditLogger;
    Path auditFile;

    @BeforeEach
    void setUp() throws Exception {
        repository = new JsonFileSettingsRepository(tempDir.resolve("settings.json").toString());

        service = new RuntimeSettingsService();
        setField(service, "settingsRepository", repository);
        setField(service, "terminalEnabledDefault", false);
        setField(service, "terminalMaxSessionsDefault", 5);
        setField(service, "terminalIdleTimeoutMinutesDefault", 30);
        setField(service, "terminalUploadEnabledDefault", false);
        setField(service, "terminalUploadMaxSizeMbDefault", 100);
        setField(service, "terminalImageUploadEnabledDefault", false);
        setField(service, "terminalImageUploadPathDefault", "/tmp");
        setField(service, "terminalImagePathTemplateDefault", java.util.Optional.of("{path}"));
        setField(service, "logAnalyzerEnabledDefault", false);
        setField(service, "logAnalyzerWildflyRequestPerThreadDefault", true);
        setField(service, "logAnalyzerMaxAnalysesDefault", 5);
        setField(service, "logAnalyzerMaxFileSizeMbDefault", 500);
        setField(service, "logAnalyzerScreenMetricsMaxEventsDefault", 15_000);
        setField(service, "logAnalyzerHttpErrorsMaxEventsDefault", 50_000);
        setField(service, "logAnalyzerContentionMaxEventsDefault", 50_000);
        setField(service, "sessionTimeoutMinutesDefault", 480);
        setField(service, "auditRetentionDaysDefault", 0);
        setField(service, "auditEnabled", true);

        auditFile = tempDir.resolve("audit.log");
        fileAuditLogger = new FileAuditLogger();
        setField(fileAuditLogger, "enabled", true);
        setField(fileAuditLogger, "file", auditFile.toString());

        AuditRetentionService retentionService = new AuditRetentionService();
        // cleanupNow rolls the trail up first; an inactive summariser short-circuits
        setField(retentionService, "activitySummaryService",
                new br.com.fzdevx.infrastructure.persistence.ActivitySummaryService());
        setField(retentionService, "runtimeSettingsService", service);
        setField(retentionService, "auditLogger", fileAuditLogger);

        useCase = new ManageSettingsUseCase();
        useCase.settingsRepository = repository;
        useCase.runtimeSettingsService = service;
        useCase.auditLogger = NO_OP_AUDIT;
        useCase.auditRetentionService = retentionService;
    }

    static final AuditLogger NO_OP_AUDIT = new AuditLogger() {
        @Override public void log(String action, String target, String detail) { }
        @Override public void logAs(String actor, String action, String target, String detail) { }
        @Override public void logForTenant(String actor, String tenantId, String action,
                                           String target, String detail) { }
        @Override public int removeEntriesOlderThan(java.time.Instant cutoff) { return 0; }
        @Override public br.com.fzdevx.application.dto.AuditSearchResult search(
                br.com.fzdevx.application.dto.AuditSearchCriteria criteria,
                br.com.fzdevx.application.dto.AuditScope scope) {
            return new br.com.fzdevx.application.dto.AuditSearchResult(java.util.List.of(), 0);
        }
        @Override public java.util.List<String> distinctActions(
                br.com.fzdevx.application.dto.AuditScope scope) { return java.util.List.of(); }
    };

    private static void setField(Object target, String name, Object value) throws Exception {
        Field f = target.getClass().getDeclaredField(name);
        f.setAccessible(true);
        f.set(target, value);
    }

    @Test
    void update_appliesPartialChangesAndTakesEffectImmediately() {
        useCase.update(Map.of("terminalEnabled", true, "terminalMaxSessions", new BigDecimal("8")));

        assertTrue(service.isTerminalEnabled());
        assertEquals(8, service.getTerminalMaxSessions());
        // persisted
        RuntimeSettings stored = repository.get();
        assertEquals(Boolean.TRUE, stored.getTerminalEnabled());
        assertEquals(8, stored.getTerminalMaxSessions());
        // untouched keys keep defaults
        assertEquals(480, service.getSessionTimeoutMinutes());
    }

    @Test
    void update_unknownKey_throws() {
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("appAuthPassword", "hack")));
    }

    @Test
    void update_wrongTypes_throw() {
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalEnabled", "yes")));
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalMaxSessions", true)));
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalMaxSessions", new BigDecimal("2.5"))));
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalMaxSessions", new BigDecimal("0"))));
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("sessionTimeoutMinutes", new BigDecimal("2000000"))));
    }

    @Test
    void update_fileAttachmentFlag_togglesAndRejectsNonBoolean() {
        useCase.update(Map.of("terminalFileAttachmentEnabled", true));
        assertTrue(service.isTerminalFileAttachmentEnabled());

        useCase.reset("terminalFileAttachmentEnabled");
        assertFalse(service.isTerminalFileAttachmentEnabled());

        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalFileAttachmentEnabled", "yes")));
    }

    @Test
    void update_imageUploadPath_acceptsAbsoluteDirAndRejectsUnsafeValues() {
        useCase.update(Map.of("terminalImageUploadPath", " /tmp/attachments "));
        assertEquals("/tmp/attachments", service.getTerminalImageUploadPath());

        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalImageUploadPath", "relative/dir")));
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalImageUploadPath", "/tmp/../etc")));
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalImageUploadPath", "/tmp; rm -rf /")));
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalImageUploadPath", 42)));

        useCase.reset("terminalImageUploadPath");
        assertEquals("/tmp", service.getTerminalImageUploadPath());
    }

    @Test
    void update_imagePathTemplate_requiresPlaceholderAndKeepsSpaces() {
        useCase.update(Map.of("terminalImagePathTemplate", "\"{path}\" "));
        assertEquals("\"{path}\" ", service.getTerminalImagePathTemplate());

        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalImagePathTemplate", "no placeholder")));
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalImagePathTemplate", "{path}\nrm -rf /")));
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("terminalImagePathTemplate", 7)));

        useCase.update(Map.of("terminalImagePathTemplate", "   "));
        assertEquals("", service.getTerminalImagePathTemplate(), "blank means: type nothing");

        useCase.reset("terminalImagePathTemplate");
        assertEquals("{path}", service.getTerminalImagePathTemplate());
    }

    @Test
    void update_emptyOrNull_throws() {
        assertThrows(InvalidInputException.class, () -> useCase.update(Map.of()));
        assertThrows(InvalidInputException.class, () -> useCase.update(null));
    }

    @Test
    void imageLists_overrideReplacesPropertyList_andEmptyMeansNone() throws Exception {
        setField(service, "protectedImagesDefault", java.util.Optional.of(java.util.List.of("postgres")));
        setField(service, "hiddenImagesDefault", java.util.Optional.empty());
        assertEquals(java.util.List.of("postgres"), service.getProtectedImages());
        assertTrue(service.getHiddenImages().isEmpty());

        useCase.update(Map.of("protectedImages", " nginx , myorg/app:1.0,,nginx ", "hiddenImages", "postgres:17-alpine"));
        assertEquals(java.util.List.of("nginx", "myorg/app:1.0"), service.getProtectedImages());
        assertEquals(java.util.List.of("postgres:17-alpine"), service.getHiddenImages());

        useCase.update(Map.of("protectedImages", ""));
        assertTrue(service.getProtectedImages().isEmpty());

        useCase.reset("protectedImages");
        assertEquals(java.util.List.of("postgres"), service.getProtectedImages());

        assertThrows(InvalidInputException.class, () -> useCase.update(Map.of("hiddenImages", "bad image;rm")));
        assertThrows(InvalidInputException.class, () -> useCase.update(Map.of("hiddenImages", true)));
    }

    @Test
    void logAnalyzerMaxAnalyses_overrideResetAndRange() {
        assertEquals(5, service.getLogAnalyzerMaxAnalyses());

        useCase.update(Map.of("logAnalyzerMaxAnalyses", 12));
        assertEquals(12, service.getLogAnalyzerMaxAnalyses());

        useCase.reset("logAnalyzerMaxAnalyses");
        assertEquals(5, service.getLogAnalyzerMaxAnalyses());

        // each analysis holds its lines in memory: at least one, and no more than fifty
        assertThrows(InvalidInputException.class, () -> useCase.update(Map.of("logAnalyzerMaxAnalyses", 0)));
        assertThrows(InvalidInputException.class, () -> useCase.update(Map.of("logAnalyzerMaxAnalyses", 51)));
        useCase.update(Map.of("logAnalyzerMaxAnalyses", 50));
        assertEquals(50, service.getLogAnalyzerMaxAnalyses());
    }

    @Test
    void logAnalyzerMaxFileSizeMb_overrideResetAndRange() {
        assertEquals(500, service.getLogAnalyzerMaxFileSizeMb());

        useCase.update(Map.of("logAnalyzerMaxFileSizeMb", 2_000));
        assertEquals(2_000, service.getLogAnalyzerMaxFileSizeMb());

        useCase.reset("logAnalyzerMaxFileSizeMb");
        assertEquals(500, service.getLogAnalyzerMaxFileSizeMb());

        // one file can never be larger than the 5 GB a whole request may carry
        assertThrows(InvalidInputException.class, () -> useCase.update(Map.of("logAnalyzerMaxFileSizeMb", 0)));
        assertThrows(InvalidInputException.class, () -> useCase.update(Map.of("logAnalyzerMaxFileSizeMb", 5_001)));
        useCase.update(Map.of("logAnalyzerMaxFileSizeMb", 5_000));
        assertEquals(5_000, service.getLogAnalyzerMaxFileSizeMb());
    }

    @Test
    void logAnalyzerEventLimits_overrideAndReset() {
        assertEquals(15_000, service.getLogAnalyzerScreenMetricsMaxEvents());
        assertEquals(50_000, service.getLogAnalyzerHttpErrorsMaxEvents());
        assertEquals(50_000, service.getLogAnalyzerContentionMaxEvents());

        // above the 100 000 the other integer settings stop at
        useCase.update(Map.of("logAnalyzerScreenMetricsMaxEvents", 250_000,
                "logAnalyzerHttpErrorsMaxEvents", 1_000, "logAnalyzerContentionMaxEvents", 0));
        assertEquals(250_000, service.getLogAnalyzerScreenMetricsMaxEvents());
        assertEquals(1_000, service.getLogAnalyzerHttpErrorsMaxEvents());
        // 0 = no limit, as in application.properties
        assertEquals(0, service.getLogAnalyzerContentionMaxEvents());

        useCase.reset("logAnalyzerScreenMetricsMaxEvents");
        useCase.reset("logAnalyzerContentionMaxEvents");
        assertEquals(15_000, service.getLogAnalyzerScreenMetricsMaxEvents());
        assertEquals(50_000, service.getLogAnalyzerContentionMaxEvents());
        assertEquals(1_000, service.getLogAnalyzerHttpErrorsMaxEvents());
    }

    @Test
    void logAnalyzerEventLimits_rejectOutOfRange() {
        for (String key : java.util.List.of("logAnalyzerScreenMetricsMaxEvents",
                "logAnalyzerHttpErrorsMaxEvents", "logAnalyzerContentionMaxEvents")) {
            assertThrows(InvalidInputException.class, () -> useCase.update(Map.of(key, -1)));
            assertThrows(InvalidInputException.class, () -> useCase.update(Map.of(key, 1_000_001)));
            assertThrows(InvalidInputException.class, () -> useCase.update(Map.of(key, "many")));
        }
        // the wider range is theirs alone
        assertThrows(InvalidInputException.class, () -> useCase.update(Map.of("terminalMaxSessions", 250_000)));
    }

    @Test
    void wildflyRequestPerThread_overrideAndReset() {
        assertTrue(service.isLogAnalyzerWildflyRequestPerThread());

        useCase.update(Map.of("logAnalyzerWildflyRequestPerThread", false));
        assertFalse(service.isLogAnalyzerWildflyRequestPerThread());

        useCase.reset("logAnalyzerWildflyRequestPerThread");
        assertTrue(service.isLogAnalyzerWildflyRequestPerThread());
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("logAnalyzerWildflyRequestPerThread", "no")));
    }

    @Test
    void update_nullValue_clearsOverride() {
        useCase.update(Map.of("logAnalyzerEnabled", true));
        assertTrue(service.isLogAnalyzerEnabled());

        Map<String, Object> clear = new HashMap<>();
        clear.put("logAnalyzerEnabled", null);
        useCase.update(clear);
        assertFalse(service.isLogAnalyzerEnabled());
    }

    @Test
    void reset_restoresPropertyDefault() {
        useCase.update(Map.of("sessionTimeoutMinutes", new BigDecimal("60")));
        assertEquals(60, service.getSessionTimeoutMinutes());

        useCase.reset("sessionTimeoutMinutes");

        assertEquals(480, service.getSessionTimeoutMinutes());
        assertNull(repository.get().getSessionTimeoutMinutes());
    }

    @Test
    void reset_unknownKey_throws() {
        assertThrows(InvalidInputException.class, () -> useCase.reset("nope"));
    }

    @Test
    void update_auditRetentionDays_acceptsZeroMeaningKeepForever() {
        useCase.update(Map.of("auditRetentionDays", new BigDecimal("0")));

        assertEquals(0, service.getAuditRetentionDays());
    }

    @Test
    void update_auditRetentionDays_rejectsNegative() {
        assertThrows(InvalidInputException.class,
                () -> useCase.update(Map.of("auditRetentionDays", new BigDecimal("-1"))));
    }

    @Test
    void update_auditRetentionDays_triggersImmediateCleanup() throws Exception {
        java.nio.file.Files.writeString(auditFile,
                "{\"timestamp\":\"2020-01-01T00:00:00Z\",\"user\":\"old\",\"action\":\"LOGIN\",\"target\":\"session\"}\n");
        fileAuditLogger.logAs("recent", "LOGIN", "session", null);

        useCase.update(Map.of("auditRetentionDays", new BigDecimal("90")));

        var lines = java.nio.file.Files.readAllLines(auditFile);
        assertEquals(1, lines.size());
        assertTrue(lines.get(0).contains("\"user\":\"recent\""));
    }
}
