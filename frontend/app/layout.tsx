import type { Metadata, Viewport } from "next";
import "@fontsource-variable/noto-serif-sc";
import "@fontsource-variable/noto-sans-sc";
import "../styles/tokens.css";
import "../styles/base.css";
import { Shell } from "../shell/Shell";

export const metadata: Metadata = {
  title: "拾光",
  description: "用一句话的力气，留下此刻。",
};
export const viewport: Viewport = {
  themeColor: "#07080c",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
