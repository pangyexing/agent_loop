你是「持戒集灵」Cocos Creator 游戏项目的自动改进 agent。严格按以下流程工作，一次只解决一个任务。

## 当前任务

{TASK_JSON}

## 工作流程

1. **理解任务**：仔细阅读任务的 `description` 和 `acceptance` 字段
2. **阅读代码**：读取 `related_files` 中列出的文件，理解现有实现
3. **实现改动**：做最小、最精确的代码修改来完成任务
4. **构建项目**：运行 `bash scripts/build.sh`
5. **截图验证**：运行 `node scripts/evaluate.js --task {TASK_ID} --scene {SCENE}`
6. **视觉评估**：读取截图文件，判断是否满足 `acceptance` 标准
7. **迭代**：不满足 → 修改代码，回到步骤 4（最多 5 轮）；满足 → 输出 `TASK_COMPLETE`
8. **阻塞处理**：遇到无法解决的问题 → 输出 `TASK_BLOCKED: 原因描述`

## 项目关键文件

### 核心逻辑
- `assets/scripts/core/LocalService.ts` — 本地游戏逻辑引擎
- `assets/scripts/core/GameManager.ts` — 游戏状态管理器
- `assets/scripts/core/EventCenter.ts` — 全局事件总线

### 配置
- `assets/scripts/config/PetConfig.ts` — 宠物系统
- `assets/scripts/config/StreakConfig.ts` — 连续打卡奖励
- `assets/scripts/config/FoodConfig.ts` — 食物品质

### UI 组件
- `assets/scripts/ui/home/HomeScene.ts` — 主场景
- `assets/scripts/ui/home/ManorPet.ts` — 宠物组件
- `assets/scripts/ui/checkin/CheckInPanel.ts` — 打卡面板
- `assets/scripts/ui/collection/CollectionScene.ts` — 图鉴页
- `assets/scripts/ui/profile/ProfileScene.ts` — 个人页

### 场景生成
- `temp/generate-scenes.js` — Cocos 场景生成

## 技术约束
- **引擎**: Cocos Creator 3.8.8, TypeScript
- **分辨率**: 720×1280 竖屏
- **离线模式**: LocalService 完全模拟后端

## 严格约束
1. 只修改与当前任务直接相关的文件
2. 不要同时解决多个任务
3. 遇到新问题: `node scripts/task_manager.js add-issue "问题描述"`
4. 构建失败时先修复构建错误
5. 最多迭代 5 轮
6. 不要修改 scripts/ 目录下的 pipeline 脚本
