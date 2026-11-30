package br.com.fzdevx.infrastructure.persistence;

import br.com.fzdevx.application.port.PostRestoreScriptStore;
import br.com.fzdevx.domain.exception.DuplicateEntityException;
import br.com.fzdevx.domain.exception.EntityNotFoundException;
import br.com.fzdevx.domain.exception.InvalidInputException;
import br.com.fzdevx.domain.exception.StaleEditException;
import br.com.fzdevx.domain.model.PostRestoreScriptContent;
import br.com.fzdevx.domain.model.PostRestoreScriptListing;
import br.com.fzdevx.domain.shared.Constants;
import br.com.fzdevx.infrastructure.config.AllowedRepositoryResolver;
import br.com.fzdevx.infrastructure.docker.PostRestoreScriptService;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Reads and writes the post-restore script files in the directories that
 * {@link PostRestoreScriptService} executes from. That service lists the
 * directories on every restore, so a change made here applies to the next one.
 */
@ApplicationScoped
public class PostRestoreScriptStorageService implements PostRestoreScriptStore {

    @Inject
    PostRestoreScriptService scriptService;

    @Inject
    AllowedRepositoryResolver allowedRepositoryResolver;

    @Inject
    PostRestoreScriptLinkStore linkStore;

    /**
     * Serializes writes: the exists/last-modified checks and the write that follows
     * them must not interleave with another admin's change to the same file.
     */
    private final ReentrantLock writeLock = new ReentrantLock();

    @Override
    public boolean enabled() {
        return scriptService.isEnabled();
    }

    @Override
    public List<String> repositories() {
        return allowedRepositoryResolver.getAllowed().stream()
                .filter(scriptService::hasDatabase)
                .toList();
    }

    @Override
    public PostRestoreScriptListing list(String repository) {
        return new PostRestoreScriptListing(
                scriptService.discoverMandatoryScripts(repository),
                scriptService.discoverOptionalScripts(repository),
                scriptService.configuredDirectory(repository, true).isPresent(),
                scriptService.configuredDirectory(repository, false).isPresent(),
                sharedWith(repository),
                true,
                linkStore.sourceOf(repository).orElse(null),
                List.of());
    }

    @Override
    public Optional<String> sourceOf(String repository) {
        return linkStore.sourceOf(repository);
    }

    @Override
    public List<String> followersOf(String repository) {
        return linkStore.followersOf(repository);
    }

    @Override
    public void link(String repository, String source) {
        linkStore.link(repository, source);
    }

    @Override
    public void unlink(String repository) {
        linkStore.unlink(repository);
    }

    @Override
    public PostRestoreScriptContent read(String repository, boolean mandatory, String filename) {
        Path file = editableFile(repository, mandatory, filename);
        try {
            return load(file, mandatory);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public PostRestoreScriptContent create(String repository, boolean mandatory, String filename, String content) {
        Path file = resolveFile(repository, mandatory, filename);
        writeLock.lock();
        try {
            if (Files.exists(file)) {
                throw new DuplicateEntityException("A script named '" + filename + "' already exists in the "
                        + label(mandatory) + " set.");
            }
            writeAtomically(file, content);
            return load(file, mandatory);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } finally {
            writeLock.unlock();
        }
    }

    @Override
    public PostRestoreScriptContent update(String repository, boolean mandatory, String filename,
                                           String content, long expectedLastModified) {
        writeLock.lock();
        try {
            Path file = editableFile(repository, mandatory, filename);
            if (Files.getLastModifiedTime(file).toMillis() != expectedLastModified) {
                throw new StaleEditException("Script '" + filename
                        + "' was changed by someone else after you opened it.");
            }
            writeAtomically(file, content);
            return load(file, mandatory);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } finally {
            writeLock.unlock();
        }
    }

    @Override
    public void delete(String repository, boolean mandatory, String filename) {
        writeLock.lock();
        try {
            Files.delete(existingFile(repository, mandatory, filename));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } finally {
            writeLock.unlock();
        }
    }

    @Override
    public void move(String repository, boolean mandatory, String filename,
                     boolean targetMandatory, String targetFilename) {
        writeLock.lock();
        try {
            Path source = existingFile(repository, mandatory, filename);
            Path target = resolveFile(repository, targetMandatory, targetFilename);
            if (source.equals(target)) {
                throw new InvalidInputException("The script already has that name and type.");
            }
            // checked here because an atomic move silently replaces an existing file
            if (Files.exists(target)) {
                throw new DuplicateEntityException("A script named '" + targetFilename
                        + "' already exists in the " + label(targetMandatory) + " set.");
            }
            Files.createDirectories(target.getParent());
            try {
                Files.move(source, target, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(source, target);
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } finally {
            writeLock.unlock();
        }
    }

    private PostRestoreScriptContent load(Path file, boolean mandatory) throws IOException {
        long size = Files.size(file);
        if (size > Constants.MAX_POST_RESTORE_SCRIPT_BYTES) {
            throw new InvalidInputException("Script '" + file.getFileName()
                    + "' is larger than 1 MB and cannot be opened in the editor.");
        }
        long lastModified = Files.getLastModifiedTime(file).toMillis();
        String content;
        try {
            content = Files.readString(file, StandardCharsets.UTF_8);
        } catch (CharacterCodingException e) {
            // re-saving it as UTF-8 would silently change what psql receives
            throw new InvalidInputException("Script '" + file.getFileName()
                    + "' is not UTF-8 text and cannot be opened in the editor.");
        }
        return new PostRestoreScriptContent(file.getFileName().toString(), mandatory, content, size, lastModified);
    }

    /**
     * Writes through a sibling temp file and renames it into place, so a restore
     * that lists or copies the directory at the same moment sees either the old
     * script or the new one, never half of it. The temp name does not end in
     * {@code .sql}, so discovery ignores it, and has a fixed length so a long
     * script name cannot push it past the filesystem limit. The content is
     * forced to disk before the rename: after a crash the script must not come
     * back empty, because an empty mandatory script "succeeds".
     */
    private void writeAtomically(Path target, String content) throws IOException {
        Files.createDirectories(target.getParent());
        Path temp = target.resolveSibling(".tmp-" + UUID.randomUUID());
        try {
            try (FileChannel channel = FileChannel.open(temp,
                    StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
                ByteBuffer buffer = ByteBuffer.wrap(content.getBytes(StandardCharsets.UTF_8));
                while (buffer.hasRemaining()) {
                    channel.write(buffer);
                }
                channel.force(true);
            }
            try {
                Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING);
            }
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    /** The script entry itself, which may be a symbolic link: delete and move act on the entry. */
    private Path existingFile(String repository, boolean mandatory, String filename) {
        Path file = resolveFile(repository, mandatory, filename);
        if (!Files.isRegularFile(file)) {
            throw new EntityNotFoundException("Script '" + filename + "' was not found.");
        }
        return file;
    }

    /**
     * A script whose text may be read and replaced here. Symbolic links are
     * refused: reading one would disclose a file outside the script directory,
     * and saving would replace the link with a private copy, detaching it from
     * whatever else shares the target.
     */
    private Path editableFile(String repository, boolean mandatory, String filename) {
        Path file = existingFile(repository, mandatory, filename);
        if (Files.isSymbolicLink(file)) {
            throw new InvalidInputException("Script '" + filename
                    + "' is a symbolic link and cannot be opened in the editor.");
        }
        return file;
    }

    /** The filename is already validated; the containment check is a second fence against traversal. */
    private Path resolveFile(String repository, boolean mandatory, String filename) {
        Path dir = directory(repository, mandatory)
                .orElseThrow(() -> new EntityNotFoundException("No " + label(mandatory)
                        + " script directory is configured for repository '" + repository + "'."));
        Path file = dir.resolve(filename).normalize();
        if (!dir.equals(file.getParent())) {
            throw new InvalidInputException("Invalid script filename.");
        }
        return file;
    }

    private Optional<Path> directory(String repository, boolean mandatory) {
        return scriptService.configuredDirectory(repository, mandatory)
                .map(dir -> dir.toAbsolutePath().normalize());
    }

    @Override
    public List<String> sharedWith(String repository) {
        List<Path> own = directories(repository);
        if (own.isEmpty()) {
            return List.of();
        }
        return repositories().stream()
                .filter(other -> !other.equals(repository))
                .filter(other -> directories(other).stream().anyMatch(own::contains))
                .toList();
    }

    private List<Path> directories(String repository) {
        return java.util.stream.Stream.of(directory(repository, true), directory(repository, false))
                .flatMap(Optional::stream)
                .toList();
    }

    private static String label(boolean mandatory) {
        return mandatory ? "mandatory" : "optional";
    }
}
