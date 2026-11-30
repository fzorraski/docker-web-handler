package br.com.fzdevx.interfaces.rest;

import io.quarkus.test.junit.QuarkusTest;
import io.quarkus.test.junit.QuarkusTestProfile;
import io.quarkus.test.junit.TestProfile;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.util.Map;

import static io.restassured.RestAssured.given;

/**
 * The size filter against the real HTTP stack: the refusal has to come from the filter,
 * before (declared length) or while (chunked) RESTEasy reads the multipart body.
 */
@QuarkusTest
@TestProfile(TerminalUploadSizeFilterHttpTest.NoAuth.class)
class TerminalUploadSizeFilterHttpTest {

    /** Login is not what is under test: without it the request reaches the size filter directly. */
    public static class NoAuth implements QuarkusTestProfile {
        @Override
        public Map<String, String> getConfigOverrides() {
            return Map.of("app.auth.enabled", "false");
        }
    }

    private static final String CONTAINER_ID = "abcdef123456";
    private static final String BOUNDARY = "----testboundary";
    // Image cap is 10 MB by default; 12 MB is past cap + framing allowance.
    private static final byte[] OVERSIZED = new byte[12 * 1024 * 1024];

    @Test
    void declaredOversizedBody_is413() {
        given().contentType("multipart/form-data; boundary=" + BOUNDARY)
                .body(OVERSIZED)
                .when().post("/api/containers/" + CONTAINER_ID + "/upload/image")
                .then().statusCode(413);
    }

    @Test
    void chunkedOversizedBody_is413() {
        byte[] head = ("--" + BOUNDARY + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.png\"\r\n"
                + "Content-Type: application/octet-stream\r\n\r\n").getBytes();
        byte[] body = new byte[head.length + OVERSIZED.length];
        System.arraycopy(head, 0, body, 0, head.length);

        given().contentType("multipart/form-data; boundary=" + BOUNDARY)
                .body(new ByteArrayInputStream(body))
                .when().post("/api/containers/" + CONTAINER_ID + "/upload/image")
                .then().statusCode(413);
    }
}
