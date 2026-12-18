import { AUDIT_SERVICES, SERVICES, expectFor, serviceName } from './format.js';

/**
 * 측정값에서 할 일을 뽑는다.
 *
 * 이 화면은 현황을 보여 주는 데까지는 잘 했는데, 그래서 **무엇을 하면
 * 되는지**가 없었다. 점수를 보고 나면 문서를 따로 열어야 했다.
 *
 * 목록을 손으로 적어 두지 않는다. 적어 두면 고친 뒤에도 남고, 측정값과
 * 어긋난 채로 굳는다. 여기서는 **그 주에 수집한 값에서만** 만든다 —
 * 조건이 사라지면 항목도 사라진다.
 *
 * 각 항목에는 **조치 주체**를 붙인다. 같은 「대체 텍스트 누락」 이라도
 * 서버가 그린 이미지는 레포 코드가 고치고, 어드민이 입력한 본문은 등록
 * 담당이 채워야 한다. 주체가 없으면 할 일이 전부 개발로 쏠린다.
 */

/** 조치 주체. 화면에서 색과 묶음의 기준이 된다. */
export const OWNERS = {
  fe: { key: 'fe', label: '프론트', hint: '레포 코드 수정' },
  admin: { key: 'admin', label: '어드민·운영', hint: '등록·입력 데이터' },
  infra: { key: 'infra', label: '인프라·권한', hint: '배포·도메인 권한' },
  decide: { key: 'decide', label: '확인 필요', hint: '의도한 설정인지 확인' },
  marketing: {
    key: 'marketing',
    label: '콘텐츠·마케팅',
    hint: '검색 결과에 보이는 제목·요약 문구',
  },
};

/** 급한 순. 같은 급이면 규모가 큰 것이 위로 온다. */
export const LEVELS = {
  high: { key: 'high', label: '높음', rank: 0 },
  mid: { key: 'mid', label: '보통', rank: 1 },
  low: { key: 'low', label: '낮음', rank: 2 },
};

const pctOf = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/**
 * 한 서비스의 측정값에서 항목을 만든다.
 *
 * 분모는 전부 **크롤에 성공한 상세 페이지 수**다. 요청한 수가 아니라
 * 실제로 읽어 온 수라야 충족률이 맞는다.
 */
function forService(key, m) {
  if (!m) return [];
  const d = m.detail ?? {};
  const ok = d.ok ?? 0;
  const out = [];
  const add = (item) => out.push({ service: key, serviceName: serviceName(key), ...item });

  if (ok > 0) {
    // ── 본문 제목 ────────────────────────────────────────────────
    const h1 = d.h1 ?? 0;
    if (h1 < ok) {
      const noneAtAll = (d.headings?.none ?? 0) === ok;
      add({
        id: `${key}-h1`,
        title: noneAtAll ? '제목 태그가 전혀 없습니다' : '본문 제목(h1)이 없습니다',
        owner: OWNERS.fe,
        level: LEVELS.high,
        evidence: `상세 ${ok}건 중 ${h1}건만 h1 보유 (${pctOf(h1, ok)}%)`,
        detail: noneAtAll
          ? 'h1·h2·h3 가 모두 없습니다. 화면에 제목은 보이지만 태그가 일반 요소라, 검색엔진이 「이 페이지가 무엇인가」를 읽을 기준점이 없습니다. 이미 표시 중인 제목의 태그를 바꾸는 작업이라 디자인 변경은 없습니다.'
          : '화면에 보이는 제목을 h1 로 바꾸면 됩니다. 새 문구를 만들 필요가 없습니다.',
        size: ok - h1,
      });
    }

    // ── 대체 텍스트 — 주체가 갈린다 ───────────────────────────────
    const alt = d.alt ?? {};
    if ((alt.server?.missing ?? 0) > 0) {
      add({
        id: `${key}-alt-fe`,
        title: '대체 텍스트 누락 — 서버 렌더 이미지',
        owner: OWNERS.fe,
        level: LEVELS.mid,
        evidence: `${alt.server.missing}장 / ${alt.server.images}장`,
        detail:
          '레포 코드가 그리는 이미지입니다. 속성을 빼는 것은 접근성 선택지가 아닙니다 — 빼면 화면 낭독기가 파일명을 읽습니다. 내용이 있으면 설명을 적고, 장식용이면 빈 값을 명시합니다.',
        size: alt.server.missing,
      });
    }
    if ((alt.client?.missing ?? 0) > 0) {
      add({
        id: `${key}-alt-admin`,
        title: '대체 텍스트 누락 — 어드민 입력 본문',
        owner: OWNERS.admin,
        level: LEVELS.mid,
        evidence: `${alt.client.missing}장 / ${alt.client.images}장 (${pctOf(
          alt.client.missing,
          alt.client.images,
        )}%)`,
        detail:
          '상세 본문에 어드민이 붙여 넣은 이미지입니다. 본문은 입력한 문자열 그대로 내려오므로 프론트에서 고칠 수 없습니다. 에디터가 이미지 삽입 단계에서 대체 텍스트를 받도록 하고, 기존 본문은 등록 담당이 채워야 합니다.',
        size: alt.client.missing,
      });
    }

    // ── 색인 거부 ────────────────────────────────────────────────
    const idx = d.index ?? {};
    if ((idx.noindex ?? 0) > 0) {
      add({
        id: `${key}-noindex`,
        title: '색인 거부가 걸린 상세가 있습니다',
        owner: OWNERS.decide,
        level: (idx.noindex ?? 0) === ok ? LEVELS.high : LEVELS.mid,
        evidence: `상세 ${ok}건 중 ${idx.noindex}건 noindex (${pctOf(idx.noindex, ok)}%)`,
        detail:
          '많다고 잘못된 것은 아닙니다. 의도한 설정일 수 있습니다. 다만 **언제 · 왜 걸었는지 근거가 남아 있어야** 합니다. 근거가 없으면 지울 수도 유지할 수도 없는 상태가 됩니다.',
        size: idx.noindex,
        samples: idx.samples,
      });
    }

    // ── 정식 주소 ────────────────────────────────────────────────
    const canonical = d.canonical ?? 0;
    if (canonical < ok) {
      add({
        id: `${key}-canonical`,
        title: '정식 주소(canonical) 지정이 없습니다',
        owner: OWNERS.fe,
        level: LEVELS.mid,
        evidence: `상세 ${ok}건 중 ${canonical}건 (${pctOf(canonical, ok)}%)`,
        detail:
          '같은 내용이 여러 주소로 열리면 검색엔진이 어느 쪽을 대표로 삼을지 스스로 고릅니다. 광고·추적 파라미터가 붙은 주소가 대표가 되기도 합니다.',
        size: ok - canonical,
      });
    }

    // ── 구조화 데이터 ────────────────────────────────────────────
    const jsonLd = d.jsonLd ?? 0;
    const contentPages = d.schema?.contentPages ?? null;
    if (jsonLd < ok) {
      add({
        id: `${key}-jsonld`,
        title: '구조화 데이터가 없습니다',
        owner: OWNERS.fe,
        level: LEVELS.mid,
        evidence: `상세 ${ok}건 중 ${jsonLd}건 (${pctOf(jsonLd, ok)}%)`,
        detail:
          '검색 결과에 가격·재고·경로가 함께 표시되는 리치 결과를 위한 것입니다. 생성형 AI 노출을 위한 장치가 아닙니다 — 구글 문서가 그렇게 적고 있습니다.',
        size: ok - jsonLd,
      });
    } else if (contentPages !== null && contentPages < ok) {
      add({
        id: `${key}-jsonld-boiler`,
        title: '구조화 데이터가 페이지를 설명하지 않습니다',
        owner: OWNERS.fe,
        level: LEVELS.low,
        evidence: `상세 ${ok}건 중 내용 타입 보유 ${contentPages}건 · 사이트 공통만 ${
          d.schema?.boilerplateOnly ?? 0
        }건`,
        detail:
          'WebSite 같은 사이트 공통 타입만 깔려 있습니다. 스크립트는 있지만 「이 페이지가 무엇인가」는 비어 있습니다.',
        size: ok - contentPages,
      });
    }

    // ── 혼합 콘텐츠 ──────────────────────────────────────────────
    const ins = d.insecure ?? {};
    if ((ins.assetPages ?? 0) > 0) {
      add({
        id: `${key}-mixed-asset`,
        title: 'http:// 리소스를 불러옵니다',
        owner: OWNERS.fe,
        level: LEVELS.high,
        evidence: `${ins.assetPages}쪽`,
        detail:
          '브라우저가 차단하거나 경고를 띄웁니다. 링크와 달리 실제로 화면이 깨지는 고장입니다.',
        size: ins.assetPages,
      });
    } else if ((ins.linkPages ?? 0) > 0) {
      add({
        id: `${key}-mixed-link`,
        title: 'http:// 내부 링크가 있습니다',
        owner: OWNERS.fe,
        level: LEVELS.low,
        evidence: `${ins.linkPages}쪽`,
        detail:
          '리다이렉트로 흡수되지만 수집 예산을 낭비하고 보안 경고의 빌미가 됩니다. 대개 한두 줄 치환입니다.',
        size: ins.linkPages,
      });
    }

    // ── 제목 중복 ────────────────────────────────────────────────
    //
    // 검색 결과에서 사람이 제일 먼저 읽는 줄이다. 제목이 겹치면 여러 개가
    // 떠도 어느 것이 내 질문의 답인지 가려지지 않는다.
    const tu = d.titleUnique;
    if (tu && ok > 0 && tu.unique / ok < 0.8) {
      const allSame = (tu.distinct ?? 0) <= 1;
      add({
        id: `${key}-title`,
        title: allSame ? '모든 페이지의 제목이 같습니다' : '페이지 제목이 서로 겹칩니다',
        owner: OWNERS.fe,
        level: allSame ? LEVELS.high : LEVELS.mid,
        evidence: `상세 ${ok}건 중 자기 제목 ${tu.unique}건 (${pctOf(tu.unique, ok)}%)${
          tu.topDup > 1 ? ` · 같은 제목 최다 ${tu.topDup}건` : ''
        }`,
        detail: allSame
          ? '검색 결과에 뜨는 줄이 전부 같은 문장입니다. 화면에는 이미 글 제목이 보이고 있으므로, 그 값을 <title> 에 넣는 작업입니다. 새 문구를 만들 필요가 없습니다.'
          : '같은 제목을 여러 페이지가 나눠 쓰면 검색엔진이 대표를 스스로 고릅니다. 의도한 쪽이 밀릴 수 있습니다.',
        size: ok - tu.unique,
      });
    }

    // ── 설명 메타 ────────────────────────────────────────────────
    //
    // 「없다」와 「겹친다」를 가른다. 설명이 한 쪽도 없는 곳에 "서로 겹칩니다"
    // 라고 적으면 고칠 대상이 엉뚱해진다 — 겹침은 문구를 다시 쓰는 일이고,
    // 부재는 템플릿에 자리를 만드는 일이다.
    const desc = d.description ?? 0;
    if (desc < ok) {
      const none = desc === 0;
      add({
        id: `${key}-desc-missing`,
        title: none ? '설명 메타가 한 쪽도 없습니다' : '설명 메타가 빠진 상세가 있습니다',
        owner: OWNERS.fe,
        level: none ? LEVELS.mid : LEVELS.low,
        evidence: `상세 ${ok}건 중 ${desc}건 (${pctOf(desc, ok)}%)`,
        detail:
          '검색 결과에서 제목 아래 두 줄입니다. 비어 있으면 검색엔진이 본문에서 임의로 끊어 오는데, 머리글이나 안내 문구가 잡히면 무슨 내용인지 알 수 없는 줄이 됩니다.',
        size: ok - desc,
      });
    }

    // ── 설명 중복 ────────────────────────────────────────────────
    //
    // 수집기는 {unique, distinct, topDup} 객체를 준다. 전에는 비율(숫자)로
    // 받아 `typeof === 'number'` 로 걸렀는데, 그래서 이 항목은 한 번도 뜬 적이
    // 없었다 — DS스토어는 150건 중 56건만 자기 설명을 가진 상태였다.
    const du = d.descUnique;
    if (du && desc > 0 && du.unique / ok < 0.8) {
      add({
        id: `${key}-desc`,
        title: '상세 설명이 서로 겹칩니다',
        owner: OWNERS.admin,
        level: LEVELS.low,
        evidence: `상세 ${ok}건 중 자기 설명 ${du.unique}건 (${pctOf(du.unique, ok)}%)${
          du.topDup > 1 ? ` · 같은 설명 최다 ${du.topDup}건` : ''
        }`,
        detail:
          '같은 설명이 여러 페이지에 붙어 있으면 검색엔진이 어느 쪽을 보여 줄지 고르기 어렵습니다. 문구 작성이 필요해 개발 작업이 아닙니다.',
        size: ok - du.unique,
      });
    }

    // ── 가짜 200 ─────────────────────────────────────────────────
    if ((d.softNotFound ?? 0) > 0) {
      add({
        id: `${key}-soft404`,
        title: '없는 페이지가 200 으로 응답합니다',
        owner: OWNERS.fe,
        level: LEVELS.high,
        evidence: `${d.softNotFound}건`,
        detail:
          '삭제된 콘텐츠가 정상 응답을 주면서 제목에 undefined 가 박힙니다. 검색엔진이 품질 낮은 페이지로 판단합니다.',
        size: d.softNotFound,
      });
    }
  }

  // ── 렌더링 자원 차단 ───────────────────────────────────────────
  const ra = m.renderAssets ?? {};
  if ((ra.blocked ?? 0) > 0) {
    add({
      id: `${key}-render`,
      title: '렌더링 자원이 봇에게 막혀 있습니다',
      owner: OWNERS.fe,
      level: LEVELS.high,
      evidence: `${ra.blocked}/${ra.total}건 — ${(ra.prefixes ?? []).join(' · ')}`,
      detail:
        'robots.txt 가 CSS·JS 를 막으면 검색엔진이 페이지를 사람과 다르게 봅니다. 내용이 멀쩡해도 레이아웃이 깨진 상태로 평가됩니다.',
      size: ra.blocked,
    });
  }

  // ── robots.txt ─────────────────────────────────────────────────
  //
  // 「없음」을 차단으로 적지 않는다. 규칙이 없으면 봇은 전부 통과하므로
  // 수집이 막히지는 않는다. 그래도 할 일로 남기는 이유는 **사이트맵 주소를
  // 적어 둘 자리가 없고**, 나중에 경로 하나를 빼야 할 때 손댈 파일이 아예
  // 없기 때문이다.
  if (m.robots?.absent) {
    add({
      id: `${key}-robots-absent`,
      title: 'robots.txt 가 없습니다',
      owner: OWNERS.fe,
      level: LEVELS.low,
      evidence: `HTTP ${m.robots.status} — 규칙이 없어 봇은 전부 통과합니다`,
      detail:
        '지금 막히는 것은 없습니다. 다만 사이트맵 위치를 알릴 자리가 없고, 특정 경로를 수집에서 빼야 할 때 고칠 파일이 없습니다. 사이트맵을 만들면 그 주소를 적을 곳으로 함께 필요합니다.',
      size: 1,
    });
  }

  // ── 사이트맵 ───────────────────────────────────────────────────
  const sm = m.sitemap ?? {};
  if (sm.ok === false) {
    add({
      id: `${key}-sitemap`,
      title: '사이트맵을 받을 수 없습니다',
      owner: OWNERS.infra,
      level: LEVELS.high,
      evidence: `HTTP ${sm.status ?? '응답 없음'}`,
      detail: '검색엔진에 새 콘텐츠를 알리는 경로가 끊겨 있습니다.',
      size: 1,
    });
  } else if (typeof sm.staleDays === 'number' && sm.staleDays > 30) {
    add({
      id: `${key}-sitemap-stale`,
      title: '사이트맵이 갱신되지 않습니다',
      owner: OWNERS.infra,
      level: LEVELS.low,
      evidence: `최신 lastmod ${sm.staleDays}일 전`,
      detail:
        '새 글이 올라오는데도 날짜가 멈춰 있으면 검색엔진이 다시 와야 할 이유를 못 받습니다.',
      size: sm.staleDays,
    });
  }

  return out;
}

/**
 * robots.txt 의 기대값과 실제가 어긋난 봇.
 *
 * 양쪽을 다 만든다 — 「열려야 하는데 막혔다」와 「막아야 하는데 열려 있다」.
 *
 * 뒤쪽은 2026-12-18 전까지 만들지 않았다. 학습 수집 허용이 서비스마다 갈려 있어
 * 「할 일」로 못 박으면 결정되지 않은 정책을 기정사실로 만들기 때문이었다. 학습
 * 수집 일괄 차단이 방침으로 확정돼 **열려 있는 것이 정책 위반**이 됐다.
 * 'pending' 과 'na' 는 여전히 어느 쪽도 만들지 않는다.
 *
 * **기대값은 봇별·호스트별로 본다.** 그룹의 `expect` 만 보면, 그 그룹에 한
 * 서비스에만 해당하는 봇이 들어오는 순간 나머지 호스트에 고칠 것이 없는 할 일이
 * 생긴다 — Storebot-Google(구글 쇼핑 전용)이 닷컴에서 막혀 있다고 「검색 노출
 * 봇이 막혀 있습니다」를 띄우는 식이다. `expectFor` 가 `'na'` 와 `'pending'` 을
 * 걸러 준다.
 */
function fromRobots(readiness) {
  const out = [];
  const groups = readiness?.botCatalog ?? [];
  const hosts = [
    ...AUDIT_SERVICES.map((s) => ({ key: s.key, name: s.name, m: readiness?.measurements?.[s.key] })),
    ...(readiness?.extraHosts ?? []).map((h) => ({ key: h.key, name: h.name, m: h })),
  ];

  for (const host of hosts) {
    const bots = host.m?.robots?.bots;
    if (!bots) continue;
    for (const g of groups) {
      const blocked = g.bots
        .filter((b) => expectFor(g, b, host.key) === 'allow' && bots[b.ua] === false)
        .map((b) => b.ua);
      if (blocked.length > 0) {
        out.push({
          id: `${host.key}-robots-${g.key}`,
          service: host.key,
          serviceName: host.name,
          title: `${g.label} 봇이 막혀 있습니다`,
          owner: OWNERS.fe,
          level: g.key === 'search' ? LEVELS.high : LEVELS.mid,
          evidence: blocked.join(' · '),
          detail: g.why,
          size: blocked.length,
        });
      }

      /*
       * 막아야 하는데 열려 있다. 지금은 학습 수집 그룹 하나뿐이다.
       *
       * `=== true` 로 본다. `null` 은 「못 쟀다」(robots.txt 응답 실패)이고,
       * 못 잰 것을 위반으로 세면 서버가 한 번 흔들릴 때마다 전 서비스에 할 일이
       * 생긴다.
       */
      const open = g.bots
        .filter((b) => expectFor(g, b, host.key) === 'block' && bots[b.ua] === true)
        .map((b) => b.ua);
      if (open.length > 0) {
        out.push({
          id: `${host.key}-robots-${g.key}-open`,
          service: host.key,
          serviceName: host.name,
          title: `${g.label} 봇이 열려 있습니다`,
          owner: OWNERS.fe,
          level: LEVELS.mid,
          evidence: open.join(' · '),
          detail: g.why,
          size: open.length,
        });
      }
    }
  }
  return out;
}

/**
 * 순위는 들어 있는데 눌리지 않는 검색어.
 *
 * 기술 점검만으로는 안 나오는 항목이다. 색인도 되고 순위도 괜찮은데 **검색 결과에
 * 뜬 제목·요약이 사람을 끌지 못하는** 경우라, 고치는 것은 코드가 아니라 문구다.
 *
 * 다른 할 일과 성격이 다르다 — 나머지는 "없는 것을 채우는" 일이고 이것은 "있는
 * 것을 바꾸는" 일이다. 그래서 주체를 콘텐츠·마케팅으로 따로 둔다.
 *
 * 기준: 순위 10위 안, 노출 200회 이상, CTR 1% 미만. 노출 하한을 두는 이유는
 * 적게 노출된 검색어의 CTR 은 흔들림이 커서 판단 근거가 못 되기 때문이다.
 */
function fromQueries(gsc) {
  if (!gsc?.services) return [];
  const out = [];
  for (const s of SERVICES) {
    const pool = gsc.services[s.key]?.web?.queries?.topByImpressions ?? [];
    const hit = pool
      .filter((q) => q.position <= 10 && q.impressions >= 200 && q.ctr < 0.01)
      .sort((a, b) => b.impressions - a.impressions);
    if (hit.length === 0) continue;

    const lost = hit.reduce((n, q) => n + q.impressions, 0);
    out.push({
      id: `${s.key}-ctr`,
      service: s.key,
      serviceName: s.name,
      title: '순위는 좋은데 눌리지 않는 검색어',
      owner: OWNERS.marketing,
      level: hit.length >= 20 ? LEVELS.high : LEVELS.mid,
      evidence: `${hit.length}개 검색어 · 노출 ${lost.toLocaleString('ko-KR')}회에 클릭 거의 없음`,
      detail:
        '10위 안에 들어 있는데 클릭률이 1% 미만입니다. 색인과 순위는 문제가 없고, 검색 결과에 뜨는 제목·요약이 검색 의도와 맞지 않는 경우입니다. 문구만 바꿔도 바로 반영됩니다.',
      size: hit.length,
      queries: hit.slice(0, 5).map((q) => ({
        key: q.key,
        impressions: q.impressions,
        ctr: q.ctr,
        position: q.position,
      })),
    });
  }
  return out;
}

export function buildActions(readiness, gsc) {
  if (!readiness && !gsc) return [];
  const items = [
    ...AUDIT_SERVICES.flatMap((s) => forService(s.key, readiness?.measurements?.[s.key])),
    ...(readiness ? fromRobots(readiness) : []),
    ...fromQueries(gsc),
  ];
  return items.sort(
    (a, b) => a.level.rank - b.level.rank || (b.size ?? 0) - (a.size ?? 0),
  );
}
