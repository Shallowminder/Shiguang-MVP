export default function Hills() {
  return (
    <svg aria-hidden="true" className="hills" viewBox="0 0 440 154">
      <defs>
        <linearGradient id="fade">
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".34" stopColor="white" />
          <stop offset=".9" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id="edges">
          <rect width="440" height="154" fill="url(#fade)" />
        </mask>
        <filter id="paper">
          <feTurbulence
            type="fractalNoise"
            baseFrequency=".6"
            numOctaves="3"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <path
          id="pine"
          d="M0 0l-4 13 2-1-5 11 4-2-6 11 8-2v6h2v-6l8 2-6-11 4 2-5-11 2 1Z"
        />
      </defs>
      <g mask="url(#edges)">
        <circle cx="273" cy="64" r="39" fill="#eba771" />
        <path
          fill="#e7deca"
          d="M0 128 Q80 102 124 105T223 86Q261 61 290 76Q344 102 440 75V155H0"
        />
        <path
          fill="#b9c4ae"
          d="M0 145Q76 112 131 117T227 101Q262 88 298 89T380 62Q400 52 440 55V155H0"
        />
        <path
          fill="#899f8a"
          d="M0 147Q57 141 99 126T211 126T340 105Q390 73 440 81V155H0"
        />
        <g fill="#456d5b">
          {Array.from({ length: 37 }, (_, i) => (
            <use
              key={i}
              href="#pine"
              transform={
                "translate(" +
                (318 + 3 * i) +
                " " +
                (126 - i * 1.31 - ((i * 23) % 31)) +
                ") scale(" +
                (0.38 + ((i * 23) % 31) / 30) +
                ")"
              }
            />
          ))}
        </g>
        <path
          fill="#456d5b"
          d="M74 155Q144 132 213 137T332 118Q388 84 440 93V155"
        />
        <rect
          y="0"
          width="440"
          height="154"
          filter="url(#paper)"
          opacity=".16"
          style={{ mixBlendMode: "multiply" }}
        />
        <path
          fill="none"
          stroke="#465d51"
          strokeWidth="1.7"
          strokeLinecap="round"
          d="M161 48q8-1 12 5 3-8 11-9m10-12q6 0 9 4 2-6 9-7m-15 32q5-1 8 3 2-5 7-6"
        />
      </g>
    </svg>
  );
}
