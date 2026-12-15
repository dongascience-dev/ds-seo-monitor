import { useMemo, useState } from 'react';
import { buildActions, LEVELS, OWNERS } from '../lib/actions.js';
import { serviceHex, shortUrl } from '../lib/format.js';

/**
 * 「조치」 탭.
 *
 * 다른 탭이 **무엇이 어떤가**를 보여 준다면 여기는 **무엇을 하면 되는가**만
 * 본다. 항목은 전부 그 주 측정값에서 만들어지므로, 고치면 다음 수집에서
 * 사라진다. 손으로 적은 목록이 아니다.
 *
 * 묶음 기준을 **조치 주체**로 둔다. 서비스로 묶으면 "DS스토어 할 일 8건"
 * 처럼 보이는데, 그중 절반이 개발이 못 고치는 일이면 목록이 쓸모없어진다.
 */

const LEVEL_PILL = { high: 'crit', mid: 'warn', low: 'info' };

/** 주체별 색. 카드 윗줄 띠에 쓴다. */
const OWNER_HEX = {
  fe: '#2a78d6',
  admin: '#eb6834',
  infra: '#8a5cf6',
  decide: '#8a879f',
  marketing: '#1baf7a',
};

function Item({ a }) {
  const [open, setOpen] = useState(false);
  return (
    <article className="card" style={{ '--c': OWNER_HEX[a.owner.key] }}>
      <div className="act-top">
        <span className={`pill ${LEVEL_PILL[a.level.key]}`}>{a.level.label}</span>
        <span className="act-svc" style={{ color: serviceHex(a.service) }}>
          {a.serviceName}
        </span>
      </div>
      <h3>{a.title}</h3>
      <p className="act-evi">{a.evidence}</p>
      <button type="button" className="act-more" onClick={() => setOpen((v) => !v)}>
        {open ? '접기' : '왜 · 어떻게'}
      </button>
      {open && (
        <>
          <p className="act-detail">{a.detail}</p>
          {/*
            검색어는 주소가 아니라 지표를 함께 봐야 판단이 선다 — 순위가 몇 위인데
            얼마나 안 눌리는지가 같이 보여야 "제목을 고칠 값어치가 있나" 를 가린다.
          */}
          {a.queries?.length > 0 && (
            <ul className="act-queries">
              {a.queries.map((q) => (
                <li key={q.key}>
                  <span className="act-q">{q.key}</span>
                  <span className="act-qn">
                    노출 {q.impressions.toLocaleString('ko-KR')} · 순위{' '}
                    {q.position.toFixed(1)} · CTR {(q.ctr * 100).toFixed(2)}%
                  </span>
                </li>
              ))}
            </ul>
          )}
          {a.samples?.length > 0 && (
            <ul className="act-samples">
              {a.samples.slice(0, 3).map((s) => (
                <li key={s.url ?? s}>
                  <a href={s.url ?? s} target="_blank" rel="noreferrer">
                    {shortUrl(s.url ?? s)}
                  </a>
                  {s.raw && <span className="act-raw">{s.raw}</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </article>
  );
}

export function ActionsSection({ readiness, gsc }) {
  const all = useMemo(() => buildActions(readiness, gsc), [readiness, gsc]);
  const [owner, setOwner] = useState('all');
  const [service, setService] = useState('all');

  const shown = all.filter(
    (a) =>
      (owner === 'all' || a.owner.key === owner) &&
      (service === 'all' || a.service === service),
  );

  const services = [...new Map(all.map((a) => [a.service, a.serviceName])).entries()];
  const countBy = (key) => all.filter((a) => a.owner.key === key).length;
  const high = all.filter((a) => a.level.key === LEVELS.high.key).length;

  if (!readiness && !gsc) return null;

  return (
    <section>
      <div className="sec-head">
        <span className="eyebrow">Actions</span>
        <h2>조치</h2>
      </div>
      <p className="sec-note">
        {readiness?.measuredAt ?? gsc?.dataThrough} 측정값에서 그대로 뽑은 할 일입니다. 미리 적어 둔 목록이
        아니라 그 주 수치가 조건을 넘을 때만 나타나고, 고치면 다음 수집에서 사라집니다.{' '}
        <b>조치 주체로 묶었습니다</b> — 같은 「대체 텍스트 누락」이라도 서버가 그린
        이미지는 레포 코드가, 어드민이 입력한 본문은 등록 담당이 고칩니다.
      </p>

      <p className="sec-note">
        모두 <b>{all.length}건</b>
        {high > 0 && (
          <>
            {' '}
            · 급한 것 <b style={{ color: 'var(--crit)' }}>{high}건</b>
          </>
        )}
      </p>

      <div className="act-filters">
        <div className="seg" role="group" aria-label="조치 주체">
          <button
            type="button"
            aria-pressed={owner === 'all'}
            onClick={() => setOwner('all')}
          >
            전체 {all.length}
          </button>
          {Object.values(OWNERS).map((o) => (
            <button
              key={o.key}
              type="button"
              aria-pressed={owner === o.key}
              onClick={() => setOwner(o.key)}
              disabled={countBy(o.key) === 0}
            >
              {o.label} {countBy(o.key)}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="서비스">
          <button
            type="button"
            aria-pressed={service === 'all'}
            onClick={() => setService('all')}
          >
            전 서비스
          </button>
          {services.map(([k, name]) => (
            <button
              key={k}
              type="button"
              aria-pressed={service === k}
              onClick={() => setService(k)}
            >
              {name}
            </button>
          ))}
        </div>
      </div>

      {owner !== 'all' && <p className="sec-note">{OWNERS[owner].hint}</p>}

      {shown.length === 0 ? (
        <p className="sec-note">
          조건에 걸리는 항목이 없습니다. 측정값 기준이라 <b>지금은 할 일이 없다</b>는
          뜻입니다.
        </p>
      ) : (
        <div className="grid-3">
          {shown.map((a) => (
            <Item key={a.id} a={a} />
          ))}
        </div>
      )}

      <p className="sec-note act-foot">
        <b>여기 없는 것도 있습니다.</b> 자동 측정이 닿는 범위만 나옵니다 — 콘텐츠 정책,
        개인정보 노출, 배포 권한처럼 수치로 안 잡히는 일은 이 목록에 올라오지 않습니다.
      </p>
    </section>
  );
}
