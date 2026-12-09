import { range } from "lodash-es";
import { GLYPH_BLOCK_RATIO } from "@/constants";
import { displayEndOf, displayStartOf } from "./adjustments";
import type { OverlayPage } from "./effects/layoutOverlay";
import type { VoiceTrackRender } from "./timing";

const LABEL_TEXT_LENGTH = 24;

/**
 * Get every lyrics page of every voice as the debug overlay draws it: its lane, its slots, and when
 * it is shown.
 */
export function overlayPages(renders: VoiceTrackRender[]): OverlayPage[] {
  return renders.flatMap(({ voice, screens, options }, voiceIndex) => {
    const { size } = options.font;
    const pages = screens.filter(({ kind, lines }) => kind === "lyrics" && lines.length > 0);
    return pages.map((screen, page) => {
      const slotTops = range(screen.slots).map((slot) =>
        screen.getLineY(slot, size, options.verticalAlignment, options),
      );
      const used = new Set(
        screen.lines.flatMap((_, i) => range(screen.slotOf(i), screen.endSlotOf(i))),
      );
      const firstWords = screen.lines[0].segments
        .filter(({ countIn }) => !countIn)
        .map(({ text }) => text)
        .join("")
        .trim()
        .slice(0, LABEL_TEXT_LENGTH);
      return {
        voice: voiceIndex,
        label: `${voice ? `[${voice}] ` : ""}p${page + 1} ${firstWords}`,
        shownFrom: Math.min(...screen.lines.map((line) => displayStartOf(line, screen))),
        shownUntil: Math.max(...screen.lines.map((line) => displayEndOf(line, screen))),
        lane: screen.verticalZone ?? null,
        slotTops,
        spacers: range(screen.slots).map((slot) => !used.has(slot)),
        bottom: slotTops[slotTops.length - 1] + size * GLYPH_BLOCK_RATIO,
      };
    });
  });
}
