/**
 * 봇 목록 — **단일 출처**.
 *
 * `collect-audit.mjs` 가 65KB 까지 커져 목록을 찾으려면 한참 스크롤해야 했다.
 * 봇 편입은 **수집 로직과 무관하게** 자주 생기는 일이라 따로 둔다.
 *
 * 서비스 쪽 정책 문서(dsstore `SEO.md`)가 이 목록을 베껴 두지 않고 분류와 판단
 * 기준만 적는 것도 같은 이유다 — 양쪽에 적으면 한쪽만 고쳐진다.
 *
 * 봇을 더하거나 뺄 때 보는 곳
 *   - 분류(`search`/`ai`/`training`/`share`)가 그 봇의 기대값을 정한다
 *   - `geo` 는 GEO 축 배점, `seo` 는 SEO 축 검색봇 항목
 *   - `appliesTo` 는 그 서비스에서만 기대가 서게 한다 (예: 구글 쇼핑 봇)
 */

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
export const BOT_GROUPS = [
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
