// Chooses the font files that a JASSUB renderer needs for a track.

import { BUNDLED_FONTS, fontFamiliesIn } from "@/lib/fonts";
import { useFallbackFontsStore } from "@/stores/fallbackFonts";
import { useSettingsStore } from "@/stores/settings";

// libass draws in this font when a style or `\fn` names a font it wasn't given.
export const DEFAULT_FONT = "Liberation Sans";

// libass matches family names case-insensitively, so fonts are tracked by lowercase family.
export const BUNDLED_FAMILIES = new Map(
  (Object.keys(BUNDLED_FONTS) as (keyof typeof BUNDLED_FONTS)[]).map((family) => [
    family.toLowerCase(),
    family,
  ]),
);

/**
 * Get the URL of every font a preview can draw in, keyed by the name an ASS style row references.
 * An uploaded face named like a bundled font takes the bundled font's place.
 */
export function previewFontUrls(): Record<string, string> {
  const faces = useSettingsStore().fontFaces;
  const uploaded = new Set(faces.map((face) => face.name.toLowerCase()));
  const bundled = Object.entries(useFallbackFontsStore().fontUrls).filter(
    ([family]) => !uploaded.has(family.toLowerCase()),
  );
  return Object.fromEntries([...bundled, ...faces.map((face) => [face.name, face.url])]);
}

/**
 * List the font URLs that a track needs, by lowercase family name.
 */
export function fontsFor(subtitles: string, fonts: Record<string, string>): Map<string, string> {
  const urls = new Map(
    Object.entries({ [DEFAULT_FONT]: BUNDLED_FONTS[DEFAULT_FONT], ...fonts }).map(
      ([family, url]) => [family.toLowerCase(), url],
    ),
  );
  const needed = new Map<string, string>();
  for (const family of [DEFAULT_FONT, ...fontFamiliesIn(subtitles)]) {
    const url = urls.get(family.toLowerCase());
    if (url) {
      needed.set(family.toLowerCase(), url);
    }
  }
  return needed;
}

/**
 * Get the URL of a font file, or a promise of it while the file is downloading.
 * A bundled font that fallbackFontsStore is downloading is read from its in-memory copy,
 * so that the file is only downloaded once.
 */
export function fontSource(family: string, url: string): string | Promise<string> {
  const bundled = BUNDLED_FAMILIES.get(family);
  const inMemory =
    bundled && url === BUNDLED_FONTS[bundled]
      ? useFallbackFontsStore().inMemoryUrl(bundled)
      : undefined;
  return inMemory ? inMemory.then((inMemoryUrl) => inMemoryUrl ?? url) : url;
}

/**
 * Get every font file that a track needs, once they have all been downloaded.
 */
export function fontFilesFor(subtitles: string, fonts: Record<string, string>): Promise<string[]> {
  return Promise.all(
    [...fontsFor(subtitles, fonts)].map(([family, url]) => fontSource(family, url)),
  );
}
