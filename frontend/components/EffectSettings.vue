<template>
  <div class="effect-settings" role="group" :aria-labelledby="labelId">
    <b-message v-if="probeFailed && setting.enabled" type="is-warning" :closable="false">
      The lyrics' layout couldn't be measured, so the preview and the video leave this effect out.
    </b-message>
    <b-message v-else-if="error && setting.enabled" type="is-danger" :closable="false">
      {{ error }}
    </b-message>
    <b-field horizontal>
      <template #label>
        <span :id="labelId">{{ effect.name }}</span>
        {{ " " }}
        <viewport-tooltip wide :label="effect.description">
          <b-icon size="is-small" icon="circle-question"></b-icon>
        </viewport-tooltip>
      </template>
      <b-switch
        :model-value="setting.enabled"
        :ariaLabelledby="labelId"
        @update:model-value="(enabled: boolean) => update({ enabled })"
      ></b-switch>
    </b-field>
    <template v-if="setting.enabled">
      <b-field v-for="[name, spec] in Object.entries(effect.options)" :key="name" horizontal>
        <template #label>
          <span :id="optionLabelId(name)">{{ spec.label }}</span>
          {{ " " }}
          <viewport-tooltip v-if="spec.help" wide :label="spec.help">
            <b-icon size="is-small" icon="circle-question"></b-icon>
          </viewport-tooltip>
        </template>
        <b-numberinput
          v-if="spec.kind === 'number'"
          v-bind="{ 'aria-labelledby': optionLabelId(name) }"
          expanded
          :model-value="Number(options[name])"
          :min="spec.min"
          :max="spec.max"
          :step="spec.step ?? 1"
          :min-step="0.01"
          controls-position="compact"
          @update:model-value="(v: number | null | undefined) => v != null && setOption(name, v)"
        ></b-numberinput>
        <b-switch
          v-else-if="spec.kind === 'toggle'"
          :model-value="options[name] === true"
          :ariaLabelledby="optionLabelId(name)"
          @update:model-value="(on: boolean) => setOption(name, on)"
        ></b-switch>
        <b-select
          v-else-if="spec.kind === 'choice'"
          expanded
          v-bind="{ 'aria-labelledby': optionLabelId(name) }"
          :model-value="options[name]"
          @update:model-value="(value: string) => setOption(name, value)"
        >
          <option v-for="(label, value) in spec.choices" :key="value" :value="value">
            {{ label }}
          </option>
        </b-select>
        <color-field
          v-else
          :model-value="Color.parse(String(options[name]))"
          :label="`${effect.name} ${spec.label}`.toLowerCase()"
          @update:model-value="(c: Color) => setOption(name, c.toString('hex'))"
        />
      </b-field>
      <b-field v-for="picker in trackPickers" :key="picker.name" horizontal>
        <template #label>
          <span :id="optionLabelId(picker.name)">{{ picker.label }}</span>
          {{ " " }}
          <viewport-tooltip wide :label="TRACK_HELP">
            <b-icon size="is-small" icon="circle-question"></b-icon>
          </viewport-tooltip>
        </template>
        <track-select
          expanded
          include-auto
          v-bind="{ 'aria-labelledby': optionLabelId(picker.name) }"
          :kind="picker.kinds"
          :include-full="picker.includeFull"
          :model-value="setting.tracks?.[picker.name] ?? 'auto'"
          @update:model-value="(choice: string) => setTrack(picker.name, choice)"
        />
      </b-field>
    </template>
  </div>
</template>

<script lang="ts">
import { defineComponent, PropType } from "vue";
import Color from "buefy/src/utils/color";
import ColorField from "@/components/ColorField.vue";
import TrackSelect from "@/components/TrackSelect.vue";
import ViewportTooltip from "@/components/ViewportTooltip.vue";
import { Effect, OptionSchema, OptionValues, resolveOptions } from "@/lib/effects";
import { offeredStemKinds, TrackChoice } from "@/lib/effects/features";
import { EffectSetting, effectSetting, withEffectSetting } from "@/lib/effects/settings";
import { useMediaStore } from "@/stores/media";
import { usePluginsStore } from "@/stores/plugins";
import { useSettingsStore } from "@/stores/settings";
import type { TrackKind } from "@/types";

const TRACK_HELP =
  "The track that the effect follows. Automatic uses the stems separated along with the video's backing track, or else the latest ones.";

interface TrackPicker {
  name: string;
  label: string;
  kinds: TrackKind[];
  includeFull: boolean;
}

/**
 * An effect's switch, and its options while it is on.
 */
export default defineComponent({
  components: { ColorField, TrackSelect, ViewportTooltip },
  props: {
    effect: { type: Object as PropType<Effect>, required: true },
    // True when the last layout probe failed.
    // False before the first one finishes, and while the subtitles have a layout.
    probeFailed: { type: Boolean, default: false },
    // The error from the last time the preview ran the effect, if there was one.
    error: { type: String, default: undefined },
  },
  setup() {
    return {
      settingsStore: useSettingsStore(),
      mediaStore: useMediaStore(),
      pluginsStore: usePluginsStore(),
      Color,
      TRACK_HELP,
    };
  },
  computed: {
    labelId(): string {
      return `effect-${this.effect.id}-label`;
    },
    setting(): EffectSetting {
      return effectSetting(this.settingsStore.videoOptions.visualEffects, this.effect);
    },
    options(): OptionValues<OptionSchema> {
      return resolveOptions(this.effect.options, this.setting.options);
    },
    // A feature with `sameTrackAs` has no picker.
    // Any other feature gets one once the project has a stem that it accepts.
    trackPickers(): TrackPicker[] {
      const stems: Record<TrackKind, unknown[]> = {
        vocals: this.mediaStore.vocalSources,
        backing: this.mediaStore.backingSources,
      };
      return Object.entries(this.effect.features ?? {}).flatMap(([name, request]) => {
        if ("sameTrackAs" in request) {
          return [];
        }
        const kinds = offeredStemKinds(request);
        return kinds.some((kind) => stems[kind].length > 0)
          ? [
              {
                name,
                label: request.label ?? "Audio Track",
                kinds,
                includeFull: request.from.includes("song"),
              },
            ]
          : [];
      });
    },
  },
  methods: {
    optionLabelId(option: string): string {
      return `effect-${this.effect.id}-${option}-label`;
    },
    update(change: Partial<EffectSetting>) {
      this.write({ ...this.setting, ...change });
    },
    write(setting: EffectSetting) {
      const { videoOptions } = this.settingsStore;
      videoOptions.visualEffects = withEffectSetting(
        videoOptions.visualEffects,
        { ...setting, version: this.effect.version },
        this.pluginsStore.installed.map(({ id }) => id),
      );
    },
    /**
     * Picks the track of a feature. "auto" removes the pick.
     */
    setTrack(feature: string, choice: string) {
      const tracks = { ...this.setting.tracks };
      if (choice === "auto") {
        delete tracks[feature];
      } else {
        tracks[feature] = choice as TrackChoice;
      }
      const setting: EffectSetting = { ...this.setting, tracks };
      if (Object.keys(tracks).length === 0) {
        delete setting.tracks;
      }
      this.write(setting);
    },
    /**
     * Sets an option. A number outside the option's range is ignored.
     * Clamping it would rewrite a number while it is being typed, such as the 1 of 12.
     */
    setOption(option: string, value: number | string | boolean) {
      const spec = this.effect.options[option];
      if (spec.kind === "number" && !(Number(value) >= spec.min && Number(value) <= spec.max)) {
        return;
      }
      const options = { ...this.setting.options, [option]: value };
      this.update({ options: resolveOptions(this.effect.options, options) });
    },
  },
});
</script>

<style scoped>
.effect-settings .message {
  margin-bottom: 0.75rem;
}
</style>
