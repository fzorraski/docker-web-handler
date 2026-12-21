package br.com.fzdevx.application.usecase;

import br.com.fzdevx.domain.model.HttpRequestError;
import br.com.fzdevx.domain.model.OrphanRequest;
import jakarta.enterprise.context.ApplicationScoped;

import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Counts, per endpoint, the requests that never logged a response. The endpoint statistics are
 * built from completed calls only, so on their own they show which endpoints are slow but not
 * which ones fail.
 */
@ApplicationScoped
public class GetEndpointFailuresUseCase {

    /**
     * @param noResponse requests with no response in the log (orphan requests)
     * @param http500    how many of those are known to have ended in an HTTP 500
     */
    public record EndpointFailures(int noResponse, int http500) {}

    public Map<String, EndpointFailures> execute(List<OrphanRequest> orphans, List<HttpRequestError> httpErrors) {
        Map<String, int[]> counts = new TreeMap<>();
        for (OrphanRequest orphan : orphans) {
            if (orphan.endpoint() == null) continue;
            counts.computeIfAbsent(orphan.endpoint(), _ -> new int[2])[0]++;
        }
        for (HttpRequestError error : httpErrors) {
            // Only errors linked to their request name an endpoint, and that request is an orphan.
            if (error.requestEndpoint() == null) continue;
            int[] count = counts.get(error.requestEndpoint());
            if (count != null) count[1]++;
        }
        Map<String, EndpointFailures> result = new TreeMap<>();
        counts.forEach((endpoint, count) -> result.put(endpoint, new EndpointFailures(count[0], count[1])));
        return result;
    }
}
