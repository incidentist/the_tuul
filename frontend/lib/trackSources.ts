import type { SeparationModel, TrackKind, TrackSource } from "@/types";

// How many uploaded files of each kind the dropdowns list, in case a folder holds a lot of them.
export const MAX_UPLOADED_TRACKS = 3;

/**
 * The source of one uploaded file, as the uploaded group of the dropdowns lists it.
 */
export function fileSource(kind: TrackKind, name: string): TrackSource {
  return `file:${kind}/${name}`;
}

// A stem from a list that can offer both kinds. A model's name alone doesn't say which of its
// two stems is meant, so the kind can come before it, as in `vocals:<model>`.
export type StemChoice = TrackSource | `${TrackKind}:${SeparationModel}`;

/**
 * Get the choice for a source's stem of one kind.
 */
export function stemChoice(kind: TrackKind, source: TrackSource): StemChoice {
  return parseFileSource(source) ? source : `${kind}:${source as SeparationModel}`;
}

/**
 * Get the stem that a choice refers to. `kind` is used when the choice is only a model's name.
 */
export function parseStemChoice(
  choice: StemChoice,
  kind: TrackKind,
): { kind: TrackKind; source: TrackSource } {
  const match = /^(backing|vocals):(.+)$/.exec(choice);
  if (match) {
    return { kind: match[1] as TrackKind, source: match[2] as SeparationModel };
  }
  const source = choice as TrackSource;
  return { kind: parseFileSource(source)?.kind ?? kind, source };
}

/**
 * The kind and file name of an uploaded file's source, or null for a model's.
 */
export function parseFileSource(source: TrackSource): { kind: TrackKind; name: string } | null {
  const match = /^file:(backing|vocals)\/(.+)$/.exec(source);
  return match ? { kind: match[1] as TrackKind, name: match[2] } : null;
}
