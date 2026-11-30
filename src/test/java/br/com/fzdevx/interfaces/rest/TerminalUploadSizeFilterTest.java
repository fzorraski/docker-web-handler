package br.com.fzdevx.interfaces.rest;

import br.com.fzdevx.infrastructure.config.RuntimeSettingsService;
import jakarta.ws.rs.WebApplicationException;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.UriInfo;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.io.ByteArrayInputStream;
import java.io.InputStream;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class TerminalUploadSizeFilterTest {

    private static final long MB = 1024 * 1024;
    private static final long ALLOWANCE = TerminalUploadSizeFilter.FRAMING_ALLOWANCE_BYTES;

    private TerminalUploadSizeFilter filter;

    @BeforeEach
    void setUp() {
        filter = new TerminalUploadSizeFilter();
        filter.runtimeSettings = mock(RuntimeSettingsService.class);
        when(filter.runtimeSettings.getTerminalUploadMaxSizeMb()).thenReturn(100);
        when(filter.runtimeSettings.getTerminalImageMaxSizeMb()).thenReturn(10);
        when(filter.runtimeSettings.getTerminalFileAttachmentMaxSizeMb()).thenReturn(25);
    }

    @Test
    void declaredLengthOverTheCap_isRefusedBeforeTheBodyIsRead() {
        ContainerRequestContext ctx = request("POST", "/containers/abc123/upload/attachment", 25 * MB + ALLOWANCE + 1);

        filter.filter(ctx);

        ArgumentCaptor<Response> response = ArgumentCaptor.forClass(Response.class);
        verify(ctx).abortWith(response.capture());
        assertEquals(413, response.getValue().getStatus());
        verify(ctx, never()).getEntityStream();
    }

    @Test
    void multiGigabyteLength_isRefused() {
        ContainerRequestContext ctx = request("POST", "/containers/abc123/upload", 4096 * MB);

        filter.filter(ctx);

        verify(ctx).abortWith(any());
    }

    @Test
    void eachEndpointUsesItsOwnCap() {
        long between = 10 * MB + ALLOWANCE + 1; // over the image cap, under the other two

        ContainerRequestContext image = request("POST", "containers/abc123/upload/image", between);
        ContainerRequestContext attachment = request("POST", "containers/abc123/upload/attachment", between);
        ContainerRequestContext upload = request("POST", "containers/abc123/upload", between);
        filter.filter(image);
        filter.filter(attachment);
        filter.filter(upload);

        verify(image).abortWith(any());
        verify(attachment, never()).abortWith(any());
        verify(upload, never()).abortWith(any());
    }

    @Test
    void lengthAtTheCap_passes() {
        ContainerRequestContext ctx = request("POST", "/containers/abc123/upload/attachment", 25 * MB + ALLOWANCE);

        filter.filter(ctx);

        verify(ctx, never()).abortWith(any());
    }

    @Test
    void undeclaredLength_isCutOffWhileReading() throws Exception {
        when(filter.runtimeSettings.getTerminalImageMaxSizeMb()).thenReturn(1);
        ContainerRequestContext ctx = request("POST", "/containers/abc123/upload/image", -1);
        when(ctx.getEntityStream()).thenReturn(new ByteArrayInputStream(new byte[(int) (MB + ALLOWANCE + 10)]));

        filter.filter(ctx);

        ArgumentCaptor<InputStream> wrapped = ArgumentCaptor.forClass(InputStream.class);
        verify(ctx).setEntityStream(wrapped.capture());
        WebApplicationException e = assertThrows(WebApplicationException.class, () -> wrapped.getValue().readAllBytes());
        assertEquals(413, e.getResponse().getStatus());
    }

    @Test
    void bodyWithinTheCap_readsThroughUnchanged() throws Exception {
        ContainerRequestContext ctx = request("POST", "/containers/abc123/upload/attachment", -1);
        when(ctx.getEntityStream()).thenReturn(new ByteArrayInputStream(new byte[]{1, 2, 3}));

        filter.filter(ctx);

        ArgumentCaptor<InputStream> wrapped = ArgumentCaptor.forClass(InputStream.class);
        verify(ctx).setEntityStream(wrapped.capture());
        assertArrayEquals(new byte[]{1, 2, 3}, wrapped.getValue().readAllBytes());
    }

    @Test
    void otherRoutesAndMethodsAreLeftAlone() {
        ContainerRequestContext dump = request("POST", "/database/dumps/upload", 4096 * MB);
        ContainerRequestContext get = request("GET", "/containers/abc123/upload", 4096 * MB);
        ContainerRequestContext deeper = request("POST", "/containers/abc123/upload/image/extra", 4096 * MB);

        filter.filter(dump);
        filter.filter(get);
        filter.filter(deeper);

        for (ContainerRequestContext ctx : new ContainerRequestContext[]{dump, get, deeper}) {
            verify(ctx, never()).abortWith(any());
            verify(ctx, never()).setEntityStream(any());
        }
    }

    private static ContainerRequestContext request(String method, String path, long length) {
        ContainerRequestContext ctx = mock(ContainerRequestContext.class);
        UriInfo uriInfo = mock(UriInfo.class);
        when(uriInfo.getPath()).thenReturn(path);
        when(ctx.getUriInfo()).thenReturn(uriInfo);
        when(ctx.getMethod()).thenReturn(method);
        when(ctx.getHeaderString("Content-Length")).thenReturn(length < 0 ? null : Long.toString(length));
        return ctx;
    }
}
