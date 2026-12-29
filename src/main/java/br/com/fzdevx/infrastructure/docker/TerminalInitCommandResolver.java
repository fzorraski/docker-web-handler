package br.com.fzdevx.infrastructure.docker;

import br.com.fzdevx.domain.shared.ImageReference;
import br.com.fzdevx.domain.shared.TerminalInitCommands;
import br.com.fzdevx.infrastructure.config.RuntimeSettingsService;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.Config;

import java.util.List;
import java.util.Map;

/**
 * Resolves the optional initial command(s) to auto-run when a terminal connects,
 * keyed by the container image's short name (last path segment, tag/digest stripped).
 *
 * <p>Configuration key: {@code terminal.init-command.<image-short-name>}. The value is a
 * sequence of commands separated by {@code ';'} that are run in order on connect. A
 * missing or empty value means no command is sent.
 *
 * <p>A line for the image in the runtime setting {@code terminalInitCommands} wins over the
 * property, an empty one included: that is how an admin switches a configured command off
 * without a restart.
 */
@ApplicationScoped
public class TerminalInitCommandResolver {

    static final String KEY_PREFIX = "terminal.init-command.";

    @Inject
    Config config;

    @Inject
    RuntimeSettingsService runtimeSettings;

    /**
     * Returns the ordered list of commands to run for the given image, or an empty list
     * when none is configured.
     */
    public List<String> resolve(String image) {
        String shortName = ImageReference.shortName(image);
        if (shortName == null || shortName.isBlank()) {
            return List.of();
        }
        Map<String, String> runtime = runtimeSettings.getTerminalInitCommandOverrides();
        String raw = runtime.containsKey(shortName)
                ? runtime.get(shortName)
                : config.getOptionalValue(KEY_PREFIX + shortName, String.class).orElse("");
        return TerminalInitCommands.split(raw);
    }
}
