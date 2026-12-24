/** 「一线光」mark: a planet rim lit at dawn. Below 28px the optical small drawing is used. */
export function Logo({ size = 26, label = "拾光" }: { size?: number; label?: string }) {
  const small = size < 28;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={label} style={{ flex: "none" }}>
      {small ? (
        <path fill="currentColor" d="M3 31C8 19 19 13 32 13s24 6 29 18C54 24 44 21.5 32 21.5S10 24 3 31Z" />
      ) : (
        <>
          <path fill="currentColor" d="M4 30.5C8.6 20.9 18.8 15 32 15s23.4 5.9 28 15.5C54.5 23.6 44 20.2 32 20.2S9.5 23.6 4 30.5Z" />
          <circle cx="32" cy="43" r="2.6" fill="currentColor" opacity=".55" />
        </>
      )}
    </svg>
  );
}
