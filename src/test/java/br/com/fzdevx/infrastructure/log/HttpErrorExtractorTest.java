package br.com.fzdevx.infrastructure.log;

import br.com.fzdevx.domain.model.ApiCallPair;
import br.com.fzdevx.domain.model.HttpRequestError;
import br.com.fzdevx.domain.model.LogLine;
import br.com.fzdevx.domain.model.OrphanRequest;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class HttpErrorExtractorTest {

    private static final LocalDateTime T0 = LocalDateTime.of(2026, 12, 14, 5, 59, 3);
    private static final String UT = "UT005023: Exception handling request to %s: "
            + "org.jboss.resteasy.spi.UnhandledException: javax.ejb.EJBTransactionRolledbackException: "
            + "javax.transaction.RollbackException: ARJUNA016053: Could not commit transaction.";

    private final HttpErrorExtractor extractor = new HttpErrorExtractor();
    private final List<LogLine> lines = new ArrayList<>();

    private int header(int second, String thread, String message) {
        lines.add(new LogLine(lines.size() + 1, T0.plusSeconds(second), "ERROR", "io.undertow.request", thread, message, "server.log"));
        return lines.size();
    }

    private void stack(String message) {
        lines.add(new LogLine(lines.size() + 1, null, null, null, null, message, "server.log"));
    }

    private OrphanRequest orphan(int line, int second, String thread, String endpoint) {
        return new OrphanRequest(endpoint, thread, T0.plusSeconds(second), "{}", line, "server.log");
    }

    @Test
    void readsUrlExceptionAndLastCause() {
        header(0, "default task-1", UT.formatted("/los-mobile/ws/app/sendScreenLogToWms/"));
        stack("\tat org.jboss.resteasy.core.ExceptionHandler.handleApplicationException(ExceptionHandler.java:82)");
        stack("Caused by: javax.ejb.EJBTransactionRolledbackException: javax.transaction.RollbackException");
        stack("\t... 55 more");
        stack("Caused by: javax.persistence.OptimisticLockException: Batch update returned unexpected row count from update [0]");
        stack("\t... 141 more");
        header(1, "default task-2", "something else");

        var result = extractor.extract(lines, List.of(), List.of(), 0, null);

        assertEquals(1, result.errors().size());
        HttpRequestError error = result.errors().getFirst();
        assertEquals("/los-mobile/ws/app/sendScreenLogToWms/", error.url());
        assertEquals("default task-1", error.thread());
        assertEquals(T0, error.timestamp());
        assertEquals("org.jboss.resteasy.spi.UnhandledException", error.exceptionType());
        assertEquals("javax.persistence.OptimisticLockException", error.rootCauseType());
        assertTrue(error.rootCause().startsWith("javax.persistence.OptimisticLockException: Batch update"));
        assertEquals(1, error.lineNumber());
        assertNull(error.requestLineNumber());
    }

    @Test
    void withoutAStackTraceTheExceptionIsTheCause() {
        header(0, "default task-1", "UT005023: Exception handling request to /api/x: java.lang.IllegalStateException: boom");

        HttpRequestError error = extractor.extract(lines, List.of(), List.of(), 0, null).errors().getFirst();

        assertEquals("/api/x", error.url());
        assertEquals("java.lang.IllegalStateException", error.rootCauseType());
        assertEquals("java.lang.IllegalStateException: boom", error.rootCause());
    }

    @Test
    void linksEachErrorToTheOrphanRequestItsThreadLeftBeforeIt() {
        int firstRequest = header(0, "default task-1", "OrderWS/attQuantColetada Request = {}");
        int otherThread = header(1, "default task-2", "OrderWS/getPosition Request = {}");
        header(2, "default task-1", UT.formatted("/los-mobile/ws/order/attQuantColetada/"));
        int secondRequest = header(3, "default task-1", "OrderWS/attQuantColetada Request = {}");
        header(4, "default task-1", UT.formatted("/los-mobile/ws/order/attQuantColetada/"));
        header(5, "default task-3", UT.formatted("/los-mobile/ws/app/testConnection/"));

        var orphans = List.of(
                orphan(firstRequest, 0, "default task-1", "OrderWS/attQuantColetada"),
                orphan(otherThread, 1, "default task-2", "OrderWS/getPosition"),
                orphan(secondRequest, 3, "default task-1", "OrderWS/attQuantColetada"));

        List<HttpRequestError> errors = extractor.extract(lines, orphans, List.of(), 0, null).errors();

        assertEquals(3, errors.size());
        assertEquals(firstRequest, errors.get(0).requestLineNumber());
        assertEquals("OrderWS/attQuantColetada", errors.get(0).requestEndpoint());
        assertEquals(secondRequest, errors.get(1).requestLineNumber());
        assertNull(errors.get(2).requestLineNumber());
    }

    @Test
    void anOrphanIsNotLinkedOnceItsThreadCompletedAnotherCall() {
        int staleRequest = header(0, "default task-1", "OrderWS/getPosition Request = {}");
        int pairedRequest = header(10, "default task-1", "OrderWS/getOrders Request = {}");
        header(11, "default task-1", "OrderWS/getOrders Response = []");
        header(500, "default task-1", UT.formatted("/los-mobile/ws/app/testConnection/"));

        var orphans = List.of(orphan(staleRequest, 0, "default task-1", "OrderWS/getPosition"));
        var paired = List.of(new ApiCallPair("OrderWS/getOrders", null, "default task-1",
                T0.plusSeconds(10), T0.plusSeconds(11), 1000, -1, false, "{}", "[]",
                pairedRequest, pairedRequest + 1, "server.log", false));

        assertNull(extractor.extract(lines, orphans, paired, 0, null).errors().getFirst().requestLineNumber());
        // the same orphan with no completed call in between is the request that failed
        assertEquals(staleRequest, extractor.extract(lines, orphans, List.of(), 0, null).errors().getFirst().requestLineNumber());
    }

    @Test
    void anErrorDoesNotReachPastARequestAnotherErrorAlreadyTook() {
        int oldRequest = header(0, "default task-1", "OrderWS/getPosition Request = {}");
        int request = header(10, "default task-1", "OrderWS/attQuantColetada Request = {}");
        header(11, "default task-1", UT.formatted("/los-mobile/ws/order/attQuantColetada/"));
        // its request was never logged
        header(20, "default task-1", UT.formatted("/los-mobile/ws/app/testConnection/"));

        var orphans = List.of(
                orphan(oldRequest, 0, "default task-1", "OrderWS/getPosition"),
                orphan(request, 10, "default task-1", "OrderWS/attQuantColetada"));

        List<HttpRequestError> errors = extractor.extract(lines, orphans, List.of(), 0, null).errors();

        assertEquals(request, errors.get(0).requestLineNumber());
        assertNull(errors.get(1).requestLineNumber());
    }

    @Test
    void aColonInsideTheUrlDoesNotEndIt() {
        header(0, "default task-1", "UT005023: Exception handling request to /ws/order/urn:wms:42/: java.lang.IllegalStateException: boom");
        header(1, "default task-1", "UT005023: Exception handling request to /api/x:");
        stack("java.lang.IllegalArgumentException: bad");

        List<HttpRequestError> errors = extractor.extract(lines, List.of(), List.of(), 0, null).errors();

        assertEquals("/ws/order/urn:wms:42/", errors.get(0).url());
        assertEquals("java.lang.IllegalStateException", errors.get(0).exceptionType());
        assertEquals("/api/x", errors.get(1).url());
    }

    @Test
    void stopsAtTheLimitAndReportsIt() {
        for (int i = 0; i < 4; i++) header(i, "default task-1", UT.formatted("/api/x"));

        var result = extractor.extract(lines, List.of(), List.of(), 2, null);

        assertEquals(2, result.errors().size());
        assertTrue(result.truncated());
    }
}
