package br.com.fzdevx.application.usecase;

import br.com.fzdevx.application.usecase.GetEndpointFailuresUseCase.EndpointFailures;
import br.com.fzdevx.domain.model.HttpRequestError;
import br.com.fzdevx.domain.model.OrphanRequest;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class GetEndpointFailuresUseCaseTest {

    private static final LocalDateTime T0 = LocalDateTime.of(2026, 12, 14, 10, 0);

    private final GetEndpointFailuresUseCase useCase = new GetEndpointFailuresUseCase();

    private static OrphanRequest orphan(String endpoint, int line) {
        return new OrphanRequest(endpoint, "task-1", T0, "{}", line, "server.log");
    }

    private static HttpRequestError error(String requestEndpoint, Integer requestLine) {
        return new HttpRequestError("/ws/x/", "task-1", T0, "a.UnhandledException", "b.StaleStateException",
                "b.StaleStateException: stale", 99, "server.log", requestLine, requestEndpoint);
    }

    @Test
    void countsOrphansPerEndpointAndHowManyEndedInHttp500() {
        var orphans = List.of(orphan("OrderWS/attQuantColetada", 1), orphan("OrderWS/attQuantColetada", 5),
                orphan("OrderWS/attQuantColetada", 9), orphan("AplicativoWS/doLogin", 12));
        var errors = List.of(error("OrderWS/attQuantColetada", 1), error("OrderWS/attQuantColetada", 5),
                // not linked to a request: it names no endpoint and counts nowhere
                error(null, null));

        Map<String, EndpointFailures> result = useCase.execute(orphans, errors);

        assertEquals(new EndpointFailures(3, 2), result.get("OrderWS/attQuantColetada"));
        assertEquals(new EndpointFailures(1, 0), result.get("AplicativoWS/doLogin"));
        assertEquals(2, result.size());
    }

    @Test
    void noOrphansMeansNoEntries() {
        assertTrue(useCase.execute(List.of(), List.of(error(null, null))).isEmpty());
    }
}
