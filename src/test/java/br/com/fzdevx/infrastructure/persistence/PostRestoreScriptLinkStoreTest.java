package br.com.fzdevx.infrastructure.persistence;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;

class PostRestoreScriptLinkStoreTest {

    @TempDir Path root;

    private PostRestoreScriptLinkStore store() {
        PostRestoreScriptLinkStore store = new PostRestoreScriptLinkStore();
        store.scriptsDir = root.resolve("scripts").toString();
        return store;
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
}
