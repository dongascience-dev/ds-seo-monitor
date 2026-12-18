/** 유입을 집계하는 서비스. 검색 유입 · 국가별 유입 화면이 이 목록을 따른다. */
export const SERVICES = [
  { key: 'donga', name: '동아사이언스', color: 'var(--s-donga)', hex: '#2a78d6' },
  { key: 'dl', name: 'd라이브러리', color: 'var(--s-dl)', hex: '#eb6834' },
  { key: 'store', name: 'DS스토어', color: 'var(--s-store)', hex: '#1baf7a' },
];

/**
 * 점검 대상. 위 세 서비스에 통합고객센터를 더한 것이다.
 *
 * 두 목록을 가른 이유는 **help 가 유입 축에서는 잴 수 없고 점검 축에서는
 * 전부 재지기 때문**이다. GA4 는 측정 ID 가 달라(G-P7BJP41265) 통합 속성에
 * 세션이 한 건도 안 들어오고, 검색 유입은 주간 클릭 10 안팎이라 같은 축에
 * 놓으면 선이 바닥에 붙는다. 반면 robots · 사이트맵 · 제목 태그 · canonical 은
 * 세 서비스와 똑같은 잣대로 재지고, 그 값이 전부 비어 있다 — 그래서 점검
 * 화면에는 들어가야 한다.
 *
 * 유입 쪽에서 help 는 지금도 「그 외 호스트」에 건수로 잡힌다.
 */
export const AUDIT_SERVICES = [
  ...SERVICES,
  { key: 'help', name: '통합고객센터', color: 'var(--s-help)', hex: '#b03a8f' },
];

export const serviceName = (key) =>
  AUDIT_SERVICES.find((s) => s.key === key)?.name ?? key;
export const serviceHex = (key) =>
  AUDIT_SERVICES.find((s) => s.key === key)?.hex ?? '#8a879f';

export const nf = (n) =>
  typeof n === 'number' && Number.isFinite(n)
    ? Math.round(n).toLocaleString('ko-KR')
    : '—';

/** 큰 수를 축 라벨용으로 줄인다. 28,600 → 28.6k */
export const compact = (n) => {
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(n));
};

export const pctText = (ratio) =>
  Number.isFinite(ratio) ? `${(ratio * 100).toFixed(2)}%` : '—';

/** 증감률. 이전 값이 0이면 비율을 낼 수 없으므로 null 을 준다. */
export const change = (cur, prev) =>
  Number.isFinite(cur) && Number.isFinite(prev) && prev > 0
    ? ((cur - prev) / prev) * 100
    : null;

/**
 * 지표별 "좋아진 방향".
 * 평균 순위는 숫자가 작아져야 좋으므로 부호를 뒤집어 읽는다.
 */
export const isImprovement = (metric, delta) =>
  metric === 'position' ? delta < 0 : delta > 0;

export const signed = (v, digits = 1) =>
  v === null || !Number.isFinite(v)
    ? '—'
    : `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`;

export const shortUrl = (url) => {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
};

export const fmtDate = (iso) => (iso ? iso.replaceAll('-', '.').slice(2) : '—');

export const fmtDateTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Seoul',
  }).format(d);
};

/**
 * 이 봇이 이 서비스에서 어떤 상태여야 하는가.
 *
 * 기대값은 전사 공통이 아니다. 닷컴은 학습봇 차단이 현행이지만 d라이브러리·
 * DS스토어는 전면 허용이 현행이고, 커머스는 전면 허용 자체가 권고다. 한 값을
 * 세 서비스에 들이대면 자기 문서대로 운영하는 쪽이 경고를 맞는다.
 *
 * 돌려주는 값
 *   'allow' 열려야 한다 · 'block' 막혀야 한다
 *   'pending' 아직 정해지지 않았다 — 허용도 차단도 틀린 것이 아니다
 *   'na' 이 서비스에는 **해당하지 않는다** — 기대 자체가 없다
 *
 * `appliesTo` 가 있으면 그 목록 밖의 호스트는 전부 `'na'` 다. 「해당 없음」을
 * 봇별 `expectBy` 로 적으면 호스트가 하나 늘 때마다 빠뜨리게 된다 — 적는 쪽을
 * 뒤집어, 해당하는 서비스만 적는다. (예: Storebot-Google 은 구글 쇼핑 전용이라
 * 판매가 있는 DS스토어에만 해당한다. 닷컴·help 에서 막혀 있는 것은 정상이고,
 * 이것을 「검색 노출 봇이 막혀 있습니다」로 띄우면 고칠 것이 없는 경보가 된다)
 */
export function expectFor(group, bot, serviceKey) {
  if (bot?.appliesTo && !bot.appliesTo.includes(serviceKey)) return 'na';
  return bot?.expectBy?.[serviceKey] ?? group?.expectBy?.[serviceKey] ?? group?.expect;
}

/** 기대값이 판정을 만드는가. 'pending' 과 'na' 는 맞고 틀림이 없다. */
export const isJudged = (expect) => expect === 'allow' || expect === 'block';
