import { describe, expect, it } from "vitest";
import { isCompatible, isVersion } from "./version";

describe("isVersion", () => {
  it.each(["0.0.1", "1.0.0", "12.34.56"])("accepts %j", (version) => {
    expect(isVersion(version)).toBe(true);
  });

  it.each([
    undefined,
    1,
    1.5,
    "",
    "1",
    "1.0",
    "1.0.0.0",
    "v1.0.0",
    "01.0.0",
    "1.0.0-beta",
    "1.0.x",
  ])("refuses %j", (version) => {
    expect(isVersion(version)).toBe(false);
  });
});

describe("isCompatible", () => {
  it.each([
    ["1.2.3", "1.2.3"],
    ["1.2.0", "1.2.9"],
    ["1.10.0", "1.9.0"],
  ])("%s can be used for a project made with %s", (installed, project) => {
    expect(isCompatible(installed, project)).toBe(true);
  });

  it.each([
    ["2.0.0", "1.9.0"],
    ["1.9.0", "2.0.0"],
    ["1.2.9", "1.3.0"],
    ["1.9.0", "1.10.0"],
  ])("%s can't be used for a project made with %s", (installed, project) => {
    expect(isCompatible(installed, project)).toBe(false);
  });
});
