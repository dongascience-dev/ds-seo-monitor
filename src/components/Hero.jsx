import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { axisProps, tooltipProps, useChartTheme } from './Charts.jsx';
import { SERVICES, compact, fmtDate, nf } from '../lib/format.js';

/**
 * 전체 탭 맨 위 추세.
 *
 * 예전에는 추세가 서비스 카드·인사이트 아래에 **여섯 개 작은 패널**로 있었다.
 * 패널마다 세로축이 달라 서비스 간 비교가 안 됐고, "좋아지고 있나" 라는
 * 첫 질문에 답하려면 한참 스크롤해야 했다.
 *
 * 여기서는 **합계 한 장**으로 답한다. 쌓아 올리는 기준은 두 가지다 —
 * 노출 면(웹 검색/Discover)으로 쌓으면 "무엇이 유입을 끌고 있나" 가 보이고,
 * 서비스로 쌓으면 "어디가 커지고 있나" 가 보인다. 둘 다 합계는 같은 선이라
 * 축을 공유해도 거짓말이 되지 않는다.
 *
 * 서비스를 각각 선으로 겹치지 않는 이유: 닷컴 Discover 는 주 7만~29만인데
 * DS스토어는 세 자리다. 한 축에 올리면 작은 쪽이 바닥에 깔려 사라진다.
 */

/** 노출 면 — 합쳐서 전체 유입이 된다. */
const SURFACES = [
  { key: 'web', name: '웹 검색', hex: '#2a78d6' },
  { key: 'discover', name: 'Discover', hex: '#eb6834' },
];

const WINDOWS = [
  { key: 12, label: '12주' },
  { key: 26, label: '26주' },
  { key: 0, label: '전체' },
];

const sumAt = (week, pick) =>
  SERVICES.reduce((n, s) => n + (pick(week.services?.[s.key]) ?? 0), 0);

export function HeroTrend({ history }) {
  const t = useChartTheme();
  const [stack, setStack] = useState('surface');
  const [weeks, setWeeks] = useState(12);

  const rows = useMemo(() => {
    const slice = weeks > 0 ? history.slice(-weeks) : history;
    return slice.map((h) => {
      const row = { week: h.weekEnd.slice(5).replace('-', '/'), weekEnd: h.weekEnd };
      if (stack === 'surface') {
        for (const s of SURFACES) {
          row[s.key] = sumAt(h, (svc) => svc?.[s.key]?.clicks);
        }
      } else {
        for (const s of SERVICES) {
          const svc = h.services?.[s.key];
          row[s.key] = (svc?.web?.clicks ?? 0) + (svc?.discover?.clicks ?? 0);
        }
      }
      row.total = (stack === 'surface' ? SURFACES : SERVICES).reduce(
        (n, k) => n + (row[k.key] ?? 0),
        0,
      );
      return row;
    });
  }, [history, stack, weeks]);

  if (rows.length < 2) return null;

  const keys = stack === 'surface' ? SURFACES : SERVICES;
  const last = rows.at(-1);
  const prev = rows.at(-2);

  /*
   * 전주 대비와 범위를 함께 쓴다. 증감만 쓰면 Discover 변동폭 때문에
   * 평소 범위 안인데도 급락으로 읽힌다 — 이 화면이 반복해 겪은 문제다.
   */
  const totals = rows.map((r) => r.total);
  const lo = Math.min(...totals);
  const hi = Math.max(...totals);
  const delta = prev.total > 0 ? ((last.total - prev.total) / prev.total) * 100 : null;
  const inRange = last.total >= lo && last.total <= hi;
  const band = hi > lo ? Math.round(((last.total - lo) / (hi - lo)) * 100) : 50;

  return (
    <section className="hero">
      <div className="sec-head">
        <span className="eyebrow">Trend</span>
        <h2>검색 유입 추세</h2>
      </div>

      <div className="hero-kpis">
        <div className="hero-kpi">
          {/*
           * "최근 주" 가 위 요약의 "이번 주" 와 다르다는 것을 라벨에 박는다.
           * 요약은 진행 중인 주를 잘라 쓰고, 여기는 **끝난 주**만 쓴다.
           * 한 화면에 클릭 숫자가 둘 뜨는데 라벨이 같으면 모순으로 읽힌다.
           */}
          <span className="hero-kpi-label">마지막 완료 주 클릭</span>
          <b className="hero-kpi-value">{nf(last.total)}</b>
          <span className={`hero-kpi-delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}`}>
            {delta === null
              ? '전주 없음'
              : `전주 대비 ${delta > 0 ? '+' : ''}${delta.toFixed(1)}%`}
          </span>
        </div>
        {keys.map((k) => (
          <div className="hero-kpi" key={k.key}>
            <span className="hero-kpi-label">
              <i className="hero-dot" style={{ background: k.hex }} aria-hidden="true" />
              {k.name}
            </span>
            <b className="hero-kpi-value">{nf(last[k.key])}</b>
            <span className="hero-kpi-delta">
              {last.total > 0 ? `${Math.round((last[k.key] / last.total) * 100)}%` : '—'}
            </span>
          </div>
        ))}
        <div className="hero-kpi">
          <span className="hero-kpi-label">{rows.length}주 범위 내 위치</span>
          <b className="hero-kpi-value">{band}%</b>
          <span className="hero-kpi-delta">
            {nf(lo)}~{nf(hi)}
          </span>
        </div>
      </div>

      <div className="hero-ctrl">
        <div className="seg" role="group" aria-label="쌓는 기준">
          <button
            type="button"
            aria-pressed={stack === 'surface'}
            onClick={() => setStack('surface')}
          >
            노출 면별
          </button>
          <button
            type="button"
            aria-pressed={stack === 'service'}
            onClick={() => setStack('service')}
          >
            서비스별
          </button>
        </div>
        <div className="seg" role="group" aria-label="기간">
          {WINDOWS.map((w) => (
            <button
              key={w.key}
              type="button"
              aria-pressed={weeks === w.key}
              onClick={() => setWeeks(w.key)}
              disabled={w.key > 0 && history.length < w.key}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      <div className="panel hero-chart">
        <ResponsiveContainer width="100%" height={300}>
          <AreaChart data={rows} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
            <CartesianGrid stroke={t.grid} vertical={false} />
            <XAxis dataKey="week" {...axisProps(t)} interval="preserveStartEnd" minTickGap={28} />
            <YAxis {...axisProps(t)} tickFormatter={compact} width={52} />
            <Tooltip
              {...tooltipProps(t, 'line')}
              formatter={(v, name) => [nf(v), name]}
              labelFormatter={(l) => `주 종료 ${l}`}
            />
            {keys.map((k) => (
              <Area
                key={k.key}
                type="monotone"
                dataKey={k.key}
                name={k.name}
                stackId="1"
                stroke={k.hex}
                fill={k.hex}
                fillOpacity={0.22}
                strokeWidth={2}
                animationDuration={t.motion}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <p className="sec-note hero-note">
        쌓은 높이가 <b>전체 클릭</b>입니다. {fmtDate(rows[0].weekEnd)} 이후{' '}
        {rows.length}주 — <b>완료된 주만</b> 들어갑니다. 위 「검색 유입 현황」은 진행
        중인 이번 주를 잘라 비교한 것이라 숫자가 다릅니다.{' '}
        {inRange && Math.abs(delta ?? 0) > 20 && (
          <>
            전주 대비 {delta > 0 ? '+' : ''}
            {delta.toFixed(0)}% 지만 <b>{rows.length}주 범위 안</b>입니다 — Discover 는
            주마다 크게 출렁여 증감만으로는 판단이 어긋납니다.{' '}
          </>
        )}
        서비스별 수치와 지표는 아래에 있습니다.
      </p>
    </section>
  );
}
