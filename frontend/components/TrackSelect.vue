<template>
  <b-select
    :expanded="expanded"
    :model-value="selected"
    @update:model-value="(v: string) => $emit('update:modelValue', v)"
  >
    <option v-if="includeAuto" value="auto">Automatic</option>
    <option v-if="includeFull" value="full">Full track</option>
    <template v-for="stems in stemsByKind" :key="stems.kind">
      <optgroup v-for="group in stems.groups" :key="group.label" :label="group.label">
        <option v-for="option in group.options" :key="option.value" :value="option.value">
          {{ option.name }}
        </option>
      </optgroup>
    </template>
  </b-select>
</template>

<script lang="ts">
import { defineComponent, PropType } from "vue";
import { BSelect } from "buefy";
import { useMediaStore } from "@/stores/media";
import { TrackKind, TrackSource } from "@/types";
import { SEPARATION_MODEL_GROUPS } from "@/lib/separationModels";
import { parseFileSource, stemChoice, StemChoice } from "@/lib/trackSources";

const KIND_LABELS: Record<TrackKind, string> = { vocals: "Vocals", backing: "Backing" };

interface StemGroup {
  label: string;
  options: { value: StemChoice; name: string }[];
}

// Picks the full song, a stem from a separation or an uploaded track.
// The value is "auto", "full" or a stem.
// When both kinds are offered, the value of a model's stem includes its kind.
export default defineComponent({
  components: { BSelect },
  props: {
    kind: {
      type: [String, Array] as PropType<TrackKind | TrackKind[]>,
      required: true,
    },
    modelValue: {
      type: String as PropType<"auto" | "full" | StemChoice | null>,
      default: null,
    },
    includeFull: {
      type: Boolean,
      default: true,
    },
    includeAuto: Boolean,
    expanded: Boolean,
  },
  emits: ["update:modelValue"],
  setup() {
    return { mediaStore: useMediaStore() };
  },
  computed: {
    kinds(): TrackKind[] {
      return Array.isArray(this.kind) ? this.kind : [this.kind];
    },
    stemsByKind(): { kind: TrackKind; groups: StemGroup[] }[] {
      return this.kinds.map((kind) => {
        const sources = this.sourcesOf(kind);
        const models = SEPARATION_MODEL_GROUPS.map((group) => ({
          label: `${KIND_LABELS[kind]} · ${group.tracks[kind]}`,
          options: group.models
            .filter((entry) => sources.includes(entry.model))
            .map((entry) => ({ value: this.optionValue(kind, entry.model), name: entry.short })),
        }));
        const files = sources.flatMap((source) => {
          const file = parseFileSource(source);
          return file ? [{ value: this.optionValue(kind, source), name: file.name }] : [];
        });
        const groups = [...models, { label: `${KIND_LABELS[kind]} · uploaded`, options: files }];
        return { kind, groups: groups.filter(({ options }) => options.length > 0) };
      });
    },
    // A value with no option behind it, such as a track that was discarded, shows the first option.
    selected(): string | undefined {
      const options: string[] = [
        ...(this.includeAuto ? ["auto"] : []),
        ...(this.includeFull ? ["full"] : []),
        ...this.kinds.flatMap((kind) =>
          this.sourcesOf(kind).map((source) => this.optionValue(kind, source)),
        ),
      ];
      return this.modelValue && options.includes(this.modelValue) ? this.modelValue : options[0];
    },
  },
  methods: {
    sourcesOf(kind: TrackKind): TrackSource[] {
      return kind === "vocals" ? this.mediaStore.vocalSources : this.mediaStore.backingSources;
    },
    optionValue(kind: TrackKind, source: TrackSource): StemChoice {
      return this.kinds.length > 1 ? stemChoice(kind, source) : source;
    },
  },
});
</script>
