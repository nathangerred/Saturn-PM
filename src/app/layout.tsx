import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Storm Intelligence",
  description: "Weather-driven marketing intelligence for Douglas Dynamics",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
