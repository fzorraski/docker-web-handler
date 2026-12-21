package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.usecase.QueryTransactionContentionUseCase.Query;
import br.com.fzdevx.domain.model.ContentionEvent;
import br.com.fzdevx.domain.model.ContentionType;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class QueryTransactionContentionUseCaseTest {

    private static final LocalDateTime T0 = LocalDateTime.of(2026, 12, 14, 11, 0);

    private final QueryTransactionContentionUseCase useCase = new QueryTransactionContentionUseCase();

    private static ContentionEvent event(ContentionType type, int minute, String thread, String... components) {
        // the first three are stock unit updates, the rest quote no statement
        String table = minute < 30 ? (minute == 29 ? "los_device" : "mywms_stockunit") : null;
        return new ContentionEvent(type, List.of(components), thread, T0.plusMinutes(minute), minute, "server.log", "msg", table);
    }

    private final List<ContentionEvent> events = List.of(
            event(ContentionType.OPTIMISTIC_LOCK, 21, "task-1", "StockUnitServiceBean.create", "SparkTranferBean.splitStock"),
            event(ContentionType.OPTIMISTIC_LOCK, 24, "task-2", "StockUnitServiceBean.create"),
            event(ContentionType.OPTIMISTIC_LOCK, 29, "task-1"),
            event(ContentionType.IDLE_IN_TRANSACTION, 31, "worker-1"),
            event(ContentionType.MARKED_ROLLBACK, 65, "worker-1", "SparkStartReplenishOrderBean.createRplByItem"));

    @Test
    void summarizesByTypeComponentAndWindow() {
        var summary = useCase.summary(events, 10);

        assertEquals(5, summary.total());
        assertEquals(ContentionType.OPTIMISTIC_LOCK, summary.byType().getFirst().type());
        assertEquals(3, summary.byType().getFirst().count());
        assertEquals(T0.plusMinutes(21), summary.byType().getFirst().firstSeen());
        assertEquals(T0.plusMinutes(29), summary.byType().getFirst().lastSeen());

        assertEquals("StockUnitServiceBean.create", summary.byComponent().getFirst().component());
        assertEquals(2, summary.byComponent().getFirst().count());

        assertEquals(List.of("mywms_stockunit", "los_device"),
                summary.byTable().stream().map(QueryTransactionContentionUseCase.TableCount::table).toList());
        assertEquals(2, summary.byTable().getFirst().count());

        assertEquals(List.of(T0.plusMinutes(20), T0.plusMinutes(30), T0.plusMinutes(60)),
                summary.timeline().stream().map(QueryTransactionContentionUseCase.Bucket::bucketStart).toList());
        assertEquals(T0.plusMinutes(20), summary.peak().bucketStart());
        assertEquals(3, summary.peak().total());
        assertEquals(3, summary.peak().counts().get(ContentionType.OPTIMISTIC_LOCK));
    }

    @Test
    void anInvalidWindowFallsBackToTheDefaultAndNoEventsMeansNoPeak() {
        var summary = useCase.summary(List.of(), 0);

        assertEquals(10, summary.bucketMinutes());
        assertNull(summary.peak());
    }

    @Test
    void filtersByTypeComponentThreadAndTime() {
        assertEquals(3, useCase.query(events, new Query("optimistic_lock", null, null, null, null, null, 0, 50)).total());
        assertEquals(2, useCase.query(events, new Query(null, "StockUnitServiceBean.create", null, null, null, null, 0, 50)).total());
        assertEquals(2, useCase.query(events, new Query(null, QueryTransactionContentionUseCase.NO_COMPONENT, null, null, null, null, 0, 50)).total());
        assertEquals(2, useCase.query(events, new Query(null, null, null, "worker-1", null, null, 0, 50)).total());
        assertEquals(2, useCase.query(events, new Query(null, null, "mywms_stockunit", null, null, null, 0, 50)).total());
        assertEquals(List.of("los_device", "mywms_stockunit"), useCase.getFilters(events).get("tables"));
        assertEquals(3, useCase.query(events, new Query(null, null, null, null, T0.plusMinutes(20), T0.plusMinutes(30), 0, 50)).total());
    }
}
