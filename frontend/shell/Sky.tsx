"use client";
import { useEffect, useRef } from "react";
import { drawSky, isLite } from "./skyDraw";
import styles from "./Sky.module.css";

/** Fixed background. `dim` lowers and darkens it behind reading pages. */
export function Sky({ dim }: { dim: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const stars = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const lite = isLite();
    document.documentElement.classList.toggle("lite", lite);
    root.current!.dataset.lite = lite ? "1" : "0";
    let timer = 0;
    let width = 0;
    const draw = () => {
      const el = root.current!;
      // Mobile browsers resize on scroll as the toolbar hides; only redraw on width change or large height jumps.
      if (el.clientWidth === width && Math.abs(el.clientHeight - (Number(el.dataset.h) || 0)) < 120) return;
      width = el.clientWidth;
      el.dataset.h = String(el.clientHeight);
      drawSky(base.current!, stars.current!, el.clientWidth, el.clientHeight, lite);
    };
    draw();
    const onResize = () => {
      clearTimeout(timer);
      timer = window.setTimeout(draw, 150);
    };
    addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      removeEventListener("resize", onResize);
    };
  }, []);
  return (
    <div ref={root} className={styles.sky} data-dim={dim ? "1" : "0"} aria-hidden="true">
      <canvas ref={base} className={styles.layer} />
      <canvas ref={stars} className={`${styles.layer} ${styles.stars}`} />
    </div>
  );
}
