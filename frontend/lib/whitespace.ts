// `\s` also matches the non-breaking spaces, which are left out here.
export const BREAKING_SPACE = /[^\S\u00a0\u2007\u202f\ufeff]/;

/**
 * Replace the non-breaking spaces with ordinary ones.
 */
export function withPlainSpaces(text: string): string {
  return text.replace(/[\u00a0\u2007\u202f]/g, " ");
}
