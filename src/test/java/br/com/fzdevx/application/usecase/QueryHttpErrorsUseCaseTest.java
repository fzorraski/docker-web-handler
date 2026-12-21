package br.com.fzdevx.application.usecase;

import br.com.fzdevx.domain.model.HttpRequestError;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class QueryHttpErrorsUseCaseTest {

    private static final LocalDateTime T0 = LocalDateTime.of(2026, 12, 14, 10, 0);

    private final QueryHttpErrorsUseCase useCase = new QueryHttpErrorsUseCase();

    private static HttpRequestError error(String url, int minute, String thread, String cause, Integer requestLine) {
        return new HttpRequestError(url, thread, T0.plusMinutes(minute), "org.jboss.resteasy.spi.UnhandledException",
                cause, cause + ": message", minute, "server.log", requestLine, requestLine != null ? "OrderWS/x" : null);
    }

    private final List<HttpRequestError> errors = List.of(
            error("/ws/order/attQuantColetada/", 1, "task-1", "org.postgresql.util.PSQLException", 10),
            error("/ws/app/sendScreenLogToWms/", 2, "task-2", "javax.persistence.OptimisticLockException", null),
            error("/ws/order/attQuantColetada/", 5, "task-1", "org.postgresql.util.PSQLException", 40),
            error("/ws/order/attQuantColetada/", 9, "task-3", "java.lang.NullPointerException", null));

    @Test
    void groupsByUrlWithMostErrorsFirst() {
        var summary = useCase.summary(errors);

        assertEquals(2, summary.size());
        var top = summary.getFirst();
        assertEquals("/ws/order/attQuantColetada/", top.url());
        assertEquals(3, top.count());
        assertEquals(T0.plusMinutes(1), top.firstSeen());
        assertEquals(T0.plusMinutes(9), top.lastSeen());
        assertEquals(2, top.withRequest());
        assertEquals("org.postgresql.util.PSQLException", top.causes().getFirst().type());
        assertEquals(2, top.causes().getFirst().count());
    }

    @Test
    void filtersByUrlCauseAndThread() {
        assertEquals(3, useCase.query(errors, "/ws/order/attQuantColetada/", null, null, 0, 50).total());
        assertEquals(2, useCase.query(errors, null, "org.postgresql.util.PSQLException", null, 0, 50).total());
        assertEquals(1, useCase.query(errors, null, null, "task-2", 0, 50).total());
        assertEquals(List.of("/ws/app/sendScreenLogToWms/", "/ws/order/attQuantColetada/"),
                useCase.getFilters(errors).get("urls"));
    }
}
