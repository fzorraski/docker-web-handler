package br.com.fzdevx.infrastructure.persistence;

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
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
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
 * <p>Read on every restore, so the links are held in memory after the first
 * load. A file that cannot be read is an error, never "no links": treating it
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

    /** Immutable snapshot (repository -> source); replaced as a whole on every change. */
    private volatile Map<String, String> links;

    /** The repository whose scripts this one uses, if it is linked. */
    public Optional<String> sourceOf(String repository) {
        return Optional.ofNullable(links().get(repository));
    }

    /** The repositories that use this one's scripts. */
    public List<String> followersOf(String repository) {
        return links().entrySet().stream()
                .filter(link -> link.getValue().equals(repository))
                .map(Map.Entry::getKey)
                .toList();
    }

    public void link(String repository, String source) {
        change(updated -> updated.put(repository, source));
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
            links = Map.copyOf(updated);
        } finally {
            lock.unlock();
        }
    }

    private Map<String, String> links() {
        Map<String, String> current = links;
        if (current != null) {
            return current;
        }
        lock.lock();
        try {
            if (links == null) {
                links = read();
            }
            return links;
        } finally {
            lock.unlock();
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
            Files.writeString(temp, json.build().toString(), StandardCharsets.UTF_8);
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
