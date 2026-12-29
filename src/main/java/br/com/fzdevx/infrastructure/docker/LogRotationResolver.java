package br.com.fzdevx.infrastructure.docker;

import com.github.dockerjava.api.model.HostConfig;
import com.github.dockerjava.api.model.LogConfig;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.Config;

import java.util.Map;

@ApplicationScoped
public class LogRotationResolver {

    @Inject
    Config config;

    @Inject
    br.com.fzdevx.infrastructure.config.RuntimeSettingsService runtimeSettings;

    public boolean isEnabled(String repository) {
        return config.getOptionalValue(
                "repository.log-rotation.enabled." + repository, Boolean.class)
                .orElseGet(() -> runtimeSettings.booleanValue(br.com.fzdevx.domain.model.RuntimeSettingKey.CONTAINER_LOG_ROTATION_ENABLED));
    }

    public void apply(HostConfig hostConfig, String repository) {
        if (!isEnabled(repository)) {
            return;
        }
        String maxSize = config.getOptionalValue(
                "repository.log-rotation.max-size." + repository, String.class)
                .orElseGet(() -> runtimeSettings.stringValue(br.com.fzdevx.domain.model.RuntimeSettingKey.CONTAINER_LOG_ROTATION_MAX_SIZE));
        String maxFiles = config.getOptionalValue(
                "repository.log-rotation.max-files." + repository, String.class)
                .orElseGet(() -> runtimeSettings.stringValue(br.com.fzdevx.domain.model.RuntimeSettingKey.CONTAINER_LOG_ROTATION_MAX_FILES));
        hostConfig.withLogConfig(new LogConfig(
                LogConfig.LoggingType.JSON_FILE,
                Map.of("max-size", maxSize, "max-file", maxFiles)));
    }
}
