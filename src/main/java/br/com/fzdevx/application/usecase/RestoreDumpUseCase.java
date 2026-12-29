package br.com.fzdevx.application.usecase;

import br.com.fzdevx.domain.model.ContainerEvent;
import br.com.fzdevx.domain.model.DatabaseDump;
import br.com.fzdevx.domain.model.DatabaseSnapshot;
import br.com.fzdevx.domain.model.PostRestoreScriptInfo;
import br.com.fzdevx.domain.shared.PsqlErrorCollector;
import br.com.fzdevx.application.dto.RestoreDumpRequest;
import br.com.fzdevx.infrastructure.persistence.DatabaseService;
import br.com.fzdevx.application.port.AuditLogger;
import br.com.fzdevx.application.port.DatabasePort;
import br.com.fzdevx.application.port.ManagedDatabaseRepository;
import br.com.fzdevx.domain.model.ManagedDatabase;
import br.com.fzdevx.infrastructure.persistence.DumpStorageService;
import br.com.fzdevx.infrastructure.docker.MigrationService;
import br.com.fzdevx.infrastructure.docker.PostRestoreScriptService;
import br.com.fzdevx.infrastructure.persistence.ResourceCounterService;
import br.com.fzdevx.infrastructure.persistence.SnapshotStorageService;
import br.com.fzdevx.domain.shared.InputValidator;
import com.github.dockerjava.api.DockerClient;
import com.github.dockerjava.api.command.CreateContainerResponse;
import com.github.dockerjava.api.command.ExecCreateCmdResponse;
import com.github.dockerjava.api.command.InspectExecResponse;
import com.github.dockerjava.api.model.HostConfig;
import com.github.dockerjava.api.model.PullResponseItem;
import com.github.dockerjava.core.command.ExecStartResultCallback;
import com.github.dockerjava.core.command.PullImageResultCallback;
import io.quarkus.logging.Log;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.function.Consumer;

@ApplicationScoped
public class RestoreDumpUseCase {

    @Inject
    DumpStorageService dumpStorageService;

    @Inject
    AuditLogger auditLogger;

    @Inject
    DatabaseService databaseService;

    @Inject
    PostRestoreScriptService postRestoreScriptService;

    @Inject
    MigrationService migrationService;

    @Inject
    SnapshotStorageService snapshotStorageService;

    @Inject
    DockerClient dockerClient;

    @Inject
    ResourceCounterService resourceCounterService;

    @Inject
    ManagedDatabaseRepository managedDatabaseRepository;

    @Inject
    ListManagedDatabasesUseCase listManagedDatabasesUseCase;

    @Inject
    br.com.fzdevx.infrastructure.config.ActorResolver actorResolver;

    @Inject
    br.com.fzdevx.infrastructure.config.DatabaseDeletionPolicy deletionPolicy;

    public static final String EPHEMERAL_LABEL = "docker-web-handler.ephemeral";
    private static final long PROGRESS_THROTTLE_MS = 200;

    private static final Pattern WARNINGS_IGNORED_PATTERN =
            Pattern.compile("errors ignored on restore:\\s*(\\d+)");

    record OutputMonitorResult(int lineCount, int warningsIgnored, PsqlErrorCollector errors,
                               List<String> outputTail) {}

    private static final int OUTPUT_TAIL_LINES = 5;

    /**
     * Starts reader and reporter threads that drain an InputStream and send throttled SSE progress.
     * Call {@code awaitCompletion()} after the data source finishes to join both threads.
     */
    record OutputMonitor(Thread reader, Thread reporter,
                                 AtomicInteger lineCount, AtomicInteger warningsIgnored,
                                 PsqlErrorCollector errors, java.util.ArrayDeque<String> tail) {
        OutputMonitorResult awaitCompletion(Consumer<ContainerEvent> eventSink, String stepName)
                throws InterruptedException {
            reader.join();
            reporter.interrupt();
            reporter.join(2000);
            eventSink.accept(ContainerEvent.progress(stepName,
                    "Restore output finished (" + lineCount.get() + " lines).", -1));
            List<String> tailCopy;
            synchronized (tail) {
                tailCopy = List.copyOf(tail);
            }
            return new OutputMonitorResult(lineCount.get(), warningsIgnored.get(), errors, tailCopy);
        }
    }

    OutputMonitor startOutputMonitor(InputStream input, String stepName,
                                              Consumer<ContainerEvent> eventSink) {
        AtomicInteger warningsIgnored = new AtomicInteger(0);
        AtomicInteger lineCount = new AtomicInteger(0);
        AtomicReference<String> lastLine = new AtomicReference<>("");
        PsqlErrorCollector errors = new PsqlErrorCollector();
        java.util.ArrayDeque<String> tail = new java.util.ArrayDeque<>(OUTPUT_TAIL_LINES);

        Thread outputReader = Thread.ofVirtual().start(() -> {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(input))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    lineCount.incrementAndGet();
                    lastLine.set(line);
                    errors.accept(line);
                    synchronized (tail) {
                        if (tail.size() == OUTPUT_TAIL_LINES) tail.removeFirst();
                        tail.addLast(line);
                    }
                    // the throttled reporter below only shows the latest line, which
                    // would bury an error under the "Command was: ..." that follows it
                    if (PsqlErrorCollector.isErrorOrContextLine(line)) {
                        eventSink.accept(ContainerEvent.progress(stepName, line, -1));
                    }
                    Matcher m = WARNINGS_IGNORED_PATTERN.matcher(line);
                    if (m.find()) {
                        warningsIgnored.set(Integer.parseInt(m.group(1)));
                    }
                }
            } catch (Exception e) {
                Log.warnf("Error reading %s output: %s", stepName, e.getMessage());
            }
        });

        Thread progressReporter = Thread.ofVirtual().start(() -> {
            try {
                int lastReported = 0;
                while (outputReader.isAlive()) {
                    Thread.sleep(PROGRESS_THROTTLE_MS);
                    int count = lineCount.get();
                    if (count > lastReported) {
                        lastReported = count;
                        eventSink.accept(ContainerEvent.progress(stepName,
                                lastLine.get() + "  (" + count + " lines processed)", -1));
                    }
                }
            } catch (InterruptedException ignored) {
            }
        });

        return new OutputMonitor(outputReader, progressReporter, lineCount, warningsIgnored, errors, tail);
    }

    /**
     * {@code errorSummary} is what PostgreSQL printed (see {@link PsqlErrorCollector#summary()}),
     * or null; {@code outputTail} holds the last output lines for when no error line was recognised.
     */
    record RestoreResult(int exitCode, int warningsIgnored, String errorSummary, List<String> outputTail) {
        RestoreResult(int exitCode, int warningsIgnored) {
            this(exitCode, warningsIgnored, null, List.of());
        }
        RestoreResult(int exitCode, int warningsIgnored, String errorSummary) {
            this(exitCode, warningsIgnored, errorSummary, List.of());
        }

        /** The most useful explanation available, phrased to follow "exited with code N". */
        String failureDetail() {
            if (errorSummary != null) return ". PostgreSQL reported " + errorSummary;
            if (outputTail != null && !outputTail.isEmpty()) {
                return ". No error line was recognised; last output: " + String.join(" | ", outputTail);
            }
            return ". No output was captured.";
        }
    }

    /**
     * A restore currently running, as shown in the "restore in progress" banner.
     *
     * <p>{@code startedBy} is the username that triggered it, "system" for a
     * scheduler-driven run, or null with RBAC off; {@code tenantId} is the
     * tenant the restore belongs to, or null when it belongs to none. Both are
     * attribution only - the banner lists every active restore regardless of
     * who started it, because a restore also means the target database is
     * busy.</p>
     */
    public record ActiveRestoreInfo(String repository, String targetDatabase, String dumpFilename,
                                    String startedBy, String tenantId) {

        /** Copy without the actor, for callers lacking the AUDIT_VIEW permission. */
        public ActiveRestoreInfo withoutStartedBy() {
            return new ActiveRestoreInfo(repository, targetDatabase, dumpFilename, null, tenantId);
        }
    }

    static class RestoreContext {
        final ActiveRestoreInfo info;
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        volatile String ephemeralContainerId;
        volatile Process localProcess;

        RestoreContext(ActiveRestoreInfo info) {
            this.info = info;
        }
    }

    private final ConcurrentHashMap<String, RestoreContext> activeRestores = new ConcurrentHashMap<>();

    public List<ActiveRestoreInfo> getActiveRestores() {
        return activeRestores.values().stream().map(ctx -> ctx.info).toList();
    }

    public boolean cancel(String repository, String targetDatabase) {
        String lockKey = repository + ":" + targetDatabase;
        RestoreContext ctx = activeRestores.get(lockKey);
        if (ctx == null) return false;

        ctx.cancelled.set(true);

        if (ctx.ephemeralContainerId != null) {
            try {
                dockerClient.stopContainerCmd(ctx.ephemeralContainerId).withTimeout(2).exec();
            } catch (Exception ignored) {
            }
        }

        if (ctx.localProcess != null) {
            ctx.localProcess.destroyForcibly();
        }

        return true;
    }

    public boolean execute(RestoreDumpRequest request, Consumer<ContainerEvent> callerSink) {
        // the last ERROR sent is the reason recorded when an unfinished restore is audited
        AtomicReference<String> lastError = new AtomicReference<>();
        final Consumer<ContainerEvent> eventSink = event -> {
            if (event.getType() == ContainerEvent.EventType.ERROR) {
                lastError.set(event.getMessage());
            }
            callerSink.accept(event);
        };
        boolean isSnapshot = request.getSnapshotId() != null && !request.getSnapshotId().isBlank();
        String sourceId = isSnapshot ? request.getSnapshotId() : request.getDumpId();

        eventSink.accept(ContainerEvent.info("Validating", "Validating restore request..."));

        Optional<String> uuidError = InputValidator.validateUuid(sourceId);
        if (uuidError.isPresent()) {
            eventSink.accept(ContainerEvent.error("Validating", uuidError.get()));
            return false;
        }

        Optional<String> repoError = InputValidator.validateRepository(request.getRepository());
        if (repoError.isPresent()) {
            eventSink.accept(ContainerEvent.error("Validating", repoError.get()));
            return false;
        }

        Optional<String> dbError = InputValidator.validateDatabaseName(request.getTargetDatabase());
        if (dbError.isPresent()) {
            eventSink.accept(ContainerEvent.error("Validating", dbError.get()));
            return false;
        }

        if (!databaseService.hasDatabaseConfig(request.getRepository())) {
            eventSink.accept(ContainerEvent.error("Validating",
                    "No database configuration found for repository: " + request.getRepository()));
            return false;
        }

        // Validate migration parameters if provided
        if (request.getMigrationMode() != null && !request.getMigrationMode().isBlank()) {
            Optional<String> modeError = InputValidator.validateMigrationMode(request.getMigrationMode());
            if (modeError.isPresent()) {
                eventSink.accept(ContainerEvent.error("Validating", modeError.get()));
                return false;
            }
            if (!migrationService.isEnabled()) {
                eventSink.accept(ContainerEvent.error("Validating", "Database migration feature is not enabled."));
                return false;
            }
            if ("MANUAL".equals(request.getMigrationMode())) {
                Optional<String> sqlError = InputValidator.validateMigrationSql(request.getMigrationSql());
                if (sqlError.isPresent()) {
                    eventSink.accept(ContainerEvent.error("Validating", sqlError.get()));
                    return false;
                }
            } else if ("API".equals(request.getMigrationMode())) {
                Optional<String> srcError = InputValidator.validateVersion(request.getMigrationSourceVersion());
                if (srcError.isPresent()) {
                    eventSink.accept(ContainerEvent.error("Validating", "Source version: " + srcError.get()));
                    return false;
                }
                Optional<String> tgtError = InputValidator.validateVersion(request.getMigrationTargetVersion());
                if (tgtError.isPresent()) {
                    eventSink.accept(ContainerEvent.error("Validating", "Target version: " + tgtError.get()));
                    return false;
                }
                if (!migrationService.isApiAvailable(request.migrationRepositoryOrOwn())) {
                    eventSink.accept(ContainerEvent.error("Validating",
                            "No migration API URL configured for repository: " + request.migrationRepositoryOrOwn()));
                    return false;
                }
            }
        }

        // Resolve source: dump or snapshot
        DatabaseDump dump = null;
        DatabaseSnapshot snapshot = null;
        String displayName;
        if (isSnapshot) {
            Optional<DatabaseSnapshot> snapOpt = snapshotStorageService.findById(request.getSnapshotId());
            if (snapOpt.isEmpty()) {
                eventSink.accept(ContainerEvent.error("Validating", "Snapshot not found: " + request.getSnapshotId()));
                return false;
            }
            snapshot = snapOpt.get();
            displayName = snapshot.getLabel() != null && !snapshot.getLabel().isBlank()
                    ? snapshot.getLabel() : "snapshot-" + snapshot.getSourceDatabaseName();
            // Create a synthetic dump for the restore methods (reuse format mapping)
            dump = new DatabaseDump();
            dump.setFormat(snapshot.getFormat() == DatabaseSnapshot.Format.SQL
                    ? DatabaseDump.Format.SQL : DatabaseDump.Format.CUSTOM);
            dump.setOriginalFilename(displayName);
        } else {
            Optional<DatabaseDump> dumpOpt = dumpStorageService.findById(request.getDumpId());
            if (dumpOpt.isEmpty()) {
                eventSink.accept(ContainerEvent.error("Validating", "Dump not found: " + request.getDumpId()));
                return false;
            }
            dump = dumpOpt.get();
            displayName = dump.getOriginalFilename();
        }

        final DatabaseDump dumpFinal = dump;
        final DatabaseSnapshot snapshotFinal = snapshot;

        // Concurrency check
        String lockKey = request.getRepository() + ":" + request.getTargetDatabase();
        // resolved here, not at prepare time: the SSE stream carries the session
        // cookie too, and a scheduler-driven run has no request scope at all
        RestoreContext ctx = new RestoreContext(new ActiveRestoreInfo(
                request.getRepository(), request.getTargetDatabase(), displayName,
                actorResolver.usernameOrSystem(), request.getTenantId()));
        if (activeRestores.putIfAbsent(lockKey, ctx) != null) {
            eventSink.accept(ContainerEvent.error("Validating",
                    "A restore is already in progress for " + request.getTargetDatabase()
                            + " on repository " + request.getRepository() + ". Please wait."));
            return false;
        }

        Path tempFile = null;
        boolean databaseCreated = false;
        // true once the restore command is launched: from here on the target holds
        // (part of) the source's raw data and must not survive an unfinished run
        boolean dataLanded = false;
        // true once the post-restore scripts have run (or there were none to run)
        boolean sanitized = false;
        boolean completed = false;
        try {
            eventSink.accept(ContainerEvent.info("Validating", "Validation passed."));

            if (ctx.cancelled.get()) {
                eventSink.accept(ContainerEvent.error("Preparing", "Restore cancelled by user."));
                return false;
            }
            eventSink.accept(ContainerEvent.info("Preparing", "Decompressing file..."));
            if (isSnapshot) {
                tempFile = snapshotStorageService.prepareForRestore(snapshotFinal);
            } else {
                tempFile = dumpStorageService.prepareForRestore(dump);
            }
            eventSink.accept(ContainerEvent.info("Preparing", "File ready."));

            if (ctx.cancelled.get()) {
                eventSink.accept(ContainerEvent.error("Creating Database", "Restore cancelled by user."));
                return false;
            }
            boolean databaseExisted = databaseService.databaseExists(request.getRepository(), request.getTargetDatabase());
            // a --clean restore into an existing database destroys its contents, so
            // it is fenced like deletion; checked here rather than at prepare time so
            // every door (restore dialog, container creation, CI) hits the same rules
            if (databaseExisted) {
                switch (deletionPolicy.overwriteVerdict(request.getRepository(), request.getTargetDatabase())) {
                    case PROTECTED -> {
                        eventSink.accept(ContainerEvent.error("Validating",
                                "Database '" + request.getTargetDatabase() + "' is protected and cannot be"
                                        + " overwritten. Remove its protection first."));
                        return false;
                    }
                    case NOT_OWNER -> {
                        eventSink.accept(ContainerEvent.error("Validating",
                                "Database '" + request.getTargetDatabase() + "' already exists and restoring would"
                                        + " overwrite it. You can only overwrite databases you created."));
                        return false;
                    }
                    case ALLOWED -> { }
                }
            }
            if (request.isCreateDatabase()) {
                eventSink.accept(ContainerEvent.info("Creating Database",
                        "Creating database '" + request.getTargetDatabase() + "'..."));
                if (databaseExisted) {
                    eventSink.accept(ContainerEvent.info("Creating Database",
                            "Database already exists, skipping creation."));
                } else {
                    databaseService.createDatabase(request.getRepository(), request.getTargetDatabase(),
                            request.getTenantId());
                    databaseCreated = true;
                    eventSink.accept(ContainerEvent.info("Creating Database", "Database created."));
                }
            } else {
                eventSink.accept(ContainerEvent.info("Creating Database", "Skipping database creation."));
            }

            if (ctx.cancelled.get()) {
                eventSink.accept(ContainerEvent.error("Restoring", "Restore cancelled by user."));
                return false;
            }
            if (databaseExisted) {
                eventSink.accept(ContainerEvent.info("Restoring",
                        "Database already exists. Existing data will be overwritten."));
            }
            eventSink.accept(ContainerEvent.info("Restoring",
                    "Restoring dump '" + dump.getOriginalFilename() + "' into '" + request.getTargetDatabase() + "'..."));

            String pgImage = databaseService.getContainerImage(request.getRepository());
            DatabasePort.PgConnectionInfo pgInfo = databaseService.getConnectionInfo(request.getRepository());

            dataLanded = true;
            RestoreResult result = runRestore(dump, tempFile, pgInfo, request.getTargetDatabase(),
                    pgImage, eventSink, ctx, databaseExisted);

            if (ctx.cancelled.get()) {
                eventSink.accept(ContainerEvent.error("Restoring", "Restore cancelled by user."));
                return false;
            }

            if (result.exitCode() != 0) {
                boolean isNonFatalWarning = dump.getFormat() != DatabaseDump.Format.SQL
                        && result.exitCode() == 1 && result.warningsIgnored() > 0;
                if (isNonFatalWarning) {
                    eventSink.accept(ContainerEvent.info("Restoring",
                            "Restore completed with " + result.warningsIgnored()
                                    + " non-fatal warning(s) ignored."));
                } else {
                    String detail = result.failureDetail();
                    Log.errorf("Restore of '%s' into '%s' exited with code %d%s",
                            dump.getOriginalFilename(), request.getTargetDatabase(), result.exitCode(), detail);
                    eventSink.accept(ContainerEvent.error("Restoring",
                            "Restore process exited with code " + result.exitCode() + detail));
                    return false;
                }
            }

            eventSink.accept(ContainerEvent.info("Restoring",
                    "Dump '" + dump.getOriginalFilename() + "' restored into '"
                            + request.getTargetDatabase() + "'."));

            if (postRestoreScriptService.isEnabled()) {
                List<PostRestoreScriptInfo> scripts = postRestoreScriptService.resolveScriptsToExecute(
                        request.getRepository(), request.getSelectedOptionalScripts());
                if (!scripts.isEmpty()) {
                    if (ctx.cancelled.get()) {
                        eventSink.accept(ContainerEvent.error("Running Scripts", "Restore cancelled by user."));
                        return false;
                    }
                    boolean scriptsOk = postRestoreScriptService.executeScripts(
                            scripts, pgInfo, request.getTargetDatabase(), pgImage,
                            request.getRepository(), eventSink, ctx.cancelled);
                    if (!scriptsOk) {
                        return false;
                    }
                }
            }
            sanitized = true;

            if (request.getMigrationMode() != null && !request.getMigrationMode().isBlank()
                    && migrationService.isEnabled()) {
                if (ctx.cancelled.get()) {
                    eventSink.accept(ContainerEvent.error("Running Migration", "Restore cancelled by user."));
                    return false;
                }

                boolean migrationOk = migrationService.orchestrateMigration(
                        request.getMigrationMode(), request.getMigrationSql(),
                        request.getMigrationSourceVersion(), request.getMigrationTargetVersion(),
                        request.migrationRepositoryOrOwn(),
                        request.getRepository(), request.getTargetDatabase(), pgImage,
                        pgInfo, eventSink, ctx.cancelled);
                if (!migrationOk) {
                    return false;
                }
            }

            // Track usage on successful restore
            if (isSnapshot) {
                snapshotStorageService.markUsed(request.getSnapshotId());
            } else {
                dumpStorageService.markUsed(request.getDumpId());
            }
            resourceCounterService.increment(ResourceCounterService.RESTORES);

            // Track app-level usage and restore info for managed databases
            try {
                Instant restoredAt = Instant.now();
                // targeted mutation - never clobbers concurrent protect/tenant edits
                String restoredBy = actorResolver.usernameOrSystem();
                java.util.function.Consumer<ManagedDatabase> stamp = md -> {
                    md.setAppLastUsedAt(restoredAt);
                    md.setLastRestoredFrom(displayName);
                    md.setLastRestoredAt(restoredAt);
                    md.setLastRestoredBy(restoredBy);
                };
                boolean updated = managedDatabaseRepository.update(
                        request.getRepository(), request.getTargetDatabase(), stamp);
                if (!updated) {
                    ManagedDatabase md = new ManagedDatabase(request.getRepository(), request.getTargetDatabase());
                    stamp.accept(md);
                    managedDatabaseRepository.save(md);
                }
                listManagedDatabasesUseCase.invalidateCache(request.getRepository());
            } catch (Exception ignored) {
                // Non-critical: don't fail the restore if tracking fails
            }

            auditLogger.log("DATABASE_RESTORE", request.getTargetDatabase(), "source=" + displayName);
            completed = true;
            return true;

        } catch (Exception e) {
            if (ctx.cancelled.get()) {
                eventSink.accept(ContainerEvent.error("Restoring", "Restore cancelled by user."));
            } else {
                Log.errorf("Restore failed: %s", e.getMessage());
                eventSink.accept(ContainerEvent.error("Restoring", "Restore failed: " + e.getMessage()));
            }
            return false;
        } finally {
            if (!completed) {
                discardUnfinishedRestore(request, displayName, databaseCreated, dataLanded, sanitized,
                        ctx.cancelled.get(), lastError.get(), eventSink);
            }
            activeRestores.remove(lockKey);
            dumpStorageService.cleanupTempFile(tempFile);
        }
    }

    /**
     * A restore that did not run to completion must not leave its target behind.
     *
     * <p>Once the dump has landed (or the database was created for it) the target
     * holds a raw copy of the source - production integrations, endpoints and
     * credentials included - that the mandatory post-restore scripts never
     * sanitized. Left in place, it shows up in the "existing database" list, a
     * path where no script ever runs, and the next container silently talks to
     * production. So the database is dropped whether the run failed or was
     * cancelled, and the outcome is audited either way: a restore that touched a
     * database is a restore, even when it did not finish.</p>
     *
     * <p>Once the scripts have run the data is safe, so a later failure (the
     * optional migration) keeps the database - except for a cancelled run that
     * created it, which never leaves a half-made database behind.</p>
     */
    private void discardUnfinishedRestore(RestoreDumpRequest request, String source,
                                          boolean databaseCreated, boolean dataLanded, boolean sanitized,
                                          boolean cancelled, String reason,
                                          Consumer<ContainerEvent> eventSink) {
        String repository = request.getRepository();
        String database = request.getTargetDatabase();
        String why = cancelled ? "was cancelled" : "failed";

        String outcome;
        if (!databaseCreated && !dataLanded) {
            outcome = "untouched";
        } else if (sanitized && !(cancelled && databaseCreated)) {
            outcome = "kept";
            eventSink.accept(ContainerEvent.info("Restoring",
                    "Database '" + database + "' kept: the post-restore scripts had already completed;"
                            + " only the migration did not."));
        } else {
            try {
                databaseService.dropDatabase(repository, database);
                outcome = "dropped";
                eventSink.accept(ContainerEvent.info("Restoring",
                        "Dropped database '" + database + "': the restore " + why
                                + " before the post-restore scripts completed, so it held unsanitized data."));
                try {
                    managedDatabaseRepository.delete(repository, database);
                    listManagedDatabasesUseCase.invalidateCache(repository);
                } catch (Exception e) {
                    Log.warnf("Failed to remove metadata of dropped database '%s': %s", database, e.getMessage());
                }
            } catch (Exception e) {
                outcome = "drop-failed";
                Log.errorf("Database '%s' on '%s' could not be dropped after the restore %s and still holds"
                        + " unsanitized data from '%s': %s", database, repository, why, source, e.getMessage());
                eventSink.accept(ContainerEvent.error("Restoring",
                        "Failed to drop database '" + database + "' after the restore " + why + ": "
                                + e.getMessage() + ". It still contains UNSANITIZED data from '" + source
                                + "' - drop it manually before anyone uses it."));
            }
        }

        auditLogger.log(cancelled ? "DATABASE_RESTORE_CANCELLED" : "DATABASE_RESTORE_FAILED", database,
                "source=" + source + "; repository=" + repository + "; database=" + outcome
                        + (reason != null ? "; reason=" + reason : ""));
    }

    /** Dispatches to the docker-driven or local restore; package-private so tests can stub the heavy part. */
    RestoreResult runRestore(DatabaseDump dump, Path dumpFile,
                             DatabasePort.PgConnectionInfo pgInfo,
                             String targetDatabase, String pgImage,
                             Consumer<ContainerEvent> eventSink,
                             RestoreContext ctx,
                             boolean databaseExisted) throws Exception {
        if (!"none".equalsIgnoreCase(pgImage)) {
            return executeDockerRestore(dump, dumpFile, pgInfo, targetDatabase, pgImage, eventSink, ctx, databaseExisted);
        }
        return executeLocalRestore(dump, dumpFile, pgInfo, targetDatabase, eventSink, ctx, databaseExisted);
    }

    private RestoreResult executeDockerRestore(DatabaseDump dump, Path dumpFile,
                                     DatabasePort.PgConnectionInfo pgInfo,
                                     String targetDatabase, String image,
                                     Consumer<ContainerEvent> eventSink,
                                     RestoreContext ctx,
                                     boolean databaseExisted) throws Exception {
        // Pull image if needed
        eventSink.accept(ContainerEvent.info("Restoring", "Pulling image '" + image + "'..."));
        dockerClient.pullImageCmd(image)
                .exec(new PullImageResultCallback() {
                    @Override
                    public void onNext(PullResponseItem item) {
                        super.onNext(item);
                        if (item.getStatus() != null) {
                            String msg = item.getId() != null
                                    ? item.getId() + ": " + item.getStatus()
                                    : item.getStatus();
                            eventSink.accept(ContainerEvent.progress("Restoring", msg, -1));
                        }
                    }
                })
                .awaitCompletion();

        if (ctx.cancelled.get()) return new RestoreResult(-1, 0);

        // Create ephemeral container with host network (to reach PG server)
        eventSink.accept(ContainerEvent.info("Restoring", "Creating ephemeral restore container..."));
        CreateContainerResponse container = dockerClient.createContainerCmd(image)
                .withCmd("tail", "-f", "/dev/null")
                .withHostConfig(HostConfig.newHostConfig().withNetworkMode("host"))
                .withLabels(Map.of(EPHEMERAL_LABEL, "true"))
                .exec();

        String containerId = container.getId();
        ctx.ephemeralContainerId = containerId;
        try {
            dockerClient.startContainerCmd(containerId).exec();

            if (ctx.cancelled.get()) return new RestoreResult(-1, 0);

            // Copy dump file into the ephemeral container to avoid stdin/stdout multiplexing deadlock
            String containerPath = "/restore/" + dumpFile.getFileName().toString();
            ExecCreateCmdResponse mkdirExec = dockerClient.execCreateCmd(containerId)
                    .withCmd("mkdir", "-p", "/restore")
                    .exec();
            dockerClient.execStartCmd(mkdirExec.getId()).exec(new ExecStartResultCallback())
                    .awaitCompletion();
            dockerClient.copyArchiveToContainerCmd(containerId)
                    .withHostResource(dumpFile.toAbsolutePath().toString())
                    .withRemotePath("/restore/")
                    .exec();

            // Clean existing data when restoring SQL format to an existing database
            if (databaseExisted && dump.getFormat() == DatabaseDump.Format.SQL) {
                if (ctx.cancelled.get()) return new RestoreResult(-1, 0);
                eventSink.accept(ContainerEvent.info("Restoring", "Clearing existing schema..."));
                ExecCreateCmdResponse cleanExec = dockerClient.execCreateCmd(containerId)
                        .withCmd("psql", "-h", pgInfo.host(), "-p", String.valueOf(pgInfo.port()),
                                "-U", pgInfo.user(), "-d", targetDatabase,
                                "-c", "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO PUBLIC;")
                        .withEnv(List.of("PGPASSWORD=" + pgInfo.password()))
                        .exec();
                dockerClient.execStartCmd(cleanExec.getId())
                        .exec(new ExecStartResultCallback()).awaitCompletion();
                InspectExecResponse cleanInspect = dockerClient.inspectExecCmd(cleanExec.getId()).exec();
                Long cleanExit = cleanInspect.getExitCodeLong();
                if (cleanExit != null && cleanExit != 0) {
                    eventSink.accept(ContainerEvent.error("Restoring",
                            "Failed to clear existing schema (exit code " + cleanExit + ")."));
                    return new RestoreResult(cleanExit.intValue(), 0);
                }
                eventSink.accept(ContainerEvent.info("Restoring", "Existing schema cleared."));
            }

            // Build restore command with file path (no stdin piping)
            List<String> cmd = new ArrayList<>();
            if (dump.getFormat() == DatabaseDump.Format.SQL) {
                cmd.addAll(List.of("psql",
                        "-h", pgInfo.host(),
                        "-p", String.valueOf(pgInfo.port()),
                        "-U", pgInfo.user(),
                        "-d", targetDatabase,
                        "-f", containerPath));
            } else {
                cmd.addAll(List.of("pg_restore",
                        "-h", pgInfo.host(),
                        "-p", String.valueOf(pgInfo.port()),
                        "-U", pgInfo.user(),
                        "-d", targetDatabase,
                        "--no-owner", "--no-privileges",
                        "--clean", "--if-exists",
                        containerPath));
            }

            ExecCreateCmdResponse exec = dockerClient.execCreateCmd(containerId)
                    .withCmd(cmd.toArray(String[]::new))
                    .withAttachStdout(true)
                    .withAttachStderr(true)
                    .withEnv(List.of("PGPASSWORD=" + pgInfo.password()))
                    .exec();

            PipedInputStream stdoutPipe = new PipedInputStream(65536);
            PipedOutputStream stdoutSink = new PipedOutputStream(stdoutPipe);

            ExecStartResultCallback callback = dockerClient.execStartCmd(exec.getId())
                    .exec(new ExecStartResultCallback(stdoutSink, stdoutSink));

            OutputMonitor monitor = startOutputMonitor(stdoutPipe, "Restoring", eventSink);

            callback.awaitCompletion();
            stdoutSink.close();
            OutputMonitorResult monitorResult = monitor.awaitCompletion(eventSink, "Restoring");

            if (ctx.cancelled.get()) return new RestoreResult(-1, 0);

            InspectExecResponse inspectResponse = dockerClient.inspectExecCmd(exec.getId()).exec();
            Long exitCodeLong = inspectResponse.getExitCodeLong();
            int exitCode = exitCodeLong != null ? exitCodeLong.intValue() : -1;
            return new RestoreResult(exitCode, monitorResult.warningsIgnored(), monitorResult.errors().summary(),
                    monitorResult.outputTail());

        } finally {
            ctx.ephemeralContainerId = null;
            // Always remove the ephemeral container
            try {
                dockerClient.stopContainerCmd(containerId).withTimeout(2).exec();
            } catch (Exception ignored) {
            }
            try {
                dockerClient.removeContainerCmd(containerId).withForce(true).exec();
                eventSink.accept(ContainerEvent.info("Restoring", "Ephemeral restore container removed."));
            } catch (Exception e) {
                Log.warnf("Failed to remove ephemeral container %s: %s", containerId, e.getMessage());
            }
        }
    }

    private RestoreResult executeLocalRestore(DatabaseDump dump, Path dumpFile,
                                    DatabasePort.PgConnectionInfo pgInfo,
                                    String targetDatabase,
                                    Consumer<ContainerEvent> eventSink,
                                    RestoreContext ctx,
                                    boolean databaseExisted) throws Exception {
        // Clean existing data when restoring SQL format to an existing database
        if (databaseExisted && dump.getFormat() == DatabaseDump.Format.SQL) {
            if (ctx.cancelled.get()) return new RestoreResult(-1, 0);
            eventSink.accept(ContainerEvent.info("Restoring", "Clearing existing schema..."));
            ProcessBuilder cleanPb = new ProcessBuilder(
                    "psql",
                    "-h", pgInfo.host(),
                    "-p", String.valueOf(pgInfo.port()),
                    "-U", pgInfo.user(),
                    "-d", targetDatabase,
                    "-c", "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO PUBLIC;");
            cleanPb.environment().put("PGPASSWORD", pgInfo.password());
            cleanPb.redirectErrorStream(true);
            Process cleanProcess = cleanPb.start();
            cleanProcess.getInputStream().transferTo(OutputStream.nullOutputStream());
            int cleanExit = cleanProcess.waitFor();
            if (cleanExit != 0) {
                eventSink.accept(ContainerEvent.error("Restoring",
                        "Failed to clear existing schema (exit code " + cleanExit + ")."));
                return new RestoreResult(cleanExit, 0);
            }
            eventSink.accept(ContainerEvent.info("Restoring", "Existing schema cleared."));
        }

        ProcessBuilder pb;
        if (dump.getFormat() == DatabaseDump.Format.SQL) {
            pb = new ProcessBuilder(
                    "psql",
                    "-h", pgInfo.host(),
                    "-p", String.valueOf(pgInfo.port()),
                    "-U", pgInfo.user(),
                    "-d", targetDatabase,
                    "-f", dumpFile.toAbsolutePath().toString());
        } else {
            pb = new ProcessBuilder(
                    "pg_restore",
                    "-h", pgInfo.host(),
                    "-p", String.valueOf(pgInfo.port()),
                    "-U", pgInfo.user(),
                    "-d", targetDatabase,
                    "--no-owner",
                    "--no-privileges",
                    "--clean",
                    "--if-exists",
                    dumpFile.toAbsolutePath().toString());
        }

        pb.environment().put("PGPASSWORD", pgInfo.password());
        pb.redirectErrorStream(true);

        Process process = pb.start();
        ctx.localProcess = process;
        try {
            OutputMonitor monitor = startOutputMonitor(process.getInputStream(), "Restoring", eventSink);
            OutputMonitorResult monitorResult = monitor.awaitCompletion(eventSink, "Restoring");
            return new RestoreResult(process.waitFor(), monitorResult.warningsIgnored(), monitorResult.errors().summary(),
                    monitorResult.outputTail());
        } finally {
            ctx.localProcess = null;
        }
    }
}
