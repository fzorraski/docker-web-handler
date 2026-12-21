package br.com.fzdevx.domain.model.auth;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class BuiltInRolesTest {

    @Test
    void onlySuperAdmin_seesAllTenants() {
        assertTrue(BuiltInRoles.superAdmin().hasPermission(Permission.TENANTS_VIEW_ALL));
        // admins administer the tenants assigned to them, not the whole install
        assertFalse(BuiltInRoles.admin().hasPermission(Permission.TENANTS_VIEW_ALL));
    }

    @Test
    void admin_isEverythingExceptSystemConfigAndCrossTenantReach() {
        // an exact set: a permission added later must not land in ADMIN unnoticed
        assertEquals(
                java.util.EnumSet.complementOf(java.util.EnumSet.of(
                        Permission.SYSTEM_CONFIG, Permission.TENANTS_VIEW_ALL)),
                java.util.EnumSet.copyOf(BuiltInRoles.admin().getPermissions()));
    }

    @Test
    void operatorAndViewer_areTenantBound() {
        assertFalse(BuiltInRoles.operator().hasPermission(Permission.TENANTS_VIEW_ALL));
        assertFalse(BuiltInRoles.viewer().hasPermission(Permission.TENANTS_VIEW_ALL));
    }

    @Test
    void auditLogView_isAdminAndAbove_creatorVisibilityIsBroader() {
        // full audit trail: admins and up only
        assertTrue(BuiltInRoles.superAdmin().hasPermission(Permission.AUDIT_LOG_VIEW));
        assertTrue(BuiltInRoles.admin().hasPermission(Permission.AUDIT_LOG_VIEW));
        assertFalse(BuiltInRoles.operator().hasPermission(Permission.AUDIT_LOG_VIEW));
        assertFalse(BuiltInRoles.viewer().hasPermission(Permission.AUDIT_LOG_VIEW));

        // creator visibility: operators keep it, viewers don't
        assertTrue(BuiltInRoles.admin().hasPermission(Permission.AUDIT_VIEW));
        assertTrue(BuiltInRoles.operator().hasPermission(Permission.AUDIT_VIEW));
        assertFalse(BuiltInRoles.viewer().hasPermission(Permission.AUDIT_VIEW));
    }

    @Test
    void databaseDelete_isAdminAndAbove_operatorsStillRestoreAndSnapshot() {
        assertTrue(BuiltInRoles.superAdmin().hasPermission(Permission.DATABASE_DELETE));
        assertTrue(BuiltInRoles.admin().hasPermission(Permission.DATABASE_DELETE));
        assertFalse(BuiltInRoles.operator().hasPermission(Permission.DATABASE_DELETE),
                "operators must not destroy databases, dumps or snapshots");
        assertFalse(BuiltInRoles.viewer().hasPermission(Permission.DATABASE_DELETE));

        // the rest of the database workflow stays with the operator
        assertTrue(BuiltInRoles.operator().hasPermission(Permission.DATABASE_OPERATE));
        assertTrue(BuiltInRoles.operator().hasPermission(Permission.DATABASE_UPLOAD));
        // including their own databases: without delete-own, the overwrite fence
        // would break the operator's daily restore-refresh into a DB they created
        assertTrue(BuiltInRoles.operator().hasPermission(Permission.DATABASE_DELETE_OWN));
        assertFalse(BuiltInRoles.viewer().hasPermission(Permission.DATABASE_DELETE_OWN));
    }

    @Test
    void postRestoreScriptsManage_isAdminAndAbove() {
        assertTrue(BuiltInRoles.superAdmin().hasPermission(Permission.POST_RESTORE_SCRIPTS_MANAGE));
        assertTrue(BuiltInRoles.admin().hasPermission(Permission.POST_RESTORE_SCRIPTS_MANAGE));
        assertFalse(BuiltInRoles.operator().hasPermission(Permission.POST_RESTORE_SCRIPTS_MANAGE));
        assertFalse(BuiltInRoles.viewer().hasPermission(Permission.POST_RESTORE_SCRIPTS_MANAGE));
    }

    @Test
    void onlySuperAdmin_holdsSystemConfig() {
        assertTrue(BuiltInRoles.superAdmin().hasPermission(Permission.SYSTEM_CONFIG));
        assertFalse(BuiltInRoles.admin().hasPermission(Permission.SYSTEM_CONFIG));
        assertFalse(BuiltInRoles.operator().hasPermission(Permission.SYSTEM_CONFIG));
        assertFalse(BuiltInRoles.viewer().hasPermission(Permission.SYSTEM_CONFIG));
    }

    @Test
    void logsCompare_isForEveryBuiltInRole() {
        for (Role role : BuiltInRoles.all()) {
            assertTrue(role.hasPermission(Permission.LOGS_COMPARE), role.getName());
        }
    }
}
