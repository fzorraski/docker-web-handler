package br.com.fzdevx.domain.model;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Runtime-editable settings overrides. A null field means "no override" -
 * the value from application.properties (or its env var) applies. Persisted
 * as a single JSON object (data/settings.json) and editable at runtime by
 * users holding the SYSTEM_CONFIG permission.
 */
public class RuntimeSettings {

    private Boolean terminalEnabled;
    private Integer terminalMaxSessions;
    private Integer terminalIdleTimeoutMinutes;
    private Boolean terminalUploadEnabled;
    private Integer terminalUploadMaxSizeMb;
    private Boolean terminalImageUploadEnabled;
    private String terminalImageUploadPath;
    private String terminalImagePathTemplate;
    private Boolean terminalFileAttachmentEnabled;
    private String terminalInitCommands;
    private Integer terminalInitCommandDelayMs;
    private Boolean logAnalyzerEnabled;
    private Boolean logAnalyzerWildflyRequestPerThread;
    private Integer logAnalyzerMaxAnalyses;
    private Integer logAnalyzerMaxFileSizeMb;
    private Integer logAnalyzerScreenMetricsMaxEvents;
    private Integer logAnalyzerHttpErrorsMaxEvents;
    private Integer logAnalyzerContentionMaxEvents;
    private String protectedImages;
    private String hiddenImages;
    private Integer sessionTimeoutMinutes;
    private Integer auditRetentionDays;
    /** Overrides of the settings listed in {@link RuntimeSettingKey}, by key, in stored text form. */
    private Map<String, String> values = new LinkedHashMap<>();

    public Boolean getTerminalEnabled() { return terminalEnabled; }
    public void setTerminalEnabled(Boolean terminalEnabled) { this.terminalEnabled = terminalEnabled; }

    public Integer getTerminalMaxSessions() { return terminalMaxSessions; }
    public void setTerminalMaxSessions(Integer terminalMaxSessions) { this.terminalMaxSessions = terminalMaxSessions; }

    public Integer getTerminalIdleTimeoutMinutes() { return terminalIdleTimeoutMinutes; }
    public void setTerminalIdleTimeoutMinutes(Integer terminalIdleTimeoutMinutes) { this.terminalIdleTimeoutMinutes = terminalIdleTimeoutMinutes; }

    public Boolean getTerminalUploadEnabled() { return terminalUploadEnabled; }
    public void setTerminalUploadEnabled(Boolean terminalUploadEnabled) { this.terminalUploadEnabled = terminalUploadEnabled; }

    public Integer getTerminalUploadMaxSizeMb() { return terminalUploadMaxSizeMb; }
    public void setTerminalUploadMaxSizeMb(Integer terminalUploadMaxSizeMb) { this.terminalUploadMaxSizeMb = terminalUploadMaxSizeMb; }

    public Boolean getTerminalImageUploadEnabled() { return terminalImageUploadEnabled; }
    public void setTerminalImageUploadEnabled(Boolean terminalImageUploadEnabled) { this.terminalImageUploadEnabled = terminalImageUploadEnabled; }

    public String getTerminalImageUploadPath() { return terminalImageUploadPath; }
    public void setTerminalImageUploadPath(String terminalImageUploadPath) { this.terminalImageUploadPath = terminalImageUploadPath; }

    public String getTerminalImagePathTemplate() { return terminalImagePathTemplate; }
    public void setTerminalImagePathTemplate(String terminalImagePathTemplate) { this.terminalImagePathTemplate = terminalImagePathTemplate; }

    public Boolean getTerminalFileAttachmentEnabled() { return terminalFileAttachmentEnabled; }
    public void setTerminalFileAttachmentEnabled(Boolean terminalFileAttachmentEnabled) { this.terminalFileAttachmentEnabled = terminalFileAttachmentEnabled; }

    /** One {@code image=command;command} line per image; see {@code TerminalInitCommands}. */
    public String getTerminalInitCommands() { return terminalInitCommands; }
    public void setTerminalInitCommands(String terminalInitCommands) { this.terminalInitCommands = terminalInitCommands; }

    public Integer getTerminalInitCommandDelayMs() { return terminalInitCommandDelayMs; }
    public void setTerminalInitCommandDelayMs(Integer terminalInitCommandDelayMs) { this.terminalInitCommandDelayMs = terminalInitCommandDelayMs; }

    public Boolean getLogAnalyzerEnabled() { return logAnalyzerEnabled; }
    public void setLogAnalyzerEnabled(Boolean logAnalyzerEnabled) { this.logAnalyzerEnabled = logAnalyzerEnabled; }

    public Integer getLogAnalyzerMaxAnalyses() { return logAnalyzerMaxAnalyses; }
    public void setLogAnalyzerMaxAnalyses(Integer logAnalyzerMaxAnalyses) { this.logAnalyzerMaxAnalyses = logAnalyzerMaxAnalyses; }

    public Integer getLogAnalyzerMaxFileSizeMb() { return logAnalyzerMaxFileSizeMb; }
    public void setLogAnalyzerMaxFileSizeMb(Integer logAnalyzerMaxFileSizeMb) { this.logAnalyzerMaxFileSizeMb = logAnalyzerMaxFileSizeMb; }

    public Integer getLogAnalyzerScreenMetricsMaxEvents() { return logAnalyzerScreenMetricsMaxEvents; }
    public void setLogAnalyzerScreenMetricsMaxEvents(Integer logAnalyzerScreenMetricsMaxEvents) { this.logAnalyzerScreenMetricsMaxEvents = logAnalyzerScreenMetricsMaxEvents; }

    public Integer getLogAnalyzerHttpErrorsMaxEvents() { return logAnalyzerHttpErrorsMaxEvents; }
    public void setLogAnalyzerHttpErrorsMaxEvents(Integer logAnalyzerHttpErrorsMaxEvents) { this.logAnalyzerHttpErrorsMaxEvents = logAnalyzerHttpErrorsMaxEvents; }

    public Integer getLogAnalyzerContentionMaxEvents() { return logAnalyzerContentionMaxEvents; }
    public void setLogAnalyzerContentionMaxEvents(Integer logAnalyzerContentionMaxEvents) { this.logAnalyzerContentionMaxEvents = logAnalyzerContentionMaxEvents; }

    public Boolean getLogAnalyzerWildflyRequestPerThread() { return logAnalyzerWildflyRequestPerThread; }
    public void setLogAnalyzerWildflyRequestPerThread(Boolean logAnalyzerWildflyRequestPerThread) { this.logAnalyzerWildflyRequestPerThread = logAnalyzerWildflyRequestPerThread; }

    /** Comma-separated image names; empty (not null) means "no image". */
    public String getProtectedImages() { return protectedImages; }
    public void setProtectedImages(String protectedImages) { this.protectedImages = protectedImages; }

    /** Comma-separated image names; empty (not null) means "no image". */
    public String getHiddenImages() { return hiddenImages; }
    public void setHiddenImages(String hiddenImages) { this.hiddenImages = hiddenImages; }

    public Integer getSessionTimeoutMinutes() { return sessionTimeoutMinutes; }
    public void setSessionTimeoutMinutes(Integer sessionTimeoutMinutes) { this.sessionTimeoutMinutes = sessionTimeoutMinutes; }

    public Integer getAuditRetentionDays() { return auditRetentionDays; }
    public void setAuditRetentionDays(Integer auditRetentionDays) { this.auditRetentionDays = auditRetentionDays; }

    public Map<String, String> getValues() { return values; }
    public void setValues(Map<String, String> values) {
        this.values = values != null ? new LinkedHashMap<>(values) : new LinkedHashMap<>();
    }
}
