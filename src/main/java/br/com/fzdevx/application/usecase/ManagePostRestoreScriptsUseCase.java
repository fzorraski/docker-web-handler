package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.port.AuditLogger;
import br.com.fzdevx.application.port.PostRestoreScriptStore;
import br.com.fzdevx.domain.exception.AccessDeniedException;
import br.com.fzdevx.domain.exception.EntityNotFoundException;
import br.com.fzdevx.domain.exception.InvalidInputException;
import br.com.fzdevx.domain.model.PostRestoreScriptContent;
import br.com.fzdevx.domain.model.PostRestoreScriptListing;
import br.com.fzdevx.domain.shared.InputValidator;
import br.com.fzdevx.infrastructure.config.TenantEntitlements;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.util.List;
import java.util.Optional;

/**
 * Lets authorised users maintain the SQL scripts that run after a restore,
 * instead of editing the data volume by hand. Every change is audited: these
 * scripts run against every database restored for the repository.
 */
@ApplicationScoped
public class ManagePostRestoreScriptsUseCase {

    @Inject
    PostRestoreScriptStore store;

    @Inject
    AuditLogger auditLogger;

    @Inject
    TenantEntitlements tenantEntitlements;

    public boolean enabled() {
        return store.enabled();
    }

    public List<String> repositories() {
        return tenantEntitlements.filterDatabases(store.repositories());
    }

    public PostRestoreScriptListing list(String repository) {
        requireRepository(repository);
        PostRestoreScriptListing listing = store.list(repository);
        List<String> followers = store.followersOf(repository);
        // repositories outside the caller's tenants are not named
        List<String> visible = tenantEntitlements.filterDatabases(listing.sharedWith());
        // the source of a link is named even to a caller without access to it: its
        // scripts run on this repository's restores, and that was set by someone
        // entitled to both (see link)
        String source = listing.usesScriptsOf();
        return new PostRestoreScriptListing(listing.mandatory(), listing.optional(),
                visible,
                source == null && !sharedOutsideTenants(listing.sharedWith(), followers),
                source,
                source == null && followers.isEmpty() ? linkCandidates(repository) : List.of());
    }

    /**
     * Makes {@code repository} use the scripts of {@code source}. From then on
     * whoever may edit the source's scripts decides what runs on this
     * repository's restores, so a link between repositories that different
     * tenants use is left to an administrator of all tenants.
     */
    public void link(String repository, String source) {
        requireRepository(repository);
        requireRepository(source);
        requireLinkable(repository, source);
        store.link(repository, source);
        auditLogger.log("POST_RESTORE_SCRIPT_LINK", repository, "uses scripts of " + source);
    }

    /** Makes the repository use its own scripts again. */
    public void unlink(String repository) {
        requireRepository(repository);
        String source = store.sourceOf(repository)
                .orElseThrow(() -> new InvalidInputException("Repository '" + repository
                        + "' already uses its own scripts."));
        store.unlink(repository);
        auditLogger.log("POST_RESTORE_SCRIPT_UNLINK", repository, "no longer uses scripts of " + source);
    }

    private void requireLinkable(String repository, String source) {
        if (!linkable(repository, source)) {
            throw new AccessDeniedException("These repositories are used by different tenants; only an "
                    + "administrator with access to all tenants can link them.");
        }
    }

    private boolean linkable(String repository, String source) {
        return tenantEntitlements.bypass() || tenantEntitlements.sameDatabaseAudience(repository, source);
    }

    private List<String> linkCandidates(String repository) {
        return repositories().stream()
                .filter(candidate -> !candidate.equals(repository))
                .filter(candidate -> store.sourceOf(candidate).isEmpty())
                .filter(candidate -> linkable(repository, candidate))
                .toList();
    }

    /**
     * Whether the directories are also read by a repository the caller has no
     * access to, through configuration. Repositories linked to this one do not
     * count: the link was a decision to run this repository's scripts, and it
     * must not lock this repository's own admins out.
     */
    private boolean sharedOutsideTenants(List<String> sharedWith, List<String> followers) {
        List<String> shared = sharedWith.stream()
                .filter(other -> !followers.contains(other))
                .toList();
        return tenantEntitlements.filterDatabases(shared).size() != shared.size();
    }

    public PostRestoreScriptContent read(String repository, boolean mandatory, String filename) {
        requireRepository(repository);
        requireFilename(filename);
        return store.read(repository, mandatory, filename);
    }

    public PostRestoreScriptContent create(String repository, boolean mandatory, String filename, String content) {
        requireWritable(repository);
        requireFilename(filename);
        requireContent(content);
        PostRestoreScriptContent created = store.create(repository, mandatory, filename, content);
        auditLogger.log("POST_RESTORE_SCRIPT_CREATE", target(repository, mandatory, filename),
                created.fileSize() + " bytes");
        return created;
    }

    public PostRestoreScriptContent update(String repository, boolean mandatory, String filename,
                                           String content, Long expectedLastModified) {
        requireWritable(repository);
        requireFilename(filename);
        requireContent(content);
        if (expectedLastModified == null) {
            throw new InvalidInputException("lastModified is required.");
        }
        PostRestoreScriptContent updated = store.update(repository, mandatory, filename, content, expectedLastModified);
        auditLogger.log("POST_RESTORE_SCRIPT_UPDATE", target(repository, mandatory, filename),
                updated.fileSize() + " bytes");
        return updated;
    }

    public void delete(String repository, boolean mandatory, String filename) {
        requireWritable(repository);
        requireFilename(filename);
        store.delete(repository, mandatory, filename);
        auditLogger.log("POST_RESTORE_SCRIPT_DELETE", target(repository, mandatory, filename), null);
    }

    public void move(String repository, boolean mandatory, String filename,
                     boolean targetMandatory, String targetFilename) {
        requireWritable(repository);
        requireFilename(filename);
        requireFilename(targetFilename);
        store.move(repository, mandatory, filename, targetMandatory, targetFilename);
        auditLogger.log("POST_RESTORE_SCRIPT_MOVE", target(repository, mandatory, filename),
                "to " + type(targetMandatory) + "/" + targetFilename);
    }

    private void requireRepository(String repository) {
        if (repository == null || repository.isBlank()) {
            throw new InvalidInputException("repository parameter is required.");
        }
        reject(InputValidator.validateRepository(repository));
        tenantEntitlements.requireDatabaseAllowed(repository);
        // the same gates the repository list applies: the feature is on and the
        // repository is an allowed one with a script directory. Without them a
        // script could be planted while the screen is hidden.
        if (!store.enabled() || !store.repositories().contains(repository)) {
            throw new EntityNotFoundException("Resource not found.");
        }
    }

    /**
     * Script directories can be shared between repositories. A tenant's admin
     * must not change SQL that also runs on restores of a repository outside
     * their tenants.
     */
    private void requireWritable(String repository) {
        requireRepository(repository);
        Optional<String> source = store.sourceOf(repository);
        if (source.isPresent()) {
            throw new InvalidInputException("Repository '" + repository + "' uses the scripts of '"
                    + source.get() + "'; change them there.");
        }
        if (sharedOutsideTenants(store.sharedWith(repository), store.followersOf(repository))) {
            throw new AccessDeniedException(
                    "These scripts are shared with repositories outside your tenants and can only be changed "
                            + "by an administrator with access to all of them.");
        }
    }

    private static void requireFilename(String filename) {
        reject(InputValidator.validateScriptFilename(filename));
        // discovery matches "*.sql" case-sensitively: "x.SQL" would be saved but never listed or run
        if (!filename.endsWith(".sql")) {
            throw new InvalidInputException("Script filename must end with lower-case '.sql'.");
        }
    }

    private static void requireContent(String content) {
        reject(InputValidator.validateScriptContent(content));
    }

    private static void reject(Optional<String> error) {
        if (error.isPresent()) {
            throw new InvalidInputException(error.get());
        }
    }

    private static String target(String repository, boolean mandatory, String filename) {
        return repository + "/" + type(mandatory) + "/" + filename;
    }

    private static String type(boolean mandatory) {
        return mandatory ? "mandatory" : "optional";
    }
}
