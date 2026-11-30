package br.com.fzdevx.interfaces.rest;

import br.com.fzdevx.application.usecase.ManagePostRestoreScriptsUseCase;
import br.com.fzdevx.domain.exception.InvalidInputException;
import br.com.fzdevx.domain.model.PostRestoreScriptContent;
import br.com.fzdevx.domain.model.auth.Permission;
import jakarta.ws.rs.core.Response;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class PostRestoreScriptControllerTest {

    ManagePostRestoreScriptsUseCase useCase;
    PostRestoreScriptController controller;

    @BeforeEach
    void setUp() {
        useCase = mock(ManagePostRestoreScriptsUseCase.class);
        controller = new PostRestoreScriptController();
        controller.useCase = useCase;
    }

    @Test
    void everyEndpoint_requiresTheManagePermission() {
        RequiresPermission annotation = PostRestoreScriptController.class.getAnnotation(RequiresPermission.class);
        assertArrayEquals(new Permission[]{Permission.POST_RESTORE_SCRIPTS_MANAGE}, annotation.value());
        // no method may loosen the class-level guard
        for (var method : PostRestoreScriptController.class.getDeclaredMethods()) {
            assertNull(method.getAnnotation(RequiresPermission.class), method.getName());
        }
    }

    @Test
    void repositories_areHiddenWhileTheFeatureIsOff() {
        when(useCase.enabled()).thenReturn(false);

        assertEquals(Map.of("enabled", false, "repositories", List.of()), controller.repositories());
        verify(useCase, never()).repositories();
    }

    @Test
    void repositories_listedWhenEnabled() {
        when(useCase.enabled()).thenReturn(true);
        when(useCase.repositories()).thenReturn(List.of("myapp"));

        assertEquals(Map.of("enabled", true, "repositories", List.of("myapp")), controller.repositories());
    }

    @Test
    void create_returns201() {
        PostRestoreScriptContent created = new PostRestoreScriptContent("a.sql", true, "SELECT 1;", 9, 5L);
        when(useCase.create("myapp", true, "a.sql", "SELECT 1;")).thenReturn(created);

        Response response = controller.create("mandatory", "myapp",
                Map.of("filename", "a.sql", "content", "SELECT 1;"));

        assertEquals(201, response.getStatus());
        assertSame(created, response.getEntity());
    }

    @Test
    void update_passesTheLastModifiedSentByTheEditor() {
        // JSON-B hands numbers over as BigDecimal
        controller.update("optional", "a.sql", "myapp",
                Map.of("content", "SELECT 2;", "lastModified", new BigDecimal("1764460800123")));

        verify(useCase).update("myapp", false, "a.sql", "SELECT 2;", 1764460800123L);
    }

    @Test
    void update_withoutLastModified_passesNull() {
        controller.update("optional", "a.sql", "myapp", Map.of("content", "SELECT 2;"));

        verify(useCase).update("myapp", false, "a.sql", "SELECT 2;", null);
    }

    @Test
    void deleteAndMove_delegate() {
        assertEquals(204, controller.delete("mandatory", "a.sql", "myapp").getStatus());
        assertEquals(204, controller.move("mandatory", "a.sql", "myapp",
                Map.of("type", "optional", "filename", "b.sql")).getStatus());

        verify(useCase).delete("myapp", true, "a.sql");
        verify(useCase).move("myapp", true, "a.sql", false, "b.sql");
    }

    @Test
    void linkAndUnlink_delegate() {
        assertEquals(204, controller.link("myapp-qa", Map.of("source", "myapp")).getStatus());
        assertEquals(204, controller.unlink("myapp-qa").getStatus());

        verify(useCase).link("myapp-qa", "myapp");
        verify(useCase).unlink("myapp-qa");
    }

    @Test
    void unknownType_isRejected() {
        assertThrows(InvalidInputException.class, () -> controller.read("other", "a.sql", "myapp"));
        assertThrows(InvalidInputException.class,
                () -> controller.move("mandatory", "a.sql", "myapp", Map.of("filename", "b.sql")));
        verifyNoInteractions(useCase);
    }
}
