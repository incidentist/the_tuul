<template>
  <aside ref="root" class="lyrics-preview" aria-label="Preview of the pages around the cursor">
    <div class="preview-frames">
      <figure
        v-for="frame in frames"
        :key="frame.key"
        class="preview-frame"
        :aria-label="frame.label"
      >
        <div class="preview-box">
          <subtitle-display
            v-show="frame.time !== null"
            :ref="(display) => setDisplay(frame.key, display)"
            :subtitles="subtitles"
            :fonts="fonts"
            :background-color="videoOptions.color.background.toString()"
            :background="
              videoOptions.useBackground ? (mediaStore.background ?? undefined) : undefined
            "
            :background-fit="videoOptions.backgroundFit"
            :time-map="timeMap"
          />
          <p v-if="frame.time === null" class="preview-placeholder">{{ frame.placeholder }}</p>
        </div>
      </figure>
    </div>
    <p v-if="hasStandIns" class="preview-note">
      Lines not timed yet are shown with stand-in timings.
    </p>
  </aside>
</template>

<script lang="ts">
import { defineComponent, markRaw, shallowRef } from "vue";
import { debounce } from "lodash-es";
import SubtitleDisplay from "@/components/SubtitleDisplay.vue";
import {
  DocumentLine,
  PreviewTimes,
  documentLines,
  lineAt,
  lineHeads,
  previewDuration,
  previewTimes,
  withStandInTimings,
} from "@/lib/lyricsPreview";
import { previewFontUrls } from "@/lib/rendererFonts";
import { NO_DELAY, TimeMap } from "@/lib/scene";
import { songOffset } from "@/lib/screenSlots";
import { fromLyric } from "@/lib/timedSegments";
import { VoiceTrackRender, createStyledScene, layOutVoices, renderAssDocument } from "@/lib/timing";
import { applyVoiceStyle } from "@/lib/voiceStyle";
import { VoiceId } from "@/lib/voices";
import { useLyricsStore } from "@/stores/lyrics";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useTimingsStore } from "@/stores/timings";

// Typing lays the whole song out again, so the preview waits for a pause.
const LAYOUT_DELAY_MS = 250;

type FrameKey = keyof PreviewTimes;
type Display = InstanceType<typeof SubtitleDisplay>;

// The song as the preview lays it out, from the lyrics of one moment.
interface Layout {
  lines: DocumentLine[];
  voices: VoiceId[];
  // The index of each line's first segment, by voice.
  heads: Record<VoiceId, number[]>;
  renders: VoiceTrackRender[];
  subtitles: string;
  hasStandIns: boolean;
}

export default defineComponent({
  components: { SubtitleDisplay },
  props: {
    // The offset of the cursor in the lyric text.
    cursor: { type: Number, default: 0 },
  },
  setup() {
    return {
      lyricsStore: useLyricsStore(),
      mediaStore: useMediaStore(),
      settingsStore: useSettingsStore(),
      timingsStore: useTimingsStore(),
      layout: shallowRef<Layout | null>(null),
    };
  },
  data() {
    return {
      // Nothing in here is rendered, so none of it needs to be reactive.
      view: markRaw({
        displays: {} as Partial<Record<FrameKey, Display>>,
        isShown: false,
        // Whether the lyrics, the timings or the settings changed since the last layout.
        isStale: true,
        observer: null as ResizeObserver | null,
      }),
    };
  },
  computed: {
    videoOptions() {
      return this.settingsStore.videoOptions;
    },
    fonts(): Record<string, string> {
      return previewFontUrls();
    },
    // Everything the layout depends on, which is cheap to gather on every change.
    layoutSource() {
      const { voices } = this.lyricsStore;
      const segmentsByVoice = this.timingsStore.segmentsByVoice;
      return {
        lyricText: this.lyricsStore.lyricText,
        segmentsByVoice: Object.fromEntries(
          voices.map((voice) => [
            voice,
            segmentsByVoice[voice] ?? this.lyricsStore.segmentsForVoice(voice).map(fromLyric),
          ]),
        ),
        voices,
        options: voices.map((voice) =>
          applyVoiceStyle(
            this.settingsStore.renderOptions,
            this.settingsStore.renderVoiceStyle(voice),
          ),
        ),
        songDuration: this.mediaStore.songDuration ?? 0,
        title: this.mediaStore.songTitle ?? "",
        artist: this.mediaStore.songArtist ?? "",
        fontLibrary: this.settingsStore.fonts,
        projectSettings: this.settingsStore.subtitleSettings,
      };
    },
    subtitles(): string {
      return this.layout?.subtitles ?? "";
    },
    hasStandIns(): boolean {
      return this.layout?.hasStandIns ?? false;
    },
    timeMap(): TimeMap {
      const primary = this.layout?.renders[0];
      return primary
        ? {
            songDelay: songOffset(primary),
            backgroundOffset: this.mediaStore.backgroundVideoOffset,
          }
        : NO_DELAY;
    },
    times(): PreviewTimes | null {
      const layout = this.layout;
      const line = layout && lineAt(layout.lines, this.cursor);
      if (!layout || !line) {
        return null;
      }
      const [voice] = line.voices;
      const render = layout.renders[layout.voices.indexOf(voice)];
      const head = layout.heads[voice]?.[line.indexByVoice[voice]];
      return render && head !== undefined ? previewTimes(render, head) : null;
    },
    frames(): { key: FrameKey; label: string; time: number | null; placeholder: string }[] {
      const times = this.times;
      return [
        {
          key: "previous",
          label: "Previous page",
          time: times?.previous ?? null,
          placeholder: times ? "This is the first page." : "",
        },
        {
          key: "current",
          label: "When this line appears",
          time: times?.current ?? null,
          placeholder: "Type the lyrics to see them here.",
        },
        {
          key: "next",
          label: "Next page",
          time: times?.next ?? null,
          placeholder: times ? "This is the last page." : "",
        },
      ];
    },
  },
  watch: {
    layoutSource() {
      this.view.isStale = true;
      if (this.view.isShown) {
        this.scheduleLayout();
      }
    },
    times() {
      this.showTimes();
    },
  },
  created() {
    this.scheduleLayout = debounce(this.scheduleLayout, LAYOUT_DELAY_MS);
  },
  mounted() {
    // The tab is hidden while another one is open, and the preview then has no width.
    this.view.observer = new ResizeObserver(([{ contentRect }]) => {
      this.view.isShown = contentRect.width > 0;
      if (this.view.isShown && this.view.isStale) {
        this.updateLayout();
      }
    });
    this.view.observer.observe(this.$refs.root as HTMLElement);
  },
  beforeUnmount() {
    this.view.observer?.disconnect();
    (this.scheduleLayout as ReturnType<typeof debounce>).cancel();
  },
  methods: {
    scheduleLayout() {
      this.updateLayout();
    },
    updateLayout() {
      this.view.isStale = false;
      const source = this.layoutSource;
      try {
        const lines = documentLines(source.lyricText);
        const timings = withStandInTimings(source.segmentsByVoice, lines);
        const renders = layOutVoices(
          source.voices.map((voice, i) => ({
            voice,
            segments: timings.segmentsByVoice[voice],
            options: source.options[i],
          })),
          previewDuration(timings, source.songDuration),
          source.title,
          source.artist,
          source.fontLibrary,
        );
        this.layout = {
          lines,
          voices: source.voices,
          heads: Object.fromEntries(
            source.voices.map((voice) => [voice, lineHeads(timings.segmentsByVoice[voice])]),
          ),
          renders,
          subtitles:
            renders.length > 0
              ? renderAssDocument(
                  createStyledScene(renders),
                  source.fontLibrary,
                  source.projectSettings,
                )
              : "",
          hasStandIns: timings.standInsEnd !== null,
        };
      } catch (error) {
        console.error("Could not lay out the lyrics preview", error);
      }
    },
    setDisplay(key: FrameKey, display: unknown) {
      if (!display) {
        delete this.view.displays[key];
      } else if (this.view.displays[key] !== display) {
        this.view.displays[key] = display as Display;
        this.showTimes();
      }
    },
    showTimes() {
      for (const frame of this.frames) {
        if (frame.time !== null) {
          this.view.displays[frame.key]?.setPlayhead(frame.time);
        }
      }
    },
  },
});
</script>

<style scoped>
.lyrics-preview {
  /* The height of everything but the frames: the gaps and a note on two rows. */
  --preview-chrome-height: 3rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-height: 0;
}

.preview-frames {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: space-between;
  gap: 0.25rem;
  min-height: 0;
}

.preview-frame {
  margin: 0;
}

.preview-box {
  position: relative;
  aspect-ratio: 16 / 9;
  border-radius: var(--bulma-radius);
  overflow: hidden;
  background: var(--bulma-background);
}

.preview-box :deep(.video-container) {
  position: absolute;
  inset: 0;
}

.preview-placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem;
  text-align: center;
  font-size: 0.875rem;
  color: var(--bulma-text-weak);
}

.preview-note {
  font-size: 0.75rem;
  color: var(--bulma-text-weak);
}
</style>
