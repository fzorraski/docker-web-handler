package br.com.fzdevx.infrastructure.docker;

import br.com.fzdevx.domain.model.ContainerEvent;
import br.com.fzdevx.domain.model.PostRestoreScriptInfo;
import br.com.fzdevx.domain.shared.InputValidator;
import br.com.fzdevx.domain.shared.PsqlErrorCollector;
import br.com.fzdevx.application.port.DatabasePort;
import br.com.fzdevx.infrastructure.persistence.DatabaseService;
import br.com.fzdevx.infrastructure.persistence.PostRestoreScriptLinkStore;
import com.github.dockerjava.api.DockerClient;
import com.github.dockerjava.api.command.CreateContainerResponse;
import com.github.dockerjava.api.command.ExecCreateCmdResponse;
import com.github.dockerjava.api.command.InspectExecResponse;
import com.github.dockerjava.api.model.HostConfig;
import com.github.dockerjava.core.command.ExecStartResultCallback;
import io.quarkus.logging.Log;
import io.quarkus.runtime.Startup;
import jakarta.annotation.PostConstruct;
import jakarta.enterprise.context.ApplicationScoped;
import br.com.fzdevx.domain.model.RuntimeSettingKey;
import br.com.fzdevx.infrastructure.config.RuntimeSettingsService;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.Config;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Startup
@ApplicationScoped
public class PostRestoreScriptService {

    private static final String EPHEMERAL_LABEL = "docker-web-handler.ephemeral";
    private static final Pattern NUMERIC_PREFIX = Pattern.compile("^(\\d+)");

    @Inject
    Config config;

    @Inject
    DockerClient dockerClient;

    @Inject
    @ConfigProperty(name = "post-restore-scripts.enabled", defaultValue = "false")
    boolean featureEnabled;

    @Inject
    RuntimeSettingsService runtimeSettings;

    @Inject
    @ConfigProperty(name = "post-restore-scripts.on-failure", defaultValue = "stop")
    String onFailure;

    @Inject
    @ConfigProperty(name = "post-restore-scripts.dir", defaultValue = "data/scripts")
    String scriptsDir;

    @Inject
    PostRestoreScriptLinkStore links;

    public PostRestoreScriptService() {
    }

    /** For use outside the container; only the directory and discovery methods work. */
    public PostRestoreScriptService(Config config, PostRestoreScriptLinkStore links, String scriptsDir) {
        this.config = config;
        this.links = links;
        this.scriptsDir = scriptsDir;
    }

    /**
     * Refuses to start on an unknown {@code on-failure} value. Anything but the two
     * known words used to fall through every "stop" check and let a failed script
     * pass as success, so a typo here is a deployment error, not a preference.
     */
    @PostConstruct
    void validateConfiguration() {
        onFailure = normalizeOnFailure(onFailure);
    }

    static String normalizeOnFailure(String value) {
        String normalized = value == null ? "" : value.trim().toLowerCase();
        if (!normalized.equals("stop") && !normalized.equals("continue")) {
            throw new IllegalStateException("post-restore-scripts.on-failure must be 'stop' or 'continue', got '"
                    + value + "'. Refusing to start: with an unknown value a failed script could pass as success.");
        }
        return normalized;
    }

    public boolean isEnabled() {
        return featureEnabled;
    }

    /** Normalized: always {@code stop} or {@code continue}. Applies to optional scripts only. */
    public String getOnFailure() {
        // The property is the default (validated at startup, kept in the field); a value set in
        // the Settings tab was validated when it was saved.
        String override = runtimeSettings.overrideOf(RuntimeSettingKey.POST_RESTORE_SCRIPTS_ON_FAILURE);
        return override != null ? override : onFailure;
    }

    /**
     * Decides whether a failed script ends the run. A mandatory script always
     * does - it exists to strip production configuration out of the restored
     * data, and "always run" means "must succeed". An optional one follows
     * {@code on-failure}. Emits the event that explains the decision.
     */
    boolean stopAfterFailure(PostRestoreScriptInfo script, Consumer<ContainerEvent> eventSink) {
        if (script.isMandatory()) {
            eventSink.accept(ContainerEvent.error("Running Scripts",
                    "Mandatory script '" + script.getFilename() + "' failed: the restore cannot continue."));
            return true;
        }
        if ("continue".equals(getOnFailure())) {
            eventSink.accept(ContainerEvent.info("Running Scripts",
                    "Optional script '" + script.getFilename() + "' failed; continuing (on-failure=continue)."));
            return false;
        }
        return true;
    }

    public List<PostRestoreScriptInfo> discoverMandatoryScripts(String repository) {
        return discoverScripts(directory(repository, true), true);
    }

    public List<PostRestoreScriptInfo> discoverOptionalScripts(String repository) {
        return discoverScripts(directory(repository, false), false);
    }

    public List<PostRestoreScriptInfo> resolveScriptsToExecute(String repository,
                                                                List<String> selectedOptionalFilenames) {
        // the link is read once: both lists come from the same repository's directories
        Optional<String> source = links.sourceOf(repository);
        String owner = source.orElse(repository);
        Path mandatoryDir = ownDirectory(owner, true);
        Path optionalDir = ownDirectory(owner, false);
        if (source.isPresent() && !Files.isDirectory(mandatoryDir) && !Files.isDirectory(optionalDir)) {
            // a link to a repository that is gone must not turn into "no scripts":
            // the restored data would keep its production configuration
            throw new IllegalStateException("Repository '" + repository + "' uses the post-restore scripts of '"
                    + owner + "', which has no script directory. Fix the link in Database > Scripts.");
        }
        List<PostRestoreScriptInfo> result = new ArrayList<>(discoverScripts(mandatoryDir, true));

        if (selectedOptionalFilenames != null && !selectedOptionalFilenames.isEmpty()) {
            List<PostRestoreScriptInfo> allOptional = discoverScripts(optionalDir, false);
            for (String filename : selectedOptionalFilenames) {
                Optional<String> validationError = InputValidator.validateScriptFilename(filename);
                if (validationError.isPresent()) {
                    Log.warnf("Rejected script filename '%s': %s", filename, validationError.get());
                    continue;
                }
                allOptional.stream()
                        .filter(s -> s.getFilename().equals(filename))
                        .findFirst()
                        .ifPresent(result::add);
            }
        }

        result.sort(Comparator.comparingInt(PostRestoreScriptInfo::getSortOrder)
                .thenComparing(PostRestoreScriptInfo::getFilename));
        return result;
    }

    /** Runs the scripts in order; returns whether the restore may proceed afterwards. */
    public boolean executeScripts(List<PostRestoreScriptInfo> scripts,
                                   DatabasePort.PgConnectionInfo pgInfo,
                                   String targetDb,
                                   String pgImage,
                                   String repository,
                                   Consumer<ContainerEvent> eventSink,
                                   AtomicBoolean cancelled) {
        if (scripts.isEmpty()) {
            eventSink.accept(ContainerEvent.info("Running Scripts", "No post-restore scripts to execute."));
            return true;
        }

        eventSink.accept(ContainerEvent.info("Running Scripts",
                "Executing " + scripts.size() + " post-restore script(s)..."));

        boolean useDocker = !"none".equalsIgnoreCase(pgImage);
        // resolved once: copying and running must use the directories the scripts were listed from
        ScriptDirs dirs = dirsFor(scripts, repository);

        if (useDocker) {
            return executeViaDocker(scripts, pgInfo, targetDb, pgImage, dirs, eventSink, cancelled);
        } else {
            return executeLocally(scripts, pgInfo, targetDb, dirs, eventSink, cancelled);
        }
    }

    private boolean executeViaDocker(List<PostRestoreScriptInfo> scripts,
                                      DatabasePort.PgConnectionInfo pgInfo,
                                      String targetDb,
                                      String pgImage,
                                      ScriptDirs dirs,
                                      Consumer<ContainerEvent> eventSink,
                                      AtomicBoolean cancelled) {
        // Collect script directories to copy into the ephemeral container
        Path mandatoryDir = dirs.mandatory();
        Path optionalDir = dirs.optional();

        String containerId = null;
        try {
            eventSink.accept(ContainerEvent.info("Running Scripts", "Creating ephemeral script runner container..."));

            CreateContainerResponse container = dockerClient.createContainerCmd(pgImage)
                    .withCmd("tail", "-f", "/dev/null")
                    .withHostConfig(HostConfig.newHostConfig()
                            .withNetworkMode("host"))
                    .withLabels(Map.of(EPHEMERAL_LABEL, "true"))
                    .exec();

            containerId = container.getId();
            dockerClient.startContainerCmd(containerId).exec();

            // Create target directories before copying files
            ExecCreateCmdResponse mkdirExec = dockerClient.execCreateCmd(containerId)
                    .withCmd("mkdir", "-p", "/scripts/mandatory", "/scripts/optional")
                    .exec();
            dockerClient.execStartCmd(mkdirExec.getId()).exec(new ExecStartResultCallback())
                    .awaitCompletion();

            if (mandatoryDir != null && Files.isDirectory(mandatoryDir)) {
                dockerClient.copyArchiveToContainerCmd(containerId)
                        .withHostResource(mandatoryDir.toAbsolutePath().toString())
                        .withRemotePath("/scripts/mandatory/")
                        .withDirChildrenOnly(true)
                        .exec();
            }
            if (optionalDir != null && Files.isDirectory(optionalDir)) {
                dockerClient.copyArchiveToContainerCmd(containerId)
                        .withHostResource(optionalDir.toAbsolutePath().toString())
                        .withRemotePath("/scripts/optional/")
                        .withDirChildrenOnly(true)
                        .exec();
            }

            for (PostRestoreScriptInfo script : scripts) {
                if (cancelled.get()) {
                    eventSink.accept(ContainerEvent.error("Running Scripts", "Script execution cancelled."));
                    return false;
                }

                String scriptPath = resolveContainerScriptPath(script, dirs);
                eventSink.accept(ContainerEvent.info("Running Scripts",
                        "Running: " + script.getFilename() + "..."));

                ExecCreateCmdResponse exec = dockerClient.execCreateCmd(containerId)
                        .withCmd(psqlCommand(pgInfo, targetDb, scriptPath).toArray(String[]::new))
                        .withAttachStdout(true)
                        .withAttachStderr(true)
                        .withEnv(List.of("PGPASSWORD=" + pgInfo.password()))
                        .exec();

                PipedInputStream stdoutPipe = new PipedInputStream();
                PipedOutputStream stdoutSink = new PipedOutputStream(stdoutPipe);

                ExecStartResultCallback callback = dockerClient.execStartCmd(exec.getId())
                        .exec(new ExecStartResultCallback(stdoutSink, stdoutSink));

                PsqlErrorCollector errors = new PsqlErrorCollector();
                Thread outputReader = Thread.ofVirtual().start(() -> {
                    try (BufferedReader reader = new BufferedReader(new InputStreamReader(stdoutPipe))) {
                        String line;
                        while ((line = reader.readLine()) != null) {
                            errors.accept(line);
                            eventSink.accept(ContainerEvent.progress("Running Scripts", line, -1));
                        }
                    } catch (Exception e) {
                        Log.warnf("Error reading script output: %s", e.getMessage());
                    }
                });

                callback.awaitCompletion();
                stdoutSink.close();
                outputReader.join();

                InspectExecResponse inspectResponse = dockerClient.inspectExecCmd(exec.getId()).exec();
                Long exitCodeLong = inspectResponse.getExitCodeLong();
                int exitCode = exitCodeLong != null ? exitCodeLong.intValue() : -1;

                if (!reportScriptOutcome(script, targetDb, exitCode, errors, eventSink)
                        && stopAfterFailure(script, eventSink)) {
                    return false;
                }
            }

            return true;

        } catch (Exception e) {
            Log.errorf("Script execution failed: %s", e.getMessage());
            eventSink.accept(ContainerEvent.error("Running Scripts",
                    "Script execution failed: " + e.getMessage()));
            return false;
        } finally {
            if (containerId != null) {
                try {
                    dockerClient.stopContainerCmd(containerId).withTimeout(2).exec();
                } catch (Exception ignored) {}
                try {
                    dockerClient.removeContainerCmd(containerId).withForce(true).exec();
                    eventSink.accept(ContainerEvent.info("Running Scripts",
                            "Ephemeral script runner container removed."));
                } catch (Exception e) {
                    Log.warnf("Failed to remove ephemeral script container: %s", e.getMessage());
                }
            }
        }
    }

    private boolean executeLocally(List<PostRestoreScriptInfo> scripts,
                                    DatabasePort.PgConnectionInfo pgInfo,
                                    String targetDb,
                                    ScriptDirs dirs,
                                    Consumer<ContainerEvent> eventSink,
                                    AtomicBoolean cancelled) {
        for (PostRestoreScriptInfo script : scripts) {
            if (cancelled.get()) {
                eventSink.accept(ContainerEvent.error("Running Scripts", "Script execution cancelled."));
                return false;
            }

            Path scriptPath = resolveLocalScriptPath(script, dirs);
            if (scriptPath == null || !Files.exists(scriptPath)) {
                eventSink.accept(ContainerEvent.error("Running Scripts",
                        "Script file not found: " + script.getFilename()));
                if (stopAfterFailure(script, eventSink)) return false;
                continue;
            }

            eventSink.accept(ContainerEvent.info("Running Scripts",
                    "Running: " + script.getFilename() + "..."));

            try {
                ProcessBuilder pb = new ProcessBuilder(
                        psqlCommand(pgInfo, targetDb, scriptPath.toAbsolutePath().toString()));
                pb.environment().put("PGPASSWORD", pgInfo.password());
                pb.redirectErrorStream(true);

                Process process = pb.start();
                PsqlErrorCollector errors = new PsqlErrorCollector();
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream()))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        errors.accept(line);
                        eventSink.accept(ContainerEvent.progress("Running Scripts", line, -1));
                    }
                }

                int exitCode = process.waitFor();
                if (!reportScriptOutcome(script, targetDb, exitCode, errors, eventSink)
                        && stopAfterFailure(script, eventSink)) {
                    return false;
                }
            } catch (Exception e) {
                eventSink.accept(ContainerEvent.error("Running Scripts",
                        "Script '" + script.getFilename() + "' execution error: " + e.getMessage()));
                if (stopAfterFailure(script, eventSink)) return false;
            }
        }

        return true;
    }

    /**
     * The psql invocation shared by both runners. {@code ON_ERROR_STOP} makes the
     * first SQL error end the script with exit code 3; without it psql keeps
     * going and exits 0, which is how a failed cleanup once passed as success.
     */
    static List<String> psqlCommand(DatabasePort.PgConnectionInfo pgInfo, String targetDb, String scriptPath) {
        return List.of("psql",
                "-v", "ON_ERROR_STOP=1",
                "-h", pgInfo.host(),
                "-p", String.valueOf(pgInfo.port()),
                "-U", pgInfo.user(),
                "-d", targetDb,
                "-f", scriptPath);
    }

    /**
     * Reports one script's result with the PostgreSQL errors it printed, so the
     * event (and through it the audit reason) says what failed, not only the
     * exit code. Returns whether the script is considered successful.
     *
     * <p>A script fails when psql exits non-zero <em>or</em> when PostgreSQL
     * printed an error, whichever comes first. psql runs with ON_ERROR_STOP so
     * the first SQL error already ends it with exit code 3; the error-line check
     * is the safety net for anything that still slips through with exit 0, and
     * an error swallowed there is exactly how an unsanitized production copy
     * once went live as "homologation".</p>
     */
    boolean reportScriptOutcome(PostRestoreScriptInfo script, String targetDb, int exitCode,
                                PsqlErrorCollector errors, Consumer<ContainerEvent> eventSink) {
        String name = script.getFilename();
        if (exitCode == 0 && errors.isEmpty()) {
            eventSink.accept(ContainerEvent.info("Running Scripts",
                    "Script '" + name + "' completed successfully."));
            return true;
        }
        String headline = exitCode != 0
                ? "Script '" + name + "' failed with exit code " + exitCode
                : "Script '" + name + "' exited with code 0 but PostgreSQL reported errors, so it is treated as failed";
        String detail = errors.isEmpty()
                ? " (no PostgreSQL error line was printed; see the output above)."
                : ". PostgreSQL reported " + errors.summary();
        Log.errorf("Post-restore script '%s' failed on database '%s' (exit code %d)%s",
                name, targetDb, exitCode, detail);
        eventSink.accept(ContainerEvent.error("Running Scripts", headline + detail));
        return false;
    }

    private List<PostRestoreScriptInfo> discoverScripts(Path dir, boolean mandatory) {
        if (!Files.isDirectory(dir)) return new ArrayList<>();

        List<PostRestoreScriptInfo> scripts = new ArrayList<>();
        try (DirectoryStream<Path> stream = Files.newDirectoryStream(dir, "*.sql")) {
            for (Path file : stream) {
                if (!Files.isRegularFile(file)) continue;
                String filename = file.getFileName().toString();
                int sortOrder = extractSortOrder(filename);
                long fileSize = Files.size(file);
                PostRestoreScriptInfo info = new PostRestoreScriptInfo(filename, sortOrder, fileSize, mandatory);
                info.setDirectory(dir.toString());
                scripts.add(info);
            }
        } catch (Exception e) {
            Log.warnf("Failed to list scripts in %s: %s", dir, e.getMessage());
        }

        scripts.sort(Comparator.comparingInt(PostRestoreScriptInfo::getSortOrder)
                .thenComparing(PostRestoreScriptInfo::getFilename));
        return scripts;
    }

    private int extractSortOrder(String filename) {
        Matcher m = NUMERIC_PREFIX.matcher(filename);
        if (m.find()) {
            try {
                return Integer.parseInt(m.group(1));
            } catch (NumberFormatException e) {
                // a prefix too long for an int (e.g. a timestamp) must not abort the
                // listing: that would silently drop the scripts not yet enumerated
                return Integer.MAX_VALUE;
            }
        }
        return Integer.MAX_VALUE;
    }

    /**
     * The directory a restore of the repository reads its mandatory or optional
     * scripts from, whether or not it exists on disk yet. A repository linked
     * to another one reads that repository's directory.
     */
    public Path directory(String repository, boolean mandatory) {
        return ownDirectory(links.sourceOf(repository).orElse(repository), mandatory);
    }

    /**
     * The repository's own directory, ignoring any link. Writes always go here,
     * so a script saved for one repository can never land in another one's
     * directory, whatever happens to the links meanwhile. The explicit
     * {@code repository.post-restore-*-dir.<repo>} wins; without it the directory
     * follows the convention {@code <post-restore-scripts.dir>/<repo>/<type>}.
     */
    public Path ownDirectory(String repository, boolean mandatory) {
        String type = mandatory ? "mandatory" : "optional";
        return config.getOptionalValue("repository.post-restore-" + type + "-dir." + repository, String.class)
                .filter(v -> !v.isBlank())
                .map(Path::of)
                .orElseGet(() -> Path.of(scriptsDir, repository, type));
    }

    /** Whether databases can be restored for the repository at all (it has a PostgreSQL server). */
    public boolean hasDatabase(String repository) {
        return config.getOptionalValue("repository.pg-host." + repository, String.class)
                .filter(v -> !v.isBlank())
                .isPresent();
    }

    /** The two directories one run reads from, resolved once so every step agrees. */
    private record ScriptDirs(Path mandatory, Path optional) {
    }

    /**
     * The directories the given scripts were discovered in. Falls back to the
     * repository's current directory for a type none of the scripts carries.
     */
    private ScriptDirs dirsFor(List<PostRestoreScriptInfo> scripts, String repository) {
        return new ScriptDirs(discoveredIn(scripts, true).orElseGet(() -> directory(repository, true)),
                discoveredIn(scripts, false).orElseGet(() -> directory(repository, false)));
    }

    private Optional<Path> discoveredIn(List<PostRestoreScriptInfo> scripts, boolean mandatory) {
        return scripts.stream()
                .filter(script -> script.isMandatory() == mandatory && script.getDirectory() != null)
                .findFirst()
                .map(script -> Path.of(script.getDirectory()));
    }

    private String resolveContainerScriptPath(PostRestoreScriptInfo script, ScriptDirs dirs) {
        // a name present in both directories always runs the mandatory file
        if (Files.exists(dirs.mandatory().resolve(script.getFilename()))) {
            return "/scripts/mandatory/" + script.getFilename();
        }
        return "/scripts/optional/" + script.getFilename();
    }

    private Path resolveLocalScriptPath(PostRestoreScriptInfo script, ScriptDirs dirs) {
        Path p = dirs.mandatory().resolve(script.getFilename());
        if (Files.exists(p)) return p;
        p = dirs.optional().resolve(script.getFilename());
        if (Files.exists(p)) return p;
        return null;
    }
}
