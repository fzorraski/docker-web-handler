package br.com.fzdevx.infrastructure.config;

import br.com.fzdevx.application.port.SettingsRepository;
import br.com.fzdevx.domain.model.RuntimeSettingKey;
import br.com.fzdevx.domain.model.RuntimeSettings;

import java.util.Map;

/**
 * A real {@link RuntimeSettingsService} over an in-memory store, for unit tests of the classes
 * that read their limits from it. With no {@code Config}, every {@link RuntimeSettingKey}
 * setting has the default its property has in code.
 */
public final class TestRuntimeSettings {

    private TestRuntimeSettings() {
    }

    public static RuntimeSettingsService defaults() {
        return with(Map.of());
    }

    /** The given settings overridden, as if an admin had saved them in the Settings tab. */
    public static RuntimeSettingsService with(Map<RuntimeSettingKey, Object> overrides) {
        RuntimeSettings stored = new RuntimeSettings();
        overrides.forEach((setting, value) -> stored.getValues().put(setting.key(), setting.toStored(value)));
        RuntimeSettingsService service = new RuntimeSettingsService();
        service.settingsRepository = new SettingsRepository() {
            private RuntimeSettings current = stored;

            @Override
            public RuntimeSettings get() {
                return current;
            }

            @Override
            public void save(RuntimeSettings settings) {
                current = settings;
            }
        };
        return service;
    }
}
