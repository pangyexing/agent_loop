#!/usr/bin/env node
/**
 * 通用任务状态管理器
 *
 * 用法:
 *   node scripts/task_manager.js lock <id>
 *   node scripts/task_manager.js complete <id> <commit_hash>
 *   node scripts/task_manager.js block <id> <reason>
 *   node scripts/task_manager.js fail <id>
 *   node scripts/task_manager.js add-issue <description>
 *   node scripts/task_manager.js list
 *   node scripts/task_manager.js next              # 输出下一个待处理任务 JSON
 *   node scripts/task_manager.js init              # 初始化 tasks 目录
 *   node scripts/task_manager.js reset [id|--all]  # 重置 blocked 任务为 pending
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));

const TASKS_DIR = path.join(ROOT, config.tasks?.dir || 'tasks');
const PENDING_PATH = path.join(TASKS_DIR, 'pending.json');
const COMPLETED_PATH = path.join(TASKS_DIR, 'completed.json');
const ISSUES_PATH = path.join(TASKS_DIR, 'issues.json');

const MAX_RETRIES = config.agent?.max_retries || 3;
const PRIORITIES = config.tasks?.priorities || ['P0', 'P1', 'P2', 'P3'];

function readJSON(filepath) {
    if (!fs.existsSync(filepath)) return [];
    return JSON.parse(fs.readFileSync(filepath, 'utf8'));
}

function writeJSON(filepath, data) {
    fs.writeFileSync(filepath, JSON.stringify(data, null, 2), 'utf8');
}

const [,, command, ...args] = process.argv;

if (!command) {
    console.error('用法: node scripts/task_manager.js <command> [args]');
    console.error('命令: lock, complete, block, fail, add-issue, list, next, init');
    process.exit(1);
}

switch (command) {
    case 'init': {
        if (!fs.existsSync(TASKS_DIR)) {
            fs.mkdirSync(TASKS_DIR, { recursive: true });
        }
        if (!fs.existsSync(COMPLETED_PATH)) writeJSON(COMPLETED_PATH, []);
        if (!fs.existsSync(ISSUES_PATH)) writeJSON(ISSUES_PATH, []);
        console.log(`✅ 初始化完成: ${TASKS_DIR}`);
        break;
    }

    case 'next': {
        const pending = readJSON(PENDING_PATH);
        let next = null;
        for (const pri of PRIORITIES) {
            next = pending.find(x => x.status === 'pending' && x.priority === pri);
            if (next) break;
        }
        if (next) {
            console.log(JSON.stringify(next));
        } else {
            process.exit(1);
        }
        break;
    }

    case 'lock': {
        const id = args[0];
        const pending = readJSON(PENDING_PATH);
        const task = pending.find(t => t.id === id);
        if (!task) { console.error(`任务不存在: ${id}`); process.exit(1); }
        task.status = 'in_progress';
        task.started_at = new Date().toISOString();
        writeJSON(PENDING_PATH, pending);
        console.log(`🔒 锁定: ${id}`);
        break;
    }

    case 'complete': {
        const id = args[0];
        const hash = args[1];
        const pending = readJSON(PENDING_PATH);
        const completed = readJSON(COMPLETED_PATH);
        const idx = pending.findIndex(t => t.id === id);
        if (idx === -1) { console.error(`任务不存在: ${id}`); process.exit(1); }
        const task = pending.splice(idx, 1)[0];
        task.status = 'completed';
        task.commit_hash = hash;
        task.completed_at = new Date().toISOString();
        completed.push(task);
        writeJSON(PENDING_PATH, pending);
        writeJSON(COMPLETED_PATH, completed);
        console.log(`✅ 完成: ${id} → ${hash}`);
        break;
    }

    case 'block': {
        const id = args[0];
        const reason = args.slice(1).join(' ');
        const pending = readJSON(PENDING_PATH);
        const issues = readJSON(ISSUES_PATH);
        const task = pending.find(t => t.id === id);
        if (!task) { console.error(`任务不存在: ${id}`); process.exit(1); }
        task.status = 'blocked';
        task.block_reason = reason;
        task.blocked_at = new Date().toISOString();
        writeJSON(PENDING_PATH, pending);
        issues.push({
            task_id: id,
            type: 'blocked',
            description: reason,
            created_at: new Date().toISOString()
        });
        writeJSON(ISSUES_PATH, issues);
        console.log(`⚠️  阻塞: ${id} — ${reason}`);
        break;
    }

    case 'fail': {
        const id = args[0];
        const pending = readJSON(PENDING_PATH);
        const issues = readJSON(ISSUES_PATH);
        const task = pending.find(t => t.id === id);
        if (!task) { console.error(`任务不存在: ${id}`); process.exit(1); }
        task.retry_count = (task.retry_count || 0) + 1;
        if (task.retry_count >= MAX_RETRIES) {
            task.status = 'blocked';
            task.block_reason = `超过最大重试次数 (${task.retry_count})`;
            issues.push({
                task_id: id,
                type: 'max_retries',
                description: `任务 ${id} 重试 ${task.retry_count} 次后失败`,
                created_at: new Date().toISOString()
            });
            writeJSON(ISSUES_PATH, issues);
            console.log(`❌ 超过重试上限: ${id} (${task.retry_count} 次)`);
        } else {
            task.status = 'pending';
            console.log(`🔄 重试: ${id} (第 ${task.retry_count} 次失败)`);
        }
        writeJSON(PENDING_PATH, pending);
        break;
    }

    case 'add-issue': {
        const description = args.join(' ');
        const pending = readJSON(PENDING_PATH);
        const issues = readJSON(ISSUES_PATH);
        const issue = {
            id: `issue-${Date.now()}`,
            type: 'discovered',
            description,
            created_at: new Date().toISOString()
        };
        issues.push(issue);
        writeJSON(ISSUES_PATH, issues);
        pending.push({
            id: issue.id,
            title: description.substring(0, 50),
            priority: PRIORITIES[PRIORITIES.length - 1],
            section: '开发中发现',
            description,
            acceptance: '问题已解决',
            scene: 'default',
            related_files: [],
            status: 'pending',
            retry_count: 0,
            created_at: new Date().toISOString()
        });
        writeJSON(PENDING_PATH, pending);
        console.log(`📝 新增问题: ${description}`);
        break;
    }

    case 'reset': {
        const id = args[0];
        const pending = readJSON(PENDING_PATH);
        let count = 0;
        for (const task of pending) {
            if (task.status === 'blocked' && (id === '--all' || task.id === id)) {
                task.status = 'pending';
                task.retry_count = 0;
                delete task.block_reason;
                delete task.blocked_at;
                delete task.started_at;
                count++;
            }
        }
        writeJSON(PENDING_PATH, pending);
        console.log(`🔄 已重置 ${count} 个任务`);
        break;
    }

    case 'list': {
        const pending = readJSON(PENDING_PATH);
        const completed = readJSON(COMPLETED_PATH);
        const issues = readJSON(ISSUES_PATH);
        const statusCounts = {};
        for (const t of pending) {
            statusCounts[t.status] = (statusCounts[t.status] || 0) + 1;
        }
        console.log('=== 任务概览 ===');
        console.log(`Pending:     ${statusCounts['pending'] || 0}`);
        console.log(`In Progress: ${statusCounts['in_progress'] || 0}`);
        console.log(`Blocked:     ${statusCounts['blocked'] || 0}`);
        console.log(`Completed:   ${completed.length}`);
        console.log(`Issues:      ${issues.length}`);
        console.log('');
        const pendingTasks = pending.filter(t => t.status === 'pending');
        if (pendingTasks.length > 0) {
            console.log('--- 待处理 (按优先级) ---');
            for (const pri of PRIORITIES) {
                const group = pendingTasks.filter(t => t.priority === pri);
                for (const t of group) {
                    console.log(`  [${t.priority}] ${t.id}: ${t.title}`);
                }
            }
        }
        if (completed.length > 0) {
            console.log('');
            console.log('--- 最近完成 ---');
            completed.slice(-5).forEach(t => {
                console.log(`  ✅ ${t.id}: ${t.title} (${t.commit_hash})`);
            });
        }
        break;
    }

    default:
        console.error(`未知命令: ${command}`);
        process.exit(1);
}
