const paths = {
  back: 'M9 5l7 7-7 7',
  next: 'M20 12H4m7 7-7-7 7-7',
  left: 'm15 5-7 7 7 7',
  menu: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 0-4 0 2 2 0 0 0 4 0M17 17a2 2 0 1 0-4 0 2 2 0 0 0 4 0',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  people:
    'M13 8a3.7 3.7 0 1 1-7.4 0 3.7 3.7 0 0 1 7.4 0M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1m0-16a4 4 0 0 1 0 8m2 2a5 5 0 0 1 4 5v1',
  mosque:
    'M2 21h20M4 21V11m-1 0h2m-2-3 1-3 1 3M8 21v-9h12v9M9 12C6 7 13 6 14 3c1 3 8 4 5 9m-7 9v-4l2-2 2 2v4',
  book: 'M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14',
  ticket:
    'M4 5a1 1 0 0 0-1 1v4a2 2 0 0 1 0 4v4a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-4a2 2 0 0 1 0-4V6a1 1 0 0 0-1-1H4Zm11 0v2m0 4v2m0 4v2',
  check: 'm4 12 5 5L20 6',
  close: 'm6 6 12 12m0-12L6 18',
  add: 'M5 12h14M12 5v14',
  sun: 'M3 18h18M6 21h12M7 15a5 5 0 0 1 10 0m-5-9V3m-6.2 6L4 7m14.2 2L20 7M4 14H2m20 0h-2',
  moon: 'M21 14.3A9.5 9.5 0 0 1 9.7 3 9.5 9.5 0 1 0 21 14.3ZM17 3v5m-2.5-2.5h5',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  logout: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m-1-8h12m-5-5 5 5-5 5',
  reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  down: 'm6 9 6 6 6-6',
  switch: 'M3 8h17l-4-4M21 16H4l4 4',
};
export type SymbolName = keyof typeof paths;
export function Icon({ name, size = 22 }: { name: SymbolName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      stroke="currentColor"
      stroke-width="1.8"
      fill="none"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Logo() {
  return (
    <div class="brand">
      <svg
        width="40"
        height="44"
        viewBox="0 0 44 48"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M6 34V22Q6 12 22 4Q38 12 38 22V34" stroke-width="3.4" />
        <path
          d="M12 30V22Q12 16 22 11Q32 16 32 22V30M22 25V35"
          stroke="#b28739"
          stroke-width="2.4"
        />
        <path d="M2 34q10-4 20 2 10-6 20-2v8q-11-3-20 2-9-5-20-2Z" stroke-width="3" />
        <path d="M22 16l2.6 3-2.6 3-2.6-3Z" fill="#b28739" stroke="none" />
      </svg>
      <b>حلقات</b>
    </div>
  );
}
