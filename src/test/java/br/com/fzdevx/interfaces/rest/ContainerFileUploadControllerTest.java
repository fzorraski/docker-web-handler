package br.com.fzdevx.interfaces.rest;

import br.com.fzdevx.application.port.AuditLogger;
import br.com.fzdevx.application.port.DockerTerminalPort;
import br.com.fzdevx.application.port.DockerTerminalPort.ContainerRuntimeInfo;
import br.com.fzdevx.infrastructure.config.PasswordValidationService;
import jakarta.ws.rs.core.MultivaluedHashMap;
import jakarta.ws.rs.core.Response;
import org.jboss.resteasy.plugins.providers.multipart.InputPart;
import org.jboss.resteasy.plugins.providers.multipart.MultipartFormDataInput;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.*;

import org.mockito.ArgumentCaptor;

@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class ContainerFileUploadControllerTest {

    private static final String VALID_CONTAINER_ID = "abcdef1234567890";
    private static final String VALID_PASSWORD = "secret";
    private static final String VALID_REMOTE_PATH = "/tmp";
    private static final String CONTAINER_NAME = "mywms-ama";
    private static final ContainerRuntimeInfo RUNNING = new ContainerRuntimeInfo(true, "img:1", CONTAINER_NAME);
    private static final ContainerRuntimeInfo STOPPED = new ContainerRuntimeInfo(false, "img:1", CONTAINER_NAME);
    private static final String ATTACHMENTS_PATH = "/tmp/attachments";
    private static final byte[] PNG_HEADER = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 'I', 'H', 'D', 'R'};

    @Mock DockerTerminalPort dockerTerminalPort;
    @Mock AuditLogger auditLogger;
    @Mock PasswordValidationService passwordValidationService;
    @Mock br.com.fzdevx.infrastructure.config.RuntimeSettingsService runtimeSettings;

    @InjectMocks
    ContainerFileUploadController controller;

    @BeforeEach
    void setUp() {
        controller.containerTenantGuard = br.com.fzdevx.infrastructure.docker.TestContainerTenantGuard.passthrough();
        when(runtimeSettings.getTerminalImageUploadPath()).thenReturn(ATTACHMENTS_PATH);
        when(runtimeSettings.getTerminalImageMaxSizeMb()).thenReturn(10);
        when(runtimeSettings.isTerminalEnabled()).thenReturn(true);
        when(runtimeSettings.isTerminalUploadEnabled()).thenReturn(true);
        when(runtimeSettings.getTerminalUploadMaxSizeMb()).thenReturn(100);
        when(runtimeSettings.isTerminalImageUploadEnabled()).thenReturn(true);
        when(runtimeSettings.isTerminalFileAttachmentEnabled()).thenReturn(true);
        when(runtimeSettings.getTerminalFileAttachmentMaxSizeMb()).thenReturn(25);
    }

    // ---- Feature disabled ----

    @Test
    void uploadFile_disabled_returnsForbidden() {
        when(runtimeSettings.isTerminalUploadEnabled()).thenReturn(false);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, mock(MultipartFormDataInput.class));

        assertEquals(403, response.getStatus());
    }

    // ---- Invalid container ID ----

    @Test
    void uploadFile_invalidContainerId_returnsBadRequest() {
        Response response = controller.uploadFile("not-hex!", mock(MultipartFormDataInput.class));

        assertEquals(400, response.getStatus());
    }

    // ---- Invalid password ----

    @Test
    void uploadFile_invalidPassword_returnsForbidden() throws Exception {
        MultipartFormDataInput input = mockForm("wrong", VALID_REMOTE_PATH, "test.txt", new byte[]{1, 2, 3});
        when(passwordValidationService.validateTerminalPassword("wrong")).thenReturn(false);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(403, response.getStatus());
    }

    // ---- Container not running ----

    @Test
    void uploadFile_containerNotRunning_returnsBadRequest() throws Exception {
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "test.txt", new byte[]{1, 2, 3});
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(STOPPED);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
        assertErrorContains(response, "not running");
    }

    // ---- Invalid remote path ----

    @Test
    void uploadFile_invalidRemotePath_returnsBadRequest() throws Exception {
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, "../etc", "test.txt", new byte[]{1});
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
    }

    // ---- No file provided ----

    @Test
    void uploadFile_noFile_returnsBadRequest() throws Exception {
        MultipartFormDataInput input = mockFormNoFile(VALID_PASSWORD, VALID_REMOTE_PATH);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
        assertErrorContains(response, "No file");
    }

    // ---- Missing filename in Content-Disposition ----

    @Test
    void uploadFile_blankFilename_returnsBadRequest() throws Exception {
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "", new byte[]{1});
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
    }

    // ---- Invalid filename ----

    @Test
    void uploadFile_filenameWithSlash_returnsBadRequest() throws Exception {
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "path/file.txt", new byte[]{1});
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
    }

    // ---- File too large ----

    @Test
    void uploadFile_exceedsMaxSize_returnsBadRequest() throws Exception {
        when(runtimeSettings.getTerminalUploadMaxSizeMb()).thenReturn(1); // 1 MB limit
        byte[] largeFile = new byte[1024 * 1024 + 1]; // 1 MB + 1 byte
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "big.bin", largeFile);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
        assertErrorContains(response, "maximum size");
        verify(dockerTerminalPort, never()).copyFileToContainer(any(), any(), any(), anyBoolean());
    }

    // ---- Successful upload ----

    @Test
    void uploadFile_valid_returns200AndCopies() throws Exception {
        byte[] content = "hello world".getBytes();
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "test.txt", content);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        verify(dockerTerminalPort).copyFileToContainer(eq(VALID_CONTAINER_ID), any(Path.class), eq(VALID_REMOTE_PATH), eq(false));

        @SuppressWarnings("unchecked")
        Map<String, String> entity = (Map<String, String>) response.getEntity();
        assertEquals("test.txt", entity.get("filename"));
        assertEquals(VALID_REMOTE_PATH, entity.get("remotePath"));
    }

    // ---- copyFileToContainer failure ----

    @Test
    void uploadFile_copyThrows_returns500() throws Exception {
        byte[] content = "data".getBytes();
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "test.txt", content);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);
        doThrow(new RuntimeException("Docker error"))
                .when(dockerTerminalPort).copyFileToContainer(any(), any(), any(), anyBoolean());

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(500, response.getStatus());
    }

    // ---- Valid upload with trailing slash in path ----

    @Test
    void uploadFile_trailingSlashPath_returns200() throws Exception {
        byte[] content = "data".getBytes();
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, "/tmp/", "script.sh", content);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        verify(dockerTerminalPort).copyFileToContainer(eq(VALID_CONTAINER_ID), any(Path.class), eq("/tmp/"), eq(false));
    }

    // ---- Original filename preservation ----

    @Test
    void uploadFile_valid_copiesFileWithOriginalFilename() throws Exception {
        byte[] content = "payload".getBytes();
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "report.csv", content);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);
        verify(dockerTerminalPort).copyFileToContainer(eq(VALID_CONTAINER_ID), pathCaptor.capture(), eq(VALID_REMOTE_PATH), eq(false));
        assertEquals("report.csv", pathCaptor.getValue().getFileName().toString());
    }

    @Test
    void uploadFile_valid_preservesFilenameWithSpaces() throws Exception {
        byte[] content = "data".getBytes();
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "my file.txt", content);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);
        verify(dockerTerminalPort).copyFileToContainer(eq(VALID_CONTAINER_ID), pathCaptor.capture(), eq(VALID_REMOTE_PATH), eq(false));
        assertEquals("my file.txt", pathCaptor.getValue().getFileName().toString());
    }

    @Test
    void uploadFile_valid_preservesFilenameWithDot() throws Exception {
        byte[] content = "war-content".getBytes();
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "app.v2.1.war", content);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);
        verify(dockerTerminalPort).copyFileToContainer(eq(VALID_CONTAINER_ID), pathCaptor.capture(), eq(VALID_REMOTE_PATH), eq(false));
        assertEquals("app.v2.1.war", pathCaptor.getValue().getFileName().toString());
    }

    // ---- Temp file cleanup ----

    @Test
    void uploadFile_valid_cleansUpTempFiles() throws Exception {
        byte[] content = "data".getBytes();
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "test.txt", content);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);

        controller.uploadFile(VALID_CONTAINER_ID, input);

        verify(dockerTerminalPort).copyFileToContainer(any(), pathCaptor.capture(), any(), anyBoolean());
        Path tempFile = pathCaptor.getValue();
        Path tempDir = tempFile.getParent();

        assertFalse(Files.exists(tempFile), "Temp file should be deleted after upload");
        assertFalse(Files.exists(tempDir), "Temp directory should be deleted after upload");
    }

    @Test
    void uploadFile_copyThrows_cleansUpTempFiles() throws Exception {
        byte[] content = "data".getBytes();
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "test.txt", content);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);
        doThrow(new RuntimeException("Docker error"))
                .when(dockerTerminalPort).copyFileToContainer(any(), pathCaptor.capture(), any(), anyBoolean());

        controller.uploadFile(VALID_CONTAINER_ID, input);

        Path tempFile = pathCaptor.getValue();
        Path tempDir = tempFile.getParent();

        assertFalse(Files.exists(tempFile), "Temp file should be deleted after failed upload");
        assertFalse(Files.exists(tempDir), "Temp directory should be deleted after failed upload");
    }

    // ---- Temp file content ----

    @Test
    void uploadFile_valid_tempFileContainsUploadedContent() throws Exception {
        byte[] content = "expected-content-12345".getBytes();
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "data.bin", content);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);
        doAnswer(invocation -> {
            Path file = invocation.getArgument(1);
            byte[] written = Files.readAllBytes(file);
            assertArrayEquals(content, written, "File content should match uploaded content");
            return null;
        }).when(dockerTerminalPort).copyFileToContainer(any(), pathCaptor.capture(), any(), anyBoolean());

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        verify(dockerTerminalPort).copyFileToContainer(any(), any(Path.class), any(), anyBoolean());
    }

    // ---- Image attachments (paste / drop) ----

    @Test
    void uploadImage_disabled_returnsForbidden() {
        when(runtimeSettings.isTerminalImageUploadEnabled()).thenReturn(false);

        Response response = controller.uploadImage(VALID_CONTAINER_ID, mock(MultipartFormDataInput.class));

        assertEquals(403, response.getStatus());
        assertErrorContains(response, "Image attachments");
    }

    @Test
    void uploadImage_worksWithoutGenericUploadFlag() throws Exception {
        when(runtimeSettings.isTerminalUploadEnabled()).thenReturn(false);
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, PNG_HEADER);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadImage(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
    }

    @Test
    void uploadFile_ignoresImageFlag() throws Exception {
        when(runtimeSettings.isTerminalImageUploadEnabled()).thenReturn(false);
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "test.txt", "x".getBytes());
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadFile(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
    }

    @Test
    void uploadImage_invalidContainerId_returnsBadRequest() {
        Response response = controller.uploadImage("not-hex!", mock(MultipartFormDataInput.class));

        assertEquals(400, response.getStatus());
    }

    @Test
    void uploadImage_invalidPassword_returnsForbidden() throws Exception {
        MultipartFormDataInput input = mockImageForm("wrong", PNG_HEADER);
        when(passwordValidationService.validateTerminalPassword("wrong")).thenReturn(false);

        Response response = controller.uploadImage(VALID_CONTAINER_ID, input);

        assertEquals(403, response.getStatus());
    }

    @Test
    void uploadImage_containerNotRunning_returnsBadRequest() throws Exception {
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, PNG_HEADER);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(STOPPED);

        Response response = controller.uploadImage(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
        assertErrorContains(response, "not running");
    }

    @Test
    void uploadImage_notAnImage_returnsBadRequest() throws Exception {
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, "#!/bin/sh\nrm -rf /".getBytes());
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadImage(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
        assertErrorContains(response, "Unsupported image");
        verify(dockerTerminalPort, never()).copyFileToContainer(any(), any(), any(), anyBoolean());
    }

    @Test
    void uploadImage_exceedsImageLimit_returnsBadRequest() throws Exception {
        when(runtimeSettings.getTerminalImageMaxSizeMb()).thenReturn(1);
        byte[] big = new byte[1024 * 1024 + 1];
        System.arraycopy(PNG_HEADER, 0, big, 0, PNG_HEADER.length);
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, big);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadImage(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
        assertErrorContains(response, "maximum size of 1 MB");
        verify(dockerTerminalPort, never()).copyFileToContainer(any(), any(), any(), anyBoolean());
    }

    @Test
    void uploadImage_misconfiguredAttachmentsPath_returns500() throws Exception {
        when(runtimeSettings.getTerminalImageUploadPath()).thenReturn("relative/path");
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, PNG_HEADER);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadImage(VALID_CONTAINER_ID, input);

        assertEquals(500, response.getStatus());
        verify(dockerTerminalPort, never()).copyFileToContainer(any(), any(), any(), anyBoolean());
    }

    @Test
    @SuppressWarnings("unchecked")
    void uploadImage_validPng_copiesAndReturnsFullPath() throws Exception {
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, PNG_HEADER);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadImage(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);
        verify(dockerTerminalPort).copyFileToContainer(eq(VALID_CONTAINER_ID), pathCaptor.capture(), eq(ATTACHMENTS_PATH), eq(true));

        String filename = pathCaptor.getValue().getFileName().toString();
        assertTrue(filename.matches("clip-\\d+-[0-9a-f]{8}\\.png"), "unexpected generated name: " + filename);

        Map<String, String> entity = (Map<String, String>) response.getEntity();
        assertEquals(filename, entity.get("filename"));
        assertEquals(ATTACHMENTS_PATH, entity.get("remotePath"));
        assertEquals(ATTACHMENTS_PATH + "/" + filename, entity.get("path"));
    }

    @Test
    void uploadImage_jpegGetsJpgExtension_regardlessOfClientName() throws Exception {
        byte[] jpeg = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 0, 0x10, 'J', 'F', 'I', 'F', 0, 1};
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, jpeg);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadImage(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);
        verify(dockerTerminalPort).copyFileToContainer(any(), pathCaptor.capture(), any(), anyBoolean());
        assertTrue(pathCaptor.getValue().getFileName().toString().endsWith(".jpg"));
    }

    @Test
    void uploadImage_notAnImage_writesNoTempFile() throws Exception {
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, "plain text".getBytes());
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);
        java.util.Set<String> before = tempDirsMatching("container-upload-");

        controller.uploadImage(VALID_CONTAINER_ID, input);

        assertEquals(before, tempDirsMatching("container-upload-"));
    }

    @Test
    void uploadFile_neverAsksForDirectoryCreation() throws Exception {
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, "/root/.ssh", "authorized_keys", new byte[]{1});
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        controller.uploadFile(VALID_CONTAINER_ID, input);

        verify(dockerTerminalPort).copyFileToContainer(eq(VALID_CONTAINER_ID), any(Path.class), eq("/root/.ssh"), eq(false));
        verify(dockerTerminalPort, never()).copyFileToContainer(any(), any(), any(), eq(true));
    }

    // ---- Rate limiting must surface as 429, not a generic 500 ----

    @Test
    void uploadFile_rateLimited_propagatesToExceptionMapper() throws Exception {
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "test.txt", new byte[]{1});
        when(passwordValidationService.validateTerminalPassword(any()))
                .thenThrow(new br.com.fzdevx.domain.exception.RateLimitedException(30));

        assertThrows(br.com.fzdevx.domain.exception.RateLimitedException.class,
                () -> controller.uploadFile(VALID_CONTAINER_ID, input));
    }

    @Test
    void uploadImage_rateLimited_propagatesToExceptionMapper() throws Exception {
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, PNG_HEADER);
        when(passwordValidationService.validateTerminalPassword(any()))
                .thenThrow(new br.com.fzdevx.domain.exception.RateLimitedException(30));

        assertThrows(br.com.fzdevx.domain.exception.RateLimitedException.class,
                () -> controller.uploadImage(VALID_CONTAINER_ID, input));
    }

    // ---- Audit trail ----

    @Test
    void uploadFile_valid_writesAuditEntryUnderContainerName() throws Exception {
        MultipartFormDataInput input = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "script.sh", "abcde".getBytes());
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        controller.uploadFile(VALID_CONTAINER_ID, input);

        verify(auditLogger).log("TERMINAL_UPLOAD", CONTAINER_NAME,
                "id=" + VALID_CONTAINER_ID + ", file=script.sh, size=5 bytes, path=/tmp");
    }

    @Test
    void uploadImage_valid_writesAuditEntryWithGeneratedName() throws Exception {
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, PNG_HEADER);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        Response response = controller.uploadImage(VALID_CONTAINER_ID, input);

        @SuppressWarnings("unchecked")
        String filename = ((Map<String, String>) response.getEntity()).get("filename");
        verify(auditLogger).log("TERMINAL_IMAGE_UPLOAD", CONTAINER_NAME,
                "id=" + VALID_CONTAINER_ID + ", file=" + filename + ", size=" + PNG_HEADER.length + " bytes, path=" + ATTACHMENTS_PATH);
    }

    @Test
    void upload_fallsBackToContainerIdWhenNameUnknown() throws Exception {
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, PNG_HEADER);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(new ContainerRuntimeInfo(true, "img", null));

        controller.uploadImage(VALID_CONTAINER_ID, input);

        verify(auditLogger).log(eq("TERMINAL_IMAGE_UPLOAD"), eq(VALID_CONTAINER_ID), startsWith("file=clip-"));
    }

    @Test
    void upload_failuresAndRejectionsAreNotAudited() throws Exception {
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);

        controller.uploadImage(VALID_CONTAINER_ID, mockImageForm("wrong", PNG_HEADER));
        controller.uploadImage(VALID_CONTAINER_ID, mockImageForm(VALID_PASSWORD, "not an image".getBytes()));
        doThrow(new RuntimeException("Docker error")).when(dockerTerminalPort).copyFileToContainer(any(), any(), any(), anyBoolean());
        controller.uploadFile(VALID_CONTAINER_ID, mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "a.txt", new byte[]{1}));
        controller.uploadImage(VALID_CONTAINER_ID, mockImageForm(VALID_PASSWORD, PNG_HEADER));

        verify(auditLogger, never()).log(any(), any(), any());
    }

    private static java.util.Set<String> tempDirsMatching(String prefix) throws Exception {
        Path tmp = Path.of(System.getProperty("java.io.tmpdir"));
        try (var stream = Files.list(tmp)) {
            return stream.map(p -> p.getFileName().toString())
                    .filter(n -> n.startsWith(prefix))
                    .collect(java.util.stream.Collectors.toSet());
        }
    }

    @Test
    void uploadImage_cleansUpTempFiles() throws Exception {
        MultipartFormDataInput input = mockImageForm(VALID_PASSWORD, PNG_HEADER);
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);
        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);

        controller.uploadImage(VALID_CONTAINER_ID, input);

        verify(dockerTerminalPort).copyFileToContainer(any(), pathCaptor.capture(), any(), anyBoolean());
        Path tempFile = pathCaptor.getValue();
        assertFalse(Files.exists(tempFile), "Temp image should be deleted after upload");
        assertFalse(Files.exists(tempFile.getParent()), "Temp directory should be deleted after upload");
    }

    // ---- File attachments (any file, server-chosen directory) ----

    @Test
    void uploadAttachment_disabled_returnsForbidden() {
        when(runtimeSettings.isTerminalFileAttachmentEnabled()).thenReturn(false);

        Response response = controller.uploadAttachment(VALID_CONTAINER_ID, mock(MultipartFormDataInput.class));

        assertEquals(403, response.getStatus());
        verifyNoInteractions(dockerTerminalPort);
    }

    @Test
    void uploadAttachment_worksWithoutUploadAndImageFlags() throws Exception {
        when(runtimeSettings.isTerminalUploadEnabled()).thenReturn(false);
        when(runtimeSettings.isTerminalImageUploadEnabled()).thenReturn(false);
        MultipartFormDataInput input = mockAttachmentForm(VALID_PASSWORD, "report.pdf", new byte[]{1, 2, 3});
        allowRunningContainer();

        assertEquals(200, controller.uploadAttachment(VALID_CONTAINER_ID, input).getStatus());
    }

    @Test
    void uploadImage_ignoresFileAttachmentFlag() throws Exception {
        when(runtimeSettings.isTerminalFileAttachmentEnabled()).thenReturn(false);
        allowRunningContainer();

        assertEquals(200, controller.uploadImage(VALID_CONTAINER_ID, mockImageForm(VALID_PASSWORD, PNG_HEADER)).getStatus());
    }

    @Test
    void uploadAttachment_invalidContainerId_returnsBadRequest() {
        assertEquals(400, controller.uploadAttachment("not-hex!", mock(MultipartFormDataInput.class)).getStatus());
    }

    @Test
    void uploadAttachment_invalidPassword_returnsForbidden() throws Exception {
        MultipartFormDataInput input = mockAttachmentForm("wrong", "report.pdf", new byte[]{1});
        when(passwordValidationService.validateTerminalPassword("wrong")).thenReturn(false);

        assertEquals(403, controller.uploadAttachment(VALID_CONTAINER_ID, input).getStatus());
        verify(dockerTerminalPort, never()).copyFileToContainer(any(), any(), any(), anyBoolean());
    }

    @Test
    void uploadAttachment_containerNotRunning_returnsBadRequest() throws Exception {
        MultipartFormDataInput input = mockAttachmentForm(VALID_PASSWORD, "report.pdf", new byte[]{1});
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(STOPPED);

        Response response = controller.uploadAttachment(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
        assertErrorContains(response, "not running");
    }

    @Test
    void uploadAttachment_noFile_returnsBadRequest() throws Exception {
        MultipartFormDataInput input = mock(MultipartFormDataInput.class);
        InputPart passwordPart = mockStringPart(VALID_PASSWORD);
        when(input.getFormDataMap()).thenReturn(Map.of("password", List.of(passwordPart)));
        allowRunningContainer();

        Response response = controller.uploadAttachment(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
        assertErrorContains(response, "no file");
    }

    @Test
    void uploadAttachment_misconfiguredAttachmentsPath_returns500() throws Exception {
        when(runtimeSettings.getTerminalImageUploadPath()).thenReturn("relative/dir");
        MultipartFormDataInput input = mockAttachmentForm(VALID_PASSWORD, "report.pdf", new byte[]{1});
        allowRunningContainer();

        Response response = controller.uploadAttachment(VALID_CONTAINER_ID, input);

        assertEquals(500, response.getStatus());
        assertErrorContains(response, "misconfigured");
        verify(dockerTerminalPort, never()).copyFileToContainer(any(), any(), any(), anyBoolean());
    }

    @Test
    void uploadAttachment_exceedsAttachmentLimit_returnsBadRequest() throws Exception {
        when(runtimeSettings.getTerminalFileAttachmentMaxSizeMb()).thenReturn(1);
        MultipartFormDataInput input = mockAttachmentForm(VALID_PASSWORD, "big.bin", new byte[1024 * 1024 + 1]);
        allowRunningContainer();

        Response response = controller.uploadAttachment(VALID_CONTAINER_ID, input);

        assertEquals(400, response.getStatus());
        assertErrorContains(response, "maximum size of 1 MB");
        verify(dockerTerminalPort, never()).copyFileToContainer(any(), any(), any(), anyBoolean());
    }

    @Test
    @SuppressWarnings("unchecked")
    void uploadAttachment_valid_keepsNameAddsSuffixAndReturnsFullPath() throws Exception {
        MultipartFormDataInput input = mockAttachmentForm(VALID_PASSWORD, "Relatório final.PDF", "abcde".getBytes());
        allowRunningContainer();
        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);

        Response response = controller.uploadAttachment(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        Map<String, String> entity = (Map<String, String>) response.getEntity();
        String filename = entity.get("filename");
        assertTrue(filename.matches("Relat_rio_final-[0-9a-f]{8}\\.pdf"), filename);
        assertEquals(ATTACHMENTS_PATH, entity.get("remotePath"));
        assertEquals(ATTACHMENTS_PATH + "/" + filename, entity.get("path"));
        // Admin-configured directory: missing parents may be created, as for images.
        verify(dockerTerminalPort).copyFileToContainer(eq(VALID_CONTAINER_ID), pathCaptor.capture(), eq(ATTACHMENTS_PATH), eq(true));
        assertEquals(filename, pathCaptor.getValue().getFileName().toString());
    }

    @Test
    @SuppressWarnings("unchecked")
    void uploadAttachment_pathInClientName_neverLeavesTheAttachmentsDirectory() throws Exception {
        MultipartFormDataInput input = mockAttachmentForm(VALID_PASSWORD, "../../etc/passwd", new byte[]{1});
        allowRunningContainer();

        Response response = controller.uploadAttachment(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        String filename = ((Map<String, String>) response.getEntity()).get("filename");
        assertTrue(filename.matches("passwd-[0-9a-f]{8}"), filename);
        verify(dockerTerminalPort).copyFileToContainer(any(), any(), eq(ATTACHMENTS_PATH), eq(true));
    }

    @Test
    void uploadAttachment_twoUploadsOfTheSameFile_getDifferentNames() throws Exception {
        allowRunningContainer();

        Response first = controller.uploadAttachment(VALID_CONTAINER_ID, mockAttachmentForm(VALID_PASSWORD, "a.log", new byte[]{1}));
        Response second = controller.uploadAttachment(VALID_CONTAINER_ID, mockAttachmentForm(VALID_PASSWORD, "a.log", new byte[]{1}));

        assertNotEquals(((Map<?, ?>) first.getEntity()).get("path"), ((Map<?, ?>) second.getEntity()).get("path"));
    }

    @Test
    void uploadAttachment_copyThrows_returns500AndCleansUp() throws Exception {
        MultipartFormDataInput input = mockAttachmentForm(VALID_PASSWORD, "report.pdf", new byte[]{1});
        allowRunningContainer();
        ArgumentCaptor<Path> pathCaptor = ArgumentCaptor.forClass(Path.class);
        doThrow(new RuntimeException("Docker error")).when(dockerTerminalPort)
                .copyFileToContainer(any(), pathCaptor.capture(), any(), anyBoolean());

        Response response = controller.uploadAttachment(VALID_CONTAINER_ID, input);

        assertEquals(500, response.getStatus());
        assertFalse(Files.exists(pathCaptor.getValue()), "Temp file should be deleted after a failed upload");
        assertFalse(Files.exists(pathCaptor.getValue().getParent()), "Temp directory should be deleted after a failed upload");
        verifyNoInteractions(auditLogger);
    }

    @Test
    void uploadAttachment_rateLimited_propagatesToExceptionMapper() throws Exception {
        MultipartFormDataInput input = mockAttachmentForm(VALID_PASSWORD, "report.pdf", new byte[]{1});
        when(passwordValidationService.validateTerminalPassword(any()))
                .thenThrow(new br.com.fzdevx.domain.exception.RateLimitedException(30));

        assertThrows(br.com.fzdevx.domain.exception.RateLimitedException.class,
                () -> controller.uploadAttachment(VALID_CONTAINER_ID, input));
    }

    @Test
    void uploadAttachment_valid_writesAuditEntryWithStoredName() throws Exception {
        MultipartFormDataInput input = mockAttachmentForm(VALID_PASSWORD, "server.log", "abcde".getBytes());
        allowRunningContainer();

        Response response = controller.uploadAttachment(VALID_CONTAINER_ID, input);

        @SuppressWarnings("unchecked")
        String filename = ((Map<String, String>) response.getEntity()).get("filename");
        verify(auditLogger).log("TERMINAL_ATTACHMENT_UPLOAD", CONTAINER_NAME,
                "id=" + VALID_CONTAINER_ID + ", file=" + filename + ", size=5 bytes, path=" + ATTACHMENTS_PATH);
    }

    // ---- Terminal switched off: no upload endpoint may work on its own flag ----

    @Test
    void everyUpload_terminalDisabled_returnsForbiddenWithoutTouchingTheContainer() throws Exception {
        when(runtimeSettings.isTerminalEnabled()).thenReturn(false);

        assertEquals(403, controller.uploadFile(VALID_CONTAINER_ID, mock(MultipartFormDataInput.class)).getStatus());
        assertEquals(403, controller.uploadImage(VALID_CONTAINER_ID, mock(MultipartFormDataInput.class)).getStatus());
        assertEquals(403, controller.uploadAttachment(VALID_CONTAINER_ID, mock(MultipartFormDataInput.class)).getStatus());
        verifyNoInteractions(dockerTerminalPort);
    }

    // ---- Multipart input is always released ----

    @Test
    void everyUpload_closesTheMultipartInput() throws Exception {
        allowRunningContainer();
        MultipartFormDataInput ok = mockAttachmentForm(VALID_PASSWORD, "a.log", new byte[]{1});
        MultipartFormDataInput rejected = mockAttachmentForm("wrong", "a.log", new byte[]{1});
        MultipartFormDataInput file = mockForm(VALID_PASSWORD, VALID_REMOTE_PATH, "a.txt", new byte[]{1});
        MultipartFormDataInput image = mockImageForm(VALID_PASSWORD, PNG_HEADER);

        controller.uploadAttachment(VALID_CONTAINER_ID, ok);
        controller.uploadAttachment(VALID_CONTAINER_ID, rejected);
        controller.uploadFile(VALID_CONTAINER_ID, file);
        controller.uploadImage(VALID_CONTAINER_ID, image);

        verify(ok).close();
        verify(rejected).close();
        verify(file).close();
        verify(image).close();
    }

    // ---- Filename parsing ----

    @Test
    void uploadAttachment_semicolonInTheName_keepsTheWholeNameAndExtension() throws Exception {
        allowRunningContainer();
        MultipartFormDataInput input = mockAttachmentForm(VALID_PASSWORD, "report;final.pdf", new byte[]{1});

        Response response = controller.uploadAttachment(VALID_CONTAINER_ID, input);

        assertEquals(200, response.getStatus());
        @SuppressWarnings("unchecked")
        String filename = ((Map<String, String>) response.getEntity()).get("filename");
        assertTrue(filename.matches("report_final-[0-9a-f]{8}\\.pdf"), filename);
    }

    @Test
    void extractFilename_handlesQuotedBareAndExtendedForms() {
        assertEquals("a;b.txt", ContainerFileUploadController.extractFilename(partWithDisposition("form-data; name=\"file\"; filename=\"a;b.txt\"")));
        assertEquals("plain.txt", ContainerFileUploadController.extractFilename(partWithDisposition("form-data; name=file; filename=plain.txt")));
        assertEquals("x.txt", ContainerFileUploadController.extractFilename(partWithDisposition("form-data; name=\"file\"; FileName = \"x.txt\"; size=3")));
        // filename*= is another parameter: only the plain one is read
        assertEquals("fallback.txt", ContainerFileUploadController.extractFilename(
                partWithDisposition("form-data; name=\"file\"; filename*=UTF-8''%C3%A7.txt; filename=\"fallback.txt\"")));
        assertNull(ContainerFileUploadController.extractFilename(partWithDisposition("form-data; name=\"file\"")));
    }

    private static InputPart partWithDisposition(String value) {
        InputPart part = mock(InputPart.class);
        MultivaluedHashMap<String, String> headers = new MultivaluedHashMap<>();
        headers.putSingle("Content-Disposition", value);
        when(part.getHeaders()).thenReturn(headers);
        return part;
    }

    private void allowRunningContainer() {
        when(passwordValidationService.validateTerminalPassword(VALID_PASSWORD)).thenReturn(true);
        when(dockerTerminalPort.inspectContainer(VALID_CONTAINER_ID)).thenReturn(RUNNING);
    }

    private MultipartFormDataInput mockAttachmentForm(String password, String filename, byte[] content) throws Exception {
        MultipartFormDataInput input = mock(MultipartFormDataInput.class);
        InputPart passwordPart = mockStringPart(password);
        InputPart filePart = mockFilePart(filename, content);
        when(input.getFormDataMap()).thenReturn(Map.of(
                "password", List.of(passwordPart),
                "file", List.of(filePart)
        ));
        return input;
    }

    private MultipartFormDataInput mockImageForm(String password, byte[] content) throws Exception {
        MultipartFormDataInput input = mock(MultipartFormDataInput.class);
        InputPart passwordPart = mockStringPart(password);
        InputPart filePart = mockFilePart("image.png", content);
        when(input.getFormDataMap()).thenReturn(Map.of(
                "password", List.of(passwordPart),
                "file", List.of(filePart)
        ));
        return input;
    }

    // ---- Helpers ----

    @SuppressWarnings("unchecked")
    private void assertErrorContains(Response response, String substring) {
        Map<String, String> entity = (Map<String, String>) response.getEntity();
        assertTrue(entity.get("error").toLowerCase().contains(substring.toLowerCase()),
                "Expected error to contain '" + substring + "' but got: " + entity.get("error"));
    }

    private MultipartFormDataInput mockForm(String password, String remotePath, String filename, byte[] fileContent) throws Exception {
        MultipartFormDataInput input = mock(MultipartFormDataInput.class);

        InputPart passwordPart = mockStringPart(password);
        InputPart remotePathPart = mockStringPart(remotePath);
        InputPart filePart = mockFilePart(filename, fileContent);

        when(input.getFormDataMap()).thenReturn(Map.of(
                "password", List.of(passwordPart),
                "remotePath", List.of(remotePathPart),
                "file", List.of(filePart)
        ));
        return input;
    }

    private MultipartFormDataInput mockFormNoFile(String password, String remotePath) throws Exception {
        MultipartFormDataInput input = mock(MultipartFormDataInput.class);

        InputPart passwordPart = mockStringPart(password);
        InputPart remotePathPart = mockStringPart(remotePath);

        when(input.getFormDataMap()).thenReturn(Map.of(
                "password", List.of(passwordPart),
                "remotePath", List.of(remotePathPart)
        ));
        return input;
    }

    private InputPart mockStringPart(String value) throws Exception {
        InputPart part = mock(InputPart.class);
        when(part.getBodyAsString()).thenReturn(value);
        return part;
    }

    private InputPart mockFilePart(String filename, byte[] content) throws Exception {
        InputPart part = mock(InputPart.class);
        MultivaluedHashMap<String, String> headers = new MultivaluedHashMap<>();
        headers.putSingle("Content-Disposition", "form-data; name=\"file\"; filename=\"" + filename + "\"");
        when(part.getHeaders()).thenReturn(headers);
        when(part.getBody(eq(java.io.InputStream.class), any())).thenReturn(new ByteArrayInputStream(content));
        return part;
    }
}
