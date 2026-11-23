import { Circle, defineEffect, featureAt, FeatureTrack } from "@/lib/effects";

const LEVEL = { x: 20, y: 20, minRadius: 1, maxRadius: 14 };
const BANDS = { x: 44, y: 20, gap: 12, minRadius: 0.5, maxRadius: 5 };

function circle(key: string, x: number, y: number, radius: number, fill: string): Circle {
  return {
    kind: "circle",
    key,
    x,
    y,
    radius,
    fill,
    outline: "#000000",
    outlineWidth: 0,
    opacity: 1,
  };
}

export default defineEffect({
  id: "vocal-level",
  version: "1.0.0",
  name: "Vocal Level",
  description:
    "A debugging aid. In the top left corner, a circle shows the loudness of the vocals, and four smaller ones show the backing track's frequency bands, from bass to treble.",
  options: {},
  features: {
    level: { kind: "loudness", from: ["vocals", "song"], label: "Level Track" },
    bands: { kind: "bands", from: ["backing", "song"], label: "Bands Track" },
  },
  prepare: ({ features }): { level: FeatureTrack | null; bands: FeatureTrack | null } => features,
  frame: (t, { level, bands }) => {
    const overlay: Circle[] = [];
    if (level) {
      const { x, y, minRadius, maxRadius } = LEVEL;
      const radius = minRadius + (maxRadius - minRadius) * featureAt(level, t);
      overlay.push(circle("level", x, y, radius, "#ffd400"));
    }
    if (bands) {
      const { x, y, gap, minRadius, maxRadius } = BANDS;
      for (let band = 0; band < bands.width; band++) {
        const radius = minRadius + (maxRadius - minRadius) * featureAt(bands, t, band);
        overlay.push(circle(`band${band}`, x + band * gap, y, radius, "#3cc8ff"));
      }
    }
    return { overlay };
  },
});
