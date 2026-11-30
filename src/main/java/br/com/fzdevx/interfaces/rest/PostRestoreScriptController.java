package br.com.fzdevx.interfaces.rest;

import br.com.fzdevx.application.usecase.ManagePostRestoreScriptsUseCase;
import br.com.fzdevx.domain.exception.InvalidInputException;
import br.com.fzdevx.domain.model.PostRestoreScriptContent;
import br.com.fzdevx.domain.model.PostRestoreScriptListing;
import br.com.fzdevx.domain.model.auth.Permission;
import jakarta.inject.Inject;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DELETE;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.PathParam;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

import java.util.Map;

/**
 * Management of the post-restore script files. RBAC only (see
 * {@code AuthorizationFilter.RBAC_ONLY_RESOURCES}): without RBAC every permission
 * check passes, and these scripts run on every restore.
 */
@Path("/database/post-restore-scripts")
@RequiresPermission(Permission.POST_RESTORE_SCRIPTS_MANAGE)
@Produces(MediaType.APPLICATION_JSON)
public class PostRestoreScriptController {

    @Inject
    ManagePostRestoreScriptsUseCase useCase;

    @GET
    @Path("/repositories")
    public Map<String, Object> repositories() {
        boolean enabled = useCase.enabled();
        return Map.of("enabled", enabled,
                "repositories", enabled ? useCase.repositories() : java.util.List.of());
    }

    @GET
    public PostRestoreScriptListing list(@QueryParam("repository") String repository) {
        return useCase.list(repository);
    }

    @GET
    @Path("/{type}/{filename}")
    public PostRestoreScriptContent read(@PathParam("type") String type,
                                         @PathParam("filename") String filename,
                                         @QueryParam("repository") String repository) {
        return useCase.read(repository, mandatory(type), filename);
    }

    @POST
    @Path("/{type}")
    @Consumes(MediaType.APPLICATION_JSON)
    public Response create(@PathParam("type") String type,
                           @QueryParam("repository") String repository,
                           Map<String, Object> body) {
        PostRestoreScriptContent created = useCase.create(repository, mandatory(type),
                string(body, "filename"), string(body, "content"));
        return Response.status(Response.Status.CREATED).entity(created).build();
    }

    @PUT
    @Path("/{type}/{filename}")
    @Consumes(MediaType.APPLICATION_JSON)
    public PostRestoreScriptContent update(@PathParam("type") String type,
                                           @PathParam("filename") String filename,
                                           @QueryParam("repository") String repository,
                                           Map<String, Object> body) {
        Object lastModified = body == null ? null : body.get("lastModified");
        return useCase.update(repository, mandatory(type), filename, string(body, "content"),
                lastModified instanceof Number n ? n.longValue() : null);
    }

    @DELETE
    @Path("/{type}/{filename}")
    public Response delete(@PathParam("type") String type,
                           @PathParam("filename") String filename,
                           @QueryParam("repository") String repository) {
        useCase.delete(repository, mandatory(type), filename);
        return Response.noContent().build();
    }

    @POST
    @Path("/{type}/{filename}/move")
    @Consumes(MediaType.APPLICATION_JSON)
    public Response move(@PathParam("type") String type,
                         @PathParam("filename") String filename,
                         @QueryParam("repository") String repository,
                         Map<String, Object> body) {
        useCase.move(repository, mandatory(type), filename,
                mandatory(string(body, "type")), string(body, "filename"));
        return Response.noContent().build();
    }

    /** Body {@code {"source": "<repository>"}}: use that repository's scripts instead of this one's own. */
    @PUT
    @Path("/link")
    @Consumes(MediaType.APPLICATION_JSON)
    public Response link(@QueryParam("repository") String repository, Map<String, Object> body) {
        useCase.link(repository, string(body, "source"));
        return Response.noContent().build();
    }

    @DELETE
    @Path("/link")
    public Response unlink(@QueryParam("repository") String repository) {
        useCase.unlink(repository);
        return Response.noContent().build();
    }

    private static boolean mandatory(String type) {
        if ("mandatory".equals(type)) return true;
        if ("optional".equals(type)) return false;
        throw new InvalidInputException("Script type must be 'mandatory' or 'optional'.");
    }

    private static String string(Map<String, Object> body, String key) {
        return body != null && body.get(key) instanceof String s ? s : null;
    }
}
