import { useEffect, useRef, useState } from "react";
import { ImagePlus, Mic, Paperclip, Square } from "lucide-react";
import { api } from "./api";
import { type FileItem, stage } from "./entries";

const states: Record<string, string> = {
  stored: "仅保存",
  pending: "正在识别",
  failed: "识别失败，原件已保留，可重新处理",
  unsupported: "未配置对应识别模型，可手动补充",
  ready: "已识别，请核对",
};
export function Attachments({
  items,
  urls,
  change,
}: {
  items: FileItem[];
  urls: Record<string, string>;
  change?: (items: FileItem[], removed?: string) => void;
}) {
  const [caps, set] = useState<{
    image: boolean;
    audio: boolean;
    host: string;
    provider: string;
  }>();
  useEffect(() => {
    if (change && items.length)
      api("/media-capabilities")
        .then(set)
        .catch(() => set(undefined));
  }, [!!change, items.length]);
  return (
    <>
      {items.map((f, i) => {
        const image = f.kind === "image",
          manual = !image && !!f.transcript.trim();
        const available = manual || !!caps?.[f.kind];
        function patch(p: Partial<FileItem>) {
          change?.(items.map((x) => (x === f ? { ...f, ...p } : x)));
        }
        return (
          <section className="attachment" key={f.id} id={"media-" + f.id}>
            <div className="token-line">
              <small>
                {image ? "图片" : "录音"} {i + 1} ·{" "}
                {states[f.status || "stored"]}
              </small>
              {change && (
                <button
                  onClick={() => {
                    if (confirm("移除此附件和对应的识别线索？保存记录后生效。"))
                      change(
                        items.filter((x) => x !== f),
                        f.id,
                      );
                  }}
                >
                  移除附件
                </button>
              )}
            </div>
            {urls[f.id] ? (
              image ? (
                <a
                  href={f.local ? undefined : urls[f.id]}
                  target="_blank"
                  rel="noreferrer"
                >
                  <img src={urls[f.id]} alt={"图片附件 " + (i + 1)} />
                </a>
              ) : (
                <audio
                  aria-label={"原始录音 " + (i + 1)}
                  controls
                  preload="metadata"
                  src={urls[f.id]}
                />
              )
            ) : (
              <small>正在读取本机附件，如文件已丢失请重新添加。</small>
            )}
            {!image && change ? (
              <label>
                语音转写
                <textarea
                  aria-label="语音转写"
                  rows={3}
                  value={f.transcript}
                  maxLength={12000}
                  placeholder="可手动填写或修正，原始录音保持不变"
                  onChange={(e) =>
                    patch({ transcript: e.target.value, analyze: false })
                  }
                />
              </label>
            ) : (
              f.transcript && (
                <p className="whitespace-pre-wrap">
                  {image ? "图片描述与文字" : "语音转写"} · {f.transcript}
                </p>
              )
            )}
            {change &&
              !(image && f.status === "ready") &&
              (available ? (
                <label className="opt-in">
                  <input
                    type="checkbox"
                    checked={!!f.analyze}
                    onChange={(e) => patch({ analyze: e.target.checked })}
                  />
                  {manual
                    ? "保存时用文字模型分析转写"
                    : image
                      ? "保存时识别图片与文字"
                      : "保存时转写并分析录音"}
                  <small>
                    {!manual && "将发送至 " + caps?.host + "。"}
                    {!image &&
                      (caps?.provider === "mock"
                        ? "转写内容由本地规则提取。"
                        : "转写内容将发送至文字模型。")}{" "}
                    结果需审核。
                  </small>
                </label>
              ) : (
                <small>
                  尚未连接{image ? "图像识别" : "语音转写"}模型，可保留原件
                  {!image ? "并手动输入转写" : ""}。
                </small>
              ))}
          </section>
        );
      })}
    </>
  );
}

export function UploadButtons({
  owner,
  items,
  add,
  onBusy,
}: {
  owner: string;
  items: FileItem[];
  add: (item: FileItem) => void;
  onBusy: (b: boolean) => void;
}) {
  const image = useRef<HTMLInputElement>(null),
    audio = useRef<HTMLInputElement>(null),
    rec = useRef<MediaRecorder | null>(null);
  const [error, fail] = useState(""),
    [recording, toggle] = useState(false),
    [busy, wait] = useState(false);
  const latest = useRef(add);
  const mounted = useRef(false);
  useEffect(() => {
    latest.current = add;
  }, [add]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (rec.current) {
        rec.current.onstop = null;
        rec.current.stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);
  async function upload(file: Blob, kind: FileItem["kind"]) {
    fail("");
    wait(true);
    onBusy(true);
    try {
      if (
        kind === "image" &&
        !["image/jpeg", "image/png", "image/webp"].includes(file.type)
      )
        throw Error("请上传 JPG、PNG 或 WebP 格式的图片。");
      if (
        !file.size ||
        items.length >= 8 ||
        items.reduce((n, x) => n + x.size, file.size) > 6 * 1024 * 1024
      )
        throw Error("请选择非空附件，最多 8 个，合计 6 MB。");
      const item = await stage(owner, file, kind);
      latest.current(item);
    } catch (e) {
      fail(
        e instanceof Error && e.name === "Error"
          ? e.message
          : "无法暂存附件，请检查本机存储空间。",
      );
    } finally {
      wait(false);
      onBusy(false);
    }
  }
  async function record() {
    if (rec.current) {
      if (rec.current.state === "recording") rec.current.stop();
      return;
    }
    fail("");
    wait(true);
    onBusy(true);
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const r = new MediaRecorder(stream);
      rec.current = r;
      const parts: Blob[] = [];
      r.ondataavailable = (e) => {
        parts.push(e.data);
        if (
          parts.reduce((n, b) => n + b.size, 0) > 5.8 * 1024 * 1024 &&
          r.state === "recording"
        )
          r.stop();
      };
      r.onstop = () => {
        r.stream.getTracks().forEach((t) => t.stop());
        rec.current = null;
        toggle(false);
        upload(new Blob(parts, { type: r.mimeType.split(";")[0] }), "audio");
      };
      r.start(1000);
      toggle(true);
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      rec.current = null;
      onBusy(false);
      fail("无法录音，请检查麦克风权限与安全连接，或上传音频文件。");
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <input
        hidden
        type="file"
        aria-label="图片文件"
        ref={image}
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) upload(f, "image");
          e.target.value = "";
        }}
      />
      <input
        hidden
        type="file"
        aria-label="音频文件"
        ref={audio}
        accept=".mp3,.m4a,.wav,.webm,.ogg"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) upload(f, "audio");
          e.target.value = "";
        }}
      />
      <button
        disabled={busy || recording}
        aria-label="插入图片"
        title="插入图片"
        onClick={() => image.current?.click()}
      >
        <ImagePlus size={17} />
      </button>
      <button
        disabled={busy || recording}
        aria-label="上传音频"
        title="上传音频"
        onClick={() => audio.current?.click()}
      >
        <Paperclip size={16} />
      </button>
      <button
        disabled={busy}
        aria-label={recording ? "结束录音" : "开始录音"}
        title={recording ? "结束录音" : "开始录音"}
        onClick={record}
      >
        {recording ? (
          <>
            <Square size={14} />
            结束录音
          </>
        ) : (
          <Mic size={17} />
        )}
      </button>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
