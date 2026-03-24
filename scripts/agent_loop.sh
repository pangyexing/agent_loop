#!/bin/bash
# ============================================================
# Agent Loop — 通用自动迭代 Pipeline
#
# 灵感来源: Anthropic C Compiler Agent Teams
# https://www.anthropic.com/engineering/building-c-compiler
#
# 用法: bash scripts/agent_loop.sh [options]
#   --skip-build    跳过初始构建
#   --no-commit     不自动 git commit
#   --dry-run       只显示任务列表，不执行
# ============================================================

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$ROOT_DIR"

# 解析参数
SKIP_BUILD=false
NO_COMMIT=false
DRY_RUN=false
for arg in "$@"; do
    case "$arg" in
        --skip-build) SKIP_BUILD=true ;;
        --no-commit)  NO_COMMIT=true ;;
        --dry-run)    DRY_RUN=true ;;
    esac
done

# 从 config.json 读取配置
CONFIG="$ROOT_DIR/config.json"
PROJECT_NAME=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).project.name || 'project'")
PROJECT_DIR=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).project.dir || '.'")
MODEL=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).agent.model || 'claude-sonnet-4-6'")
EFFORT=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).agent.effort || 'high'")

LOGDIR="$ROOT_DIR/agent_logs"
TASK_MGR="node $SCRIPT_DIR/task_manager.js"

mkdir -p "$LOGDIR"

echo "============================================"
echo "  Agent Loop Pipeline"
echo "  项目: $PROJECT_NAME"
echo "  模型: $MODEL (effort: $EFFORT)"
echo "  时间: $(date '+%Y-%m-%d %H:%M:%S')"
echo "============================================"
echo ""

# 初始化 tasks 目录
$TASK_MGR init 2>/dev/null || true

# Dry run 模式
if [ "$DRY_RUN" = true ]; then
    $TASK_MGR list
    exit 0
fi

# 确保服务器运行
if [ "$SKIP_BUILD" = false ]; then
    echo "检查预览服务器..."
    if ! bash "$SCRIPT_DIR/build.sh" --check 2>/dev/null; then
        echo "服务器未运行，启动构建..."
        bash "$SCRIPT_DIR/build.sh"
    else
        echo "服务器已就绪"
    fi
    echo ""
fi

# 统计初始状态
$TASK_MGR list
echo ""

COMPLETED_COUNT=0
BLOCKED_COUNT=0
FAILED_COUNT=0
START_TIME=$(date +%s)

while true; do
    # 取下一个 pending 任务
    TASK=$($TASK_MGR next 2>/dev/null) || {
        echo ""
        echo "============================================"
        echo "  所有任务已处理完毕！"
        echo "  完成: $COMPLETED_COUNT | 阻塞: $BLOCKED_COUNT | 失败: $FAILED_COUNT"
        ELAPSED=$(( $(date +%s) - START_TIME ))
        echo "  耗时: $((ELAPSED / 60))m $((ELAPSED % 60))s"
        echo "============================================"
        break
    }

    # 提取任务字段
    TASK_ID=$(echo "$TASK" | node -p "JSON.parse(require('fs').readFileSync('/dev/stdin','utf8')).id")
    TASK_TITLE=$(echo "$TASK" | node -p "JSON.parse(require('fs').readFileSync('/dev/stdin','utf8')).title")
    TASK_SCENE=$(echo "$TASK" | node -p "JSON.parse(require('fs').readFileSync('/dev/stdin','utf8')).scene || 'default'")
    TASK_PRIORITY=$(echo "$TASK" | node -p "JSON.parse(require('fs').readFileSync('/dev/stdin','utf8')).priority")

    TIMESTAMP=$(date '+%H%M%S')
    LOGFILE="$LOGDIR/${TASK_ID}_${TIMESTAMP}.log"

    echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
    echo "  任务: [$TASK_PRIORITY] $TASK_ID"
    echo "  标题: $TASK_TITLE"
    echo "  场景: $TASK_SCENE"
    echo "  时间: $(date '+%H:%M:%S')"
    echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

    # 锁定任务
    $TASK_MGR lock "$TASK_ID"

    # 生成 prompt: 读取模板并注入任务
    PROMPT_TEMPLATE="$ROOT_DIR/agent_prompt.md"
    if [ ! -f "$PROMPT_TEMPLATE" ]; then
        echo "❌ 缺少 agent_prompt.md"
        exit 1
    fi

    PROMPT=$(node -e "
        const fs = require('fs');
        let template = fs.readFileSync('$PROMPT_TEMPLATE', 'utf8');
        const task = $TASK;
        template = template.replace('{TASK_JSON}', JSON.stringify(task, null, 2));
        template = template.replace(/{TASK_ID}/g, task.id);
        template = template.replace(/{SCENE}/g, task.scene || 'default');
        template = template.replace(/{PROJECT_DIR}/g, '$PROJECT_DIR');
        console.log(template);
    ")

    # 启动 Claude Code session
    echo "  启动 Claude Code agent..."
    (cd "$PROJECT_DIR" && claude --dangerously-skip-permissions \
           -p "$PROMPT" \
           --model "$MODEL" \
           --effort "$EFFORT" \
    ) &> "$LOGFILE" || true

    # 判断结果 — 先检测 rate limit
    if grep -qi "hit your limit\|rate limit\|too many requests\|Execution error" "$LOGFILE" && \
       ! grep -q "TASK_COMPLETE" "$LOGFILE"; then
        echo "  ⏸️  API 限额，不计入失败次数，等待 30 分钟..."
        # 恢复任务状态为 pending（lock 时已改为 in_progress）
        node -e "
            const fs = require('fs');
            const p = '$ROOT_DIR/tasks/pending.json';
            const tasks = JSON.parse(fs.readFileSync(p,'utf8'));
            const t = tasks.find(x => x.id === '$TASK_ID');
            if (t) { t.status = 'pending'; delete t.started_at; }
            fs.writeFileSync(p, JSON.stringify(tasks, null, 2));
        "
        sleep 1800
        continue
    fi

    if grep -q "TASK_COMPLETE" "$LOGFILE"; then
        echo "  ✅ 任务完成"

        if [ "$NO_COMMIT" = false ]; then
            cd "$PROJECT_DIR"
            if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
                git add -A
                git commit -m "$(cat <<EOF
feat: $TASK_TITLE

Auto-improved by agent pipeline
Task: $TASK_ID
Priority: $TASK_PRIORITY
EOF
                )" || true
                HASH=$(git rev-parse --short HEAD 2>/dev/null || echo "no-hash")
                echo "  📦 commit: $HASH"
            else
                HASH="no-changes"
                echo "  (无代码变更)"
            fi
            cd "$ROOT_DIR"
        else
            HASH="no-commit"
        fi

        $TASK_MGR complete "$TASK_ID" "${HASH:-done}"
        COMPLETED_COUNT=$((COMPLETED_COUNT + 1))

    elif grep -q "TASK_BLOCKED" "$LOGFILE"; then
        REASON=$(grep "TASK_BLOCKED:" "$LOGFILE" | head -1 | sed 's/.*TASK_BLOCKED: //')
        $TASK_MGR block "$TASK_ID" "$REASON"
        BLOCKED_COUNT=$((BLOCKED_COUNT + 1))
        echo "  ⚠️  阻塞: $REASON"

    else
        $TASK_MGR fail "$TASK_ID"
        FAILED_COUNT=$((FAILED_COUNT + 1))
        echo "  ❌ 失败 (详见 $LOGFILE)"
    fi

    echo ""

    # 每完成一个任务后重新构建
    if [ "$SKIP_BUILD" = false ]; then
        echo "  重新构建..."
        bash "$SCRIPT_DIR/build.sh" 2>&1 | tail -3
        echo ""
    fi
done

echo ""
echo "Pipeline 结束: $(date '+%Y-%m-%d %H:%M:%S')"
echo ""
$TASK_MGR list
