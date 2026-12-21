package br.com.fzdevx.infrastructure.config;

import br.com.fzdevx.application.port.RoleRepository;
import br.com.fzdevx.application.port.UserRepository;
import br.com.fzdevx.domain.model.auth.BuiltInRoles;
import br.com.fzdevx.domain.model.auth.Permission;
import br.com.fzdevx.domain.model.auth.Role;
import br.com.fzdevx.domain.model.auth.User;
import br.com.fzdevx.domain.shared.PasswordHasher;
import io.quarkus.logging.Log;
import io.quarkus.runtime.StartupEvent;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.event.Observes;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Seeds RBAC storage on startup: upserts the built-in roles (so new catalog
 * permissions propagate to them) and creates the initial super admin from
 * config when no users exist yet.
 */
@ApplicationScoped
public class RbacBootstrap {

    @Inject
    RbacSettings rbacSettings;

    @Inject
    UserRepository userRepository;

    @Inject
    RoleRepository roleRepository;

    @ConfigProperty(name = "rbac.admin.username", defaultValue = "admin")
    String adminUsername;

    @ConfigProperty(name = "rbac.admin.password")
    Optional<String> adminPassword;

    void onStartup(@Observes StartupEvent event) {
        if (!rbacSettings.isRbacEnabled()) {
            return;
        }
        upsertBuiltInRoles();
        seedInitialAdmin();
        warnAboutTenantlessAdmins();
    }

    /**
     * An admin without cross-tenant reach administers their own tenants, so one
     * with no tenant at all sees no users and can create none. That is silent
     * from the inside - the Users tab is simply empty - and it is the default
     * state of every admin created before the ADMIN role became tenant-scoped,
     * so it is worth naming them at boot.
     */
    private void warnAboutTenantlessAdmins() {
        try {
            // roles are read once for the whole scan: findById re-reads the roles
            // file per call on the JSON backend, so a per-user lookup would be
            // O(users x roles) file reads at every boot
            Map<String, Role> rolesById = roleRepository.findAll().stream()
                    .collect(Collectors.toMap(Role::getId, Function.identity(), (a, b) -> a));
            List<String> stranded = userRepository.findAll().stream()
                    .filter(User::isEnabled)
                    .filter(user -> user.getTenantIds() == null || user.getTenantIds().isEmpty())
                    .filter(user -> {
                        Set<Permission> permissions = permissionsOf(user, rolesById);
                        return permissions.contains(Permission.USERS_MANAGE)
                                && !permissions.contains(Permission.TENANTS_VIEW_ALL)
                                && !permissions.contains(Permission.SYSTEM_CONFIG);
                    })
                    .map(User::getUsername)
                    .toList();
            if (!stranded.isEmpty()) {
                Log.warnf("These users can manage users but belong to no tenant, so they see none: %s. "
                        + "A super admin must assign their tenants.", String.join(", ", stranded));
            }
        } catch (RuntimeException e) {
            // a diagnostic must never keep the application from starting
            Log.debugf(e, "Could not check for tenantless admins.");
        }
    }

    private static Set<Permission> permissionsOf(User user, Map<String, Role> rolesById) {
        Set<Permission> permissions = EnumSet.noneOf(Permission.class);
        for (String roleId : user.getRoleIds()) {
            Role role = rolesById.get(roleId);
            if (role != null) {
                permissions.addAll(role.getPermissions());
            }
        }
        return permissions;
    }

    /**
     * Seeds the built-in roles and keeps them in sync with the permission
     * catalog, so a permission added in a new release reaches them without
     * manual work. A built-in role a super admin has edited is left untouched -
     * re-seeding it would silently revert that edit on every restart. Such a
     * role therefore does NOT pick up new catalog permissions; grant them in
     * the admin UI.
     */
    private void upsertBuiltInRoles() {
        // before the re-seed, which erases the sign that it is due: a start that
        // fails halfway then repeats it (it only adds what is missing)
        carryOverSplitPermissions(newlySplitPermissions());
        for (Role role : BuiltInRoles.all()) {
            Optional<Role> stored = roleRepository.findById(role.getId());
            if (stored.isPresent() && stored.get().isCustomized()) {
                Log.debugf("Built-in role '%s' was customized - leaving it as configured.", role.getName());
                continue;
            }
            roleRepository.save(role);
        }
        Log.debug("Built-in RBAC roles upserted.");
    }

    /**
     * Permissions that used to be part of another one. What they guard was
     * reachable with the older permission alone, so on the first start that
     * knows the new one every stored role holding the older one receives it:
     * nobody loses a page by upgrading. Key = new permission, value = the one
     * it was split from.
     */
    static final Map<Permission, Permission> SPLIT_FROM = Map.of(
            Permission.LOGS_COMPARE, Permission.LOGS_VIEW);

    /**
     * The split permissions this start is the first to know. No marker is
     * stored for it: an untouched built-in role that should hold the permission
     * and does not yet is the sign, and the re-seed right after makes it hold
     * it, so the carry-over runs once. A permission an admin later takes away
     * from a role is therefore not handed back at the next restart. When every
     * built-in role was customized nothing gives the sign and nothing is
     * carried over: the admin grants the permission by hand. Going back to a
     * release without the permission and upgrading again brings the sign back,
     * and with it the carry-over.
     */
    private Set<Permission> newlySplitPermissions() {
        Set<Permission> introduced = EnumSet.noneOf(Permission.class);
        for (Role role : BuiltInRoles.all()) {
            Optional<Role> stored = roleRepository.findById(role.getId());
            if (stored.isEmpty() || stored.get().isCustomized()) {
                continue;
            }
            for (Permission permission : SPLIT_FROM.keySet()) {
                if (role.hasPermission(permission) && !stored.get().hasPermission(permission)) {
                    introduced.add(permission);
                }
            }
        }
        return introduced;
    }

    /** Custom roles and edited built-in roles: the re-seed never touches them. */
    private void carryOverSplitPermissions(Set<Permission> introduced) {
        for (Permission permission : introduced) {
            Permission source = SPLIT_FROM.get(permission);
            for (Role role : roleRepository.findAll()) {
                if (role.hasPermission(source) && !role.hasPermission(permission)) {
                    roleRepository.update(role.getId(), stored -> stored.getPermissions().add(permission));
                    Log.infof("Role '%s' holds %s and received the new permission %s.",
                            role.getName(), source, permission);
                }
            }
        }
    }

    private void seedInitialAdmin() {
        if (userRepository.count() > 0) {
            return;
        }
        if (adminPassword.isEmpty() || adminPassword.get().isBlank()) {
            Log.error("RBAC is enabled but no users exist and 'rbac.admin.password' is not set. "
                    + "Nobody can log in. Set RBAC_ADMIN_PASSWORD (or rbac.admin.password) and restart.");
            return;
        }
        if (adminUsername == null || adminUsername.isBlank()) {
            Log.error("RBAC bootstrap skipped: 'rbac.admin.username' is blank.");
            return;
        }
        User admin = new User(adminUsername.trim(),
                PasswordHasher.hash(adminPassword.get()),
                BuiltInRoles.SUPER_ADMIN_ID);
        userRepository.save(admin);
        Log.infof("Seeded initial RBAC super admin user '%s'.", admin.getUsername());
    }
}
