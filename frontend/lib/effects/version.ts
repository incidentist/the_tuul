// The versions of effects, in the major.minor.patch form of semantic versioning.

const VERSION = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/;

export function isVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION.test(value);
}

/**
 * Check whether an installed version can be used for a project made with another version.
 * The major version must be the same, and the installed minor version must not be older.
 */
export function isCompatible(installed: string, project: string): boolean {
  const [major, minor] = installed.split(".").map(Number);
  const [projectMajor, projectMinor] = project.split(".").map(Number);
  return major === projectMajor && minor >= projectMinor;
}
