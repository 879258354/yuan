#!/bin/bash
# 元（PC 版）全量功能盘点（只读）
ROOT="/mnt/e/项目目录/ai-workbench copy 12"
OUT="${1:-/tmp/yuan-inventory.txt}"
cd "$ROOT" || exit 1
exec >"$OUT" 2>&1

echo "========== 1. 仓库顶层 =========="
ls

echo
echo "========== 2. packages 结构 =========="
for d in packages/*/; do
  echo "--- $d"
  ls "$d" | head -20
done

echo
echo "========== 3. 代码规模（每个 feature/core/ext）=========="
for d in packages/core/*/ packages/features/*/ packages/extensions/*/; do
  n=$(find "$d" -name '*.ts' -not -path '*/node_modules/*' | wc -l)
  l=$(find "$d" -name '*.ts' -not -path '*/node_modules/*' -print0 | xargs -0 cat 2>/dev/null | wc -l)
  [ "$n" -gt 0 ] && printf '%-46s %3s files %7s lines\n' "$d" "$n" "$l"
done

echo
echo "========== 4. TUI 服务端路由 =========="
grep -oE "\"/api/[a-zA-Z0-9_/:.-]+\"" packages/tui/server.ts | sort -u | wc -l | xargs echo "api 路由数:"
grep -oE "\"/api/[a-zA-Z0-9_/:.-]+\"" packages/tui/server.ts | sort -u

echo
echo "========== 5. 前端页面（web/index.html 面板 id）=========="
grep -oE 'id="(page|view|panel)-[a-z-]+"' packages/tui/web/index.html | sort -u | head -40
echo "--- web/js 模块"
ls packages/tui/web/js 2>/dev/null

echo
echo "========== 6. 功能包（features）清单 =========="
ls packages/features
echo "--- core"
ls packages/core
echo "--- extensions"
ls packages/extensions

echo
echo "========== 7. 插件 / Skills =========="
echo "--- plugins"
ls plugins 2>/dev/null
echo "--- skills"
ls skills 2>/dev/null

echo
echo "========== 8. 数据目录结构 =========="
grep -n 'knowledge\|sessions\|yuan\|projects\|issues\|subagents\|tasks\|skills\|plugins' packages/core/data/src/paths.ts | head -40

echo
echo "========== 9. 工具注册（内置工具名）=========="
grep -roE 'name: "[a-z_]+"' packages/core/tools/src/*.ts 2>/dev/null | sed 's/.*name: //' | sort -u | tr '\n' ' '
echo

echo
echo "========== 10. 定时任务/同步/电脑控制 =========="
ls packages/features/scheduler/src 2>/dev/null
ls packages/features/sync/src 2>/dev/null | head -12
ls packages/features/computer/src 2>/dev/null | head -20
ls packages/features/computer/src/table 2>/dev/null

echo DONE
