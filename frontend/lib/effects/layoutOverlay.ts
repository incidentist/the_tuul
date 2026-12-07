// Draws the box of each visible syllable, and each voice's pages and lanes, over the preview,
// for debugging.

import { uniqBy } from "lodash-es";
import { SUBTITLE_CANVAS } from "@/constants";
import type { Box } from ".";

export interface OverlayBox extends Box {
  start: number;
  end: number;
  shownFrom: number;
  shownUntil: number;
  countIn: boolean;
}

export interface OverlayPage {
  // The index of the page's voice.
  voice: number;
  label: string;
  shownFrom: number;
  shownUntil: number;
  // The part of the canvas the page is confined to, or null when it uses the whole canvas.
  lane: { top: number; height: number } | null;
  // The top of each slot, spacers included.
  slotTops: number[];
  // Whether each slot holds a spacer rather than a row of a line.
  spacers: boolean[];
  // The bottom of the glyphs in the last slot.
  bottom: number;
}

export interface LayoutOverlay {
  boxes: OverlayBox[];
  pages: OverlayPage[];
  caption: string;
}

const VOICE_COLORS = ["#ff4d8d", "#33c3ff", "#ffb020", "#7ddc5a", "#b98cff"];

/**
 * Draw the boxes, pages and lanes shown at time t. The canvas is resized to match its size on the
 * page.
 */
export function drawLayoutOverlay(canvas: HTMLCanvasElement, overlay: LayoutOverlay, t: number) {
  const ratio = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * ratio);
  const height = Math.round(canvas.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  context.clearRect(0, 0, width, height);
  const scale = width / SUBTITLE_CANVAS.width;
  drawPages(
    context,
    overlay.pages.filter(({ shownFrom, shownUntil }) => shownFrom <= t && t < shownUntil),
    scale,
    ratio,
  );
  context.lineWidth = Math.max(1, ratio);
  for (const box of overlay.boxes) {
    if (t < box.shownFrom || t >= box.shownUntil) {
      continue;
    }
    const sung = box.start <= t && t < box.end;
    context.strokeStyle = sung ? "#ffd400" : box.countIn ? "#00c8ff" : "#3ce03c";
    context.strokeRect(
      box.x0 * scale,
      box.y0 * scale,
      (box.x1 - box.x0) * scale,
      (box.y1 - box.y0) * scale,
    );
  }
  drawLabel(context, overlay.caption, 6 * ratio, 16 * ratio, ratio, 12);
}

/**
 * Draw each voice's lane as a tinted band, and each page as a frame around its slots,
 * with its spacer slots tinted. The lanes' labels go on top, so that no frame hides them.
 * Each voice's frames are inset by a different amount, so that frames of two voices at the same
 * height stay apart.
 */
function drawPages(
  context: CanvasRenderingContext2D,
  pages: OverlayPage[],
  scale: number,
  ratio: number,
) {
  const width = context.canvas.width;
  const color = (voice: number) => VOICE_COLORS[voice % VOICE_COLORS.length];
  context.lineWidth = Math.max(1, ratio);
  context.font = `${Math.round(11 * ratio)}px monospace`;
  const lanes = uniqBy(
    pages.filter(({ lane }) => lane),
    ({ voice, lane }) => `${voice} ${lane!.top} ${lane!.height}`,
  );
  for (const { voice, lane } of lanes) {
    const top = lane!.top * scale;
    const laneHeight = lane!.height * scale;
    context.fillStyle = color(voice);
    context.globalAlpha = 0.12;
    context.fillRect(0, top, width, laneHeight);
    context.globalAlpha = 1;
    context.strokeStyle = color(voice);
    context.setLineDash([6 * ratio, 4 * ratio]);
    context.strokeRect(0, top, width, laneHeight);
    context.setLineDash([]);
  }
  for (const page of pages) {
    const inset = (4 + 6 * page.voice) * ratio;
    const top = page.slotTops[0] * scale;
    const bottom = page.bottom * scale;
    context.strokeStyle = color(page.voice);
    context.lineWidth = Math.max(1, ratio);
    page.slotTops.forEach((slotTop, slot) => {
      const y = slotTop * scale;
      const slotBottom = (page.slotTops[slot + 1] ?? page.bottom) * scale;
      if (page.spacers[slot]) {
        context.globalAlpha = 0.25;
        context.fillStyle = color(page.voice);
        context.fillRect(inset, y, width - 2 * inset, slotBottom - y);
        context.globalAlpha = 1;
      }
      if (slot > 0) {
        context.setLineDash([2 * ratio, 3 * ratio]);
        context.beginPath();
        context.moveTo(inset, y);
        context.lineTo(width - inset, y);
        context.stroke();
        context.setLineDash([]);
      }
    });
    context.lineWidth = 2 * Math.max(1, ratio);
    context.strokeRect(inset, top, width - 2 * inset, bottom - top);
    drawLabel(context, page.label, inset + 4 * ratio, top + 12 * ratio, ratio);
  }
  for (const { lane } of lanes) {
    const label = `lane ${lane!.top}-${lane!.top + lane!.height}`;
    const x = width - context.measureText(label).width - 6 * ratio;
    drawLabel(context, label, x, lane!.top * scale + 12 * ratio, ratio);
  }
}

/**
 * Draw white text outlined in black, readable over any background.
 */
function drawLabel(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  ratio: number,
  size = 11,
) {
  context.font = `${Math.round(size * ratio)}px monospace`;
  context.fillStyle = "#ffffff";
  context.strokeStyle = "#000000";
  context.lineWidth = 3 * ratio;
  context.strokeText(text, x, y);
  context.fillText(text, x, y);
}
