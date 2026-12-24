import { useState } from "react";
import {
  Clock3,
  Users,
  Smile,
  Footprints,
  CloudSun,
  Bookmark,
  Shapes,
  MapPin,
  Search,
  Plus,
  X,
} from "lucide-react";
import {
  type Extra,
  type Kind,
  type Mark,
  type Tag,
  dimensions,
  kinds,
  same,
} from "./entries";

export const propertyIcons = {
  time: Clock3,
  location: MapPin,
  person: Users,
  emotion: Smile,
  activity: Footprints,
  weather: CloudSun,
  topic: Bookmark,
  custom: Shapes,
};
const choices: Partial<Record<Kind, string[]>> = {
  emotion: ["开心", "平静", "期待", "感动", "焦虑", "疲惫", "失落", "困惑"],
  activity: ["阅读", "学习", "工作", "旅行", "跑步", "散步", "聚会", "创作"],
  weather: ["晴天", "多云", "阴天", "雨天", "雪天", "雾", "大风"],
  time: ["早晨", "下午", "傍晚", "夜晚"],
  topic: ["成长", "友情", "家庭", "自我探索"],
};
type Place = {
  name: string;
  latitude: number;
  longitude: number;
  admin1?: string;
  country?: string;
};
function weather(code: number) {
  if (code === 0) return "晴天";
  if ([1, 2].includes(code)) return "多云";
  if (code === 3) return "阴天";
  if ([45, 48].includes(code)) return "雾";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "雪天";
  if ([95, 96, 99].includes(code)) return "雷雨";
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code))
    return "雨天";
  return "";
}
export function Dimensions({
  value,
  update,
  tags,
  day,
}: {
  value: Extra;
  update: (patch: Extra) => void;
  tags: Tag[];
  day: string;
}) {
  const [expanded, expand] = useState(false);
  const [kind, choose] = useState<Kind>("time"),
    [q, type] = useState(""),
    [note, relate] = useState("");
  const [places, show] = useState<Place[]>([]),
    [message, tell] = useState(""),
    [busy, wait] = useState(false);
  const marks = value.marks || [];
  const active = marks.filter((x) => x.kind === kind);
  const placesWithCoords = marks.filter(
    (x) =>
      x.kind === "location" && /^-?\d+\.\d+,-?\d+\.\d+$/.test(x.note || ""),
  );
  const [coords, locate] = useState("");
  function add(name: string, extra = "", id?: string) {
    name = name.trim();
    if (!name) return;
    const old = active.find((x) => same(x.name) === same(name));
    const item: Mark = {
      name,
      kind,
      id: id || old?.id,
      source: kind === "custom" ? "manual" : "module",
      note: extra,
    };
    update({ marks: [...marks.filter((x) => x !== old), item] });
    type("");
    relate("");
    show([]);
    tell("");
  }
  function pick(k: Kind) {
    expand(!expanded || k !== kind);
    choose(k);
    type("");
    relate("");
    show([]);
    tell("");
  }
  async function lookup(action: "here" | "search" | "weather") {
    wait(true);
    tell("");
    show([]);
    try {
      if (action === "here") {
        const { coords: c } = await new Promise<GeolocationPosition>(
          (ok, fail) =>
            navigator.geolocation.getCurrentPosition(ok, fail, {
              timeout: 10000,
            }),
        );
        show([
          {
            name: q.trim() || "当前位置",
            latitude: c.latitude,
            longitude: c.longitude,
          },
        ]);
      } else if (action === "search") {
        const response = await fetch(
          "https://geocoding-api.open-meteo.com/v1/search?language=zh&count=6&name=" +
            encodeURIComponent(q.trim()),
          {
            credentials: "omit",
            referrerPolicy: "no-referrer",
            signal: AbortSignal.timeout(10000),
          },
        );
        if (!response.ok) throw Error();
        const list: Place[] = (await response.json()).results || [];
        show(list);
        if (!list.length) tell("未找到地点，可直接手动添加。");
      } else {
        const [lat, lon] = (coords || placesWithCoords[0]?.note || "").split(
          ",",
        );
        const date = value.event_start?.slice(0, 10) || day;
        const past = Date.now() - Date.parse(date) > 7 * 86400000;
        const url = past
          ? "https://archive-api.open-meteo.com/v1/archive"
          : "https://api.open-meteo.com/v1/forecast";
        const query = new URLSearchParams({
          latitude: lat,
          longitude: lon,
          start_date: date,
          end_date: date,
          daily: "weather_code",
          timezone: "auto",
        });
        const response = await fetch(url + "?" + query, {
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw Error();
        const result = await response.json();
        const label = weather(result.daily?.weather_code?.[0]);
        if (!label) throw Error();
        type(label);
        tell(date + " 的天气参考已填入，确认后点添加。");
      }
    } catch {
      tell(
        action === "here"
          ? "未取得定位，请检查权限与安全连接，或手动输入。"
          : "未获取可靠结果，可手动填写或留空。",
      );
    } finally {
      wait(false);
    }
  }
  const existing = tags.filter(
    (t) => t.kind === kind && same(t.name).includes(same(q)),
  );
  const options = Array.from(
    new Set([
      ...existing.map((t) => t.name),
      ...(choices[kind] || []).filter((n) => n.includes(q)),
    ]),
  ).slice(0, 18);
  return (
    <div className="dimensions">
      <fieldset disabled={busy}>
        {kinds.map((k) => {
          const Icon = propertyIcons[k];
          const items = marks.filter((m) => m.kind === k);
          const values = items.map(
            (m) => m.name + (m.note && k === "person" ? " · " + m.note : ""),
          );
          if (k === "time" && (value.event_start || value.event_end))
            values.unshift(
              [value.event_start, value.event_end]
                .filter(Boolean)
                .map((v) => v!.replace("T", " ").slice(0, 16))
                .join(" 至 "),
            );
          return (
            <div key={k} className="property">
              <button
                className="property-line"
                aria-label={dimensions[k]}
                aria-expanded={expanded && kind === k}
                onClick={() => pick(k)}
              >
                <Icon size={16} />
                {dimensions[k]}
                <span>{values.join("、")}</span>
                <Plus size={14} />
              </button>
              {expanded && kind === k && (
                <div className="property-edit">
                  {kind === "time" && (
                    <>
                      <small>
                        创建时间由系统记录，事件起止时间可选，按当地时间填写。
                      </small>
                      <div className="token-line">
                        {(["event_start", "event_end"] as const).map(
                          (field, i) => (
                            <label key={field}>
                              {i ? "结束时间" : "开始时间"}
                              <input
                                type="datetime-local"
                                value={value[field]?.slice(0, 16) || ""}
                                onChange={(e) =>
                                  update({ [field]: e.target.value || null })
                                }
                              />
                            </label>
                          ),
                        )}
                      </div>
                    </>
                  )}
                  <div className="token-line">
                    <input
                      aria-label={dimensions[kind] + "名称"}
                      maxLength={64}
                      placeholder={"搜索或添加" + dimensions[kind]}
                      value={q}
                      onChange={(e) => {
                        type(e.target.value);
                        show([]);
                        tell("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          add(q, note);
                        }
                      }}
                    />
                    {kind === "person" && (
                      <input
                        aria-label="人物关系"
                        value={note}
                        maxLength={60}
                        placeholder="关系（选填）"
                        onChange={(e) => relate(e.target.value)}
                      />
                    )}
                    <button disabled={!q.trim()} onClick={() => add(q, note)}>
                      <Plus size={15} />
                      添加
                    </button>
                  </div>
                  <div className="tokens">
                    {options.map((n) => (
                      <button
                        key={n}
                        aria-pressed={active.some((t) => t.name === n)}
                        onClick={() =>
                          add(n, note, existing.find((t) => t.name === n)?.id)
                        }
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                  {kind === "location" && (
                    <>
                      <div className="tokens">
                        <button onClick={() => lookup("here")}>
                          <MapPin size={14} />
                          当前位置
                        </button>
                        <button
                          disabled={q.trim().length < 2}
                          onClick={() => lookup("search")}
                        >
                          <Search size={14} />
                          在线查地点
                        </button>
                      </div>
                      <small>
                        在线查地点会将地名发送给
                        Open-Meteo。定位后点选结果才会保存坐标。
                      </small>
                      {places.map((p, i) => {
                        const pos =
                          p.latitude.toFixed(3) + "," + p.longitude.toFixed(3);
                        return (
                          <button
                            className="place"
                            key={i}
                            onClick={() => {
                              add(p.name, pos);
                              locate(pos);
                            }}
                          >
                            {[p.name, p.admin1, p.country, pos]
                              .filter(Boolean)
                              .join(" · ")}
                          </button>
                        );
                      })}
                    </>
                  )}
                  {kind === "weather" && (
                    <>
                      {placesWithCoords.length ? (
                        <div className="token-line">
                          <select
                            aria-label="天气地点"
                            value={coords}
                            onChange={(e) => locate(e.target.value)}
                          >
                            {placesWithCoords.map((m) => (
                              <option key={m.name} value={m.note}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                          <button
                            disabled={!day}
                            onClick={() => lookup("weather")}
                          >
                            查询天气
                          </button>
                        </div>
                      ) : (
                        <small>
                          如需查询，请先在地点中选择定位或在线搜索结果。
                        </small>
                      )}
                      <small>
                        点击查询会向 Open-Meteo
                        发送坐标和事件日期。结果为天气估计或预报，可留空。
                      </small>
                    </>
                  )}
                  {(kind === "weather" || kind === "location") && (
                    <small>
                      {" "}
                      数据来自{" "}
                      <a
                        href="https://open-meteo.com/"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open-Meteo
                      </a>{" "}
                      与 GeoNames
                    </small>
                  )}
                  {busy && <p role="status">正在查找…</p>}
                  {message && <p role="status">{message}</p>}
                  <div className="tokens selected">
                    {active.map((m, i) => (
                      <button
                        key={i}
                        aria-label={"移除" + m.name}
                        onClick={() => {
                          update({ marks: marks.filter((x) => x !== m) });
                          locate("");
                        }}
                      >
                        {dimensions[m.kind]} · {m.name} {m.note}
                        <X size={13} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
    </div>
  );
}
