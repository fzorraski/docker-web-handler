package br.com.fzdevx.application.port;

import br.com.fzdevx.domain.model.PostRestoreScriptContent;
import br.com.fzdevx.domain.model.PostRestoreScriptListing;

import java.util.List;
import java.util.Optional;

/**
 * Storage of the SQL scripts that run after a restore, one mandatory and one
 * optional set per repository. Inputs are expected to be validated by the caller.
 */
public interface PostRestoreScriptStore {

    /** Whether the post-restore scripts feature is switched on. */
    boolean enabled();

    /** Repositories that have at least one script directory configured. */
    List<String> repositories();

    PostRestoreScriptListing list(String repository);

    /** Other repositories that read the same script directories as this one. */
    List<String> sharedWith(String repository);

    /** The repository whose scripts this one uses, when it is linked. */
    Optional<String> sourceOf(String repository);

    /** The repositories linked to this one. */
    List<String> followersOf(String repository);

    /** Makes {@code repository} use the scripts of {@code source} instead of its own. */
    void link(String repository, String source);

    /** Makes the repository use its own scripts again. */
    void unlink(String repository);

    PostRestoreScriptContent read(String repository, boolean mandatory, String filename);

    /** Fails when a script with that name already exists in the same set. */
    PostRestoreScriptContent create(String repository, boolean mandatory, String filename, String content);

    /** Fails when the script changed since {@code expectedLastModified} was read. */
    PostRestoreScriptContent update(String repository, boolean mandatory, String filename,
                                    String content, long expectedLastModified);

    void delete(String repository, boolean mandatory, String filename);

    /** Renames a script and/or moves it between the mandatory and optional sets. */
    void move(String repository, boolean mandatory, String filename,
              boolean targetMandatory, String targetFilename);
}
