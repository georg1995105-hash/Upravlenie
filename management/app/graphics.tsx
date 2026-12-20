export const badge = (
  <span className="badge" aria-hidden="true">
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m12 4 8 4-8 4-8-4 8-4Z" />
      <path d="m4 12 8 4 8-4m-16 4 8 4 8-4" />
    </svg>
  </span>
);
export const serverIcon = (
  <span className="record-icon">
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="4" y="5" width="16" height="6" rx="2" />
      <rect x="4" y="13" width="16" height="6" rx="2" />
      <path d="M8 8h.01M8 16h.01m4-8h4m-4 8h4" />
    </svg>
  </span>
);
export function Hero({ demo }: { demo: boolean | null }) {
  return (
    <>
      <header className="hero">
        <svg
          className="orbit"
          aria-hidden="true"
          viewBox="0 0 360 245"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient
              id="a"
              x1="144"
              y1="53"
              x2="331"
              y2="247"
              gradientUnits="userSpaceOnUse"
            >
              <stop stopColor="#87DEC8" stopOpacity=".04" />
              <stop offset="1" stopColor="#9FFFE1" stopOpacity=".52" />
            </linearGradient>
            <radialGradient id="b">
              <stop stopColor="#6EDBB8" stopOpacity=".25" />
              <stop offset="1" stopColor="#7FD6B6" stopOpacity="0" />
            </radialGradient>
          </defs>
          <ellipse cx="273" cy="128" rx="131" ry="113" fill="url(#b)" />
          <g stroke="url(#a)">
            <ellipse
              cx="274"
              cy="126"
              rx="111"
              ry="74"
              transform="rotate(-31 274 126)"
            />
            <ellipse
              cx="274"
              cy="126"
              rx="94"
              ry="57"
              transform="rotate(-31 274 126)"
            />
            <ellipse
              cx="274"
              cy="126"
              rx="77"
              ry="41"
              transform="rotate(-31 274 126)"
            />
            <ellipse
              cx="274"
              cy="126"
              rx="61"
              ry="24"
              transform="rotate(-31 274 126)"
            />
            <path d="M170 166l201-85M246 219l48-182" />
          </g>
          <circle cx="319" cy="72" r="3" fill="#ADEDD9" />
          <circle cx="233" cy="175" r="2" fill="#8CCBB6" />
        </svg>
        <p className="identity">
          <span className="badge" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m12 4 8 4-8 4-8-4 8-4Z" />
              <path d="m4 12 8 4 8-4m-16 4 8 4 8-4" />
            </svg>
          </span>
          УПРАВЛЕНИЕ
        </p>
        <h1>
          Серверы
          <br />и подписки<span>.</span>
        </h1>
        <p className="status">
          {demo === null
            ? "Загрузка…"
            : demo
              ? "Прототип · тестовые данные"
              : "Remnawave"}
        </p>
      </header>
      <div className="quick">
        <a className="quick-action primary" href="#create">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
          <span>
            Создать
            <br />
            подписку
          </span>
        </a>
        <a className="quick-action" href="#search">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 19l4-.8L19 8l-3-3L6 15zM14 7l3 3" />
          </svg>
          <span>
            Изменить
            <br />
            или продлить
          </span>
        </a>
      </div>
    </>
  );
}
