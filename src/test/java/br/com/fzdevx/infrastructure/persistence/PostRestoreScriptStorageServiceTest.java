package br.com.fzdevx.infrastructure.persistence;

import br.com.fzdevx.domain.exception.DuplicateEntityException;
import br.com.fzdevx.domain.exception.EntityNotFoundException;
import br.com.fzdevx.domain.exception.InvalidInputException;
import br.com.fzdevx.domain.exception.StaleEditException;
import br.com.fzdevx.domain.model.PostRestoreScriptContent;
import br.com.fzdevx.domain.model.PostRestoreScriptListing;
import br.com.fzdevx.infrastructure.config.AllowedRepositoryResolver;
import br.com.fzdevx.infrastructure.docker.PostRestoreScriptService;
import org.eclipse.microprofile.config.Config;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PostRestoreScriptStorageServiceTest {

    @TempDir Path root;
    Path mandatoryDir;
    Path optionalDir;

    PostRestoreScriptStorageService store;
    PostRestoreScriptLinkStore linkStore;

    @BeforeEach
    void setUp() {
        mandatoryDir = root.resolve("custom/myapp/mandatory");
        optionalDir = root.resolve("custom/myapp/optional");

        Config config = mock(Config.class);
        when(config.getOptionalValue(anyString(), eq(String.class))).thenReturn(Optional.empty());
        // "myapp" and "myapp-qa" are pointed at the same folders by explicit overrides;
        // "other" follows the convention; "bare" has no PostgreSQL server
        for (String repository : List.of("myapp", "myapp-qa")) {
            when(config.getOptionalValue("repository.post-restore-mandatory-dir." + repository, String.class))
                    .thenReturn(Optional.of(mandatoryDir.toString()));
            when(config.getOptionalValue("repository.post-restore-optional-dir." + repository, String.class))
                    .thenReturn(Optional.of(optionalDir.toString()));
        }
        for (String repository : List.of("myapp", "myapp-qa", "other")) {
            when(config.getOptionalValue("repository.pg-host." + repository, String.class))
                    .thenReturn(Optional.of("db.internal"));
        }

        AllowedRepositoryResolver resolver = mock(AllowedRepositoryResolver.class);
        when(resolver.getAllowed()).thenReturn(List.of("myapp", "myapp-qa", "other", "bare"));

        String scriptsDir = root.resolve("scripts").toString();
        linkStore = new PostRestoreScriptLinkStore(scriptsDir);
        store = new PostRestoreScriptStorageService();
        store.scriptService = new PostRestoreScriptService(config, linkStore, scriptsDir);
        store.allowedRepositoryResolver = resolver;
        store.linkStore = linkStore;
    }

    private List<String> filesIn(Path dir) throws Exception {
        try (Stream<Path> files = Files.list(dir)) {
            return files.map(p -> p.getFileName().toString()).sorted().toList();
        }
    }

    @Test
    void repositories_listsOnlyThoseWithADatabaseToRestore() {
        assertEquals(List.of("myapp", "myapp-qa", "other"), store.repositories());
    }

    @Test
    void list_reportsRepositoriesSharingTheSameDirectories() {
        store.create("myapp", true, "01-a.sql", "SELECT 1;");

        PostRestoreScriptListing listing = store.list("myapp");

        assertEquals(1, listing.mandatory().size());
        assertEquals(List.of("myapp-qa"), listing.sharedWith());

        PostRestoreScriptListing other = store.list("other");
        assertTrue(other.mandatory().isEmpty());
        assertTrue(other.sharedWith().isEmpty());
        assertNull(other.usesScriptsOf());
    }

    @Test
    void repositoryWithoutAnyDirectorySetting_getsItsFolderOnFirstSave() throws Exception {
        store.create("other", true, "01-a.sql", "SELECT 1;");

        assertEquals("SELECT 1;", Files.readString(root.resolve("scripts/other/mandatory/01-a.sql")));
        assertEquals(1, store.list("other").mandatory().size());
    }

    @Test
    void linkedRepository_showsItsSourcesScripts_butWritesNeverLandThere() throws Exception {
        store.create("myapp", true, "01-a.sql", "SELECT 'source';");
        store.link("other", "myapp");

        assertEquals("SELECT 'source';", store.read("other", true, "01-a.sql").content());
        assertEquals(List.of("myapp", "myapp-qa"), store.list("other").sharedWith());

        // the use case refuses writes to a linked repository; if a link appears between
        // that check and the write, the file must still go to the repository's own folder
        store.create("other", true, "02-late.sql", "SELECT 'late';");
        assertEquals(List.of("01-a.sql"), filesIn(mandatoryDir));
        assertTrue(Files.exists(root.resolve("scripts/other/mandatory/02-late.sql")));
        assertThrows(EntityNotFoundException.class, () -> store.delete("other", true, "01-a.sql"));
        assertThrows(EntityNotFoundException.class,
                () -> store.update("other", true, "01-a.sql", "SELECT 'hijack';", 0));
        assertEquals("SELECT 'source';", Files.readString(mandatoryDir.resolve("01-a.sql")));
    }

    @Test
    void link_isReportedOnBothSides() {
        store.link("other", "myapp");

        assertEquals(Optional.of("myapp"), store.sourceOf("other"));
        assertEquals("myapp", store.list("other").usesScriptsOf());
        assertEquals(List.of("other"), store.followersOf("myapp"));

        store.unlink("other");
        assertTrue(store.sourceOf("other").isEmpty());
        assertTrue(store.followersOf("myapp").isEmpty());
    }

    @Test
    void create_writesTheFileAndCreatesTheMissingDirectory() throws Exception {
        PostRestoreScriptContent created = store.create("myapp", true, "01-clean.sql", "DELETE FROM açaí;");

        assertEquals("DELETE FROM açaí;", Files.readString(mandatoryDir.resolve("01-clean.sql"), StandardCharsets.UTF_8));
        assertEquals("01-clean.sql", created.filename());
        assertTrue(created.mandatory());
        assertEquals(Files.size(mandatoryDir.resolve("01-clean.sql")), created.fileSize());
        // no temp file is left behind for a restore to trip over
        assertEquals(List.of("01-clean.sql"), filesIn(mandatoryDir));
    }

    @Test
    void create_existingName_isRejectedAndKeepsTheOriginal() throws Exception {
        store.create("myapp", false, "a.sql", "SELECT 1;");

        assertThrows(DuplicateEntityException.class, () -> store.create("myapp", false, "a.sql", "SELECT 2;"));
        assertEquals("SELECT 1;", Files.readString(optionalDir.resolve("a.sql")));
    }

    @Test
    void create_sameNameInTheOtherSet_isAllowed() {
        store.create("myapp", true, "a.sql", "SELECT 1;");

        assertDoesNotThrow(() -> store.create("myapp", false, "a.sql", "SELECT 2;"));
    }

    @Test
    void traversalFilename_neverLeavesTheDirectory() {
        // the use case rejects these earlier; the store must hold on its own
        assertThrows(InvalidInputException.class, () -> store.create("myapp", true, "../escaped.sql", "SELECT 1;"));
        assertThrows(InvalidInputException.class, () -> store.create("myapp", true, "sub/x.sql", "SELECT 1;"));
        assertFalse(Files.exists(root.resolve("custom/myapp/escaped.sql")));
    }

    @Test
    void read_returnsContentAndRejectsWhatTheEditorCannotRoundTrip() throws Exception {
        store.create("myapp", true, "a.sql", "SELECT 1;");
        assertEquals("SELECT 1;", store.read("myapp", true, "a.sql").content());

        assertThrows(EntityNotFoundException.class, () -> store.read("myapp", false, "a.sql"));

        Files.createDirectories(optionalDir);
        Files.write(optionalDir.resolve("latin1.sql"), "SELECT 'ação';".getBytes(StandardCharsets.ISO_8859_1));
        assertThrows(InvalidInputException.class, () -> store.read("myapp", false, "latin1.sql"));

        Files.write(optionalDir.resolve("huge.sql"), new byte[1024 * 1024 + 1]);
        assertThrows(InvalidInputException.class, () -> store.read("myapp", false, "huge.sql"));
    }

    @Test
    void longestAllowedFilename_canBeSaved() throws Exception {
        // the temp file must not be named after the script: 255 characters is already the filesystem limit
        String name = "a".repeat(251) + ".sql";

        PostRestoreScriptContent created = store.create("myapp", true, name, "SELECT 1;");
        store.update("myapp", true, name, "SELECT 2;", created.lastModified());

        assertEquals(List.of(name), filesIn(mandatoryDir));
    }

    @Test
    void symbolicLink_isNeitherReadNorReplaced_butCanBeRemoved() throws Exception {
        Path outside = Files.writeString(root.resolve("outside.txt"), "secret");
        Files.createDirectories(mandatoryDir);
        Path link = Files.createSymbolicLink(mandatoryDir.resolve("link.sql"), outside);

        assertThrows(InvalidInputException.class, () -> store.read("myapp", true, "link.sql"));
        assertThrows(InvalidInputException.class,
                () -> store.update("myapp", true, "link.sql", "SELECT 1;", Files.getLastModifiedTime(link).toMillis()));
        assertEquals("secret", Files.readString(outside));
        assertTrue(Files.isSymbolicLink(link));

        store.delete("myapp", true, "link.sql");
        assertFalse(Files.exists(link, java.nio.file.LinkOption.NOFOLLOW_LINKS));
        assertEquals("secret", Files.readString(outside));
    }

    @Test
    void update_replacesContent() throws Exception {
        PostRestoreScriptContent created = store.create("myapp", true, "a.sql", "SELECT 1;");

        PostRestoreScriptContent updated = store.update("myapp", true, "a.sql", "SELECT 2;", created.lastModified());

        assertEquals("SELECT 2;", updated.content());
        assertEquals("SELECT 2;", Files.readString(mandatoryDir.resolve("a.sql")));
        assertEquals(List.of("a.sql"), filesIn(mandatoryDir));
    }

    @Test
    void update_afterSomeoneElseChangedTheFile_isRejected() throws Exception {
        PostRestoreScriptContent opened = store.create("myapp", true, "a.sql", "SELECT 1;");
        Path file = mandatoryDir.resolve("a.sql");
        Files.writeString(file, "SELECT 'theirs';");
        Files.setLastModifiedTime(file, FileTime.fromMillis(opened.lastModified() + 5_000));

        assertThrows(StaleEditException.class,
                () -> store.update("myapp", true, "a.sql", "SELECT 'mine';", opened.lastModified()));
        assertEquals("SELECT 'theirs';", Files.readString(file));
    }

    @Test
    void update_missingFile_isNotFound() {
        assertThrows(EntityNotFoundException.class, () -> store.update("myapp", true, "gone.sql", "SELECT 1;", 0));
    }

    @Test
    void delete_removesOnlyThatScript() throws Exception {
        store.create("myapp", true, "a.sql", "SELECT 1;");
        store.create("myapp", true, "b.sql", "SELECT 1;");

        store.delete("myapp", true, "a.sql");

        assertEquals(List.of("b.sql"), filesIn(mandatoryDir));
        assertThrows(EntityNotFoundException.class, () -> store.delete("myapp", true, "a.sql"));
    }

    @Test
    void move_renamesWithinTheSet() throws Exception {
        store.create("myapp", true, "a.sql", "SELECT 1;");

        store.move("myapp", true, "a.sql", true, "05-a.sql");

        assertEquals(List.of("05-a.sql"), filesIn(mandatoryDir));
    }

    @Test
    void move_switchesBetweenMandatoryAndOptional() throws Exception {
        store.create("myapp", true, "a.sql", "SELECT 1;");

        store.move("myapp", true, "a.sql", false, "a.sql");

        assertTrue(filesIn(mandatoryDir).isEmpty());
        assertEquals("SELECT 1;", Files.readString(optionalDir.resolve("a.sql")));
    }

    @Test
    void move_neverOverwritesAnExistingScript() throws Exception {
        store.create("myapp", true, "a.sql", "SELECT 'a';");
        store.create("myapp", false, "a.sql", "SELECT 'optional a';");
        store.create("myapp", true, "b.sql", "SELECT 'b';");

        assertThrows(DuplicateEntityException.class, () -> store.move("myapp", true, "a.sql", true, "b.sql"));
        assertThrows(DuplicateEntityException.class, () -> store.move("myapp", true, "a.sql", false, "a.sql"));
        assertThrows(InvalidInputException.class, () -> store.move("myapp", true, "a.sql", true, "a.sql"));
        assertEquals("SELECT 'b';", Files.readString(mandatoryDir.resolve("b.sql")));
        assertEquals("SELECT 'optional a';", Files.readString(optionalDir.resolve("a.sql")));
        assertEquals("SELECT 'a';", Files.readString(mandatoryDir.resolve("a.sql")));
    }
}
