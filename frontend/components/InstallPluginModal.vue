<template>
  <b-modal
    :model-value="modelValue"
    @update:model-value="$emit('update:modelValue', $event)"
    has-modal-card
    trap-focus
    ariaRole="dialog"
    ariaModal
    ariaLabel="Install a plugin"
  >
    <div class="modal-card install-plugin-modal">
      <header class="modal-card-head">
        <p class="modal-card-title">Install a plugin</p>
        <button type="button" class="delete" aria-label="Close" @click="close" />
      </header>
      <section class="modal-card-body">
        <b-message type="is-warning" :closable="false">
          Only install plugins that you trust. They run in a sandbox without access to the network,
          your files or your other projects. They can still read the lyrics and timings of this
          project, draw anything on the video, and slow your browser down.
        </b-message>
        <file-upload label="File" expanded accept=".js,.mjs" v-model="file" />
        <b-field label="Or paste its code">
          <b-input
            :model-value="code"
            @update:model-value="(text?: string | number) => (code = String(text ?? ''))"
            type="textarea"
            aria-label="Plugin code"
            custom-class="is-family-monospace"
          />
        </b-field>
        <b-message v-if="error" type="is-danger" :closable="false">{{ error }}</b-message>
      </section>
      <footer class="modal-card-foot">
        <div class="buttons">
          <b-button label="Cancel" @click="close" />
          <b-button
            label="Install"
            type="is-primary"
            :disabled="!file && code.trim() === ''"
            :loading="busy"
            @click="install"
          />
        </div>
      </footer>
    </div>
  </b-modal>
</template>

<script lang="ts">
import { defineComponent } from "vue";
import FileUpload from "@/components/FileUpload.vue";
import { inspectPlugin } from "@/lib/effects/sandbox/inspect";
import { usePluginsStore } from "@/stores/plugins";

/**
 * Installs a plugin from a file or from pasted code, after reading its manifest in the sandbox.
 */
export default defineComponent({
  components: { FileUpload },
  props: {
    modelValue: { type: Boolean, default: false },
  },
  emits: ["update:modelValue"],
  setup() {
    return { pluginsStore: usePluginsStore() };
  },
  data() {
    return {
      file: null as File | null,
      code: "",
      error: null as string | null,
      busy: false,
      // This changes when the dialog opens or closes, so that closing it cancels the installation.
      session: 0,
    };
  },
  watch: {
    modelValue() {
      this.session++;
      this.file = null;
      this.code = "";
      this.error = null;
      this.busy = false;
    },
  },
  methods: {
    close() {
      this.$emit("update:modelValue", false);
    },
    async install() {
      const { session } = this;
      this.busy = true;
      this.error = null;
      try {
        const plugin = await inspectPlugin(this.file ? await this.file.text() : this.code);
        if (session !== this.session) return;
        await this.pluginsStore.install(plugin);
        if (session === this.session) this.close();
      } catch (error) {
        if (session === this.session) {
          this.error = error instanceof Error ? error.message : String(error);
        }
      } finally {
        if (session === this.session) this.busy = false;
      }
    },
  },
});
</script>

<style scoped>
.install-plugin-modal {
  width: min(40rem, 100vw - 2rem);
}

.install-plugin-modal .buttons {
  margin-inline-start: auto;
}
</style>
