"use client";
import { useState } from "react";
import { Icon } from "../../ui/Icon";
import type { Context, Suggestions } from "../../lib/types";
import styles from "./panels.module.css";

type Place = Suggestions["places"][number];
const NEAR_KM = 0.5;

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * Place: recent and frequent places, typed name, clear, and optional browser location.
 * Coordinates are only matched against places the user saved; nothing goes to a third party.
 */
export function PlacePanel({ value, onChange, places }: { value: Context; onChange: (c: Context) => void; places: Place[] }) {
  const [text, setText] = useState("");
  const [geo, setGeo] = useState<{ state: "idle" | "busy" | "denied" | "found"; at?: { lat: number; lng: number }; near?: Place[] }>({ state: "idle" });
  const canLocate = typeof navigator !== "undefined" && "geolocation" in navigator && typeof window !== "undefined" && window.isSecureContext;
  const known = (name: string) => places.find((p) => p.name.toLowerCase() === name.toLowerCase());

  function pick(name: string, at?: { lat: number; lng: number } | null) {
    const n = name.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!n) return;
    // Reusing a saved place keeps its coordinates so later location matching still works.
    const p = at ? null : known(n);
    const lat = at?.lat ?? p?.lat ?? null;
    const lng = at?.lng ?? p?.lng ?? null;
    onChange({ ...value, place_name: n, place_lat: lat, place_lng: lng });
    setText("");
    setGeo({ state: "idle" });
  }
  function locate() {
    setGeo({ state: "busy" });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const at = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const near = places
          .filter((p) => p.lat !== null && p.lng !== null && km(at, { lat: p.lat!, lng: p.lng! }) <= NEAR_KM)
          .sort((a, b) => km(at, { lat: a.lat!, lng: a.lng! }) - km(at, { lat: b.lat!, lng: b.lng! }));
        setGeo({ state: "found", at, near });
      },
      () => setGeo({ state: "denied" }),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 },
    );
  }
  const typed = text.trim().toLowerCase();
  const list = (typed ? places.filter((p) => p.name.toLowerCase().includes(typed)) : places).slice(0, 8);

  return (
    <>
      <h4 className={styles.title}>在哪里</h4>
      {list.length > 0 ? (
        <div className={styles.words}>
          {list.map((p) => (
            <button key={p.name} type="button" className={styles.word} aria-pressed={value.place_name === p.name} onClick={() => pick(p.name)}>
              {p.name}
            </button>
          ))}
        </div>
      ) : (
        !typed && <p className="hint" style={{ margin: 0 }}>写过的地点会出现在这里，常去的排在前面。</p>
      )}
      {geo.state === "found" && (
        <div className={styles.foot} style={{ justifyContent: "flex-start" }}>
          {geo.near!.length ? (
            <>
              <span>附近你存过的地点：</span>
              {geo.near!.map((p) => (
                <button key={p.name} type="button" className={styles.link} onClick={() => pick(p.name, geo.at)}>
                  {p.name}
                </button>
              ))}
            </>
          ) : (
            <span>附近没有你存过的地点，给这里起个名字：</span>
          )}
          <input
            className={styles.lineInput}
            placeholder="这里叫什么"
            aria-label="给当前位置命名"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) pick(e.currentTarget.value, geo.at);
            }}
          />
        </div>
      )}
      <div className={styles.foot}>
        <input
          className={styles.lineInput}
          value={text}
          placeholder="输入一个地点，回车确定"
          aria-label="地点名称"
          maxLength={80}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              pick(text);
            }
          }}
        />
        <span className={styles.row}>
          {canLocate && (
            <button type="button" className={styles.link} onClick={locate} disabled={geo.state === "busy"}>
              <Icon name="locate" size={15} />
              {geo.state === "busy" ? "正在定位…" : geo.state === "denied" ? "没有获得定位权限" : "用定位匹配常用地点"}
            </button>
          )}
          {value.place_name && (
            <button type="button" className={styles.link} onClick={() => onChange({ ...value, place_name: null, place_lat: null, place_lng: null })}>
              <Icon name="close" size={14} />
              清除地点
            </button>
          )}
        </span>
      </div>
      {canLocate && <p className="hint" style={{ margin: "6px 0 0" }}>定位只用来匹配你存过的地点，不会发给其他服务。</p>}
    </>
  );
}
