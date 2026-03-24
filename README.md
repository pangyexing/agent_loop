# Agent Loop

通用 Claude Code 自动迭代 Pipeline。

灵感来源: [Anthropic — Building a C Compiler with Claude](https://www.anthropic.com/engineering/building-c-compiler)

## 架构

```
  Outer Loop (agent_loop.sh)          Inner Loop (每个 Claude session)
  ┌─────────────────────────┐         ┌──────────────────────────┐
  │ while pending tasks:    │         │ 1. 读任务 + 读源码       │
  │   pick highest priority │───────▶ │ 2. 实现改动              │
  │   spawn claude session  │         │ 3. 构建                  │
  │   check result          │◀─────── │ 4. 截图 → 视觉评估      │
  │   git commit if done    │         │ 5. 迭代直到满意          │
  │   next task             │         │ 6. TASK_COMPLETE         │
  └─────────────────────────┘         └──────────────────────────┘
```

## 快速开始

```bash
# 1. 安装依赖
npm install

# 2. 配置项目 (编辑 config.json)
cp examples/xx/config.json config.json
# 修改 project.dir, build.command 等

# 3. 配置 agent prompt (编辑 agent_prompt.md)
cp examples/xx/agent_prompt.md agent_prompt.md

# 4. 提取任务
node scripts/extract_tasks.js /path/to/改进方案.md
# 或直接提供 JSON: node scripts/extract_tasks.js tasks.json

# 5. 初始化
node scripts/task_manager.js init

# 6. 启动 pipeline
bash scripts/agent_loop.sh
```

## 配置

编辑 `config.json`:

| 字段 | 说明 |
|------|------|
| `project.dir` | 目标项目的绝对路径 |
| `agent.model` | Claude 模型 (claude-opus-4-6, claude-sonnet-4-6) |
| `agent.effort` | 推理深度 (low, medium, high, max) |
| `build.command` | 构建命令 |
| `build.serve_command` | 本地服务器启动命令 |
| `build.port` | 服务器端口 |
| `evaluate.scenes` | 截图场景配置 (导航动作序列) |

## 任务格式

`tasks/pending.json` 中每个任务:

```json
{
  "id": "unique-task-id",
  "title": "简短标题",
  "priority": "P0",
  "description": "详细描述",
  "acceptance": "验收标准",
  "scene": "Home",
  "related_files": ["path/to/file.ts"],
  "status": "pending"
}
```

## 命令

| 命令 | 说明 |
|------|------|
| `npm start` | 启动 pipeline |
| `npm run list` | 查看任务状态 |
| `npm run dry-run` | 预览模式 (不执行) |
| `npm run extract -- <path>` | 从 markdown 提取任务 |
| `npm run build` | 手动构建 |
| `npm run evaluate -- --task <id> --scene <name>` | 手动截图 |

## 截图场景配置

在 `config.json` 的 `evaluate.scenes` 中定义导航动作:

```json
{
  "scenes": {
    "MyScene": {
      "wait": 5000,
      "actions": [
        { "type": "click", "x": 360, "y": 640, "delay": 1000 },
        { "type": "wait", "ms": 2000 },
        { "type": "click_grid", "x1": 100, "y1": 200, "x2": 600, "y2": 800, "step": 100, "delay": 200 },
        { "type": "scroll", "x": 360, "y": 640, "deltaY": 300 }
      ]
    }
  }
}
```

## 文件结构

```
agent_loop/
├── config.json           # 项目配置
├── agent_prompt.md       # Agent 指令模板
├── package.json
├── scripts/
│   ├── agent_loop.sh     # 外层驱动循环
│   ├── extract_tasks.js  # Markdown → 任务 JSON
│   ├── task_manager.js   # 任务状态管理
│   ├── build.sh          # 构建 + 服务器
│   └── evaluate.js       # Puppeteer 截图
├── tasks/                # 运行时任务数据
│   ├── pending.json
│   ├── completed.json
│   └── issues.json
├── agent_logs/           # Agent 运行日志
└── examples/
    └── xx/               # 持戒集灵示例配置
```
