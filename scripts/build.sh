#!/bin/bash
# ============================================================
# 通用构建 + 服务器管理脚本
# 从 config.json 读取配置
#
# 用法:
#   bash scripts/build.sh          # 构建 + 启动服务器
#   bash scripts/build.sh --check  # 仅检查服务器是否存活
#   bash scripts/build.sh --serve  # 仅启动服务器（跳过构建）
#   bash scripts/build.sh --stop   # 停止服务器
# ============================================================

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
CONFIG="$ROOT_DIR/config.json"

# 从 config.json 读取配置
PORT=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).build.port || 8080")
HEALTH_URL=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).build.health_check_url || 'http://127.0.0.1:8080'")
HEALTH_TIMEOUT=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).build.health_check_timeout || 30")
BUILD_CMD=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).build.command || 'echo no build configured'")
SERVE_CMD=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).build.serve_command || 'python3 -m http.server $PORT'")
SERVE_DIR=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).build.serve_dir || '.'")
PROJECT_DIR=$(node -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).project.dir || '.'")

wait_for_server() {
    for i in $(seq 1 "$HEALTH_TIMEOUT"); do
        if curl -s "$HEALTH_URL" > /dev/null 2>&1; then
            return 0
        fi
        sleep 1
    done
    return 1
}

ensure_server() {
    if curl -s "$HEALTH_URL" > /dev/null 2>&1; then
        echo "服务器已在运行 (port $PORT)"
        return 0
    fi

    echo "启动服务器..."
    lsof -ti :"$PORT" | xargs kill -9 2>/dev/null

    # 解析 serve_dir: 如果是相对路径则相对于 project_dir
    local dir="$SERVE_DIR"
    if [[ ! "$dir" = /* ]]; then
        dir="$PROJECT_DIR/$dir"
    fi

    cd "$dir" && eval "$SERVE_CMD" &

    if wait_for_server; then
        echo "服务器就绪 (port $PORT)"
        return 0
    else
        echo "服务器启动超时 (${HEALTH_TIMEOUT}s)"
        return 1
    fi
}

case "${1:-}" in
    --check)
        curl -s "$HEALTH_URL" > /dev/null 2>&1
        exit $?
        ;;
    --stop)
        lsof -ti :"$PORT" | xargs kill -9 2>/dev/null
        echo "服务器已停止 (port $PORT)"
        exit 0
        ;;
    --serve)
        ensure_server
        exit $?
        ;;
    *)
        echo "=== 构建中... ==="
        # 在项目目录下执行构建命令
        cd "$PROJECT_DIR" && eval "$BUILD_CMD" 2>&1 | tail -10
        BUILD_EXIT=${PIPESTATUS[0]:-$?}

        if [ "$BUILD_EXIT" -ne 0 ]; then
            echo "构建失败 (exit: $BUILD_EXIT)"
            exit 1
        fi

        echo "=== 构建完成 ==="
        ensure_server
        exit $?
        ;;
esac
