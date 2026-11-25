<template>
  <div class="plugins-settings" role="group" aria-label="Plugins">
    <b-message v-if="missing.length > 0" type="is-warning" :closable="false">
      This project uses plugins that aren't installed.
    </b-message>
    <ul
      v-if="pluginsStore.installed.length > 0 || missing.length > 0"
      aria-label="Plugins"
      class="plugins mb-3"
    >
      <!-- A drag only changes the rows' `order`, since moving the elements would end the drag. -->
      <li
        v-for="plugin in pluginsStore.installed"
        :key="plugin.id"
        ref="rows"
        class="plugin"
        :class="{ dragged: plugin.id === dragged?.id }"
        :style="{ order: shownOrder.indexOf(plugin.id) }"
      >
        <button
          v-if="pluginsStore.installed.length > 1"
          type="button"
          class="grip"
          :aria-label="`Move ${plugin.name}`"
          @pointerdown="startDrag($event, plugin.id)"
          @pointermove="drag"
          @pointerup="drop"
          @lostpointercapture="dragged = null"
          @keydown.up.prevent.stop="step($event, plugin.id, -1)"
          @keydown.down.prevent.stop="step($event, plugin.id, 1)"
        >
          <b-icon size="is-small" icon="grip-vertical"></b-icon>
        </button>
        <span class="name">{{ plugin.name }}, version {{ plugin.version }}</span>
        <b-button
          size="is-small"
          type="is-danger is-light"
          icon-left="trash-can"
          :aria-label="`Remove ${plugin.name}`"
          @click="pluginsStore.remove(plugin.id)"
        />
      </li>
      <li v-for="{ id } in missing" :key="id" class="plugin" :style="{ order: shownOrder.length }">
        <span class="name missing">{{ id }} (missing)</span>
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
    return {
      isInstalling: false,
      // The plugin being dragged, and where it would be dropped.
      dragged: null as { id: string; place: number } | null,
    };
  },
  computed: {
    shownOrder(): string[] {
      const order = this.pluginsStore.installed.map(({ id }) => id);
      if (!this.dragged) {
        return order;
      }
      const { id, place } = this.dragged;
      const others = order.filter((other) => other !== id);
      return [...others.slice(0, place), id, ...others.slice(place)];
    },
    missing(): EffectSetting[] {
      return missingPlugins(this.settingsStore.videoOptions.visualEffects);
    },
  },
  methods: {
    startDrag(event: PointerEvent, id: string) {
      if (event.button !== 0) {
        return;
      }
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      this.dragged = { id, place: this.shownOrder.indexOf(id) };
    },
    drag(event: PointerEvent) {
      if (!this.dragged) {
        return;
      }
      const draggedRow = (event.currentTarget as HTMLElement).closest("li");
      const isAbove = (row: HTMLElement) => {
        const { top, bottom } = row.getBoundingClientRect();
        return row !== draggedRow && (top + bottom) / 2 < event.clientY;
      };
      this.dragged.place = (this.$refs.rows as HTMLElement[]).filter(isAbove).length;
    },
    drop() {
      if (this.dragged) {
        const { id, place } = this.dragged;
        this.dragged = null;
        this.move(id, place);
      }
    },
    /**
     * Moves a plugin up or down with the arrow keys.
     */
    async step(event: KeyboardEvent, id: string, by: -1 | 1) {
      const grip = event.currentTarget as HTMLElement;
      this.move(id, this.shownOrder.indexOf(id) + by);
      await this.$nextTick();
      // An element that is moved in the page loses the focus.
      grip.focus();
    },
    move(id: string, place: number) {
      const isInList = place >= 0 && place < this.shownOrder.length;
      if (isInList && place !== this.shownOrder.indexOf(id)) {
        void this.pluginsStore.move(id, place);
      }
    },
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
.plugins {
  display: flex;
  flex-direction: column;
}

.plugin {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.25rem;
  border-radius: var(--bulma-radius);
}

.plugin.dragged {
  background-color: var(--bulma-background);
}

.name {
  flex-grow: 1;
  text-align: start;
}

.grip {
  color: var(--bulma-text-weak);
  cursor: grab;
  touch-action: none;
}

.dragged .grip {
  cursor: grabbing;
}

/* Bulma's has-text-warning is too pale for the light theme. */
.missing {
  color: var(--bulma-warning-on-scheme);
}
</style>
