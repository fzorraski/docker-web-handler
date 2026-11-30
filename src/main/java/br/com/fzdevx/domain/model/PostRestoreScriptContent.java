package br.com.fzdevx.domain.model;

/**
 * A post-restore script with its text. {@code lastModified} (epoch millis) is
 * handed back on save so an edit based on an outdated copy is refused.
 */
public record PostRestoreScriptContent(String filename, boolean mandatory, String content,
                                       long fileSize, long lastModified) {
}
