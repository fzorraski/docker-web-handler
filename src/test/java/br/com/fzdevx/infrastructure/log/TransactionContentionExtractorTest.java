package br.com.fzdevx.infrastructure.log;

import br.com.fzdevx.domain.model.ContentionEvent;
import br.com.fzdevx.domain.model.ContentionType;
import br.com.fzdevx.domain.model.LogLine;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TransactionContentionExtractorTest {

    private static final LocalDateTime T0 = LocalDateTime.of(2026, 5, 11, 0, 0, 14);
    private static final String EJB = "WFLYEJB0034: EJB Invocation failed on component %s for method "
            + "public abstract void br.com.sparkag.%s.%s(java.lang.Long,java.lang.String) throws java.lang.Exception: "
            + "javax.ejb.EJBTransactionRolledbackException";

    private final TransactionContentionExtractor extractor = new TransactionContentionExtractor();
    private final List<LogLine> lines = new ArrayList<>();

    private void header(long millis, String thread, String message) {
        lines.add(new LogLine(lines.size() + 1, T0.plusNanos(millis * 1_000_000), "ERROR", "x", thread, message, "server.log"));
    }

    private void stack(String message) {
        lines.add(new LogLine(lines.size() + 1, null, null, null, null, message, "server.log"));
    }

    private List<ContentionEvent> extract() {
        return extractor.extract(lines, 0, null).events();
    }

    @Test
    void foldsTheRecordsOfOneFailureIntoOneIncidentWithItsComponents() {
        header(0, "worker-1", "IJ031070: Transaction cannot proceed: STATUS_MARKED_ROLLBACK");
        header(2, "worker-1", EJB.formatted("LOSReplenishStockServiceBean", "Stock", "findReplenishStock"));
        stack("\tat org.hibernate.Foo.bar(Foo.java:1)");
        stack("Caused by: java.sql.SQLException: IJ031070: Transaction cannot proceed: STATUS_MARKED_ROLLBACK");
        header(4, "worker-1", EJB.formatted("SparkStartReplenishOrderBean", "Order", "createRplByItem"));
        stack("Caused by: java.sql.SQLException: IJ031070: Transaction cannot proceed: STATUS_MARKED_ROLLBACK");

        List<ContentionEvent> events = extract();

        assertEquals(1, events.size());
        ContentionEvent event = events.getFirst();
        assertEquals(ContentionType.MARKED_ROLLBACK, event.type());
        assertEquals(List.of("LOSReplenishStockServiceBean.findReplenishStock",
                "SparkStartReplenishOrderBean.createRplByItem"), event.components());
        assertEquals("worker-1", event.thread());
        assertEquals(T0, event.timestamp());
        assertEquals(1, event.lineNumber());
    }

    @Test
    void aComponentFailingAgainStartsANewIncident() {
        for (int i = 0; i < 3; i++) {
            header(i * 10L, "worker-1", EJB.formatted("SparkStartReplenishOrderBean", "Order", "createRplByItem"));
            stack("Caused by: java.sql.SQLException: IJ031070: Transaction cannot proceed: STATUS_MARKED_ROLLBACK");
        }

        assertEquals(3, extract().size());
    }

    @Test
    void recordsFarApartOrOnOtherThreadsAreSeparateIncidents() {
        header(0, "task-1", "HHH000315: Exception executing batch [org.hibernate.StaleStateException: Batch update returned unexpected row count from update [0]]");
        header(100, "task-2", "HHH000315: Exception executing batch [org.hibernate.StaleStateException: Batch update returned unexpected row count from update [0]]");
        header(5000, "task-1", "HHH000346: Error during managed flush [Batch update returned unexpected row count from update [0]; actual row count: 0; expected: 1]");

        List<ContentionEvent> events = extract();

        assertEquals(3, events.size());
        assertTrue(events.stream().allMatch(e -> e.type() == ContentionType.OPTIMISTIC_LOCK));
        assertTrue(events.stream().allMatch(e -> e.components().isEmpty()));
    }

    @Test
    void differentTypesOnTheSameThreadAreNotMerged() {
        header(0, "worker-1", "ERROR: deadlock detected");
        header(1, "worker-1", "FATAL: terminating connection due to idle-in-transaction timeout");

        List<ContentionEvent> events = extract();

        assertEquals(List.of(ContentionType.DEADLOCK, ContentionType.IDLE_IN_TRANSACTION),
                events.stream().map(ContentionEvent::type).toList());
    }

    @Test
    void anEjbFailureWithAnotherCauseIsIgnored() {
        header(0, "task-1", EJB.formatted("StockUnitServiceBean", "Stock", "create"));
        stack("Caused by: java.lang.NullPointerException");

        assertTrue(extract().isEmpty());
    }

    @Test
    void theSameMessageAgainWithNoEjbInTheChainIsANewIncident() {
        // a retry loop every 300 ms: each record is within the gap of the one before
        for (int i = 0; i < 4; i++) {
            header(i * 300L, "worker-1", "HHH000315: Exception executing batch [org.hibernate.StaleStateException: Batch update returned unexpected row count]");
            header(i * 300L + 1, "worker-1", "HHH000346: Error during managed flush [Batch update returned unexpected row count from update [0]]");
        }

        assertEquals(4, extract().size());
    }

    @Test
    void theSameMessageAgainStartsANewIncidentEvenAfterAnEjbWasNamed() {
        String hibernate = "HHH000315: Exception executing batch [org.hibernate.StaleStateException: Batch update returned unexpected row count]";
        header(0, "worker-1", hibernate);
        header(1, "worker-1", EJB.formatted("StockUnitServiceBean", "Stock", "create"));
        stack("Caused by: org.hibernate.StaleStateException: Batch update returned unexpected row count");
        header(200, "worker-1", hibernate);
        header(400, "worker-1", hibernate);
        header(401, "worker-1", EJB.formatted("StockUnitServiceBean", "Stock", "create"));
        stack("Caused by: org.hibernate.StaleStateException: Batch update returned unexpected row count");

        List<ContentionEvent> events = extract();

        assertEquals(3, events.size());
        // each incident starts at its Hibernate line, and the EJB that follows belongs to it
        assertEquals(List.of(1, 4, 5), events.stream().map(ContentionEvent::lineNumber).toList());
        assertEquals(List.of("StockUnitServiceBean.create"), events.get(2).components());
    }

    @Test
    void theStackTraceDecidesTheTypeWhenItNamesAMoreSpecificCause() {
        header(0, "worker-1", "ERROR: deadlock detected");
        header(2, "worker-1", EJB.formatted("FooBean", "Foo", "save") + ": javax.persistence.PessimisticLockException: could not execute statement");
        stack("Caused by: org.postgresql.util.PSQLException: ERROR: deadlock detected");

        List<ContentionEvent> events = extract();

        assertEquals(1, events.size());
        assertEquals(ContentionType.DEADLOCK, events.getFirst().type());
        assertEquals(List.of("FooBean.save"), events.getFirst().components());
    }

    @Test
    void theSettingNameIsNotAnIdleInTransactionIncident() {
        header(0, "worker-1", "SET idle_in_transaction_session_timeout = 60000");

        assertTrue(extract().isEmpty());
    }

    @Test
    void anIncidentDoesNotOutliveItsMaximumSpan() {
        // different messages, 900 ms apart: only the span limit separates them
        for (int i = 0; i < 12; i++) {
            header(i * 900L, "worker-1", "attempt " + i + " failed: org.hibernate.StaleStateException");
        }

        assertEquals(2, extract().size());
    }

    @Test
    void theLimitKeepsTheFirstIncidentsOfTheLog() {
        header(0, "quiet-thread", "ERROR: deadlock detected");
        for (int i = 1; i <= 5; i++) {
            header(i * 10_000L, "busy-thread", "org.hibernate.StaleStateException");
        }

        var result = extractor.extract(lines, 3, null);

        assertTrue(result.truncated());
        assertEquals(List.of(1, 2, 3), result.events().stream().map(ContentionEvent::lineNumber).toList());
        assertEquals(ContentionType.DEADLOCK, result.events().getFirst().type());
    }

    @Test
    void readsTheEjbComponentWithoutScanningAnEndlessLine() {
        assertEquals("FooBean.doIt", TransactionContentionExtractor.ejbComponent(
                "WFLYEJB0034: EJB Invocation failed on component FooBean for method public abstract void a.b.Foo.doIt(java.lang.Long) throws x"));
        String endless = "WFLYEJB0034: EJB Invocation failed on component X for method " + "a".repeat(2_000_000);
        long start = System.nanoTime();
        assertEquals(null, TransactionContentionExtractor.ejbComponent(endless));
        assertEquals(null, TransactionContentionExtractor.ejbComponent(endless + "("));
        assertTrue(System.nanoTime() - start < 1_000_000_000L);
        assertEquals(null, TransactionContentionExtractor.ejbComponent("WFLYEJB0034: something else"));
    }

    @Test
    void stopsAtTheLimitAndReportsIt() {
        for (int i = 0; i < 5; i++) {
            header(i * 10_000L, "task-1", "org.hibernate.StaleStateException");
        }

        var result = extractor.extract(lines, 3, null);

        assertEquals(3, result.events().size());
        assertTrue(result.truncated());
        assertFalse(extractor.extract(lines, 5, null).truncated());
    }
}
