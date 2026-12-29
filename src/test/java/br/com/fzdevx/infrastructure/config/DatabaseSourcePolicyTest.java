package br.com.fzdevx.infrastructure.config;

import br.com.fzdevx.domain.model.auth.Permission;
import br.com.fzdevx.domain.model.auth.Tenant;
import br.com.fzdevx.application.port.TenantRepository;
import br.com.fzdevx.infrastructure.persistence.DatabaseService;
import jakarta.enterprise.context.ContextNotActiveException;
import org.eclipse.microprofile.config.Config;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DatabaseSourcePolicyTest {

    private static final String DEV = "mywms-spk-dev";
    private static final String QA = "mywms-spk-dev-qa";

    private Config config;
    private AllowedRepositoryResolver allowed;
    private DatabaseService databaseService;
    private TenantRepository tenantRepository;
    private CurrentUser user;
    private DatabaseSourcePolicy policy;

    @BeforeEach
    void setUp() {
        config = mock(Config.class);
        allowed = mock(AllowedRepositoryResolver.class);
        databaseService = mock(DatabaseService.class);
        tenantRepository = mock(TenantRepository.class);
        lenient().when(config.getOptionalValue(anyString(), eq(String.class))).thenReturn(Optional.empty());
        lenient().when(allowed.isAllowed(anyString())).thenReturn(true);
        lenient().when(databaseService.hasDatabaseConfig(anyString())).thenReturn(true);
        lenient().when(tenantRepository.findAll()).thenReturn(List.of());

        // a fully configured pair: DEV may borrow from QA
        sources(DEV, QA);
        connectionEnv(QA, "DB_HOST=qa-pg,DB_PORT=5433");

        user = new CurrentUser();
        user.set("u1", "alice", Set.of(Permission.CONTAINERS_RUN));
        user.setCrossRepositoryDatabase(true);
        wire(user);
    }

    private void wire(CurrentUser currentUser) {
        policy = new DatabaseSourcePolicy();
        policy.config = config;
        policy.allowedRepositoryResolver = allowed;
        policy.databaseService = databaseService;
        policy.callerIdentity = TestCallerIdentity.of(currentUser);
        policy.tenantEntitlements = TestTenantEntitlements.forUser(currentUser, tenantRepository);
    }

    private void sources(String repository, String value) {
        when(config.getOptionalValue("repository.database-sources." + repository, String.class))
                .thenReturn(Optional.ofNullable(value));
    }

    private void connectionEnv(String repository, String value) {
        when(config.getOptionalValue("repository.pg-connection-env." + repository, String.class))
                .thenReturn(Optional.ofNullable(value));
    }

    // ---- which sources exist ----

    @Test
    void noAllowlist_meansTheFeatureIsOff() {
        sources(DEV, null);

        assertTrue(policy.configuredSources(DEV).isEmpty());
        assertTrue(policy.refusal(DEV, QA).isPresent());
    }

    @Test
    void allowlistIsPerImageRepository_andOneWay() {
        assertEquals(List.of(QA), policy.configuredSources(DEV));
        // QA was never told it may borrow from DEV
        assertTrue(policy.configuredSources(QA).isEmpty());
    }

    @Test
    void sourceWithoutConnectionEnv_isNotOffered() {
        // the container would keep DEV's host and open a same-named database there
        connectionEnv(QA, null);

        assertTrue(policy.configuredSources(DEV).isEmpty());
        assertTrue(policy.refusal(DEV, QA).isPresent());
    }

    @Test
    void sourceWithoutPgConfigOrNotAllowedToRun_isNotOffered() {
        when(databaseService.hasDatabaseConfig(QA)).thenReturn(false);
        assertTrue(policy.configuredSources(DEV).isEmpty());

        when(databaseService.hasDatabaseConfig(QA)).thenReturn(true);
        when(allowed.isAllowed(QA)).thenReturn(false);
        assertTrue(policy.configuredSources(DEV).isEmpty());
    }

    @Test
    void theRepositoryItself_andDuplicates_areIgnored() {
        sources(DEV, DEV + ", " + QA + "," + QA + ", ");

        assertEquals(List.of(QA), policy.configuredSources(DEV));
    }

    @Test
    void connectionEnv_isParsedLikeHiddenEnv() {
        assertEquals(Map.of("DB_HOST", "qa-pg", "DB_PORT", "5433"), policy.connectionEnv(QA));
        assertTrue(policy.connectionEnv(DEV).isEmpty());
    }

    // ---- who may use them ----

    @Test
    void ownRepository_isNeverRefused() {
        assertTrue(policy.refusal(DEV, DEV).isEmpty());
        assertTrue(policy.refusal(DEV, null).isEmpty());
        assertTrue(policy.refusal(DEV, " ").isEmpty());
    }

    @Test
    void grantedUser_mayBorrow() {
        assertTrue(policy.refusal(DEV, QA).isEmpty());
        assertEquals(List.of(QA), policy.sourcesForCaller(DEV));
    }

    @Test
    void userWithoutTheGrant_isRefused_evenAsAnAdmin() {
        CurrentUser admin = new CurrentUser();
        admin.set("u2", "root", Set.of(Permission.values()));
        wire(admin);

        assertTrue(policy.refusal(DEV, QA).orElseThrow().contains("not allowed"));
        assertTrue(policy.sourcesForCaller(DEV).isEmpty());
    }

    @Test
    void grantDoesNotReachASourceTheTenantIsNotEntitledTo() {
        Tenant squad = new Tenant();
        squad.setId("t1");
        squad.setName("squad");
        squad.setEnabledDatabases(List.of(DEV));
        when(tenantRepository.findAll()).thenReturn(List.of(squad));
        CurrentUser member = new CurrentUser();
        member.set("u3", "bob", Set.of(Permission.CONTAINERS_RUN), Set.of("t1"));
        member.setCrossRepositoryDatabase(true);
        wire(member);

        assertTrue(policy.refusal(DEV, QA).isPresent());
        assertTrue(policy.sourcesForCaller(DEV).isEmpty());

        squad.setEnabledDatabases(List.of(DEV, QA));
        wire(member);
        assertTrue(policy.refusal(DEV, QA).isEmpty());
    }

    @Test
    void rbacOff_onlyTheAllowlistGates() {
        wire(new CurrentUser());

        assertTrue(policy.refusal(DEV, QA).isEmpty());
        assertTrue(policy.refusal(QA, DEV).isPresent());
    }

    @Test
    void scheduledRun_hasNoCaller_butStillObeysTheAllowlist() {
        CurrentUser gone = mock(CurrentUser.class);
        when(gone.isRbacActive()).thenThrow(new ContextNotActiveException());
        wire(gone);

        assertTrue(policy.refusal(DEV, QA).isEmpty());
        // an admin removed the source after the schedule was written
        sources(DEV, null);
        assertTrue(policy.refusal(DEV, QA).isPresent());
    }
}
