/** Original line icons: 24 grid, 1.5 stroke, round caps, currentColor (DESIGN_SYSTEM §5). */
const PATHS = {
  sunny: '<circle cx="12" cy="12" r="3.75"/><path d="M12 3.5v1.75M12 18.75v1.75M3.5 12h1.75M18.75 12h1.75M5.99 5.99l1.24 1.24M16.77 16.77l1.24 1.24M5.99 18.01l1.24-1.24M16.77 7.23l1.24-1.24"/>',
  cloudy: '<path d="M8.5 3.5v1.25M3.9 5.4l.9.9M2.5 9.75h1.25M13.1 5.4l-.9.9"/><path d="M5.6 11.4a3.4 3.4 0 0 1 6.2-3.1"/><path d="M9.25 20h7.75a3.4 3.4 0 0 0 .4-6.78A4.8 4.8 0 0 0 8.85 12.9 3.55 3.55 0 0 0 9.25 20Z"/>',
  overcast: '<path d="M9.4 8.3A4.6 4.6 0 0 1 17.6 7.6a3.25 3.25 0 0 1 2.6 4.9"/><path d="M6.5 19.75h8.5a3.4 3.4 0 0 0 .4-6.78A4.8 4.8 0 0 0 6.1 12.65a3.6 3.6 0 0 0 .4 7.1Z"/>',
  rain: '<path d="M7.5 15h9.25a3.75 3.75 0 0 0 .45-7.47A5.25 5.25 0 0 0 7.1 7.1 3.95 3.95 0 0 0 7.5 15Z"/><path d="M9 18l-.75 2M12.5 18l-.75 2M16 18l-.75 2"/>',
  snow: '<path d="M7.5 15h9.25a3.75 3.75 0 0 0 .45-7.47A5.25 5.25 0 0 0 7.1 7.1 3.95 3.95 0 0 0 7.5 15Z"/><path d="M9 18.25v.01M12.5 19.5v.01M16 18.25v.01M10.75 20.75v.01M14.25 20.75v.01"/>',
  fog: '<path d="M6.5 12.5A4.5 4.5 0 0 1 15.4 9.6 3.4 3.4 0 0 1 18.4 12.5"/><path d="M4 15.5h16M6 18.5h12M8.5 21h7"/>',
  other: '<circle cx="12" cy="12" r="8.25"/><path d="M8.25 12h.01M12 12h.01M15.75 12h.01"/>',
  pin: '<path d="M12 20.5s-6-5.2-6-10.25a6 6 0 0 1 12 0C18 15.3 12 20.5 12 20.5Z"/><circle cx="12" cy="10.25" r="2.1"/>',
  tag: '<path d="M10 4.5H5.25a.75.75 0 0 0-.75.75V10l9.25 9.25a1 1 0 0 0 1.4 0l4.1-4.1a1 1 0 0 0 0-1.4L10 4.5Z"/><circle cx="8.25" cy="8.25" r="1.1"/>',
  clock: '<circle cx="12" cy="12" r="8.25"/><path d="M12 7.5V12l3 2"/>',
  search: '<circle cx="11" cy="11" r="6.25"/><path d="M15.6 15.6 20 20"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  chev: '<path d="M9.5 6.5 15 12l-5.5 5.5"/>',
  chevl: '<path d="M14.5 6.5 9 12l5.5 5.5"/>',
  chevd: '<path d="M6.5 9.5 12 15l5.5-5.5"/>',
  check: '<path d="M5.5 12.5l4 4 9-9"/>',
  back: '<path d="M19 12H5M10.5 6.5 5 12l5.5 5.5"/>',
  arrow: '<path d="M5 12h14M13.5 6.5 19 12l-5.5 5.5"/>',
  pen: '<path d="M14.5 5.5l4 4L9 19H5v-4l9.5-9.5Z"/>',
  list: '<path d="M8.5 7h11M8.5 12h11M8.5 17h11M4.75 7h.01M4.75 12h.01M4.75 17h.01"/>',
  calendar: '<rect x="4.5" y="5.5" width="15" height="14" rx="1.5"/><path d="M4.5 9.75h15M8.5 3.75v3M15.5 3.75v3"/>',
  locate: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7.5"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2"/>',
  info: '<circle cx="12" cy="12" r="8.25"/><path d="M12 11v5M12 8h.01"/>',
  trash: '<path d="M5 7.5h14M10 4.5h4M7 7.5l.8 11.2c.05.7.63 1.3 1.33 1.3h5.74c.7 0 1.28-.6 1.33-1.3L17 7.5M10.25 11v5.5M13.75 11v5.5"/>',
  user: '<circle cx="12" cy="8.75" r="3.75"/><path d="M5 19.5c1.2-3.3 3.8-5 7-5s5.8 1.7 7 5"/>',
  quote: '<path d="M9.5 7.5C6.8 8.4 5.5 10.4 5.5 13v3.5h4v-4H7.6M18.5 7.5c-2.7.9-4 2.9-4 5.5v3.5h4v-4h-1.9"/>',
  orbit: '<circle cx="12" cy="12" r="2.25"/><path d="M4 15.5c-1.2-2.1 2.4-5.9 8-8.5s10.6-2.7 11.8-.6"/><circle cx="18.5" cy="7.5" r="1"/>',
  feel: '<path d="M3.75 13.5c1.6 0 2.1-3 3.7-3s2 4.5 3.65 4.5 2-6.5 3.7-6.5 1.95 5 3.6 5h1.85"/>',
  filter: '<path d="M4.5 6.5h15M7.5 12h9M10.5 17.5h3"/>',
} as const;

export type IconName = keyof typeof PATHS;

/** Decorative by default; pass `label` when the icon is the only content of a control. */
export function Icon({ name, size = 18, label, className }: { name: IconName; size?: number; label?: string; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
      style={{ flex: "none" }}
      dangerouslySetInnerHTML={{ __html: PATHS[name] }}
    />
  );
}
