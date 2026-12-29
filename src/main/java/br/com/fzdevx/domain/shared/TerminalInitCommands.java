package br.com.fzdevx.domain.shared;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * The runtime-editable terminal init commands: one line per image, in the form
 * {@code <image short name>=<command>[;<command>...]}. A line with nothing after the
 * {@code =} is kept on purpose: it means "run nothing for this image", which switches off a
 * command configured through {@code terminal.init-command.<image>}.
 */
public final class TerminalInitCommands {

    public static final int MAX_IMAGES = 50;
    public static final int MAX_LINE_LENGTH = 500;

    private static final Pattern SHORT_NAME = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,127}");

    private TerminalInitCommands() {
    }

    /**
     * Image short name to its raw command sequence, in the order written. Lenient: it reads a
     * value that was validated when it was stored, so a malformed line is skipped, not fatal.
     */
    public static Map<String, String> parse(String text) {
        Map<String, String> commands = new LinkedHashMap<>();
        if (text == null) return commands;
        for (String line : text.split("\\R")) {
            int equals = line.indexOf('=');
            if (equals <= 0) continue;
            String name = ImageReference.shortName(line.substring(0, equals));
            if (name == null || name.isBlank()) continue;
            commands.put(name, line.substring(equals + 1).trim());
        }
        return commands;
    }

    /** The commands of one {@code ;}-separated sequence, trimmed, blanks dropped, in order. */
    public static List<String> split(String sequence) {
        if (sequence == null) return List.of();
        return Arrays.stream(sequence.split(";"))
                .map(String::trim)
                .filter(command -> !command.isEmpty())
                .toList();
    }

    /** An error message for text an admin typed, or empty when it can be stored. */
    public static Optional<String> validate(String text) {
        if (text == null) return Optional.of("Init commands are required.");
        Map<String, String> seen = new LinkedHashMap<>();
        for (String line : text.split("\\R")) {
            if (line.isBlank()) continue;
            if (line.length() > MAX_LINE_LENGTH) {
                return Optional.of("A line exceeds the maximum length of " + MAX_LINE_LENGTH + " characters.");
            }
            if (line.chars().anyMatch(c -> c < 0x20 || c == 0x7f)) {
                return Optional.of("Init commands must not contain control characters.");
            }
            int equals = line.indexOf('=');
            if (equals <= 0) {
                return Optional.of("Each line must be <image>=<command>[;<command>...]: '" + line.trim() + "'.");
            }
            String name = ImageReference.shortName(line.substring(0, equals));
            if (name == null || !SHORT_NAME.matcher(name).matches()) {
                return Optional.of("Invalid image name: '" + line.substring(0, equals).trim() + "'.");
            }
            if (seen.put(name, "") != null) {
                return Optional.of("Image '" + name + "' is listed more than once.");
            }
            if (seen.size() > MAX_IMAGES) {
                return Optional.of("At most " + MAX_IMAGES + " images can have init commands.");
            }
        }
        return Optional.empty();
    }

    /**
     * The canonical stored form of validated text: one {@code name=commands} line per image,
     * image references reduced to their short name. Empty when no line is left.
     */
    public static String normalize(String text) {
        return parse(text).entrySet().stream()
                .map(entry -> entry.getKey() + "=" + String.join(";", split(entry.getValue())))
                .collect(Collectors.joining("\n"));
    }
}
