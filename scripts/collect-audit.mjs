#!/usr/bin/env node
/**
 * SEO · AEO · GEO 준비도 전수 측정
 *
 * readiness.json 을 손으로 채우던 것을 대체한다. 세 가지를 직접 받아서 센다.
 *   1. robots.txt  — 어느 봇이 열려 있나 (GEO 축 전부 + SEO 검색봇 항목)
 *   2. sitemap.xml — 무엇이 몇 개 들어 있나, 언제 갱신됐나
 *   3. 상세 페이지 — h1 · JSON-LD · canonical · meta description · dateModified
 *
 * 상세 페이지 URL 출처가 서비스마다 다르다. 닷컴은 사이트맵에 기사가 있지만,
 * d라이브러리·DS스토어는 사이트맵에 상세가 거의 없어(각각 3건·0건) 검색에
 * 실제로 노출된 URL 을 GSC 에서 받아 쓴다. 그 편이 "팔아야 할 페이지"에 가깝다.
 * 통합고객센터는 사이트맵이 아예 없어(404) GSC 노출분만으로 잰다.
 *
 * 사용법:
 *   GSC_SERVICE_ACCOUNT_KEY_FILE=~/.gcp/gsc-reader.json node scripts/collect-audit.mjs
 *   node scripts/collect-audit.mjs --max=300      # 서비스당 상세 크롤 상한
 *   node scripts/collect-audit.mjs --no-gsc       # GSC 없이 사이트맵만으로
 *
 * 의존성 없음 (Node 18+ 내장 fetch).
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import {
  createQuery,
  getAccessToken,
  loadServiceAccountKey,
  pageFilter,
} from './lib/google.mjs';
import { scrub } from './lib/privacy.mjs';

const SITE = process.env.GSC_SITE || 'sc-domain:dongascience.com';
const UA = 'Mozilla/5.0 (compatible; ds-seo-monitor/1.0; +internal-audit)';
const TIMEOUT_MS = 20000;
const CONCURRENCY = 8;

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  }),
);
const outDir = String(args.out || 'public/data');
const MAX_PAGES = Number(args.max || 300);
const useGsc = !args['no-gsc'];

const SERVICES = [
  {
    key: 'donga',
    name: '동아사이언스',
    origin: 'https://www.dongascience.com',
    gscRegex: '^https?://(www\\.|m\\.)?dongascience\\.com/',
    /**
     * 전체 콘텐츠 추정치. 이것만은 크롤로 못 센다 — 기사 ID 를 전수 조회해야
     * 하고 그건 주간 작업에 넣을 부하가 아니다. 출처를 함께 적어 둔다.
     */
    contentEstimate: { value: 80094, source: '기사 ID 무작위 400건 조회 (2026-09-29)' },
    classify: (path) => {
      if (/^\/(ko|en)\/news\/\d+/.test(path)) return 'detail';
      if (/^\/news\/\d+/.test(path)) return 'duplicate'; // 비언어 — canonical 이 /ko 를 가리킴
      if (/^\/(ko|en)?\/?(category|special)\//.test(path)) return 'list';
      return 'other';
    },
    // 상세 크롤 대상은 사이트맵의 정본(/ko/ · /en/)만 쓴다.
    detailFromSitemap: (path) => /^\/(ko|en)\/news\/\d+/.test(path),
  },
  {
    key: 'dl',
    name: 'd라이브러리',
    origin: 'https://dl.dongascience.com',
    gscRegex: '^https?://dl\\.dongascience\\.com/',
    contentEstimate: { value: 34700, source: '매체 4종 × 1986~2026 발행호 전수 961호 × 호당 평균 (2026-09-29)' },
    classify: (path) => {
      if (/^\/dl\/search/.test(path)) return 'search'; // 색인되면 안 되는 검색결과
      if (/\/detail\//.test(path)) return 'detail';
      return 'list';
    },
    detailFromSitemap: (path) => /\/detail\//.test(path),
  },
  {
    key: 'store',
    name: 'DS스토어',
    origin: 'https://dsstore.dongascience.com',
    gscRegex: '^https?://dsstore\\.dongascience\\.com/',
    /**
     * 447(GSC 노출 상품 수)은 2026-09-29 하한이었는데 사이트맵이 4,260건으로
     * 늘면서 분자가 분모를 넘어 953% 가 찍혔다. 독립 집계 수단이 없어 사이트맵
     * 수록 건수를 쓰되, 분자와 같은 출처라 derived 로 표시한다 — 이 항목은
     * 구조적으로 100% 가 되므로 note 에 그 사실을 적는다.
     */
    contentEstimate: {
      value: 4260,
      source: '사이트맵 /product/ 수록 건수 (2026-11-30)',
      derived: true,
    },
    classify: (path) => {
      if (/^\/search/.test(path)) return 'search';
      if (/^\/product\//.test(path)) return 'detail';
      return 'list';
    },
    detailFromSitemap: (path) => /^\/product\//.test(path),
  },
  {
    key: 'help',
    name: '통합고객센터',
    origin: 'https://help.dongascience.com',
    gscRegex: '^https?://help\\.dongascience\\.com/',
    /**
     * 추정이 아니라 전수다. 목록을 끝까지 넘겨 셌다 — FAQ 6개 분류 114문항
     * (100100 28 · 100500 36 · 101100 14 · 100400 11 · 100900 16 · 101000 9)
     * 과 공지사항 845건. 하위 분류(100101…)는 상위 분류가 전부 품고 있어
     * 따로 더하지 않는다.
     */
    contentEstimate: {
      value: 959,
      source: 'FAQ 6개 분류 114문항 + 공지사항 845건 — 목록 113쪽 전수 집계 (2026-12-16)',
    },
    classify: (path) => {
      if (/^\/contents\/view\/\d+/.test(path)) return 'detail';
      if (/^\/contents\/list\/\d+/.test(path)) return 'list';
      return 'other';
    },
    detailFromSitemap: (path) => /^\/contents\/view\/\d+/.test(path),
    /**
     * 같은 글이 `?page=59&per_page=1` 처럼 **질의만 다른 주소**로 여럿 색인돼
     * 있다. 목록에서 몇 번째 쪽을 거쳐 들어갔는지가 주소에 남는 구조인데,
     * canonical 이 없어 구글이 그 하나하나를 다른 페이지로 들고 있다.
     * 그대로 표본에 넣으면 한 글을 여러 번 세게 되므로 질의를 떼고 묶는다.
     */
    normalize: (url) => url.split('?')[0],
  },
];

/**
 * robots.txt 만 보는 호스트.
 *
 * 점검 대상 서비스는 아니지만 같은 도메인이라 "봇 현황" 을 물으면 당연히
 * 들어가야 한다 — **robots.txt 는 호스트마다 따로**라서, 닷컴의 허용 목록은
 * 여기에 적용되지 않는다. 실제로 지사탐은 전체 허용이라 닷컴과 정반대다.
 *
 * 점수는 매기지 않는다. 상세 페이지 구조가 서비스마다 제각각이라 같은 잣대로
 * 채점하면 숫자가 거짓말을 한다. 여기 한 줄 더하면 봇 탭에 열이 하나 는다.
 */
const ROBOTS_ONLY = [
  { key: 'jisatam', name: '지구사랑탐사대', origin: 'https://jisatam.dongascience.com' },
  // 아동 실명·얼굴이 노출된 경로가 있어 robots 상태를 계속 본다 (#14269).
  { key: 'popcorn', name: '팝콘플래닛', origin: 'https://www.popcornplanet.co.kr' },
];

/**
 * robots.txt 에서 확인하는 봇 목록. 점수용과 현황용이 한 곳에 있다.
 *
 * 점수에 못 넣는 봇도 이름은 알아야 한다. 닷컴처럼 **허용 목록**으로 운영하면
 * 목록에 없는 봇이 전부 막히는데, 이름을 아는 봇만 세면 화면이 "거의 다 열려
 * 있다"로 읽힌다. 실제로는 "허용한 것 빼고 전부 막혀 있다"이다.
 *
 * `seo` 는 SEO 축의 검색봇 항목(3종 묶어 10점), `geo` 는 GEO 축의 개별 배점이다.
 * 나머지는 점수가 없고 `#robots` 탭에서만 쓴다 — 배점을 줄 근거가 없을 뿐
 * 현황에서 빠지면 안 되는 봇들이다.
 */
const BOT_GROUPS = [
  {
    key: 'search',
    label: '검색 노출',
    why: '검색 결과에 실리려면 열려 있어야 한다. 막으면 그 검색엔진에서 사라진다.',
    expect: 'allow',
    bots: [
      { ua: 'Googlebot', role: '구글 검색', seo: true },
      { ua: 'Bingbot', role: '빙 검색 · 코파일럿', seo: true },
      { ua: 'Yeti', role: '네이버 검색', seo: true },
      { ua: 'Daumoa', role: '다음 검색' },
      /*
       * 다음은 토큰을 셋으로 나눠 쓴다. `Daumoa` 하나만 보면 나머지 둘의 처분을
       * 읽지 못한다 — 허용 목록 방식에서는 적지 않은 토큰이 곧 차단이다.
       */
      { ua: 'Daum', role: '다음 수집(구 토큰)' },
      { ua: 'Daumoa-image', role: '다음 이미지 검색' },
      { ua: 'Applebot', role: '시리 · 스포트라이트' },
      /*
       * 구글 쇼핑 전 서피스를 담당한다. 판매가 있는 호스트(DS스토어)에서는
       * Googlebot 과 별개로 열려 있어야 하는데 목록에 없었다 (#12671).
       *
       * `appliesTo` 로 스토어에만 기대를 건다. 닷컴 robots.txt 허용 목록에는
       * 이 토큰이 없고(2026-12-18 실측) 앞으로도 넣을 이유가 없다 — 파는 것이
       * 없으니 구글 쇼핑에 실릴 것도 없다. 그런데 검색 그룹의 기대가 「허용」
       * 하나뿐이면 닷컴·help 에 **고칠 것이 없는 「검색 노출 봇이 막혀 있습니다」
       * (높음)** 가 뜬다. 명단에는 그대로 싣고 판정만 하지 않는다.
       */
      { ua: 'Storebot-Google', role: '구글 쇼핑', appliesTo: ['store'] },
    ],
  },
  {
    key: 'ai',
    label: 'AI 답변 인용',
    why:
      '생성형 엔진이 답변에 우리 기사를 인용하고 출처 링크를 달 수 있나. ' +
      '색인 봇과 실시간 조회 봇이 따로 있어 한쪽만 열면 반쪽이 된다.',
    expect: 'allow',
    bots: [
      /*
       * 색인 3종과 조회 3종에 같은 배점을 준다 (각 10, 합 60).
       *
       * 전에는 ChatGPT-User 혼자 30 이었고 Claude-User · Perplexity-User 는
       * 배점이 없었다. 그러면 ChatGPT 하나만 열어도 「실시간 조회」가 만점으로
       * 읽힌다 — 실제로는 나머지 둘이 막혀 있는데도. 엔진을 차별할 근거가 없다.
       */
      { ua: 'OAI-SearchBot', role: 'ChatGPT 검색 색인', geo: 10 },
      { ua: 'Claude-SearchBot', role: 'Claude 검색 색인', geo: 10 },
      { ua: 'PerplexityBot', role: 'Perplexity 색인', geo: 10 },
      { ua: 'ChatGPT-User', role: 'ChatGPT 실시간 조회', geo: 10 },
      { ua: 'Claude-User', role: 'Claude 실시간 조회', geo: 10 },
      { ua: 'Perplexity-User', role: 'Perplexity 실시간 조회', geo: 10 },
      /*
       * 메타 AI 가 사용자 요청을 받아 그때 가져가는 쪽이다. 학습 수집인
       * `Meta-ExternalAgent` 와 토큰이 다르고 처분도 따로 적어야 한다.
       */
      { ua: 'Meta-ExternalFetcher', role: '메타 AI 실시간 조회' },
    ],
  },
  {
    key: 'training',
    label: 'AI 학습 수집',
    why:
      '모델 학습에 콘텐츠를 가져가는 봇. **전 서비스 일괄 차단이 회사 방침이다** ' +
      '(2026-12-18 확정) — 저작권·콘텐츠 보호 판단이고, 열려 있으면 정책 위반이다.',
    /*
     * 2026-12-18 이전에는 dl · store 를 'pending'(결재 대기)으로 두었다. 전면
     * 허용이 현행이라 차단이 곧 현행 변경이었고, 작업자가 단독으로 정할 수 없는
     * 콘텐츠 정책이었기 때문이다. 방침이 확정돼 예외를 전부 걷었다.
     */
    expect: 'block',
    bots: [
      { ua: 'GPTBot', role: 'OpenAI 학습' },
      { ua: 'ClaudeBot', role: 'Anthropic 학습' },
      {
        ua: 'Google-Extended',
        role: '제미나이 학습 + 답변 인용',
        // 「학습」 으로만 적으면 차단이 순이득처럼 읽힌다. 실제로는 비용이 붙는다.
        caveat:
          '한 토큰이 학습 제공과 Gemini 답변 인용을 함께 제어한다. ' +
          '차단하면 Gemini 인용에서도 빠진다. 구글 검색 노출에는 영향 없다.',
      },
      { ua: 'Applebot-Extended', role: '애플 인텔리전스 학습' },
      /*
       * 닷컴 허용 목록에 아직 남아 있다 — 2026-12-18 실측. 「결재 대기」로 두었던
       * 항목인데 학습 일괄 차단이 확정돼 **정책 위반**으로 센다. 메타 공유
       * 미리보기는 facebookexternalhit 이 담당하므로 빼도 미리보기는 그대로다.
       */
      { ua: 'Meta-ExternalAgent', role: '메타 AI 학습' },
      { ua: 'CCBot', role: 'Common Crawl 공개 말뭉치' },
      { ua: 'Bytespider', role: '바이트댄스 학습' },
      /*
       * 닷컴 robots.txt 가 이름을 적어 막고 있는데 목록에 없었다.
       * 막기로 한 봇이 집계에서 빠지면 "우리가 정한 것이 지켜지나" 를 볼 수 없다.
       */
      { ua: 'Amazonbot', role: '아마존(알렉사) 학습' },
    ],
  },
  {
    key: 'share',
    label: '공유 미리보기',
    why: 'SNS·메신저에 링크를 붙였을 때 제목·썸네일이 뜨는가. 막히면 맨 URL 만 간다.',
    expect: 'allow',
    bots: [
      { ua: 'facebookexternalhit', role: '페이스북 · 인스타그램' },
      { ua: 'Twitterbot', role: 'X(트위터)' },
      { ua: 'kakaotalk-scrap', role: '카카오톡' },
      { ua: 'Slackbot-LinkExpanding', role: '슬랙' },
      { ua: 'redditbot', role: '레딧' },
    ],
  },
];

const ALL_BOTS = BOT_GROUPS.flatMap((g) => g.bots.map((b) => ({ ...b, group: g.key })));

/** 어느 그룹에도 이름이 없는 봇. `User-agent: *` 의 처분을 읽으려고 쓴다. */
const UNLISTED_UA = 'ds-seo-monitor-unlisted-probe';

const BOTS = {
  search: ALL_BOTS.filter((b) => b.seo).map((b) => b.ua),
  geo: ALL_BOTS.filter((b) => b.geo),
  /** 학습 수집 — 전 서비스 차단이 방침이라 채점 대상이다 (2026-12-18). */
  training: ALL_BOTS.filter((b) => b.group === 'training').map((b) => b.ua),
};

// ── HTTP ────────────────────────────────────────────────────────────────────

async function get(url) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA },
      signal: ac.signal,
      redirect: 'follow',
    });
    const body = res.ok ? await res.text() : '';
    return {
      ok: res.ok,
      status: res.status,
      redirected: res.redirected,
      body,
      // `X-Robots-Tag` 는 meta 와 같은 지시를 헤더로 준다. 본문만 보면 놓친다.
      headers: { 'x-robots-tag': res.headers.get('x-robots-tag') ?? undefined },
      // 전송 크기가 아니라 본문 바이트다. gzip 해제 후 값이라 체감 용량보다 크다.
      bytes: Buffer.byteLength(body),
    };
  } catch (error) {
    return { ok: false, status: 0, body: '', bytes: 0, headers: {}, error: String(error) };
  } finally {
    clearTimeout(timer);
  }
}

/** 동시 실행 상한을 두고 순서대로 흘려보낸다. 사이트에 부하를 주지 않기 위해서다. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const i = cursor++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

// ── robots.txt ──────────────────────────────────────────────────────────────

/**
 * robots.txt 를 그룹 단위로 파싱한다.
 *
 * 표준대로 **가장 구체적인 하나의 그룹만** 적용된다 — UA 이름이 정확히 맞는
 * 그룹이 있으면 그것만 보고, 없으면 `*` 그룹을 본다. 둘 다 없으면 허용이다.
 * "`*` 가 Disallow 여도 이름이 있으면 그쪽이 이긴다"는 점이 핵심이라,
 * 닷컴처럼 허용리스트로 운영하는 경우를 정확히 읽으려면 이 규칙이 필요하다.
 */
function parseRobots(text) {
  const groups = [];
  let current = null;
  let lastWasUa = false;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      if (!current || !lastWasUa) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasUa = true;
    } else if (field === 'allow' || field === 'disallow') {
      if (!current) continue;
      current.rules.push({ allow: field === 'allow', path: value });
      lastWasUa = false;
    } else {
      lastWasUa = false;
    }
  }
  return groups;
}

function isAllowed(groups, userAgent, path = '/') {
  const ua = userAgent.toLowerCase();
  const exact = groups.find((g) => g.agents.includes(ua));
  const star = groups.find((g) => g.agents.includes('*'));
  const group = exact ?? star;
  if (!group) return true; // 해당 그룹이 없으면 허용이 기본값

  // 같은 경로에 규칙이 여럿이면 더 긴(구체적인) 쪽이 이긴다. 길이가 같으면 Allow.
  let best = null;
  for (const rule of group.rules) {
    if (rule.path === '') continue; // 빈 Disallow 는 "전부 허용"을 뜻한다
    if (!path.startsWith(rule.path.replace(/\*$/, ''))) continue;
    if (
      !best ||
      rule.path.length > best.path.length ||
      (rule.path.length === best.path.length && rule.allow)
    ) {
      best = rule;
    }
  }
  if (!best) return !group.rules.some((r) => r.path === '/' && !r.allow);
  return best.allow;
}

/**
 * 받아 온 것이 정말 robots.txt 인가.
 *
 * 형제 호스트 몇 곳은 `/robots.txt` 에 200 으로 **HTML** 을 돌려준다(about ·
 * school · alive 실측). 그대로 파싱하면 규칙이 하나도 안 잡혀 "전부 허용" 으로
 * 읽히는데, 봇에게 실제로 그렇게 보이는 것은 맞다. 다만 "열어 두기로 정했다" 와
 * "robots.txt 가 없다" 는 다른 사실이라 구분해서 적는다.
 */
const looksLikeRobots = (body) =>
  !/^\s*[<{]/.test(body) && /^[ \t]*(user-agent|sitemap|allow|disallow)[ \t]*:/im.test(body);

/**
 * 봇 정책을 손대지 않은 기본 템플릿인가.
 *
 * 프레임워크가 프로젝트를 만들 때 깔아 주는 파일이 있다 — robotstxt.org 주석
 * 한 줄에 `User-agent: *` 와 **값이 빈** `Disallow:`. 빈 Disallow 는 "아무것도
 * 막지 않는다" 라서 결과는 전체 허용이지만, `Allow: /` 를 직접 적어 둔 곳과는
 * 뜻이 다르다. 전자는 **손대지 않아서 열려 있는** 것이고 후자는 열기로 정한
 * 것이다. 둘을 같은 "전체 허용" 으로 보여 주면 없는 정책이 있는 것처럼 읽힌다.
 *
 * 실측(2026-10-27): 지사탐 · edu · air 가 토씨까지 같은 파일을 쓴다.
 * `Sitemap:` 줄은 봇 정책이 아니므로 있어도 템플릿으로 센다.
 */
function isBoilerplate(body, groups) {
  if (!/^[ \t]*#[ \t]*https?:\/\/(www\.)?robotstxt\.org\//im.test(body)) return false;
  // 이름을 적은 봇이 하나라도 있으면 손을 댄 것이다.
  if (groups.some((g) => g.agents.length !== 1 || !g.agents.includes('*'))) return false;
  // 값이 있는 규칙이 하나라도 있으면 막든 열든 정한 것이다.
  return groups.every((g) => g.rules.every((r) => r.path === ''));
}

/** robots.txt 응답 하나를 화면이 쓸 모양으로 푼다. */
function readRobots(res) {
  const valid = res.ok && looksLikeRobots(res.body);
  const groups = valid ? parseRobots(res.body) : [];

  /*
   * **파일이 없는 것은 전부 차단이 아니라 전부 허용이다.**
   *
   * 404·410 은 "규칙이 없다" 는 뜻이고, 규칙이 없으면 봇은 전부 통과한다.
   * 구글 문서가 그렇게 적고 있다. 전에는 응답이 실패하면 봇 판정을 전부
   * null 로 두었는데, 채점은 null 을 "허용 아님" 으로 읽어서 **아무것도 막지
   * 않는 호스트가 전 봇 차단으로 찍혔다.**
   *
   * 5xx 는 같이 묶으면 안 된다. 구글은 일시적 5xx 를 **전부 차단**으로
   * 해석하므로, 없음과 같은 칸에 넣으면 정반대로 보고하게 된다.
   */
  const absent = !res.ok && (res.status === 404 || res.status === 410);
  const known = res.ok || absent;

  const bots = {};
  for (const b of ALL_BOTS) bots[b.ua] = known ? isAllowed(groups, b.ua) : null;
  return {
    groups,
    robots: {
      status: res.status,
      // 규칙이 없으면 봇은 전부 통과한다. 이유만 다르고 결과는 같다.
      valid,
      absent,
      boilerplate: valid && isBoilerplate(res.body, groups),
      bots,
      defaultAllow: known ? isAllowed(groups, UNLISTED_UA) : null,
      hasCatchAll: groups.some((g) => g.agents.includes('*')),
      namedAgents: [...new Set(groups.flatMap((g) => g.agents))].filter((a) => a !== '*'),
      // `Sitemap:` 은 그룹에 속하지 않는 독립 지시어라 파서가 버린다. 원문에서 센다.
      // 필드 이름은 대소문자를 가리지 않으므로 소문자 표기도 유효하다.
      sitemaps: valid
        ? [...res.body.matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*(\S+)/gim)].map((m) => m[1])
        : [],
      raw: res.body.slice(0, 2000),
    },
  };
}

/** 점검 대상 밖 호스트 — robots.txt 만 받아 본다. 크롤도 채점도 하지 않는다. */
async function auditRobotsOnly(host) {
  const res = await get(`${host.origin}/robots.txt`);
  const { robots } = readRobots(res);
  const allowed = ALL_BOTS.filter((b) => robots.bots[b.ua]).length;
  console.error(
    `\n── ${host.name} (robots.txt 만)\n  ${res.status} · ${
      robots.valid
        ? robots.boilerplate
          ? '전체 허용(기본 템플릿 그대로)'
          : robots.defaultAllow
            ? '전체 허용'
            : '허용 목록 외 차단'
        : 'robots.txt 없음(규칙 없음과 같다)'
    } · ${ALL_BOTS.length}종 중 ${allowed} 허용`,
  );
  return { ...host, robots };
}

// ── sitemap ─────────────────────────────────────────────────────────────────

const tagAll = (xml, tag) =>
  [...xml.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))].map(
    (m) => m[1].trim(),
  );

/** sitemapindex 면 하위 사이트맵을 모두 따라간다. */
async function fetchSitemap(origin) {
  const root = `${origin}/sitemap.xml`;
  const res = await get(root);
  if (!res.ok) return { ok: false, status: res.status, url: root, urls: [], lastmods: [] };

  const collect = async (xml) => {
    if (/<sitemapindex/i.test(xml)) {
      const children = tagAll(xml, 'sitemap').map((block) => tagAll(block, 'loc')[0]);
      const parts = await mapLimit(children.filter(Boolean), 4, async (loc) => {
        const r = await get(loc);
        return r.ok ? r.body : '';
      });
      const merged = { urls: [], lastmods: [] };
      for (const part of parts) {
        const sub = await collect(part);
        merged.urls.push(...sub.urls);
        merged.lastmods.push(...sub.lastmods);
      }
      // 인덱스 자체의 lastmod 도 갱신 신호다.
      merged.lastmods.push(
        ...tagAll(xml, 'sitemap').flatMap((b) => tagAll(b, 'lastmod')),
      );
      return merged;
    }
    const blocks = tagAll(xml, 'url');
    return {
      urls: blocks.map((b) => tagAll(b, 'loc')[0]).filter(Boolean),
      lastmods: blocks.flatMap((b) => tagAll(b, 'lastmod')),
    };
  };

  const { urls, lastmods } = await collect(res.body);
  return { ok: true, status: 200, url: root, urls, lastmods };
}

// ── 상세 페이지 파싱 ─────────────────────────────────────────────────────────

function parseJsonLd(html) {
  const out = [];
  for (const m of html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    try {
      const parsed = JSON.parse(m[1].trim().replace(/\\u003c/g, '<'));
      for (const node of Array.isArray(parsed) ? parsed : [parsed]) {
        if (!node || typeof node !== 'object') continue;
        out.push(node);
        // @graph 로 여러 객체를 한 스크립트에 묶는 형태가 흔하다. 펼치지 않으면
        // 안에 든 NewsArticle·Product 를 통째로 놓친다.
        if (Array.isArray(node['@graph'])) out.push(...node['@graph'].filter(Boolean));
      }
    } catch {
      // 깨진 JSON-LD 는 검색엔진도 못 읽는다. 없는 것으로 센다.
    }
  }
  return out;
}

/**
 * 사이트 공통(보일러플레이트) 타입.
 *
 * 이 타입들은 사이트 전체를 설명할 뿐 **그 페이지가 무엇인지는 말해 주지 않는다.**
 * WebSite 하나만 깔아 두고 전 페이지에 뿌리면 "JSON-LD 있음" 은 100% 가 되지만
 * 검색엔진이 개별 페이지로 할 수 있는 일은 없다 — 실제로 d라이브러리가 그랬다.
 * 그래서 "JSON-LD 보유" 와 "콘텐츠 타입 보유" 를 따로 센다.
 *
 * 허용 목록이 아니라 제외 목록인 이유는, 앞으로 새로 넣는 타입이 자동으로
 * 콘텐츠로 잡히게 하기 위해서다. 목록에 없는 타입은 전부 콘텐츠로 센다.
 */
const SITE_LEVEL_TYPES = new Set([
  'WebSite',
  'Organization',
  'WebPage',
  'BreadcrumbList',
  'SiteNavigationElement',
  'SearchAction',
  'ImageObject',
]);

/** 중첩·배열을 펼쳐 @type 문자열만 뽑는다. */
function typesOf(objects) {
  const out = [];
  for (const o of objects) {
    if (!o || typeof o !== 'object') continue;
    const t = o['@type'];
    if (t) out.push(...[].concat(t).filter((x) => typeof x === 'string'));
  }
  return [...new Set(out)];
}

const deepHas = (obj, key, depth = 0) => {
  if (!obj || typeof obj !== 'object' || depth > 4) return false;
  if (key in obj && obj[key]) return true;
  return Object.values(obj).some((v) => deepHas(v, key, depth + 1));
};

/**
 * 제목·설명이 페이지마다 다른가.
 *
 * "있다" 만 세면 전 페이지가 같은 문구를 쓰는 사이트가 만점을 받는다. 실측
 * (DS스토어 2026-10-02): meta description 충족률이 76% 인데 크롤한 페이지가
 * 전부 같은 한 문장을 쓰고 있었다. 검색엔진 입장에서는 그 페이지들이 서로
 * 구별되지 않는다 — 이벤트 랜딩은 "무슨 이벤트인지" 적힌 곳이 없어 검색
 * 유입이 0 이었다.
 *
 * 채움값은 "자기만의 값을 가진 페이지 비율" 이다. 같은 문구를 N개가 나눠
 * 쓰면 그 N개를 전부 못 센다 — 둘이 같으면 둘 다 변별력이 없기 때문이다.
 */
function uniqueness(values) {
  const counts = new Map();
  for (const v of values) {
    const key = (v ?? '').trim();
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let unique = 0;
  let topDup = 0;
  for (const n of counts.values()) {
    if (n === 1) unique += 1;
    if (n > topDup) topDup = n;
  }
  return { unique, distinct: counts.size, topDup };
}

/**
 * 페이지가 그려지는 데 필요한 같은 호스트 자원(CSS · JS)의 경로.
 *
 * 본문 HTML 이 열려 있어도 이 자원이 robots.txt 로 막히면 구글은 스타일도
 * 스크립트도 없는 페이지를 평가한다. 구글이 "CSS·JS 를 막지 말라"고 못 박은
 * 항목이라, 봇 허용 여부와 따로 센다.
 */
function renderAssetPaths(html, baseUrl) {
  const refs = [];
  for (const m of html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)) refs.push(m[1]);
  for (const m of html.matchAll(/<link[^>]*>/gi)) {
    if (!/rel=["']stylesheet["']/i.test(m[0])) continue;
    const href = m[0].match(/href=["']([^"']+)["']/i)?.[1];
    if (href) refs.push(href);
  }

  const origin = new URL(baseUrl).origin;
  const paths = [];
  for (const ref of refs) {
    try {
      const u = new URL(ref, baseUrl);
      // 외부 CDN 은 우리 robots.txt 가 관여하지 못한다. 같은 호스트만 센다.
      if (u.origin === origin) paths.push(u.pathname);
    } catch {
      /* data: URI 등 경로가 아닌 참조는 버린다. */
    }
  }
  return [...new Set(paths)];
}

/**
 * img 의 alt 상태.
 *
 * 서버가 준 HTML 만 본다. 클라이언트에서 그리는 이미지는 여기 잡히지 않으므로
 * 이 수치는 **하한**이다. 헤드리스 브라우저를 쓰는 외부 진단 도구보다 적게 나온다.
 *
 * alt 가 아예 없는 것과 alt="" 는 구분한다. 빈 alt 는 장식용 이미지의 올바른
 * 표기라 결함이 아니다. 결함으로 세는 것은 속성 자체가 없는 경우뿐이다.
 */
/**
 * 대체 텍스트 현황. **누가 그 이미지를 넣었는지로 나눈다.**
 *
 * 숫자 하나로 합치면 조치 주체를 못 고른다. 서버가 그린 이미지의 `alt` 는
 * 레포 코드가 정하지만, 상세 본문처럼 **어드민이 입력한 HTML** 안의 이미지는
 * 프론트에서 고칠 수 없다 — 등록 담당이 채워야 한다. DS스토어 실측에서 서버
 * 렌더분은 누락 0건인데 어드민 본문은 212건 중 208건이 누락이었다. 합쳐 놓으면
 * "프론트가 안 고쳤다" 로 잘못 읽힌다.
 *
 * `<script>` 를 먼저 걷어낸다. 프레임워크가 직렬화한 데이터에도 `<img` 문자열이
 * 섞여 있어, 걷어내지 않으면 화면에 없는 이미지까지 세어 분모가 부푼다.
 */
function altStatus(html) {
  const dom = html.replace(/<script\b[\s\S]*?<\/script>/gi, '');
  const count = (source) => {
    const tags = [...source.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
    return {
      total: tags.length,
      missing: tags.filter((tag) => !/\balt\s*=/i.test(tag)).length,
      empty: tags.filter((tag) => /\balt\s*=\s*(["'])\s*\1/i.test(tag)).length,
    };
  };

  const server = count(dom);

  /*
   * 페이로드에는 같은 본문이 여러 번 실린다(서버 렌더분과 수화용 데이터).
   * 태그를 그대로 세면 한 장이 두세 번 잡혀 분모가 부푼다 — 실측 204장이
   * 440장으로 집계됐다. 주소가 같으면 같은 이미지로 보고 한 번만 센다.
   */
  const countUnique = (source) => {
    const seen = new Map();
    for (const tag of source.matchAll(/<img\b[^>]*?>/gi)) {
      const src = tag[0].match(/src\s*=\s*"([^"]+)"/)?.[1];
      if (!src || seen.has(src)) continue;
      seen.set(src, tag[0]);
    }
    const tags = [...seen.values()];
    return {
      total: tags.length,
      missing: tags.filter((tag) => !/\balt\s*=/i.test(tag)).length,
      empty: tags.filter((tag) => /\balt\s*=\s*(["'])\s*\1/i.test(tag)).length,
    };
  };

  /*
   * 직렬화된 페이로드 안의 이미지 — 브라우저가 나중에 그리는 본문이다.
   * 이스케이프된 형태(`\u003cimg`, `\"<img`)로만 들어 있어 DOM 과 구분된다.
   * 구글봇은 자바스크립트를 실행하므로 이 이미지들도 본다. 측정에서 빠지면
   * "문제 없음" 으로 보이지만 실제로는 색인되는 이미지다.
   */
  const scripts = html.match(/<script\b[\s\S]*?<\/script>/gi)?.join('') ?? '';
  const client = countUnique(decodePayload(scripts));

  return {
    // 기존 소비처가 쓰던 합계. 의미가 바뀌지 않도록 둘을 더한 값으로 둔다.
    total: server.total + client.total,
    missing: server.missing + client.missing,
    empty: server.empty + client.empty,
    server,
    client,
  };
}

/**
 * 직렬화된 페이로드에서 HTML 을 꺼낸다.
 *
 * 한 번만 풀면 모자란다. 프레임워크가 HTML 을 JS 문자열에 담고, 그 문자열이
 * 다시 다른 문자열에 담기면서 `\u003c` 가 `\\u003c` 로 겹쳐 들어간다.
 * 한 번만 풀면 `<img ...>` 의 닫는 꺾쇠가 안 풀려 태그 경계가 어긋나고,
 * **여러 태그가 하나로 뭉쳐 세어진다** — 실측에서 169장이 129장으로 집계됐다.
 * 더 이상 바뀌지 않을 때까지 반복해 푼다.
 */
function decodePayload(scripts) {
  let out = scripts;
  for (let i = 0; i < 4; i += 1) {
    const before = out;
    out = out
      .replace(/\\\\u003c/gi, '<')
      .replace(/\\\\u003e/gi, '>')
      .replace(/\\\\"/g, '"')
      .replace(/\\u003c/gi, '<')
      .replace(/\\u003e/gi, '>')
      .replace(/\\"/g, '"');
    if (out === before) break;
  }
  return out;
}

/**
 * https 페이지가 http:// 로 가리키는 곳.
 *
 * 링크와 리소스를 나눈다. 리소스는 브라우저가 차단하거나 경고를 띄우므로
 * 실제 고장이고, 내부 링크는 리다이렉트로 흡수되지만 크롤 예산을 낭비한다.
 * 외부 사이트로 나가는 http 링크는 우리가 고칠 수 없어 세지 않는다.
 */
function insecureRefs(html, url) {
  if (!url.startsWith('https://')) return { links: [], assets: [] };
  const root = new URL(url).hostname.split('.').slice(-2).join('.');
  const internal = (raw) => {
    try {
      const host = new URL(raw).hostname.replace(/^www\./, '');
      return host === root || host.endsWith('.' + root);
    } catch {
      return false;
    }
  };

  const links = [];
  for (const m of html.matchAll(/<a\b[^>]+href=["'](http:\/\/[^"']+)["']/gi)) {
    if (internal(m[1])) links.push(m[1]);
  }

  // 리소스는 출처를 가리지 않는다. 외부 http 리소스도 혼합 콘텐츠로 차단된다.
  const assets = [];
  for (const m of html.matchAll(/<(?:img|script|iframe|source|video|audio)\b[^>]+src=["'](http:\/\/[^"']+)["']/gi)) {
    assets.push(m[1]);
  }
  for (const m of html.matchAll(/<link\b[^>]+href=["'](http:\/\/[^"']+)["']/gi)) {
    assets.push(m[1]);
  }

  return { links: [...new Set(links)], assets: [...new Set(assets)] };
}

/**
 * 색인 거부 지시를 읽는다. `robots.txt` 와는 전혀 다른 장치다.
 *
 * `Disallow` 는 **수집을 막고**, `noindex` 는 **수집은 허용하되 색인만 막는다**.
 * 둘을 같이 걸면 봇이 페이지를 못 읽어 `noindex` 자체를 보지 못하므로
 * 이미 잡힌 색인이 그대로 남는다. 그래서 두 값을 한 화면에서 같이 봐야 한다.
 *
 * `content` 는 쉼표로 여러 지시를 담고(`index, follow, max-image-preview:large`),
 * 봇 이름을 붙인 변종(`<meta name="googlebot" content="noindex">`)도 유효하다.
 * HTTP 헤더 `X-Robots-Tag` 로도 같은 지시를 줄 수 있어 함께 본다.
 */
function indexDirectives(html, headers) {
  const found = [];
  for (const m of html.matchAll(
    /<meta\b[^>]*name=["'](robots|googlebot|bingbot)["'][^>]*content=["']([^"']*)["']/gi,
  )) {
    found.push(m[2]);
  }
  // 속성 순서가 뒤바뀐 경우(content 가 name 보다 앞) 도 흔하다.
  for (const m of html.matchAll(
    /<meta\b[^>]*content=["']([^"']*)["'][^>]*name=["'](robots|googlebot|bingbot)["']/gi,
  )) {
    found.push(m[1]);
  }
  const header = headers?.['x-robots-tag'];
  if (header) found.push(header);

  const all = found.join(',').toLowerCase();
  return {
    // 지시가 하나도 없으면 기본값(색인 허용)이다. 「없음」과 「index 명시」를 구분한다.
    declared: found.length > 0,
    noindex: /\bnoindex\b/.test(all) || /\bnone\b/.test(all),
    nofollow: /\bnofollow\b/.test(all) || /\bnone\b/.test(all),
    raw: found.join(' · ').slice(0, 200),
  };
}

/**
 * 전체에서 고르게 표본을 뽑는다.
 *
 * 예전에는 `slice(0, MAX_PAGES)` 로 **앞에서 잘랐다.** 사이트맵은 대개 등록순이라
 * 그러면 표본이 **오래된 콘텐츠에만 몰린다.** DS스토어 상품 4,244건 중 앞 150건은
 * 전부 초기 등록분이어서, 최근 개선이 반영된 페이지가 한 건도 안 들어갔다.
 *
 * URL 해시로 정렬해 앞에서 끊는다. 위치와 무관하게 흩어지고, 같은 URL 은 늘 같은
 * 자리에 와서 **재현된다.** 목록이 조금 늘어도 표본 대부분이 유지되므로 추세가
 * 끊기지 않는다 — 무작위로 뽑으면 매주 다른 표본이라 점수 변화를 읽을 수 없다.
 */
function pickSample(urls, max) {
  if (urls.length <= max) return urls;

  /*
   * 목록을 `max` 개의 연속 구간으로 자르고 구간마다 한 건씩 고른다.
   *
   * 해시로 정렬해 앞에서 끊는 방법을 먼저 썼는데, 그러면 **뭉친다.**
   * DS스토어 상품번호처럼 연속된 숫자가 섞인 목록은 해시값끼리 상관이 생겨
   * 특정 구간에만 몰렸다 — 4,244건을 10등분했을 때 한 칸에 44건, 세 칸은 0건이
   * 나왔다. 구간을 먼저 나누면 **위치 분포가 설계상 고르게 보장된다.**
   *
   * 구간 안에서 누구를 고를지는 해시로 정한다. 늘 첫 번째를 고르면 등록
   * 순서의 규칙성(같은 날 올린 묶음 등)을 그대로 타게 된다.
   *
   * **값은 치른다.** 목록 길이가 바뀌면 구간 경계가 밀려 표본의 30~40%가
   * 교체된다(해시 잔여류로 버킷을 잡으면 99% 유지되지만, 연속 숫자 ID 에서
   * 다시 뭉친다 — 4,244건 10등분에 43/0/0/40 이 나왔다). 표본이 좀 바뀌어도
   * **비율 지표는 흔들리지 않는다.** 150건에서 재는 충족률의 표본 오차가
   * 그보다 크다. 반대로 편향은 아무리 표본이 안정적이어도 영영 안 사라진다.
   * 그래서 연속성보다 **고른 표집**을 택한다.
   */
  const out = [];
  const seen = new Set();
  for (let i = 0; i < max; i += 1) {
    const from = Math.floor((i * urls.length) / max);
    const to = Math.floor(((i + 1) * urls.length) / max);
    const bucket = urls.slice(from, Math.max(to, from + 1));
    let best = bucket[0];
    let bestH = fnv1a(best);
    for (const url of bucket) {
      const h = fnv1a(url);
      if (h < bestH) {
        best = url;
        bestH = h;
      }
    }
    if (!seen.has(best)) {
      seen.add(best);
      out.push(best);
    }
  }
  return out;
}

/** 짧고 균일하게 흩어지면 충분하다. 암호학적 성질은 필요 없다. */
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

const nfmt = (n) => n.toLocaleString('ko-KR');

function inspect(html, url, headers) {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '').trim();
  const desc = html.match(
    /<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i,
  )?.[1];
  const canonical = html.match(
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i,
  )?.[1];
  const jsonLd = parseJsonLd(html);

  return {
    h1: (html.match(/<h1[\s>]/gi) ?? []).length,
    /*
     * h2·h3 도 같이 센다. `h1 0` 만 보면 "h1 만 빠졌다" 인지 "제목 태그를
     * 아예 안 쓴다" 인지 갈리지 않는다. 둘은 조치가 다르다 — 앞은 기존 제목의
     * 태그를 바꾸는 일이고, 뒤는 문서 구조를 새로 잡는 일이다.
     */
    headings: {
      h2: (html.match(/<h2[\s>]/gi) ?? []).length,
      h3: (html.match(/<h3[\s>]/gi) ?? []).length,
    },
    // 고유성을 재려면 원문이 필요하다. 길면 앞부분만으로 충분히 갈린다.
    title: title.slice(0, 300),
    description: (desc ?? '').trim().slice(0, 300),
    // 빈 description 은 없는 것과 같다. 공백만 있는 경우도 거른다.
    hasDescription: Boolean(desc && desc.trim().length > 0),
    hasCanonical: Boolean(canonical),
    jsonLdTypes: typesOf(jsonLd),
    // 그 페이지가 무엇인지 말해 주는 타입만. WebSite 만 깔린 페이지는 빈 배열이 된다.
    contentTypes: typesOf(jsonLd).filter((x) => !SITE_LEVEL_TYPES.has(x)),
    hasJsonLd: jsonLd.length > 0,
    hasDateModified: jsonLd.some((o) => deepHas(o, 'dateModified')),
    assets: renderAssetPaths(html, url),
    alt: altStatus(html),
    insecure: insecureRefs(html, url),
    index: indexDirectives(html, headers),
    // 없는 상품·호를 요청해도 200 을 주면서 title 에 undefined 가 박히는 패턴.
    softNotFound: /undefined/i.test(title),
  };
}

// ── 점수 ────────────────────────────────────────────────────────────────────

const round = (n) => Math.round(n * 10) / 10;
const share = (hit, total) => (total > 0 ? hit / total : 0);
/** 오름차순 정렬 후 선형보간 없이 가장 가까운 순위값을 쓴다. 표본이 작아서다. */
const quantile = (nums, q) => {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};
const kb = (bytes) => Math.round(bytes / 1024);

/**
 * "핵심 상세 수록" 의 분모.
 *
 * 전체 콘텐츠 수는 크롤로 못 세서 손으로 적어 둔 추정치를 쓰는데, 그 값은
 * 적어 둔 날에 멈춰 있고 사이트맵은 계속 자란다. 추정치가 수록 건수보다
 * 작아지면 비율이 100% 를 넘는다 (실제로 store 가 4260/447 = 953% 였다).
 * 전체 콘텐츠가 사이트맵에 실린 것보다 적을 수는 없으므로 수록 건수를
 * 바닥으로 삼는다. 추정치가 낡은 것은 바닥이 적용됐다는 사실로 드러나고,
 * note 가 그걸 적는다 — 조용히 100% 로 보이게 두지 않는다.
 */
const denomOf = (m) => Math.max(m.contentEstimate.value, m.sitemap.buckets.detail ?? 0);
const pctLabel = (hit, total) =>
  total > 0 ? `${hit}/${total} · ${(share(hit, total) * 100).toFixed(1)}%` : '측정 없음';

function daysSince(isoDate) {
  if (!isoDate) return null;
  const t = Date.parse(isoDate);
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86400000);
}

// ── main ────────────────────────────────────────────────────────────────────

/**
 * 경로 유형별 스키마 커버리지.
 *
 * 상세 크롤은 detailFromSitemap 에 걸린 URL 만 본다. 그래서 목록형 경로가
 * 통째로 빠진다 — d라이브러리는 사이트맵 1,721건 중 1,305건이 /dl/magazine/tab
 * 인데, 이게 'list' 로 분류돼 한 번도 측정되지 않았다. 규모로는 가장 큰 공백이
 * 숫자에 안 잡히고 있었다.
 *
 * 전수는 부담이 크므로 유형마다 소수만 찍어 본다. 유형 안에서 페이지마다
 * 다르게 마크업돼 있으면 놓칠 수 있고, 그건 표본 조사의 한계로 둔다.
 */
async function samplePathGroups(origin, locs, { perGroup = 5, maxGroups = 8 } = {}) {
  const groups = new Map();
  for (const loc of locs) {
    let path;
    try {
      path = new URL(loc).pathname;
    } catch {
      continue;
    }
    const key = path.split('/').slice(0, 4).join('/') || '/';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(loc);
  }

  const ranked = [...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, maxGroups);
  const out = [];
  for (const [key, urls] of ranked) {
    const sample = urls.slice(0, perGroup);
    const types = await mapLimit(sample, 4, async (u) => {
      const res = await get(u);
      return res.ok ? typesOf(parseJsonLd(res.body)) : null;
    });
    const read = types.filter(Boolean);
    out.push({
      path: key,
      total: urls.length,
      sampled: read.length,
      withContent: read.filter((ts) => ts.some((x) => !SITE_LEVEL_TYPES.has(x))).length,
      types: [...new Set(read.flat())].slice(0, 6),
    });
  }
  return out;
}

async function auditService(svc, query) {
  console.error(`\n── ${svc.name}`);

  // 1. robots.txt
  // 이름이 어디에도 없는 봇을 흉내 내 `*` 그룹의 처분까지 읽는다. 앞으로 나올
  // 봇이 받게 될 대우가 그것이고, 봇을 하나씩 세서는 보이지 않는 값이다.
  const robotsRes = await get(`${svc.origin}/robots.txt`);
  const { groups, robots } = readRobots(robotsRes);
  console.error(
    `  robots.txt ${robots.status} · 기본 정책 ${robots.defaultAllow === null ? '?' : robots.defaultAllow ? '허용' : '차단'}` +
      ` · 이름 있는 봇 ${robots.namedAgents.length}종 · 확인한 ${ALL_BOTS.length}종 중 ${ALL_BOTS.filter((b) => robots.bots[b.ua]).length} 허용`,
  );

  // 2. sitemap
  const sm = await fetchSitemap(svc.origin);
  const buckets = { detail: 0, duplicate: 0, search: 0, list: 0, other: 0 };
  const detailFromSitemap = [];
  for (const loc of sm.urls) {
    let path;
    try {
      path = new URL(loc).pathname;
    } catch {
      continue;
    }
    buckets[svc.classify(path)] = (buckets[svc.classify(path)] ?? 0) + 1;
    if (svc.detailFromSitemap(path)) detailFromSitemap.push(loc);
  }
  const newestLastmod = sm.lastmods.sort().at(-1) ?? null;
  const staleDays = daysSince(newestLastmod);
  console.error(
    `  sitemap ${sm.ok ? sm.urls.length + '건' : '실패 ' + sm.status} · 최신 lastmod ${newestLastmod ?? '없음'}${staleDays !== null ? ` (${staleDays}일 전)` : ''}`,
  );

  // 3. 상세 페이지 목록 — 사이트맵에 상세가 부족하면 GSC 노출 URL 로 채운다.
  //
  // 서비스가 normalize 를 주면 그걸로 묶는다. 한 글이 질의만 바꿔 여러 주소로
  // 색인된 경우, 그대로 세면 표본이 그 글 쪽으로 기운다.
  const normalize = svc.normalize ?? ((url) => url);
  let detailUrls = [...new Set(detailFromSitemap.map(normalize))];
  let detailSource = '사이트맵';
  if (detailUrls.length < MAX_PAGES && query) {
    const rows = await query({
      startDate: new Date(Date.now() - 28 * 86400000).toISOString().slice(0, 10),
      endDate: new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10),
      ...pageFilter(svc.gscRegex),
      dimensions: ['page'],
      rowLimit: 5000,
    });
    const fromGsc = rows
      .map((r) => normalize(r.keys[0]))
      .filter((u) => {
        try {
          return svc.detailFromSitemap(new URL(u).pathname);
        } catch {
          return false;
        }
      });
    const before = detailUrls.length;
    detailUrls = [...new Set([...detailUrls, ...fromGsc])];
    if (detailUrls.length > before) {
      detailSource = before > 0 ? '사이트맵 + GSC 노출' : 'GSC 노출';
    }
  }
  const population = detailUrls.length;
  detailUrls = pickSample(detailUrls, MAX_PAGES);

  console.error(
    `  상세 ${detailUrls.length}건 크롤 (${detailSource}${
      population > detailUrls.length ? ` · 전체 ${nfmt(population)}건에서 표집` : ''
    })…`,
  );
  const results = await mapLimit(detailUrls, CONCURRENCY, async (url) => {
    const res = await get(url);
    if (!res.ok) return { url, ok: false, status: res.status };
    return {
      url,
      ok: true,
      status: res.status,
      bytes: res.bytes,
      ...inspect(res.body, url, res.headers),
    };
  });

  const ok = results.filter((r) => r.ok);

  // 4. 렌더링 자원이 Googlebot 에게 열려 있나.
  // 크롤한 페이지들이 부르는 자원을 모아 robots.txt 에 그대로 물어본다.
  const assetPaths = [...new Set(ok.flatMap((r) => r.assets ?? []))];
  const blockedAssets = assetPaths.filter((path) => !isAllowed(groups, 'Googlebot', path));
  const renderAssets = {
    total: assetPaths.length,
    blocked: blockedAssets.length,
    // 어느 경로가 막혔는지 한눈에 보이면 고칠 규칙이 특정된다.
    prefixes: [...new Set(blockedAssets.map((p) => p.split('/').slice(0, 3).join('/') + '/'))].slice(0, 5),
    samples: blockedAssets.slice(0, 5),
  };
  if (renderAssets.blocked > 0) {
    console.error(
      `  ! 렌더링 자원 ${renderAssets.blocked}/${renderAssets.total} 건이 Googlebot 에게 차단됨 — ${renderAssets.prefixes.join(' · ')}`,
    );
  }

  const detail = {
    requested: detailUrls.length,
    ok: ok.length,
    failed: results.length - ok.length,
    source: detailSource,
    h1: ok.filter((r) => r.h1 > 0).length,
    jsonLd: ok.filter((r) => r.hasJsonLd).length,
    dateModified: ok.filter((r) => r.hasDateModified).length,
    canonical: ok.filter((r) => r.hasCanonical).length,
    description: ok.filter((r) => r.hasDescription).length,
    titleUnique: uniqueness(ok.map((r) => r.title)),
    descUnique: uniqueness(ok.map((r) => r.description)),
    softNotFound: ok.filter((r) => r.softNotFound).length,
    jsonLdTypes: [...new Set(ok.flatMap((r) => r.jsonLdTypes))].slice(0, 8),

    /*
     * 표본이 아니라 **모집단** 크기. 150 이라는 분모만 보이면 "150건짜리
     * 서비스" 로 읽힌다. DS스토어는 4,244건에서 150건을 뽑은 것이다.
     */
    population,

    /*
     * 제목 태그 전반. `h1` 이 0 일 때 h2·h3 가 있으면 "h1 만 빠진 것",
     * 셋 다 0 이면 "제목 태그를 아예 쓰지 않는 것" 이다. 조치가 다르다.
     */
    headings: {
      h2: ok.filter((r) => (r.headings?.h2 ?? 0) > 0).length,
      h3: ok.filter((r) => (r.headings?.h3 ?? 0) > 0).length,
      none: ok.filter(
        (r) =>
          (r.h1 ?? 0) === 0 &&
          (r.headings?.h2 ?? 0) === 0 &&
          (r.headings?.h3 ?? 0) === 0,
      ).length,
    },

    /*
     * 색인 거부 지시. `robots.txt` 차단과 같이 보려고 둔다.
     *
     * 분모는 크롤에 성공한 상세 페이지다. `noindex` 가 많다고 나쁜 것이 아니다 —
     * 의도한 설정일 수 있다. 다만 **의도한 값인지 확인할 근거**가 있어야 한다.
     * `declared` 가 0 이면 지시 자체가 없다는 뜻이고, 기본값(색인 허용)으로 동작한다.
     */
    index: {
      declared: ok.filter((r) => r.index?.declared).length,
      noindex: ok.filter((r) => r.index?.noindex).length,
      nofollow: ok.filter((r) => r.index?.nofollow).length,
      samples: ok
        .filter((r) => r.index?.noindex)
        .slice(0, 5)
        .map((r) => ({ url: r.url, raw: r.index.raw })),
    },

    // 구조화 데이터 커버리지.
    // jsonLd 는 "스크립트가 있나", contentType 은 "그 페이지를 설명하나" 다.
    // 둘이 벌어지면 보일러플레이트만 깔린 상태다 — 숫자 하나로는 안 보인다.
    schema: {
      contentPages: ok.filter((r) => (r.contentTypes?.length ?? 0) > 0).length,
      boilerplateOnly: ok.filter(
        (r) => r.hasJsonLd && (r.contentTypes?.length ?? 0) === 0,
      ).length,
      // 타입별로 몇 쪽에 깔려 있나. 합집합만 보면 한 쪽에만 있어도 목록에 뜬다.
      tally: Object.fromEntries(
        Object.entries(
          ok.flatMap((r) => r.jsonLdTypes ?? []).reduce((acc, type) => {
            acc[type] = (acc[type] ?? 0) + 1;
            return acc;
          }, {}),
        ).sort((a, b) => b[1] - a[1]),
      ),
      samples: ok
        .filter((r) => (r.contentTypes?.length ?? 0) === 0)
        .slice(0, 5)
        .map((r) => r.url),
    },

    // alt 누락 — 이미지 단위와 페이지 단위를 함께 둔다. "몇 장" 과 "몇 쪽" 은
    // 고치는 비용이 다르다. 한 쪽에 몰려 있으면 템플릿 한 곳만 고치면 된다.
    alt: {
      images: ok.reduce((n, r) => n + (r.alt?.total ?? 0), 0),
      missing: ok.reduce((n, r) => n + (r.alt?.missing ?? 0), 0),
      decorative: ok.reduce((n, r) => n + (r.alt?.empty ?? 0), 0),
      pages: ok.filter((r) => (r.alt?.missing ?? 0) > 0).length,
      samples: ok.filter((r) => (r.alt?.missing ?? 0) > 0).slice(0, 5).map((r) => r.url),

      /*
       * 조치 주체별. `server` 는 레포 코드가 고치고, `client` 는 어드민 입력분이라
       * 등록 담당이 채워야 한다. 둘을 합친 숫자만 보면 할 일을 누구에게 줄지 모른다.
       */
      server: {
        images: ok.reduce((n, r) => n + (r.alt?.server?.total ?? 0), 0),
        missing: ok.reduce((n, r) => n + (r.alt?.server?.missing ?? 0), 0),
        decorative: ok.reduce((n, r) => n + (r.alt?.server?.empty ?? 0), 0),
      },
      client: {
        images: ok.reduce((n, r) => n + (r.alt?.client?.total ?? 0), 0),
        missing: ok.reduce((n, r) => n + (r.alt?.client?.missing ?? 0), 0),
        decorative: ok.reduce((n, r) => n + (r.alt?.client?.empty ?? 0), 0),
      },
    },

    // 혼합 콘텐츠
    insecure: {
      linkPages: ok.filter((r) => (r.insecure?.links.length ?? 0) > 0).length,
      assetPages: ok.filter((r) => (r.insecure?.assets.length ?? 0) > 0).length,
      samples: [...new Set(ok.flatMap((r) => [...(r.insecure?.links ?? []), ...(r.insecure?.assets ?? [])]))].slice(0, 5),
    },

    // 페이지 무게 — HTML 본문만이다. 이미지·JS 는 포함하지 않으므로 외부
    // 진단 도구의 "페이지 크기" 와 직접 비교하면 안 된다.
    html: {
      medianKb: kb(quantile(ok.map((r) => r.bytes ?? 0), 0.5)),
      p90Kb: kb(quantile(ok.map((r) => r.bytes ?? 0), 0.9)),
      maxKb: kb(Math.max(0, ...ok.map((r) => r.bytes ?? 0))),
      over500: ok.filter((r) => (r.bytes ?? 0) > 500 * 1024).length,
      over1m: ok.filter((r) => (r.bytes ?? 0) > 1024 * 1024).length,
      heaviest: [...ok].sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0)).slice(0, 3)
        .map((r) => ({ url: r.url, kb: kb(r.bytes ?? 0) })),
    },
  };
  console.error(
    `    h1 ${pctLabel(detail.h1, ok.length)} · JSON-LD ${pctLabel(detail.jsonLd, ok.length)} · canonical ${pctLabel(detail.canonical, ok.length)} · desc ${pctLabel(detail.description, ok.length)}` +
      ` · 고유 title ${pctLabel(detail.titleUnique.unique, ok.length)} · 고유 desc ${pctLabel(detail.descUnique.unique, ok.length)}` +
      `${detail.softNotFound ? ` · soft-404 ${detail.softNotFound}건` : ''}`,
  );
  console.error(
    `    alt 누락 ${detail.alt.missing}장 / ${detail.alt.images}장 (${detail.alt.pages}쪽)` +
      ` · 혼합 콘텐츠 링크 ${detail.insecure.linkPages}쪽 · 리소스 ${detail.insecure.assetPages}쪽` +
      ` · HTML 중앙값 ${detail.html.medianKb}KB / p90 ${detail.html.p90Kb}KB / 최대 ${detail.html.maxKb}KB`,
  );
  console.error(
    `    스키마 콘텐츠 타입 ${pctLabel(detail.schema.contentPages, ok.length)}` +
      `${detail.schema.boilerplateOnly ? ` · 보일러플레이트만 ${detail.schema.boilerplateOnly}쪽` : ''}` +
      ` · ${Object.entries(detail.schema.tally).map(([k, v]) => `${k} ${v}`).join(' · ') || '타입 없음'}`,
  );

  // 5. 경로 유형별 스키마 커버리지 — 상세 크롤이 닿지 않는 목록형까지 본다.
  const pathGroups = await samplePathGroups(svc.origin, sm.urls);
  for (const g of pathGroups) {
    if (g.sampled > 0 && g.withContent === 0) {
      console.error(`  ! ${g.path} ${g.total}건 — 콘텐츠 타입 없음 (표본 ${g.sampled}쪽 · ${g.types.join('·') || '타입 없음'})`);
    }
  }

  return {
    robots,
    renderAssets,
    pathGroups,
    sitemap: {
      ok: sm.ok,
      status: sm.status,
      total: sm.urls.length,
      buckets,
      newestLastmod,
      staleDays,
      dynamic: staleDays !== null && staleDays <= 7,
    },
    detail,
    contentEstimate: svc.contentEstimate,
  };
}

function buildRubric(measured) {
  const keys = Object.keys(measured);
  const scoreOf = (fn) => Object.fromEntries(keys.map((k) => [k, fn(measured[k])]));
  const noteOf = (fn) => Object.fromEntries(keys.map((k) => [k, fn(measured[k])]));

  const item = (name, max, auto, scoreFn, noteFn, rule) => ({
    name,
    max,
    auto,
    rule,
    scores: scoreOf(scoreFn),
    notes: noteOf(noteFn),
  });

  const d = (m) => m.detail;
  const okCount = (m) => m.detail.ok;

  return [
    {
      key: 'seo',
      label: 'SEO',
      full: '검색엔진이 찾고 색인할 수 있는가',
      items: [
        item(
          '사이트맵 갱신',
          20,
          true,
          (m) =>
            !m.sitemap.ok ? 0 : m.sitemap.dynamic ? 20 : m.sitemap.staleDays <= 365 ? 10 : 0,
          (m) =>
            !m.sitemap.ok
              ? '사이트맵 없음'
              : `${m.sitemap.newestLastmod ?? 'lastmod 없음'}${m.sitemap.staleDays !== null ? ` · ${m.sitemap.staleDays}일 전` : ''}`,
          '7일 내 갱신 20 / 1년 내 10 / 그 이상·없음 0',
        ),
        item(
          '핵심 상세 수록',
          20,
          false,
          (m) => {
            const n = m.sitemap.buckets.detail ?? 0;
            const r = share(n, denomOf(m));
            // 뉴스 사이트가 카테고리당 최신 N건만 롤링으로 제출하는 것은 흔한
            // 방식이라 그 자체는 실패가 아니다. 비율만 보면(닷컴 0.45%) 정상
            // 운영을 0점으로 찍게 되므로, "전량 / 롤링 수록 / 흔적만 / 없음"
            // 네 단계로 나눈다.
            if (r >= 0.9) return 20;
            if (r >= 0.001) return 10; // 0.1% 이상 — 최신분 롤링으로 볼 만한 규모
            if (n > 0) return 3; // 몇 건 남아 있을 뿐 수록 체계가 없음
            return 0;
          },
          (m) => {
            const n = m.sitemap.buckets.detail ?? 0;
            const denom = denomOf(m);
            const pct = (share(n, denom) * 100).toFixed(2);
            const why = m.contentEstimate.derived
              ? ' · 분모=사이트맵 수록분(독립 집계 아님)'
              : denom > m.contentEstimate.value
                ? ` · 분모 보정(추정치 ${m.contentEstimate.value.toLocaleString('ko-KR')} 이 수록 건수보다 적음)`
                : '';
            return `${n}/${denom.toLocaleString('ko-KR')} · ${pct}%${why}`;
          },
          '전량(90%+) 20 / 롤링 수록(0.1%+) 10 / 흔적만 3 / 0건 0 — 분모는 추정치이고 단계 경계는 판단이다',
        ),
        item(
          '색인 낭비 없음',
          15,
          true,
          (m) => {
            // 사이트맵이 없으면 낭비도 0 이라 만점이 나온다. 제출한 것이 없어서
            // 깨끗한 것을 잘한 것으로 세면 안 된다 — 잴 것이 없으면 0 이다.
            if (!m.sitemap.ok) return 0;
            const waste =
              (m.sitemap.buckets.duplicate ?? 0) + (m.sitemap.buckets.search ?? 0);
            const r = share(waste, m.sitemap.total);
            return r < 0.1 ? 15 : r < 0.3 ? 8 : 0;
          },
          (m) => {
            if (!m.sitemap.ok) return '사이트맵 없음 — 잴 대상이 없다';
            const waste =
              (m.sitemap.buckets.duplicate ?? 0) + (m.sitemap.buckets.search ?? 0);
            return `중복·검색결과 ${waste}/${m.sitemap.total} · ${(share(waste, m.sitemap.total) * 100).toFixed(1)}%`;
          },
          '10% 미만 15 / 30% 미만 8 / 그 이상 0 · 사이트맵 자체가 없으면 0',
        ),
        item(
          'canonical',
          15,
          true,
          (m) => round(share(d(m).canonical, okCount(m)) * 15),
          (m) => pctLabel(d(m).canonical, okCount(m)),
          '충족률 × 15 (연속값)',
        ),
        item(
          '제목 고유성',
          15,
          true,
          (m) => round(share(d(m).titleUnique.unique, okCount(m)) * 15),
          (m) =>
            `${pctLabel(d(m).titleUnique.unique, okCount(m))}${
              d(m).titleUnique.topDup > 1 ? ` · 같은 제목 최다 ${d(m).titleUnique.topDup}건` : ''
            }`,
          '자기만의 <title> 을 가진 페이지 비율 × 15 — 같은 제목을 나눠 쓰면 그 페이지들은 세지 않는다',
        ),
        item(
          'meta description',
          5,
          true,
          (m) => round(share(d(m).description, okCount(m)) * 5),
          (m) => pctLabel(d(m).description, okCount(m)),
          '있기만 하면 되는 항목이라 배점을 낮췄다. 내용이 갈리는지는 AEO 의 설명 고유성에서 본다',
        ),
        item(
          '검색봇 허용',
          10,
          true,
          (m) => (BOTS.search.every((ua) => m.robots.bots[ua]) ? 10 : 0),
          (m) =>
            BOTS.search.map((ua) => `${ua} ${m.robots.bots[ua] ? '허용' : '차단'}`).join(' · ') +
            (m.robots.absent ? ' · robots.txt 없음(규칙 없음 = 허용)' : ''),
          'Googlebot · Bingbot · Yeti 전부 허용 10',
        ),
      ],
    },
    {
      key: 'aeo',
      label: 'AEO',
      full: '답변 엔진이 발췌할 수 있는가',
      items: [
        item(
          '구조화 데이터',
          30,
          true,
          (m) => round(share(d(m).jsonLd, okCount(m)) * 30),
          (m) =>
            `${pctLabel(d(m).jsonLd, okCount(m))}${d(m).jsonLdTypes.length ? ` · ${d(m).jsonLdTypes.join(', ')}` : ''}`,
          '충족률 × 30 (연속값)',
        ),
        item(
          'h1',
          25,
          true,
          (m) => round(share(d(m).h1, okCount(m)) * 25),
          (m) => pctLabel(d(m).h1, okCount(m)),
          '충족률 × 25 (연속값)',
        ),
        item(
          '발췌 후보 요약문',
          15,
          true,
          (m) => round(share(d(m).description, okCount(m)) * 15),
          (m) => pctLabel(d(m).description, okCount(m)),
          'meta description 충족률 × 15',
        ),
        item(
          '설명 고유성',
          10,
          true,
          (m) => round(share(d(m).descUnique.unique, okCount(m)) * 10),
          (m) =>
            `${pctLabel(d(m).descUnique.unique, okCount(m))}${
              d(m).descUnique.topDup > 1 ? ` · 같은 설명 최다 ${d(m).descUnique.topDup}건` : ''
            }`,
          '자기만의 설명을 가진 페이지 비율 × 10 — 답변 엔진이 페이지를 구별하려면 요약문이 갈려야 한다',
        ),
        item(
          'dateModified',
          10,
          true,
          (m) => round(share(d(m).dateModified, okCount(m)) * 10),
          (m) => pctLabel(d(m).dateModified, okCount(m)),
          '충족률 × 10 (연속값)',
        ),
        item(
          'canonical',
          10,
          true,
          (m) => round(share(d(m).canonical, okCount(m)) * 10),
          (m) => pctLabel(d(m).canonical, okCount(m)),
          '충족률 × 10 (연속값)',
        ),
      ],
    },
    {
      key: 'geo',
      label: 'GEO',
      full: '생성 엔진이 가져갈 수 있는가',
      items: [
        ...BOTS.geo.map((b) =>
          item(
            b.ua,
            b.geo,
            true,
            (m) => (m.robots.bots[b.ua] ? b.geo : 0),
            (m) => `${b.role} · ${m.robots.bots[b.ua] ? '허용' : '차단'}`,
            `허용 ${b.geo} / 차단 0`,
          ),
        ),
        /*
         * 학습 수집 차단 — 「콘텐츠 활용 정책 준수」. (2026-12-18 방침 확정)
         *
         * 전에는 이 축에 배점이 없었다. 학습 허용이 서비스마다 갈려 있어 점수를
         * 줄 근거가 없었기 때문이다. 전 서비스 일괄 차단으로 정해졌으므로 이제
         * **열려 있는 것이 위반**이고, 위반은 점수에 보여야 한다.
         *
         * 전부 아니면 0 이 아니라 비율로 센다. 여덟 중 일곱을 막고 하나가 남은
         * 상태(닷컴 Meta-ExternalAgent)와 하나도 안 막은 상태는 다르다.
         */
        item(
          '학습봇 차단',
          25,
          true,
          (m) => round(share(BOTS.training.filter((ua) => m.robots.bots[ua] === false).length, BOTS.training.length) * 25),
          (m) => {
            const open = BOTS.training.filter((ua) => m.robots.bots[ua] !== false);
            return open.length === 0
              ? `학습 수집 ${BOTS.training.length}종 전부 차단`
              : `${open.length}종이 열려 있다 — ${open.join(' · ')}`;
          },
          '학습 수집봇 차단 비율 × 25 — 전 서비스 일괄 차단이 방침이다 (2026-12-18)',
        ),
        /*
         * 화이트리스트 운영 — 「정책 관리」.
         *
         * **판정을 뒤집었다. (2026-12-18)** 전에는 `User-agent: *` 가 Allow 면
         * 25점이었다. 기본 허용이 많이 열어 두는 것이고 GEO 는 「가져갈 수 있는가」
         * 를 보는 축이라는 이유였는데, 회사 방침이 **기본 차단 + 화이트리스트**로
         * 확정돼 정반대가 됐다. 그대로 두면 방침대로 적용한 서비스가 점수를 잃어,
         * 비개발자에게 「최적화했더니 성과가 나빠졌다」로 읽힌다.
         *
         * 열어야 할 AI 봇이 실제로 열려 있는지는 위 여섯 항목이 따로 센다. 그래서
         * 이 항목은 「많이 열었나」가 아니라 「정한 대로 운영하나」만 본다.
         *
         * 확장성 리스크(새 AI 검색봇이 기본 차단된다)는 감점하지 않는다 — 방침의
         * 결과이지 결함이 아니다. 대신 봇 탭에 사실로 적고, 새 봇이 나오면 목록에
         * 더하는 것이 운영 과제다.
         */
        item(
          '화이트리스트 운영',
          15,
          true,
          (m) => (m.robots.absent || m.robots.defaultAllow ? 0 : 15),
          (m) =>
            m.robots.absent
              ? `robots.txt 없음(HTTP ${m.robots.status}) — 규칙이 없어 전부 통과. 정한 것이 없는 상태다`
              : m.robots.defaultAllow
                ? `기본 허용 — 목록에 없는 봇도 통과${m.robots.hasCatchAll ? '' : ' · User-agent: * 그룹 없음'}`
                : `기본 차단 · 이름 적힌 ${m.robots.namedAgents.length}종만 통과`,
          'User-agent: * 가 Disallow 면 15 / Allow 거나 robots.txt 가 없으면 0',
        ),
      ],
    },
  ];
}

async function main() {
  let query = null;
  if (useGsc) {
    const token = await getAccessToken(loadServiceAccountKey());
    ({ query } = createQuery(token, SITE));
  } else {
    console.error('--no-gsc: 사이트맵에 있는 상세만 크롤한다.');
  }

  const measured = {};
  for (const svc of SERVICES) {
    measured[svc.key] = await auditService(svc, query);
  }

  const extraHosts = [];
  for (const host of ROBOTS_ONLY) extraHosts.push(await auditRobotsOnly(host));

  const payload = {
    measuredAt: new Date().toISOString().slice(0, 10),
    generatedAt: new Date().toISOString(),
    source: `자동 측정 — robots.txt · sitemap.xml · 상세 페이지 크롤 (서비스당 최대 ${MAX_PAGES}건)`,
    caveat:
      '배점(가중치)은 업계 표준이 아니라 이 문서의 선택이다. 충족률은 실측이므로 서비스 간 순서는 신뢰할 수 있으나, 절대 점수는 배점을 바꾸면 달라진다. "핵심 상세 수록" 항목의 분모(전체 콘텐츠 수)만 추정치이며 auto:false 로 표시했다.',
    services: SERVICES.map((s) => s.key),
    serviceNames: Object.fromEntries(SERVICES.map((s) => [s.key, s.name])),
    serviceOrigins: Object.fromEntries(SERVICES.map((s) => [s.key, s.origin])),
    axes: buildRubric(measured),
    botCatalog: BOT_GROUPS,
    extraHosts,
    measurements: measured,
    unmeasurable: [
      'AI 개요·AI 모드 내 인용 점유율 — GSC searchAppearance 에 해당 표면이 없어 측정 수단이 없다.',
      '프롬프트 테스트 인용률 — 수동 측정만 가능하며 아직 미실시.',
    ],
  };

  const outPath = resolve(outDir, 'readiness.json');
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(scrub(payload), null, 2)}\n`);

  console.error('\n── 총점');
  for (const axis of payload.axes) {
    const line = SERVICES.map((s) => {
      const sum = axis.items.reduce((a, i) => a + i.scores[s.key], 0);
      return `${s.name} ${round(sum)}`;
    }).join(' · ');
    console.error(`  ${axis.label.padEnd(4)} ${line}`);
  }
  console.error(`\n기록 ${outPath}`);
}

main().catch((error) => {
  console.error(`실패: ${error.message}`);
  process.exit(1);
});
