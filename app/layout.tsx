import type { Metadata } from "next";
import "leaflet/dist/leaflet.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "What Was Here? — Hoboken Atlas",
  description:
    "Compare Hoboken's 1891 and 1951 Sanborn atlases with current New Jersey parcel records.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
