package br.com.fzdevx.infrastructure.config;

import br.com.fzdevx.infrastructure.persistence.DatabaseService;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.context.ContextNotActiveException;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.Config;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Which repositories may lend their databases to a container of another
 * repository, and to whom.
 *
 * <p>A container's image comes from one repository; its database normally lives
 * on that repository's PostgreSQL server. A "database source" is another
 * repository whose server the container may use instead. Three gates, all here
 * so no door can apply only some of them:</p>
 * <ol>
 *   <li>the admin's allowlist, {@code repository.database-sources.<image repo>},
 *       empty by default - it is also what keeps unrelated applications from
 *       being paired, and the only gate when RBAC is off;</li>
 *   <li>the per-user grant ({@link CurrentUser#canUseCrossRepositoryDatabase()});</li>
 *   <li>the caller's tenant entitlement to the source's databases.</li>
 * </ol>
 *
 * <p>A source must also say how a container reaches its server
 * ({@code repository.pg-connection-env.<source>}): without it the container would
 * keep the image repository's connection settings and open a same-named database
 * on the wrong server, so such a source is not offered at all.</p>
 */
@ApplicationScoped
public class DatabaseSourcePolicy {

    @Inject
    Config config;

    @Inject
    AllowedRepositoryResolver allowedRepositoryResolver;

    @Inject
    DatabaseService databaseService;

    @Inject
    TenantEntitlements tenantEntitlements;

    @Inject
    CallerIdentity callerIdentity;

    /** Sources the admin configured for this image repository that are actually usable. */
    public List<String> configuredSources(String repository) {
        if (repository == null || repository.isBlank()) {
            return List.of();
        }
        Optional<String> raw = config.getOptionalValue("repository.database-sources." + repository, String.class);
        if (raw.isEmpty() || raw.get().isBlank()) {
            return List.of();
        }
        List<String> sources = new ArrayList<>();
        for (String entry : raw.get().split(",")) {
            String source = entry.trim();
            if (source.isEmpty() || source.equals(repository) || sources.contains(source)) {
                continue;
            }
            if (allowedRepositoryResolver.isAllowed(source)
                    && databaseService.hasDatabaseConfig(source)
                    && !connectionEnv(source).isEmpty()) {
                sources.add(source);
            }
        }
        return List.copyOf(sources);
    }

    /** What the current caller may pick for this image repository; empty hides the choice. */
    public List<String> sourcesForCaller(String repository) {
        if (!callerMayBorrow()) {
            return List.of();
        }
        return configuredSources(repository).stream()
                .filter(tenantEntitlements::databaseAllowed)
                .toList();
    }

    /**
     * Why this caller may not use {@code databaseRepository} for a container of
     * {@code repository}, or empty when they may. Worker threads (scheduled runs)
     * carry no caller: the creator was checked when the schedule was written, so
     * only the allowlist - which an admin may have narrowed since - is enforced.
     */
    public Optional<String> refusal(String repository, String databaseRepository) {
        if (databaseRepository == null || databaseRepository.isBlank()
                || databaseRepository.equals(repository)) {
            return Optional.empty();
        }
        if (!configuredSources(repository).contains(databaseRepository)) {
            return Optional.of("Repository '" + databaseRepository
                    + "' is not a database source for '" + repository + "'.");
        }
        if (!callerMayBorrow()) {
            return Optional.of("You are not allowed to use databases from another repository.");
        }
        if (!tenantEntitlements.databaseAllowed(databaseRepository)) {
            // same wording as an unknown source, so a source cannot be probed
            return Optional.of("Repository '" + databaseRepository
                    + "' is not a database source for '" + repository + "'.");
        }
        return Optional.empty();
    }

    /**
     * Env vars that point a container at this repository's PostgreSQL server,
     * from {@code repository.pg-connection-env.<repo>} (comma-separated
     * KEY=VALUE, like {@code repository.hidden-env}).
     */
    public Map<String, String> connectionEnv(String repository) {
        Map<String, String> env = new LinkedHashMap<>();
        if (repository == null || repository.isBlank()) {
            return env;
        }
        Optional<String> raw = config.getOptionalValue("repository.pg-connection-env." + repository, String.class);
        if (raw.isEmpty() || raw.get().isBlank()) {
            return env;
        }
        for (String entry : raw.get().split(",")) {
            String trimmed = entry.trim();
            int eq = trimmed.indexOf('=');
            if (eq > 0) {
                env.put(trimmed.substring(0, eq), trimmed.substring(eq + 1));
            }
        }
        return env;
    }

    private boolean callerMayBorrow() {
        try {
            return callerIdentity.user().canUseCrossRepositoryDatabase();
        } catch (ContextNotActiveException e) {
            return true;
        }
    }
}
