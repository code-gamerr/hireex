import type { Metadata } from "next";
import type { ReactNode } from "react";

import { t } from "@/i18n";
import { BOOTSTRAP_SCRIPT } from "@/lib/bootstrap";
import { ExperienceProvider } from "@/lib/use-experience";

import { HireexFontPreloads } from "../hireex-font-preloads";

import "../globals.css";
import "../hireex-fonts.css";

const LANGUAGES = { en: "/", ru: "/ru", he: "/he" } as const;

export const metadata: Metadata = {
  title: t("en", "app.title"),
  description: t("en", "app.description"),
  icons: { icon: [{ url: "/favicon-local.svg", type: "image/svg+xml" }] },
  alternates: {
    canonical: "/",
    languages: LANGUAGES,
  },
};

export default function EnglishRootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html data-product="hireex" data-theme="light" lang="en" dir="ltr" suppressHydrationWarning>
      <head>
        <HireexFontPreloads />
        <script dangerouslySetInnerHTML={{ __html: BOOTSTRAP_SCRIPT }} />
      </head>
      <body><ExperienceProvider>{children}</ExperienceProvider></body>
    </html>
  );
}
