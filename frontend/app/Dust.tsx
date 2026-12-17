"use client";
import { useEffect, useRef } from "react";
export default function Dust() {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sky = el.current!;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      sky.style.setProperty("--dx", (e.clientX / innerWidth - 0.5) * 22 + "px");
      sky.style.setProperty(
        "--dy",
        (e.clientY / innerHeight - 0.5) * 16 + "px",
      );
    };
    window.addEventListener("pointermove", move);
    return () => window.removeEventListener("pointermove", move);
  }, []);
  return (
    <div ref={el} aria-hidden className="dust">
      {Array.from({ length: 80 }, (_, i) => (
        <i
          key={i}
          style={{
            top: ((i * 39.417) % 100) + "%",
            left: ((i * i * 13.617) % 100) + "%",
            animationDelay: -i * 0.79 + "s",
            animationDuration: 12 + (i % 13) + "s",
          }}
        />
      ))}
    </div>
  );
}
