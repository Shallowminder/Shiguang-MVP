import Dust from "./Dust";
import "./globals.css";
export const metadata = {
  title: "拾光 · 个人记忆",
  description: "你不需要被定义，你只需要慢慢认识自己。",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <Dust />
        {children}
      </body>
    </html>
  );
}
