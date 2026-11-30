package br.com.fzdevx.infrastructure.persistence;

import br.com.fzdevx.domain.exception.InvalidInputException;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.json.Json;
import jakarta.json.JsonObject;
import jakarta.json.JsonObjectBuilder;
import jakarta.json.JsonReader;
import jakarta.json.JsonString;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.io.IOException;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Which repositories use the post-restore scripts of another repository.
 * Kept as {@code .links.json} inside the scripts directory, next to the files
 * it governs, so a backup or copy of that directory carries both.
 *
 * <p>Read on every restore, so the links are held in memory. A file that cannot be read is an error, never "no links": treating it
 * as empty would silently run a linked repository's restores without its
 * mandatory scripts.</p>
 */
@ApplicationScoped
public class PostRestoreScriptLinkStore {

    static final String FILE_NAME = ".links.json";

    @Inject
    @ConfigProperty(name = "post-restore-scripts.dir", defaultValue = "data/scripts")
    String scriptsDir;

    public PostRestoreScriptLinkStore() {
    }

    /** For use outside the container, with the directory given directly. */
    public PostRestoreScriptLinkStore(String scriptsDir) {
        this.scriptsDir = scriptsDir;
    }

    private final ReentrantLock lock = new ReentrantLock();

    /** The links as last read from, or written to, the file with that modification time. */
    private record Snapshot(Map<String, String> links, long modified) {
    }

    private volatile Snapshot snapshot;

    /** The repository whose scripts this one uses, if it is linked. */
    public Optional<String> sourceOf(String repository) {
        return Optional.ofNullable(links().get(repository));
    }

    /** The repositories that use this one's scripts. */
    public List<String> followersOf(String repository) {
        return followersOf(links(), repository);
    }

    private static List<String> followersOf(Map<String, String> links, String repository) {
        return links.entrySet().stream()
                .filter(link -> link.getValue().equals(repository))
                .map(Map.Entry::getKey)
                .toList();
    }

    /**
     * Links are one level deep, so there is never a chain or a cycle to follow.
     * The rules are checked here, under the same lock as the write: checked by
     * the caller, two simultaneous requests (a to b, b to a) would both pass.
     */
    public void link(String repository, String source) {
        change(updated -> {
            if (repository.equals(source)) {
                throw new InvalidInputException("A repository cannot use its own scripts through a link.");
            }
            if (updated.containsKey(source)) {
                throw new InvalidInputException("Repository '" + source
                        + "' uses the scripts of another repository; link to that one instead.");
            }
            if (!followersOf(updated, repository).isEmpty()) {
                throw new InvalidInputException("Other repositories use the scripts of '" + repository
                        + "'; it must keep its own.");
            }
            updated.put(repository, source);
        });
    }

    public void unlink(String repository) {
        change(updated -> updated.remove(repository));
    }

    private void change(java.util.function.Consumer<Map<String, String>> edit) {
        lock.lock();
        try {
            Map<String, String> updated = new TreeMap<>(links());
            edit.accept(updated);
            write(updated);
            snapshot = new Snapshot(Map.copyOf(updated), modified());
        } finally {
            lock.unlock();
        }
    }

    /**
     * Held in memory, and read again whenever the file's modification time
     * changes, so a file restored from backup or fixed by hand takes effect
     * without a restart and is not overwritten by a stale copy.
     */
    private Map<String, String> links() {
        long modified = modified();
        Snapshot current = snapshot;
        if (current != null && current.modified() == modified) {
            return current.links();
        }
        lock.lock();
        try {
            modified = modified();
            if (snapshot == null || snapshot.modified() != modified) {
                snapshot = new Snapshot(read(), modified);
            }
            return snapshot.links();
        } finally {
            lock.unlock();
        }
    }

    /** The file's modification time, or -1 when there is no file. */
    private long modified() {
        try {
            return Files.getLastModifiedTime(file()).toMillis();
        } catch (IOException e) {
            return -1;
        }
    }

    private Path file() {
        return Path.of(scriptsDir, FILE_NAME);
    }

    private Map<String, String> read() {
        Path file = file();
        if (!Files.exists(file)) {
            return Map.of();
        }
        try (JsonReader reader = Json.createReader(
                new StringReader(Files.readString(file, StandardCharsets.UTF_8)))) {
            JsonObject json = reader.readObject();
            Map<String, String> result = new TreeMap<>();
            for (String repository : json.keySet()) {
                result.put(repository, ((JsonString) json.get(repository)).getString());
            }
            return Map.copyOf(result);
        } catch (IOException | RuntimeException e) {
            throw new IllegalStateException("Cannot read the post-restore script links in " + file
                    + ". Fix or remove the file; restores are refused meanwhile so no repository runs "
                    + "without its scripts.", e);
        }
    }

    private void write(Map<String, String> updated) {
        Path file = file();
        JsonObjectBuilder json = Json.createObjectBuilder();
        updated.forEach(json::add);
        Path temp = file.resolveSibling(".tmp-" + UUID.randomUUID());
        try {
            Files.createDirectories(file.getParent());
            // forced to disk before the rename: a file left empty by a crash would refuse every restore
            try (FileChannel channel = FileChannel.open(temp,
                    StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
                ByteBuffer buffer = ByteBuffer.wrap(json.build().toString().getBytes(StandardCharsets.UTF_8));
                while (buffer.hasRemaining()) {
                    channel.write(buffer);
                }
                channel.force(true);
            }
            try {
                Files.move(temp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException e) {
            throw new java.io.UncheckedIOException(e);
        } finally {
            try {
                Files.deleteIfExists(temp);
            } catch (IOException ignored) {
                // the leftover temp file is harmless: discovery only reads *.sql
            }
        }
    }
}
