<template>
  <div class="plugins-settings" role="group" aria-label="Plugins">
    <b-message v-if="missing.length > 0" type="is-warning" :closable="false">
      This project uses plugins that aren't installed.
    </b-message>
    <ul
      v-if="pluginsStore.installed.length > 0 || missing.length > 0"
      aria-label="Plugins"
      class="mb-3"
    >
      <li v-for="plugin in pluginsStore.installed" :key="plugin.id" class="plugin">
        <span>{{ plugin.name }}, version {{ plugin.version }}</span>
        <b-button
          size="is-small"
          type="is-danger is-light"
          icon-left="trash-can"
          :aria-label="`Remove ${plugin.name}`"
          @click="pluginsStore.remove(plugin.id)"
        />
      </li>
      <li v-for="{ id } in missing" :key="id" class="plugin">
        <span class="missing">{{ id }} (missing)</span>
        <b-button
          size="is-small"
          type="is-danger is-light"
          icon-left="trash-can"
          :aria-label="`Forget ${id}`"
          @click="forget(id)"
        />
      </li>
    </ul>
    <b-button label="Install a Plugin" icon-left="plus" @click="isInstalling = true" />
    <!-- The settings column would clip the dialog. -->
    <teleport to="body">
      <install-plugin-modal v-model="isInstalling" />
    </teleport>
  </div>
</template>

<script lang="ts">
import { defineComponent } from "vue";
import InstallPluginModal from "@/components/InstallPluginModal.vue";
import { EffectSetting, missingPlugins } from "@/lib/effects/settings";
import { usePluginsStore } from "@/stores/plugins";
import { useSettingsStore } from "@/stores/settings";

/**
 * Lists the plugins installed in this browser, and the missing ones that the project uses.
 */
export default defineComponent({
  components: { InstallPluginModal },
  setup() {
    return { pluginsStore: usePluginsStore(), settingsStore: useSettingsStore() };
  },
  data() {
    return { isInstalling: false };
  },
  computed: {
    missing(): EffectSetting[] {
      return missingPlugins(this.settingsStore.videoOptions.visualEffects);
    },
  },
  methods: {
    /**
     * Removes the project's settings for a plugin that isn't installed.
     */
    forget(id: string) {
      const { videoOptions } = this.settingsStore;
      videoOptions.visualEffects = videoOptions.visualEffects.filter(
        (setting) => setting.id !== id,
      );
    },
  },
});
</script>

<style scoped>
.plugin {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.25rem;
}

/* Bulma's has-text-warning is too pale for the light theme. */
.missing {
  color: var(--bulma-warning-on-scheme);
}
</style>
