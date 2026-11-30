package br.com.fzdevx.application.port;

import br.com.fzdevx.domain.model.PostRestoreScriptContent;
import br.com.fzdevx.domain.model.PostRestoreScriptListing;

import java.util.List;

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

    /** Other repositories configured with the same script directories as this one. */
    List<String> sharedWith(String repository);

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
