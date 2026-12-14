import type { Metadata } from "next";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
import { headers } from "next/headers";
import Script from "next/script";
import { Footer } from "@/components/Footer";
import { LOCALE_HEADER, type Locale, SITE_NAME, SITE_ORIGIN } from "@/lib/site";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const instrumentSerif = Instrument_Serif({
  variable: "--font-display",
  weight: "400",
  style: ["normal", "italic"],
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: SITE_NAME,
};

const GALLERY_THEME_INIT = `
try {
  var saved = localStorage.getItem("renren-gallery-theme");
  if (saved === "light" || saved === "dark") {
    document.documentElement.dataset.galleryTheme = saved;
  }
} catch (_) {}
`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const lang: Locale =
    (await headers()).get(LOCALE_HEADER) === "zh" ? "zh" : "en";
  return (
    <html lang={lang === "zh" ? "zh-Hans" : "en"} suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${instrumentSerif.variable} antialiased`}
      >
        <Script id="gallery-theme-init" strategy="beforeInteractive">
          {GALLERY_THEME_INIT}
        </Script>
        {children}
        <Footer lang={lang} />
        <Script
          src="https://umami.reify.ing/script.js"
          data-website-id="a862a4a6-ff56-4191-ba1f-68ea80244c82"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
