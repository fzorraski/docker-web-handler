package br.com.fzdevx.domain.shared;

import java.util.Locale;

/**
 * Builds the name a file attached to the terminal gets inside the container: the client's own
 * name reduced to {@code [A-Za-z0-9._-]}, plus a suffix that keeps two uploads of the same file
 * apart. The result never needs shell quoting and never carries a path, so it is safe to type
 * into a prompt and to join onto the attachments directory.
 */
public final class AttachmentFilename {

    static final int MAX_STEM_LENGTH = 100;
    static final int MAX_EXTENSION_LENGTH = 16;
    static final String FALLBACK_STEM = "file";

    private AttachmentFilename() {}

    /**
     * @param original the filename sent by the client; may be null, blank, or a full path
     * @param suffix   a unique token chosen by the caller (already safe characters)
     * @return {@code <stem>-<suffix>[.<ext>]}
     */
    public static String forUpload(String original, String suffix) {
        String name = original == null ? "" : original;
        // Some browsers and every hand-made request can send a path: only the last segment counts.
        name = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        name = name.replaceAll("[^A-Za-z0-9._-]", "_");

        String stem = name;
        String extension = "";
        int dot = name.lastIndexOf('.');
        if (dot > 0 && isExtension(name.substring(dot + 1))) {
            stem = name.substring(0, dot);
            extension = "." + name.substring(dot + 1).toLowerCase(Locale.ROOT);
        }

        // No hidden files, no "-rf"-style names an agent or a shell could read as an option.
        stem = stem.replaceAll("^[._-]+", "").replaceAll("[._-]+$", "");
        if (stem.length() > MAX_STEM_LENGTH) stem = stem.substring(0, MAX_STEM_LENGTH);
        if (stem.isEmpty()) stem = FALLBACK_STEM;

        return stem + "-" + suffix + extension;
    }

    private static boolean isExtension(String candidate) {
        return !candidate.isEmpty() && candidate.length() <= MAX_EXTENSION_LENGTH
                && candidate.chars().allMatch(c -> (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9'));
    }
}
