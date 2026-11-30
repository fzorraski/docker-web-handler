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
        when(store.sharedWith("myapp")).thenReturn(List.of());
        // unrestricted caller: every repository passes the entitlement filter
        when(tenantEntitlements.filterDatabases(any())).thenAnswer(call -> call.getArgument(0));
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
                List.of(), List.of(), true, true, List.of("theirs", "ours"), true));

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
                List.of(), List.of(), true, true, List.of("ours"), true));
        when(store.create("myapp", true, "a.sql", "SELECT 1;")).thenReturn(content("a.sql", true));

        assertTrue(useCase.list("myapp").writable());
        assertDoesNotThrow(() -> useCase.create("myapp", true, "a.sql", "SELECT 1;"));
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
