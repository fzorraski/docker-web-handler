package br.com.fzdevx.domain.shared;

public class Constants {

    public static final String DOCKER_WEB_HANDLER_IMAGE = "fabriciozrk/docker-web-handler";
    public static final String REPOSITORY_LABEL = "docker-web-handler.repository";
    public static final String DATABASE_NAME_LABEL = "docker-web-handler.database-name";
    /**
     * Repository whose PostgreSQL server holds the container's database, stamped
     * only when it differs from {@link #REPOSITORY_LABEL} (a borrowed database).
     */
    public static final String DATABASE_REPOSITORY_LABEL = "docker-web-handler.database-repository";
    public static final String CREATED_BY_LABEL = "docker-web-handler.created-by";
    public static final String TENANT_LABEL = "docker-web-handler.tenant";
    /** Comma-separated tenant ids the container is shared with, beyond its owner. */
    public static final String SHARED_TENANTS_LABEL = "docker-web-handler.shared-tenants";
    public static final String CI_LABEL = "docker-web-handler.ci-environment";
    /** Largest post-restore script that can be saved or opened in the editor (UTF-8 bytes). */
    public static final int MAX_POST_RESTORE_SCRIPT_BYTES = 1024 * 1024;
    public static final String CI_PIPELINE_LABEL = "docker-web-handler.ci-pipeline";
}
