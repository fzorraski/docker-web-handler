package br.com.fzdevx.interfaces.rest;

import br.com.fzdevx.infrastructure.config.RuntimeSettingsService;
import jakarta.annotation.Priority;
import jakarta.inject.Inject;
import jakarta.ws.rs.Priorities;
import jakarta.ws.rs.WebApplicationException;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ContainerRequestFilter;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.ext.Provider;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bounds the request body of the terminal upload endpoints before RESTEasy parses it.
 * The multipart reader spools the whole body to disk ahead of the resource method, and the
 * server-wide limit is sized for database dumps (gigabytes), so without this a caller could
 * park far more than the upload cap on the server's temp disk. A declared Content-Length over
 * the limit is refused without reading anything; a body with no declared length is cut off
 * as soon as it grows past the limit.
 */
@Provider
@Priority(Priorities.USER)
public class TerminalUploadSizeFilter implements ContainerRequestFilter {

    /** Room for the multipart boundaries, part headers and the small text fields. */
    static final long FRAMING_ALLOWANCE_BYTES = 1024 * 1024;

    private static final Pattern UPLOAD_PATH = Pattern.compile("^/?containers/[^/]+/upload(/image|/attachment)?/?$");

    @Inject
    RuntimeSettingsService runtimeSettings;

    @Override
    public void filter(ContainerRequestContext ctx) {
        if (!"POST".equals(ctx.getMethod())) return;
        Matcher m = UPLOAD_PATH.matcher(ctx.getUriInfo().getPath());
        if (!m.matches()) return;

        int maxSizeMb = maxSizeMb(m.group(1));
        long limit = (long) maxSizeMb * 1024 * 1024 + FRAMING_ALLOWANCE_BYTES;
        if (declaredLength(ctx) > limit) {
            ctx.abortWith(tooLarge(maxSizeMb));
            return;
        }
        ctx.setEntityStream(new CappedInputStream(ctx.getEntityStream(), limit, maxSizeMb));
    }

    /** Parsed as a long: {@code getLength()} is an int and cannot represent a multi-gigabyte body. */
    private static long declaredLength(ContainerRequestContext ctx) {
        String header = ctx.getHeaderString("Content-Length");
        if (header == null) return -1;
        try {
            return Long.parseLong(header.trim());
        } catch (NumberFormatException e) {
            return -1; // the capped stream still bounds whatever arrives
        }
    }

    private int maxSizeMb(String kind) {
        if (kind == null) return runtimeSettings.getTerminalUploadMaxSizeMb();
        return "/image".equals(kind)
                ? runtimeSettings.getTerminalImageMaxSizeMb()
                : runtimeSettings.getTerminalFileAttachmentMaxSizeMb();
    }

    private static Response tooLarge(int maxSizeMb) {
        return Response.status(Response.Status.REQUEST_ENTITY_TOO_LARGE)
                .type(MediaType.APPLICATION_JSON)
                .entity(Map.of("error", "Upload exceeds the maximum size of " + maxSizeMb + " MB."))
                .build();
    }

    /** Fails the read once more than {@code limit} bytes came through, whatever the client declared. */
    static final class CappedInputStream extends FilterInputStream {
        private final long limit;
        private final int maxSizeMb;
        private long count;

        CappedInputStream(InputStream in, long limit, int maxSizeMb) {
            super(in);
            this.limit = limit;
            this.maxSizeMb = maxSizeMb;
        }

        @Override
        public int read() throws IOException {
            int b = super.read();
            if (b != -1) counted(1);
            return b;
        }

        @Override
        public int read(byte[] buf, int off, int len) throws IOException {
            int n = super.read(buf, off, len);
            if (n > 0) counted(n);
            return n;
        }

        @Override
        public long skip(long n) throws IOException {
            long skipped = super.skip(n);
            if (skipped > 0) counted(skipped);
            return skipped;
        }

        private void counted(long n) {
            count += n;
            if (count > limit) throw new WebApplicationException(tooLarge(maxSizeMb));
        }
    }
}
