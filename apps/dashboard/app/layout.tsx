import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// Vendored latin subsets. next/font/google fetches fonts.googleapis.com at
// build time, and that request intermittently fails in CI.
const display = localFont({
  src: [
    { path: "./fonts/barlow-condensed-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/barlow-condensed-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/barlow-condensed-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-display",
  display: "swap",
});
const text = localFont({
  src: "./fonts/source-sans-3.woff2",
  variable: "--font-text",
  weight: "400 700",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Pitwall",
  description: "Single-screen timing workbench for Formula 1",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "32x32" },
    ],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${display.variable} ${text.variable}`} style={{ fontFamily: "var(--font-text), sans-serif" }}>
        {children}
      </body>
    </html>
  );
}
