package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.port.AuditLogger;
import br.com.fzdevx.application.port.PostRestoreScriptStore;
import br.com.fzdevx.domain.exception.AccessDeniedException;
import br.com.fzdevx.domain.exception.EntityNotFoundException;
import br.com.fzdevx.domain.exception.InvalidInputException;
import br.com.fzdevx.domain.exception.StaleEditException;
import br.com.fzdevx.domain.model.PostRestoreScriptContent;
import br.com.fzdevx.domain.model.PostRestoreScriptListing;
import br.com.fzdevx.infrastructure.config.TenantEntitlements;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

class ManagePostRestoreScriptsUseCaseTest {

    PostRestoreScriptStore store;
    AuditLogger auditLogger;
    TenantEntitlements tenantEntitlements;
    ManagePostRestoreScriptsUseCase useCase;

    @BeforeEach
    void setUp() {
        store = mock(PostRestoreScriptStore.class);
        auditLogger = mock(AuditLogger.class);
        tenantEntitlements = mock(TenantEntitlements.class);

        useCase = new ManagePostRestoreScriptsUseCase();
        useCase.store = store;
        useCase.auditLogger = auditLogger;
        useCase.tenantEntitlements = tenantEntitlements;

        when(store.enabled()).thenReturn(true);
        when(store.repositories()).thenReturn(List.of("myapp"));
        when(store.sharedWith(any())).thenReturn(List.of());
        when(store.sourceOf(any())).thenReturn(Optional.empty());
        when(store.followersOf(any())).thenReturn(List.of());
        // unrestricted caller: every repository passes the entitlement filter
        when(tenantEntitlements.filterDatabases(any())).thenAnswer(call -> call.getArgument(0));
        when(tenantEntitlements.sameDatabaseAudience(any(), any())).thenReturn(true);
    }

    private static PostRestoreScriptContent content(String filename, boolean mandatory) {
        return new PostRestoreScriptContent(filename, mandatory, "SELECT 1;", 9, 1000L);
    }

    @Test
    void repositories_areLimitedToTheCallersTenantEntitlements() {
        when(store.repositories()).thenReturn(List.of("a", "b"));
        doReturn(List.of("b")).when(tenantEntitlements).filterDatabases(List.of("a", "b"));

        assertEquals(List.of("b"), useCase.repositories());
    }

    @Test
    void repositoryOutsideTheCallersTenant_isRejectedBeforeTouchingTheStore() {
        doThrow(new EntityNotFoundException("Resource not found."))
                .when(tenantEntitlements).requireDatabaseAllowed("myapp");

        assertThrows(EntityNotFoundException.class, () -> useCase.list("myapp"));
        assertThrows(EntityNotFoundException.class, () -> useCase.create("myapp", true, "a.sql", "SELECT 1;"));
        assertThrows(EntityNotFoundException.class, () -> useCase.delete("myapp", true, "a.sql"));
        verifyNoInteractions(store, auditLogger);
    }

    @Test
    void featureOff_nothingCanBeReadOrPlanted() {
        when(store.enabled()).thenReturn(false);

        assertThrows(EntityNotFoundException.class, () -> useCase.list("myapp"));
        assertThrows(EntityNotFoundException.class, () -> useCase.read("myapp", true, "a.sql"));
        assertThrows(EntityNotFoundException.class, () -> useCase.create("myapp", true, "a.sql", "SELECT 1;"));
        verify(store, never()).create(any(), anyBoolean(), any(), any());
        verify(store, never()).read(any(), anyBoolean(), any());
    }

    @Test
    void repositoryNotOffered_isNotFound() {
        // syntactically valid and entitled, but not an allowed repository with a script directory
        assertThrows(EntityNotFoundException.class, () -> useCase.list("other"));
        assertThrows(EntityNotFoundException.class, () -> useCase.create("other", true, "a.sql", "SELECT 1;"));
        verify(store, never()).create(any(), anyBoolean(), any(), any());
    }

    @Test
    void directoriesSharedWithAnotherTenantsRepository_areReadOnly() {
        when(store.sharedWith("myapp")).thenReturn(List.of("theirs", "ours"));
        doReturn(List.of("ours")).when(tenantEntitlements).filterDatabases(List.of("theirs", "ours"));
        when(store.list("myapp")).thenReturn(new PostRestoreScriptListing(
                List.of(), List.of(), List.of("theirs", "ours"), true, null, List.of()));

        PostRestoreScriptListing listing = useCase.list("myapp");
        // the other tenant's repository is not named
        assertEquals(List.of("ours"), listing.sharedWith());
        assertFalse(listing.writable());

        assertThrows(AccessDeniedException.class, () -> useCase.create("myapp", true, "a.sql", "SELECT 1;"));
        assertThrows(AccessDeniedException.class, () -> useCase.update("myapp", true, "a.sql", "SELECT 1;", 1L));
        assertThrows(AccessDeniedException.class, () -> useCase.delete("myapp", true, "a.sql"));
        assertThrows(AccessDeniedException.class, () -> useCase.move("myapp", true, "a.sql", false, "a.sql"));
        verify(store, never()).create(any(), anyBoolean(), any(), any());
        verify(store, never()).update(any(), anyBoolean(), any(), any(), anyLong());
        verify(store, never()).delete(any(), anyBoolean(), any());
        verify(store, never()).move(any(), anyBoolean(), any(), anyBoolean(), any());
        verifyNoInteractions(auditLogger);
    }

    @Test
    void sharedOnlyWithOwnRepositories_staysWritable() {
        when(store.sharedWith("myapp")).thenReturn(List.of("ours"));
        when(store.list("myapp")).thenReturn(new PostRestoreScriptListing(
                List.of(), List.of(), List.of("ours"), true, null, List.of()));
        when(store.create("myapp", true, "a.sql", "SELECT 1;")).thenReturn(content("a.sql", true));

        assertTrue(useCase.list("myapp").writable());
        assertDoesNotThrow(() -> useCase.create("myapp", true, "a.sql", "SELECT 1;"));
    }

    private static PostRestoreScriptListing listing(List<String> sharedWith, String source) {
        return new PostRestoreScriptListing(List.of(), List.of(), sharedWith, true, source, List.of());
    }

    @Test
    void repositoriesThatLinkedToThisOne_doNotLockItsOwnAdminsOut() {
        // "theirs" is outside the caller's tenants but chose to follow myapp
        when(store.sharedWith("myapp")).thenReturn(List.of("theirs"));
        when(store.followersOf("myapp")).thenReturn(List.of("theirs"));
        doReturn(List.of()).when(tenantEntitlements).filterDatabases(List.of("theirs"));
        when(store.list("myapp")).thenReturn(listing(List.of("theirs"), null));
        when(store.create("myapp", true, "a.sql", "SELECT 1;")).thenReturn(content("a.sql", true));

        assertTrue(useCase.list("myapp").writable());
        assertDoesNotThrow(() -> useCase.create("myapp", true, "a.sql", "SELECT 1;"));
    }

    @Test
    void linkedRepository_isReadOnly_andNamesItsSource() {
        when(store.repositories()).thenReturn(List.of("myapp", "base"));
        when(store.sourceOf("myapp")).thenReturn(Optional.of("base"));
        when(store.list("myapp")).thenReturn(listing(List.of("base"), "base"));

        PostRestoreScriptListing result = useCase.list("myapp");
        assertEquals("base", result.usesScriptsOf());
        assertFalse(result.writable());
        assertTrue(result.linkCandidates().isEmpty());

        assertThrows(InvalidInputException.class, () -> useCase.create("myapp", true, "a.sql", "SELECT 1;"));
        assertThrows(InvalidInputException.class, () -> useCase.delete("myapp", true, "a.sql"));
        verify(store, never()).create(any(), anyBoolean(), any(), any());
        verify(store, never()).delete(any(), anyBoolean(), any());
    }

    @Test
    void linkCandidates_areOtherRepositoriesWithTheirOwnScripts() {
        when(store.repositories()).thenReturn(List.of("myapp", "base", "follower"));
        when(store.sourceOf("follower")).thenReturn(Optional.of("base"));
        when(store.list(any())).thenReturn(listing(List.of(), null));

        assertEquals(List.of("base"), useCase.list("myapp").linkCandidates());

        // a repository others depend on must keep its own scripts
        when(store.followersOf("base")).thenReturn(List.of("follower"));
        assertTrue(useCase.list("base").linkCandidates().isEmpty());
    }

    @Test
    void link_andUnlink_areAudited() {
        when(store.repositories()).thenReturn(List.of("myapp", "base"));

        useCase.link("myapp", "base");
        verify(store).link("myapp", "base");
        verify(auditLogger).log("POST_RESTORE_SCRIPT_LINK", "myapp", "uses scripts of base");

        when(store.sourceOf("myapp")).thenReturn(Optional.of("base"));
        useCase.unlink("myapp");
        verify(store).unlink("myapp");
        verify(auditLogger).log("POST_RESTORE_SCRIPT_UNLINK", "myapp", "no longer uses scripts of base");
    }

    @Test
    void link_needsAccessToBothRepositories() {
        when(store.repositories()).thenReturn(List.of("myapp", "base"));

        assertThrows(InvalidInputException.class, () -> useCase.link("myapp", null));
        assertThrows(EntityNotFoundException.class, () -> useCase.link("myapp", "unknown"));
        assertThrows(InvalidInputException.class, () -> useCase.unlink("myapp"));

        doThrow(new EntityNotFoundException("Resource not found."))
                .when(tenantEntitlements).requireDatabaseAllowed("base");
        assertThrows(EntityNotFoundException.class, () -> useCase.link("myapp", "base"));

        verify(store, never()).link(any(), any());
        verify(store, never()).unlink(any());
        verifyNoInteractions(auditLogger);
    }

    @Test
    void link_refusedByTheStore_isNotAudited() {
        // the one-level rule is enforced by the store, atomically with the write
        when(store.repositories()).thenReturn(List.of("myapp", "base"));
        doThrow(new InvalidInputException("chain")).when(store).link("myapp", "base");

        assertThrows(InvalidInputException.class, () -> useCase.link("myapp", "base"));
        verifyNoInteractions(auditLogger);
    }

    @Test
    void repositoriesUsedByDifferentTenants_areLinkedOnlyByAGlobalAdministrator() {
        // otherwise the source's admins would decide what runs on restores of a tenant they cannot see
        when(store.repositories()).thenReturn(List.of("myapp", "base"));
        when(store.list(any())).thenReturn(listing(List.of(), null));
        when(tenantEntitlements.sameDatabaseAudience("myapp", "base")).thenReturn(false);

        assertThrows(AccessDeniedException.class, () -> useCase.link("myapp", "base"));
        assertTrue(useCase.list("myapp").linkCandidates().isEmpty());
        verify(store, never()).link(any(), any());

        when(tenantEntitlements.bypass()).thenReturn(true);
        assertEquals(List.of("base"), useCase.list("myapp").linkCandidates());
        assertDoesNotThrow(() -> useCase.link("myapp", "base"));
        verify(store).link("myapp", "base");
    }

    @Test
    void upperCaseExtension_isRejected_becauseDiscoveryWouldNeverListIt() {
        assertThrows(InvalidInputException.class, () -> useCase.create("myapp", true, "01-clean.SQL", "SELECT 1;"));
        assertThrows(InvalidInputException.class, () -> useCase.move("myapp", true, "a.sql", true, "a.SQL"));
        verify(store, never()).create(any(), anyBoolean(), any(), any());
        verify(store, never()).move(any(), anyBoolean(), any(), anyBoolean(), any());
    }

    @Test
    void create_validatesThenStoresAndAudits() {
        when(store.create("myapp", true, "01-a.sql", "SELECT 1;")).thenReturn(content("01-a.sql", true));

        useCase.create("myapp", true, "01-a.sql", "SELECT 1;");

        verify(auditLogger).log("POST_RESTORE_SCRIPT_CREATE", "myapp/mandatory/01-a.sql", "9 bytes");
    }

    @Test
    void invalidInput_neverReachesTheStore() {
        assertThrows(InvalidInputException.class, () -> useCase.list(" "));
        assertThrows(InvalidInputException.class, () -> useCase.list("Not A Repo"));
        assertThrows(InvalidInputException.class, () -> useCase.create("myapp", true, "../a.sql", "SELECT 1;"));
        assertThrows(InvalidInputException.class, () -> useCase.create("myapp", true, "a.sh", "SELECT 1;"));
        assertThrows(InvalidInputException.class, () -> useCase.create("myapp", true, "a.sql", "  "));
        assertThrows(InvalidInputException.class, () -> useCase.read("myapp", true, "a/b.sql"));
        assertThrows(InvalidInputException.class, () -> useCase.update("myapp", true, "a.sql", "SELECT 1;", null));
        assertThrows(InvalidInputException.class, () -> useCase.move("myapp", true, "a.sql", false, "b.txt"));
        assertThrows(InvalidInputException.class, () -> useCase.delete("myapp", true, null));
        verify(store, never()).create(any(), anyBoolean(), any(), any());
        verify(store, never()).read(any(), anyBoolean(), any());
        verify(store, never()).update(any(), anyBoolean(), any(), any(), anyLong());
        verify(store, never()).delete(any(), anyBoolean(), any());
        verify(store, never()).move(any(), anyBoolean(), any(), anyBoolean(), any());
        verifyNoInteractions(auditLogger);
    }

    @Test
    void update_audits() {
        when(store.update("myapp", false, "a.sql", "SELECT 1;", 1000L)).thenReturn(content("a.sql", false));

        useCase.update("myapp", false, "a.sql", "SELECT 1;", 1000L);

        verify(auditLogger).log("POST_RESTORE_SCRIPT_UPDATE", "myapp/optional/a.sql", "9 bytes");
    }

    @Test
    void failedChange_isNotAudited() {
        when(store.update(anyString(), anyBoolean(), anyString(), anyString(), anyLong()))
                .thenThrow(new StaleEditException("changed"));

        assertThrows(StaleEditException.class, () -> useCase.update("myapp", true, "a.sql", "SELECT 1;", 1L));
        verify(auditLogger, never()).log(any(), any(), any());
    }

    @Test
    void deleteAndMove_audit() {
        useCase.delete("myapp", true, "a.sql");
        useCase.move("myapp", true, "b.sql", false, "05-b.sql");

        verify(store).delete("myapp", true, "a.sql");
        verify(store).move("myapp", true, "b.sql", false, "05-b.sql");
        verify(auditLogger).log("POST_RESTORE_SCRIPT_DELETE", "myapp/mandatory/a.sql", null);
        verify(auditLogger).log("POST_RESTORE_SCRIPT_MOVE", "myapp/mandatory/b.sql", "to optional/05-b.sql");
    }
}
