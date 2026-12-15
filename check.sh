#!/usr/bin/env bash
# ds-seo-monitor 자동 갱신이 정상인지 한 번에 확인한다.
#   ./check.sh
set -u
B=https://dongascience-dev.github.io/ds-seo-monitor
API=https://api.github.com/repos/dongascience-dev/ds-seo-monitor/actions/runs

echo "사이트   $(curl -s -o /dev/null -w '%{http_code}' $B/)"

curl -s "$B/data/gsc-weekly.json" | python3 -c "
import json,sys,datetime
d=json.load(sys.stdin)
g=d['generatedAt'][:10]
today=datetime.date.today().isoformat()
print(f\"수집일   {g}  {'← 오늘, 정상' if g==today else '← 오늘이 아님. 확인 필요'}\")
print(f\"기준일   {d['dataThrough']}  (GSC 는 2~3일 지연되므로 정상)\")
"

echo
echo "최근 워크플로 실행"
curl -s "$API?per_page=5" | python3 -c "
import json,sys
for r in json.load(sys.stdin).get('workflow_runs',[]):
    print(f\"  {r['created_at'][:16].replace('T',' ')}  {r['event']:<18} {r['conclusion'] or r['status']}\")
"
