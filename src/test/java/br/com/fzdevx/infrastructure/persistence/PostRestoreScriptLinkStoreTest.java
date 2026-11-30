package br.com.fzdevx.infrastructure.persistence;

import br.com.fzdevx.domain.exception.InvalidInputException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;

class PostRestoreScriptLinkStoreTest {

    @TempDir Path root;

    private PostRestoreScriptLinkStore store() {
        return new PostRestoreScriptLinkStore(root.resolve("scripts").toString());
    }

    @Test
    void noFile_meansNoLinks() {
        assertTrue(store().sourceOf("app").isEmpty());
        assertTrue(store().followersOf("app").isEmpty());
    }

    @Test
    void links_surviveARestart() throws Exception {
        PostRestoreScriptLinkStore first = store();
        first.link("org/app-qa", "org/app");
        first.link("org/app-dev", "org/app");
        first.link("gone", "org/app");
        first.unlink("gone");

        PostRestoreScriptLinkStore restarted = store();
        assertEquals(Optional.of("org/app"), restarted.sourceOf("org/app-qa"));
        assertEquals(List.of("org/app-dev", "org/app-qa"), restarted.followersOf("org/app").stream().sorted().toList());
        assertTrue(restarted.sourceOf("gone").isEmpty());

        // only the links file is left: no temp file a later listing could trip over
        try (Stream<Path> files = Files.list(root.resolve("scripts"))) {
            assertEquals(List.of(".links.json"), files.map(p -> p.getFileName().toString()).toList());
        }
    }

    @Test
    void unreadableFile_isAnError_notAnEmptySetOfLinks() throws Exception {
        // dropping the links would run a linked repository's restores without its mandatory scripts
        Files.createDirectories(root.resolve("scripts"));
        Files.writeString(root.resolve("scripts/.links.json"), "{ not json");

        PostRestoreScriptLinkStore store = store();
        assertThrows(IllegalStateException.class, () -> store.sourceOf("app"));
        assertThrows(IllegalStateException.class, () -> store.link("a", "b"));
        assertEquals("{ not json", Files.readString(root.resolve("scripts/.links.json")));
    }

    @Test
    void links_areOneLevelDeep() {
        PostRestoreScriptLinkStore store = store();
        store.link("qa", "base");

        assertThrows(InvalidInputException.class, () -> store.link("base", "base"));
        // no chain: the source may not itself be linked...
        assertThrows(InvalidInputException.class, () -> store.link("dev", "qa"));
        // ...and a repository others depend on keeps its own scripts (this also rules out base <-> qa)
        assertThrows(InvalidInputException.class, () -> store.link("base", "other"));
        assertThrows(InvalidInputException.class, () -> store.link("base", "qa"));

        assertEquals(Optional.of("base"), store.sourceOf("qa"));
        assertTrue(store.sourceOf("base").isEmpty());
        assertTrue(store.sourceOf("dev").isEmpty());
    }

    @Test
    void fileReplacedOnDisk_isPickedUpWithoutARestart_andNotOverwritten() throws Exception {
        PostRestoreScriptLinkStore store = store();
        store.link("dev", "base");

        // e.g. the scripts volume restored from a backup while the application runs
        Path file = root.resolve("scripts/.links.json");
        Files.writeString(file, "{\"qa\":\"base\"}");
        Files.setLastModifiedTime(file, FileTime.fromMillis(Files.getLastModifiedTime(file).toMillis() + 5_000));

        assertEquals(Optional.of("base"), store.sourceOf("qa"));
        assertTrue(store.sourceOf("dev").isEmpty());

        store.link("other", "base");
        assertEquals(Optional.of("base"), store().sourceOf("qa"));
    }
}
