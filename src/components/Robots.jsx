import { Fragment } from 'react';
import { AUDIT_SERVICES } from '../lib/format.js';

/**
 * robots.txt 현황 한 장.
 *
 * 준비도 탭과 데이터는 같은데 화면을 따로 둔다. 묻는 사람이 다르기 때문이다.
 * 준비도 탭은 "우리가 몇 점인가" 에 답하는 채점표라 배점·충족률이 앞에 선다.
 * 하지만 "봇 현황 알려 달라" 는 요청에 필요한 것은 점수가 아니라 **명단**이다 —
 * 누가 열려 있고 누가 막혀 있나, 그게 의도된 것인가, 호스트마다 왜 다른가.
 *
 * 그 명단을 점수표 안에 섞으면 두 가지가 동시에 망가진다. 점수를 매길 수 없는
 * 봇(카카오톡·다음·Claude-User)은 채점표에 자리가 없어 빠지고, 그렇게 빠진
 * 채로 보면 "AI 봇 중 하나만 막혀 있다" 로 읽힌다. 실제로는 "허용한 것 빼고
 * 전부 막혀 있다" 인데도. 그래서 이 탭은 **이름을 아는 봇 전부**를 싣고,
 * 점수에 들어가는 것에만 배점을 표시한다.
 *
 * 같은 이유로 집계 범위 밖 호스트(지사탐 등)도 **열로 올린다**. robots.txt 는
 * 호스트마다 따로라 닷컴의 허용 목록이 거기에는 적용되지 않는데, 빼 두면
 * "도메인 전체가 닷컴처럼 잠겨 있다" 로 읽힌다. 다만 점수는 매기지 않는다 —
 * 상세 페이지 구조가 제각각이라 같은 잣대로 채점하면 숫자가 거짓말을 한다.
 */

/**
 * 이 봇이 이 서비스에서 어떤 상태여야 하는가.
 *
 * 기대값은 전사 공통이 아니다. 닷컴은 학습봇 차단이 현행이지만 d라이브러리·
 * DS스토어는 전면 허용이 현행이고, 커머스는 전면 허용 자체가 권고다. 한 값을
 * 세 서비스에 들이대면 자기 문서대로 운영하는 쪽이 경고를 맞는다.
 *
 * 'pending' 은 "아직 정해지지 않았다" 이다. 허용도 차단도 틀린 것이 아니라서
 * 판정하지 않고, 결정을 기다리는 중이라는 사실만 알린다.
 */
function expectFor(group, bot, serviceKey) {
  return bot?.expectBy?.[serviceKey] ?? group.expectBy?.[serviceKey] ?? group.expect;
}

/** 결재를 기다리는 상태라면 그 사유. 봇별 사유가 그룹 사유보다 우선한다. */
function pendingWhyFor(group, bot) {
  return bot?.pendingWhy ?? group.pendingWhy ?? null;
}

/** 그룹의 기대(열려야 / 막혀야)와 실제를 맞춰 본다. */
function verdict(allowed, expect) {
  if (allowed === null || allowed === undefined) return { label: '확인 못함', cls: 'info' };
  /*
   * 정해지지 않은 건 맞고 틀림이 없다. 다만 회색(info)으로 두면 「확인 못함」
   * 과 같은 색이 되어 "못 쟀다" 와 "아직 안 정했다" 가 섞이고, 카드의
   * 「결재 대기」 뱃지와도 색이 끊긴다. 같은 상태는 같은 색으로 잇는다.
   */
  if (expect === 'pending') return { label: allowed ? '허용' : '차단', cls: 'pending' };
  const asExpected = expect === 'block' ? !allowed : allowed;
  return {
    label: allowed ? '허용' : '차단',
    cls: asExpected ? 'good' : expect === 'block' ? 'warn' : 'crit',
  };
}

/**
 * 측정값에서 "짚어야 할 것" 을 뽑는다.
 *
 * 문장을 박아 두지 않고 매번 데이터에서 만든다. robots.txt 가 바뀌면 설명도
 * 같이 바뀌어야 하는데, 손으로 적어 두면 파일만 고쳐지고 설명은 옛말이 된다.
 */
function findings(e, catalog) {
  const out = [];
  const bots = e.robots.bots ?? {};
  const named = e.robots.namedAgents?.length ?? 0;

  if (e.robots.valid === false) {
    out.push({
      level: 'warn',
      text: (
        <>
          <b>robots.txt 가 없습니다</b> —{' '}
          {e.robots.absent ? (
            <>
              <code>/robots.txt</code> 가 HTTP {e.robots.status} 입니다. 파일 자체가
              없습니다.
            </>
          ) : (
            <>
              <code>/robots.txt</code> 를 요청하면 규칙이 아니라 HTML 이나 오류 페이지가
              돌아옵니다(HTTP {e.robots.status}).
            </>
          )}{' '}
          봇에게는 "규칙 없음", 즉 전체 허용과 같게 보입니다. 열어 두기로 정한 것과
          결과는 같지만 <b>정한 적이 없다는 뜻</b>입니다.
        </>
      ),
    });
  } else if (e.robots.boilerplate) {
    out.push({
      level: 'warn',
      text: (
        <>
          <b>봇 정책을 정한 적이 없습니다</b> — robots.txt 가 프레임워크 <b>기본 템플릿
          그대로</b>입니다(<code>User-agent: *</code> + 값이 빈 <code>Disallow:</code>).
          모든 봇이 통과하는 것은 맞지만, 열기로 정해서 열린 것이 아니라 손대지 않아
          열려 있는 상태입니다. 학습봇도 전부 들어옵니다.
        </>
      ),
    });
  } else if (e.robots.defaultAllow === false) {
    // 결함이 아니라 **고른 방식**이다. Googlebot 차단·CSS 차단 같은 실제 장애와
    // 같은 등급으로 매주 띄우면 진짜 봐야 할 것이 묻힌다.
    out.push({
      level: 'info',
      text: (
        <>
          <b>허용 목록 밖은 전부 차단</b>입니다. 이름을 적어 둔 {named}종만 통과하고,{' '}
          <b>앞으로 나올 봇은 전부 막힌 채로 시작</b>합니다. 통과시킬 봇을 하나씩 적는
          방식이라 새 크롤러가 나오면 목록에 더해야 열립니다 — <b>고른 방식에 딸린
          특성이지 밀린 일이 아닙니다.</b>
        </>
      ),
    });
  }

  for (const g of catalog) {
    // 기대값이 'pending' 인 봇은 판정 대상이 아니다. 따로 모아 결재 대기로 알린다.
    const pending = g.bots.filter(
      (b) => expectFor(g, b, e.key) === 'pending' && bots[b.ua] === true,
    );
    if (pending.length > 0) {
      const names = pending.map((b) => `${b.ua}(${b.role})`).join(' · ');
      const why = pendingWhyFor(g, pending[0]);
      out.push({
        level: 'pending',
        text: (
          <>
            <b>{g.label}</b> 봇 {pending.length}종이 열려 있습니다 — {names}.{' '}
            {why} <b>작업으로 고칠 항목이 아니라 정책 결정을 기다리는 상태</b>입니다 —{' '}
            이 탭에서 손댈 것은 없습니다.
          </>
        ),
      });
    }

    const mismatched = g.bots.filter((b) => {
      const expect = expectFor(g, b, e.key);
      if (expect === 'pending') return false;
      return expect === 'block' ? bots[b.ua] === true : bots[b.ua] === false;
    });
    if (mismatched.length === 0) continue;
    const names = mismatched.map((b) => `${b.ua}(${b.role})`).join(' · ');
    out.push(
      expectFor(g, mismatched[0], e.key) === 'block'
        ? {
            level: 'warn',
            text: (
              <>
                <b>{g.label}</b> 봇이 열려 있습니다 — {names}. <b>이 서비스</b>는 차단이
                현행 설정인데 이 봇들은 통과합니다. 설정이 바뀐 것인지 확인이 필요합니다.
              </>
            ),
          }
        : {
            level: g.key === 'search' ? 'crit' : 'warn',
            text: (
              <>
                <b>{g.label}</b> 봇이 막혀 있습니다 — {names}.{' '}
                {g.key === 'search'
                  ? '해당 검색엔진 결과에서 빠집니다.'
                  : g.key === 'share'
                    ? '메신저·SNS 에 링크를 붙여도 제목과 썸네일이 뜨지 않습니다.'
                    : '해당 엔진이 답변에 인용하고 출처를 달 수 없습니다.'}
              </>
            ),
          },
    );
  }

  if (e.renderAssets?.blocked > 0) {
    out.push({
      level: 'crit',
      text: (
        <>
          <b>Googlebot 에게 CSS·JS 가 막혀 있습니다</b> — 크롤한 페이지가 부르는 자원{' '}
          {e.renderAssets.total}건 중 {e.renderAssets.blocked}건 (
          {e.renderAssets.prefixes.map((p, i) => (
            <Fragment key={p}>
              {i > 0 && ' · '}
              <code>{p}</code>
            </Fragment>
          ))}
          ). 본문 HTML 은 열려 있어 색인 자체는 되지만, 구글은 스타일도 스크립트도 없는
          상태로 그 페이지를 평가합니다. 구글이 "CSS·JS 를 막지 말라" 고 명시한 항목입니다.
        </>
      ),
    });
  }

  if (e.robots.valid !== false && (e.robots.sitemaps?.length ?? 0) === 0) {
    out.push({
      level: 'info',
      text: (
        <>
          robots.txt 에 <code>Sitemap:</code> 선언이 없습니다. Search Console 에 직접
          제출해 뒀다면 당장 문제는 아니지만, 그 등록을 모르는 봇은 사이트맵을 찾지
          못합니다.
        </>
      ),
    });
  }

  if (out.length === 0) {
    out.push({ level: 'good', text: 'robots.txt 때문에 막히는 것이 없습니다.' });
  }
  return out;
}

/*
 * 「결재 대기」 를 따로 둔 이유 — 정책이 **정해지지 않은 것**과 정책을 **어긴 것**은
 * 다르다. 둘을 같은 등급으로 띄우면 결정권자의 답을 기다리는 상태가 작업자의
 * 실수처럼 읽힌다.
 */
const LEVEL_LABEL = {
  crit: '확인 필요',
  warn: '주의',
  pending: '결재 대기',
  info: '참고',
  good: '이상 없음',
};
const LEVEL_COLOR = {
  crit: 'var(--crit)',
  warn: 'var(--warn)',
  pending: 'var(--pending)',
  info: 'var(--info)',
  good: 'var(--good)',
};

export function RobotsSection({ readiness }) {
  const catalog = readiness.botCatalog ?? [];
  const origins = readiness.serviceOrigins ?? {};
  const checked = catalog.reduce((a, g) => a + g.bots.length, 0);

  // 점검 대상 서비스 + robots.txt 만 보는 호스트. 뒤쪽은 색을 주지 않는다 —
  // 다른 탭의 서비스 색과 나란히 두면 "집계에도 들어간다" 로 읽히기 때문이다.
  const entries = [
    ...AUDIT_SERVICES.filter((s) => readiness.measurements?.[s.key]).map((s) => ({
      key: s.key,
      name: s.name,
      hex: s.hex,
      color: s.color,
      origin: origins[s.key] ?? '',
      robots: readiness.measurements[s.key].robots,
      renderAssets: readiness.measurements[s.key].renderAssets,
      // 색인 거부는 robots.txt 가 아니라 상세 페이지에서 읽는다.
      detail: readiness.measurements[s.key].detail,
      scored: true,
    })),
    ...(readiness.extraHosts ?? []).map((h) => ({
      key: h.key,
      name: h.name,
      hex: 'var(--muted)',
      color: 'var(--muted)',
      origin: h.origin,
      robots: h.robots,
      renderAssets: null,
      detail: null,
      scored: false,
    })),
  ];
  const extraCount = entries.filter((e) => !e.scored).length;

  // 점수와 이어 붙는다 — 이 탭에서 "막혔다" 가 저 탭에서 몇 점인지 보이게.
  const geoAxis = readiness.axes?.find((a) => a.key === 'geo');
  const weightOf = (ua) => geoAxis?.items.find((i) => i.name === ua)?.max ?? null;

  return (
    <section>
      <div className="sec-head">
        <span className="eyebrow">Bots</span>
        <h2>robots.txt 현황</h2>
      </div>
      <p className="sec-note">
        {readiness.measuredAt} 측정 · 호스트 {entries.length}곳의 <code>/robots.txt</code> 를
        직접 받아 봇 {checked}종을 하나씩 대조한 결과입니다. 규칙은 표준대로 읽습니다 —
        이름이 정확히 적힌 그룹이 있으면 그 그룹만 보고, 없을 때만{' '}
        <code>User-agent: *</code> 를 봅니다.
      </p>
      {extraCount > 0 && (
        <p className="sec-note">
          <b>robots.txt 는 호스트마다 따로입니다.</b> 닷컴의 허용 목록은 같은 도메인의 다른
          호스트에 적용되지 않습니다. 그래서 집계 범위 밖이라도 이 탭에는 올립니다 — 다만
          상세 페이지 구조가 제각각이라 <b>점수는 매기지 않습니다</b>.
        </p>
      )}

      <div className="grid-3">
        {entries.map((e) => {
          const allowed = catalog.reduce(
            (a, g) => a + g.bots.filter((b) => e.robots.bots[b.ua]).length,
            0,
          );
          const none = e.robots.valid === false;
          const open = e.robots.defaultAllow;
          return (
            <article className="card" style={{ '--c': e.color }} key={e.key}>
              <h3>
                {e.name}
                {!e.scored && (
                  <span className="pill info" style={{ marginLeft: 6 }}>
                    집계 범위 밖
                  </span>
                )}
              </h3>
              <div className="host">
                <a href={`${e.origin}/robots.txt`} target="_blank" rel="noreferrer">
                  {e.origin.replace(/^https?:\/\//, '')}/robots.txt
                </a>
              </div>
              <div className="policy">
                <span className={`pill ${none ? 'warn' : open ? 'info' : 'crit'}`}>
                  {none ? 'robots.txt 없음' : open ? '전체 허용' : '허용 목록 외 차단'}
                </span>
                {/*
                  "열기로 정했다" 와 "손대지 않았다" 를 같은 뱃지로 보여 주면 없는
                  정책이 있는 것처럼 읽힌다. 템플릿인 곳에만 한 칸 더 붙인다.
                */}
                {e.robots.boilerplate && (
                  <span className="pill warn" style={{ marginLeft: 4 }}>
                    기본 템플릿
                  </span>
                )}
                <p>
                  {none ? (
                    <>
                      {e.robots.absent
                        ? `파일이 없습니다(HTTP ${e.robots.status}).`
                        : '규칙 파일 대신 HTML 이 돌아옵니다.'}{' '}
                      봇에게는 <b>규칙 없음</b>, 즉 전체 허용과 같게 보입니다.
                    </>
                  ) : e.robots.boilerplate ? (
                    <>
                      <code>User-agent: *</code> 아래 <code>Disallow:</code> 가 <b>값 없이</b>{' '}
                      놓인 기본 템플릿입니다. 빈 <code>Disallow:</code> 는 "아무것도 막지
                      않는다" 라서 <b>모든 봇</b>이 통과합니다 — 열기로 정한 것이 아니라{' '}
                      <b>손대지 않은</b> 상태입니다.
                    </>
                  ) : open ? (
                    <>
                      <code>User-agent: *</code> 가 <code>Allow: /</code> 입니다. 학습봇을
                      포함해 <b>모든 봇</b>이 통과합니다.
                    </>
                  ) : (
                    <>
                      <code>User-agent: *</code> 가 <code>Disallow: /</code> 입니다. 이름이
                      적힌 <b>{e.robots.namedAgents.length}종</b>만 통과하고 나머지는 전부
                      막힙니다.
                    </>
                  )}
                </p>
              </div>
              <div className="card-stats">
                <div className="stat">
                  <span className="k">허용된 봇</span>
                  <span className="v num">
                    {allowed}
                    <small>/{checked}</small>
                  </span>
                </div>
                <div className="stat">
                  <span className="k">Sitemap 선언</span>
                  <span className="v num" style={{ fontSize: 'var(--t-lg)' }}>
                    {e.robots.sitemaps?.length ? '있음' : '없음'}
                  </span>
                </div>
                <div className="stat">
                  <span className="k">렌더링 자원</span>
                  <span className="v num" style={{ fontSize: 'var(--t-lg)' }}>
                    {!e.renderAssets
                      ? '측정 안 함'
                      : e.renderAssets.blocked > 0
                        ? `${e.renderAssets.blocked}건 차단`
                        : '전부 열림'}
                  </span>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="sec-head" style={{ marginTop: 'var(--s-6)' }}>
        <span className="eyebrow">noindex</span>
        <h2>색인 거부 — robots.txt 와 다른 장치입니다</h2>
      </div>
      <p className="sec-note">
        <code>Disallow</code> 는 <b>수집을 막고</b>, <code>noindex</code> 는{' '}
        <b>수집은 허용하되 색인만 막습니다</b>. 둘을 같이 걸면 봇이 페이지를 못 읽어{' '}
        <code>noindex</code> 자체를 보지 못하고, <b>이미 잡힌 색인이 그대로 남습니다</b>.
        그래서 둘을 한 화면에서 같이 봅니다. 아래는 상세 페이지를 직접 받아{' '}
        <code>&lt;meta name="robots"&gt;</code> 와 <code>X-Robots-Tag</code> 헤더를 읽은
        결과입니다.
      </p>
      <div className="grid-3">
        {entries.map((e) => {
          const d = e.detail;
          if (!d || !d.index) {
            return (
              <div className="panel" key={e.key}>
                <div className="panel-head">
                  <h3 style={{ color: e.hex }}>{e.name}</h3>
                  <span className="pill muted">측정 없음</span>
                </div>
                <p className="sec-note" style={{ margin: 0 }}>
                  {/*
                   * 두 경우를 구분한다. robots.txt 만 보는 호스트는 앞으로도 값이
                   * 안 생기고, 상세를 수집하는 서비스는 다음 수집부터 값이 찬다.
                   * 한 문장으로 뭉뚱그리면 "영영 못 본다" 로 읽힌다.
                   */}
                  {d
                    ? '이 항목이 추가되기 전에 수집된 데이터입니다. 다음 수집부터 표시됩니다.'
                    : '상세 페이지를 수집하지 않는 호스트라 측정 대상이 아닙니다.'}
                </p>
              </div>
            );
          }
          const ok = d.ok ?? 0;
          const ni = d.index.noindex ?? 0;
          const pct = ok > 0 ? Math.round((ni / ok) * 100) : 0;
          const level = ni === 0 ? 'good' : ni === ok ? 'crit' : 'warn';
          return (
            <div className="panel" key={e.key}>
              <div className="panel-head">
                <h3 style={{ color: e.hex }}>{e.name}</h3>
                <span className={`pill ${level}`}>
                  {ni === 0 ? '색인 허용' : `noindex ${pct}%`}
                </span>
              </div>
              <div className="card-stats">
                <div>
                  <b>{ni}</b>
                  <span> / {ok} 색인 거부</span>
                </div>
                <div>
                  <b>{d.index.declared ?? 0}</b>
                  <span> / {ok} 지시 명시</span>
                </div>
              </div>
              {(d.index.declared ?? 0) < ok && (
                <p className="sec-note" style={{ margin: 'var(--s-2) 0 0' }}>
                  지시가 없는 {ok - (d.index.declared ?? 0)}건은 기본값(색인 허용)으로
                  동작합니다.
                </p>
              )}
              {d.index.samples?.length > 0 && (
                <ul className="act-samples">
                  {d.index.samples.slice(0, 3).map((x) => (
                    <li key={x.url}>
                      <a href={x.url} target="_blank" rel="noreferrer">
                        {x.url.replace(/^https?:\/\/[^/]+/, '')}
                      </a>
                      <span className="act-raw">{x.raw}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>

      <div className="sec-head" style={{ marginTop: 'var(--s-6)' }}>
        <span className="eyebrow">Findings</span>
        <h2>짚어야 할 것</h2>
      </div>
      <p className="sec-note">
        "열려 있어야 하는데 막힌 것" 과 "막아야 하는데 열린 것" 을 양쪽 다 봅니다. 학습
        수집봇은 <b>차단이 정상</b>이라 막혀 있는 것을 문제로 세지 않습니다.
      </p>
      <div className="grid-3">
        {entries.map((e) => (
          <div className="panel" key={e.key}>
            <div className="panel-head">
              <h3 style={{ color: e.hex }}>{e.name}</h3>
            </div>
            <div className="ins">
              {findings(e, catalog).map((f, i) => (
                <div className="ins-row" style={{ '--c': LEVEL_COLOR[f.level] }} key={i}>
                  <span className={`pill ${f.level}`}>
                    {LEVEL_LABEL[f.level]}
                  </span>
                  <span className="txt">{f.text}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="sec-head" style={{ marginTop: 'var(--s-6)' }}>
        <span className="eyebrow">Bot by bot</span>
        <h2>봇별 허용 · 차단</h2>
      </div>
      {/*
        색이 글자보다 많은 것을 말한다 — 같은 「허용」 이라도 기대대로인지,
        어긋난 것인지, 아직 정해지지 않은 것인지가 색으로만 구분된다.
        범례 없이 두면 읽는 사람이 색을 글자의 장식으로 본다.
      */}
      <p className="sec-note">
        글자는 <b>실제 상태</b>, 색은 <b>판정</b>입니다.{' '}
        <span className="pill good">초록</span> 기대한 그대로 ·{' '}
        <span className="pill warn">주황</span> 기대와 어긋남 ·{' '}
        <span className="pill crit">빨강</span> 열려 있어야 하는데 막힘 ·{' '}
        <span className="pill pending">보라</span> 기대값이 정해지지 않음(결재 대기) ·{' '}
        <span className="pill info">회색</span> 측정하지 못함
      </p>
      <div className="tw">
        <table>
          <thead>
            <tr>
              <th>봇 · 역할</th>
              {entries.map((e) => (
                <th className="n" key={e.key} style={{ color: e.hex }}>
                  {e.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {catalog.map((g) => (
              <Fragment key={g.key}>
                <tr style={{ background: 'var(--surface-2)' }}>
                  <td colSpan={entries.length + 1}>
                    <div style={{ fontWeight: 800 }}>
                      {g.label}
                      {/*
                        기대값이 서비스마다 갈리면 머리행에 하나로 적을 수 없다.
                        한 값을 적어 두면 나머지 서비스가 전부 어긋난 것처럼 읽힌다.
                      */}
                      {(() => {
                        const kinds = [
                          ...new Set(
                            entries.flatMap((e) =>
                              g.bots.map((b) => expectFor(g, b, e.key)),
                            ),
                          ),
                        ];
                        if (kinds.length > 1) {
                          return (
                            <span className="pill info" style={{ marginLeft: 8 }}>
                              서비스별로 다름
                            </span>
                          );
                        }
                        const only = kinds[0];
                        return (
                          <span
                            className={`pill ${
                              only === 'pending' ? 'pending' : only === 'block' ? 'warn' : 'good'
                            }`}
                            style={{ marginLeft: 8 }}
                          >
                            {only === 'pending'
                              ? '결재 대기'
                              : only === 'block'
                                ? '차단이 정상'
                                : '허용이 정상'}
                          </span>
                        );
                      })()}
                    </div>
                    <div style={{ fontSize: 'var(--t-sm)', color: 'var(--muted)', fontWeight: 500 }}>
                      {g.why}
                    </div>
                  </td>
                </tr>
                {g.bots.map((b) => {
                  const w = weightOf(b.ua);
                  return (
                    <tr key={b.ua}>
                      <td style={{ paddingLeft: 22 }}>
                        <div className="mono" style={{ fontWeight: 700 }}>
                          {b.ua}
                          {w !== null && (
                            <span className="pill info" style={{ marginLeft: 6 }}>
                              GEO {w}점
                            </span>
                          )}
                          {b.seo && (
                            <span className="pill info" style={{ marginLeft: 6 }}>
                              SEO 배점
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--muted)' }}>
                          {b.role}
                        </div>
                        {/* 차단의 대가가 있는 봇은 그 사실을 이름 옆에 적는다. */}
                        {b.caveat && (
                          <div
                            style={{
                              fontSize: 'var(--t-xs)',
                              color: 'var(--warn)',
                              fontWeight: 600,
                              marginTop: 2,
                            }}
                          >
                            {b.caveat}
                          </div>
                        )}
                      </td>
                      {entries.map((e) => {
                        const v = verdict(e.robots.bots[b.ua], expectFor(g, b, e.key));
                        return (
                          <td className="n" key={e.key}>
                            <span className={`pill ${v.cls}`}>{v.label}</span>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="p-note">
        이 표는 robots.txt 가 <b>허락하는지</b>만 봅니다. 봇이 실제로 와서 가져갔는지는
        서버 로그를 봐야 알고, 규칙을 무시하는 수집기도 있습니다. 반대로 열어 뒀다고
        반드시 오는 것도 아닙니다.
      </p>

      <div className="sec-head" style={{ marginTop: 'var(--s-6)' }}>
        <span className="eyebrow">Source</span>
        <h2>원문</h2>
      </div>
      <div className="grid-3">
        {entries.map((e) => (
          <div className="panel" key={e.key}>
            <div className="panel-head">
              <h3 style={{ color: e.hex }}>{e.name}</h3>
              <span style={{ fontSize: 'var(--t-xs)', color: 'var(--muted)', fontWeight: 700 }}>
                HTTP {e.robots.status}
              </span>
            </div>
            <pre className="raw">
              {e.robots.absent
                ? `— HTTP ${e.robots.status} · 파일 없음 —`
                : e.robots.valid === false
                  ? `${e.robots.raw.slice(0, 300)}\n\n— robots.txt 가 아닙니다 —`
                  : e.robots.raw}
            </pre>
          </div>
        ))}
      </div>
    </section>
  );
}
