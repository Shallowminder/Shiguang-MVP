import MarkdownIt from "markdown-it";
const parse = new MarkdownIt("commonmark", { html: false })
  .enable("strikethrough")
  .disable("text_join");
const tagPattern =
  /(?<![\p{L}\p{N}_#\\/])#([\p{L}\p{N}_][\p{L}\p{N}_-]{0,63})(?![\p{L}\p{N}_-])/gu;
export const insertable = /^[\p{L}\p{N}_][\p{L}\p{N}_-]{0,63}$/u;
export function names(text: string) {
  const found = new Set<string>();
  for (const token of parse.parse(text, {}))
    for (const t of token.children || [])
      if (t.type === "text")
        for (const part of t.content.matchAll(tagPattern)) found.add(part[1]);
  return [...found];
}
export const md = new MarkdownIt("commonmark", { html: false, breaks: true })
  .enable("strikethrough")
  .disable("text_join");
md.renderer.rules.text_special = (tokens, i) =>
  md.utils.escapeHtml(tokens[i].content);
md.renderer.rules.image = (tokens, i, _opts, env) => {
  const src = tokens[i].attrGet("src") || "";
  const match = src.match(/^\/api\/media\/([0-9a-f]{32})$/);
  const url = match && env.urls[match[1]];
  const alt = md.utils.escapeHtml(tokens[i].content || "记录图片");
  return url
    ? '<img src="' + md.utils.escapeHtml(url) + '" alt="' + alt + '">'
    : '<span class="unavailable">' + alt + "（未加载外部或缺失图片）</span>";
};
md.renderer.rules.link_open = (tokens, i) => {
  const href = tokens[i].attrGet("href") || "";
  return /^https?:\/\//i.test(href)
    ? '<a target="_blank" rel="noreferrer noopener" href="' +
        md.utils.escapeHtml(href) +
        '">'
    : "<a>";
};
md.renderer.rules.text = (tokens, i) =>
  md.utils
    .escapeHtml(tokens[i].content)
    .replace(tagPattern, '<span class="inline-tag">#$1</span>');

export function outline(content: string) {
  const tokens = md.parse(content, {});
  const lines = content.split("\n");
  const offsets = [0];
  for (const line of lines)
    offsets.push(offsets[offsets.length - 1] + line.length + 1);
  return tokens.flatMap((t, i) => {
    if (t.type !== "heading_open" || !t.map) return [];
    const inline = tokens[i + 1];
    const label =
      inline.children
        ?.filter((c) => !c.nesting)
        .map((c) => c.content)
        .join("") || inline.content;
    return [
      {
        level: Number(t.tag.slice(1)),
        label: label || "空标题",
        offset: offsets[t.map[0]],
      },
    ];
  });
}
export function jumpToHeading(root: HTMLElement | null, index: number) {
  root
    ?.querySelectorAll<HTMLElement>(".prose-md :is(h1,h2,h3,h4,h5,h6)")
    [index]?.scrollIntoView({ block: "start" });
}
export function scrollEditor(el: HTMLTextAreaElement, offset: number) {
  // Mirror the wrapped source up to the heading, including blank lines.
  const mirror = document.createElement("div");
  const style = getComputedStyle(el);
  for (const name of [
    "font",
    "letter-spacing",
    "line-height",
    "white-space",
    "overflow-wrap",
    "word-break",
    "tab-size",
    "padding",
    "text-indent",
  ])
    mirror.style.setProperty(name, style.getPropertyValue(name));
  Object.assign(mirror.style, {
    position: "fixed",
    visibility: "hidden",
    width: el.clientWidth + "px",
    top: "0",
    left: "0",
  });
  mirror.textContent = el.value.slice(0, offset) + "\u200b";
  document.body.appendChild(mirror);
  el.scrollTop = Math.max(
    0,
    mirror.offsetHeight -
      parseFloat(style.lineHeight) -
      parseFloat(style.paddingBottom),
  );
  mirror.remove();
}

export function excerpt(content: string) {
  const plain = md
    .parse(content, {})
    .flatMap((token) => {
      if (token.type === "fence" || token.type === "code_block")
        return ["[代码]"];
      if (token.type !== "inline") return [];
      return [
        (token.children || [])
          .map((t) => {
            if (t.type === "image") return "[图片]";
            if (t.type === "softbreak" || t.type === "hardbreak") return "\n";
            return t.nesting ? "" : t.content;
          })
          .join(""),
      ];
    })
    .join("\n")
    .trim();
  const [first = "", ...rest] = plain.split(/\n+/);
  const chars = Array.from(first);
  const title = chars.slice(0, 36).join("") || "附件记录";
  return {
    title,
    summary: [chars.slice(36).join(""), ...rest].join(" ").trim(),
  };
}
