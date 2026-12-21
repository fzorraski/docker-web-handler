package br.com.fzdevx.domain.model.auth;

public enum Permission {

    CONTAINERS_VIEW("CONTAINERS"),
    CONTAINERS_OPERATE("CONTAINERS"),
    CONTAINERS_RUN("CONTAINERS"),
    IMAGES_VIEW("IMAGES"),
    IMAGES_MANAGE("IMAGES"),
    DATABASE_VIEW("DATABASE"),
    DATABASE_OPERATE("DATABASE"),
    DATABASE_UPLOAD("DATABASE"),
    DATABASE_DELETE("DATABASE"),
    /** Delete only databases the user created themself (e.g. via their own restores). */
    DATABASE_DELETE_OWN("DATABASE"),
    /** Add, edit, rename and remove the SQL scripts that run after a restore. */
    POST_RESTORE_SCRIPTS_MANAGE("DATABASE"),
    SCHEDULES_VIEW("SCHEDULES"),
    SCHEDULES_MANAGE("SCHEDULES"),
    TERMINAL_ACCESS("TERMINAL"),
    LOGS_VIEW("LOGS"),
    LOGS_ANALYZE("LOGS"),
    /** Open the page that compares two log analyses and download its report. */
    LOGS_COMPARE("LOGS"),
    USERS_MANAGE("ADMINISTRATION"),
    /** See the "created by" field on containers, dumps, snapshots and databases. */
    AUDIT_VIEW("ADMINISTRATION"),
    /** Browse the full audit trail (who did what, login IPs, failures). */
    AUDIT_LOG_VIEW("ADMINISTRATION"),
    TENANTS_VIEW_ALL("ADMINISTRATION"),
    SYSTEM_CONFIG("ADMINISTRATION");

    private final String category;

    Permission(String category) {
        this.category = category;
    }

    public String getCategory() {
        return category;
    }
}
