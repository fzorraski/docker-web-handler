package br.com.fzdevx.infrastructure.config;

import br.com.fzdevx.domain.model.auth.Permission;
import jakarta.enterprise.context.RequestScoped;

import java.util.Set;

/**
 * Per-request identity holder, populated by the authentication filter after
 * session validation. When RBAC is not active, {@link #hasPermission} always
 * returns true so callers never need to check the auth mode themselves.
 */
@RequestScoped
public class CurrentUser {

    private String userId;
    private String username;
    private Set<Permission> permissions = Set.of();
    private Set<String> tenantIds = Set.of();
    private boolean rbacActive;
    private String serviceActor;
    private boolean crossRepositoryDatabase;

    public void set(String userId, String username, Set<Permission> permissions) {
        set(userId, username, permissions, Set.of());
    }

    public void set(String userId, String username, Set<Permission> permissions, Set<String> tenantIds) {
        this.userId = userId;
        this.username = username;
        this.permissions = permissions == null ? Set.of() : permissions;
        this.tenantIds = tenantIds == null ? Set.of() : tenantIds;
        this.rbacActive = true;
    }

    /**
     * Names a caller that authenticated outside RBAC (currently the CI API, which
     * carries an API key rather than a session). Attribution only: it deliberately
     * leaves {@link #rbacActive} false, so such a caller keeps the unrestricted
     * access {@link #hasPermission} already grants it.
     */
    public void setServiceActor(String serviceActor) {
        this.serviceActor = serviceActor;
    }

    public String getServiceActor() {
        return serviceActor;
    }

    /**
     * A detached copy for work that outlives the request scope; see
     * {@link CallerIdentity}. Sets are already immutable, so sharing them is safe.
     */
    public CurrentUser detachedCopy() {
        CurrentUser copy = new CurrentUser();
        if (rbacActive) {
            copy.set(userId, username, permissions, tenantIds);
        }
        copy.crossRepositoryDatabase = crossRepositoryDatabase;
        copy.serviceActor = serviceActor;
        return copy;
    }

    public boolean hasPermission(Permission permission) {
        return !rbacActive || permissions.contains(permission);
    }

    public void setCrossRepositoryDatabase(boolean crossRepositoryDatabase) {
        this.crossRepositoryDatabase = crossRepositoryDatabase;
    }

    /**
     * Whether the caller may use a database from another repository's server.
     * A per-user grant rather than a role permission; with RBAC off there are no
     * users to grant it to, so the admin's source allowlist is the only gate.
     */
    public boolean canUseCrossRepositoryDatabase() {
        return !rbacActive || crossRepositoryDatabase;
    }

    public boolean isRbacActive() {
        return rbacActive;
    }

    public String getUserId() {
        return userId;
    }

    public String getUsername() {
        return username;
    }

    public Set<Permission> getPermissions() {
        return permissions;
    }

    public Set<String> getTenantIds() {
        return tenantIds;
    }
}
