"use client";

import { preload } from "react-dom";

const latinFonts = [
  "/fonts/hireex/jetbrains-mono-latin.woff2",
  "/fonts/hireex/geist-latin.woff2",
  "/fonts/hireex/instrument-serif-latin.woff2",
];

export function HireexFontPreloads() {
  for (const href of latinFonts) {
    preload(href, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  }
  return null;
}
