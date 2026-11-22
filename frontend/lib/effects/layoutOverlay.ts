// Draws the box of each visible syllable over the preview, for debugging.

import { SUBTITLE_CANVAS } from "@/constants";
import type { Box } from ".";

export interface OverlayBox extends Box {
  start: number;
  end: number;
  shownFrom: number;
  shownUntil: number;
  countIn: boolean;
}

export interface LayoutOverlay {
  boxes: OverlayBox[];
  caption: string;
}

/**
 * Draw the boxes shown at time t. The canvas is resized to match its size on the page.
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
  context.font = `${Math.round(12 * ratio)}px monospace`;
  context.fillStyle = "#ffffff";
  context.strokeStyle = "#000000";
  context.lineWidth = 3 * ratio;
  const y = 16 * ratio;
  context.strokeText(overlay.caption, 6 * ratio, y);
  context.fillText(overlay.caption, 6 * ratio, y);
}
