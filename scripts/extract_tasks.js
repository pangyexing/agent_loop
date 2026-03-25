#!/usr/bin/env node
/**
 * 通用任务提取器 — 从 Markdown 改进方案中提取原子级任务
 *
 * 用法:
 *   node scripts/extract_tasks.js <markdown_path>
 *   node scripts/extract_tasks.js <markdown_path> --dry-run   # 只预览不写文件
 *
 * Markdown 格式要求:
 *   - 用 ## 标题划分改进大类
 *   - 用编号列表 (1. **标题**: 描述) 列出具体改进项
 *   - 可选: 包含优先级表格 (| 优先级 | 改进项 | ...)
 *
 * 也可以直接提供 JSON 任务文件:
 *   node scripts/extract_tasks.js tasks.json
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const TASKS_DIR = path.join(ROOT, config.tasks?.dir || 'tasks');
const PRIORITIES = config.tasks?.priorities || ['P0', 'P1', 'P2', 'P3'];

const inputPath = process.argv[2];
const dryRun = process.argv.includes('--dry-run');

if (!inputPath) {
    console.error('用法: node scripts/extract_tasks.js <markdown_or_json_path> [--dry-run]');
    process.exit(1);
}

const content = fs.readFileSync(inputPath, 'utf8');

// 如果输入是 JSON，直接使用
if (inputPath.endsWith('.json')) {
    const tasks = JSON.parse(content).map(t => ({
        ...t,
        status: t.status || 'pending',
        retry_count: t.retry_count || 0,
        created_at: t.created_at || new Date().toISOString()
    }));
    outputTasks(tasks);
    process.exit(0);
}

// ============ Markdown 解析 ============

// Step 1: 提取优先级映射（从表格中）
const priorityMap = {};
const tableRegex = /\|\s*(P\d)\s*\|\s*(.+?)\s*\|/g;
let match;
while ((match = tableRegex.exec(content)) !== null) {
    const priority = match[1];
    const item = match[2].replace(/\*\*/g, '').trim();
    // 从改进项名称中提取关键词
    const keywords = item.split(/[（(+、,，]/);
    keywords.forEach(kw => {
        const clean = kw.replace(/[）)]/g, '').trim();
        if (clean.length >= 2) {
            priorityMap[clean] = priority;
        }
    });
}

// ID 前缀到优先级的映射（适用于 C-01, H-01, M-01, L-01 格式）
const ID_PREFIX_PRIORITY = {
    'C': 'P0',   // Critical
    'H': 'P1',   // High
    'M': 'P2',   // Medium
    'L': 'P3',   // Low
};

// Step 2: 按 ## 标题分节
const sections = [];
const sectionRegex = /^## (.+)$/gm;
let lastIdx = 0;
let lastTitle = '';
const sectionMatches = [];

while ((match = sectionRegex.exec(content)) !== null) {
    if (lastTitle) {
        sectionMatches.push({
            title: lastTitle,
            body: content.substring(lastIdx, match.index)
        });
    }
    lastTitle = match[1];
    lastIdx = match.index + match[0].length;
}
if (lastTitle) {
    sectionMatches.push({
        title: lastTitle,
        body: content.substring(lastIdx)
    });
}

// Step 3: 从每个 section 提取任务
const tasks = [];
let taskOrder = 0;

for (const section of sectionMatches) {
    // 跳过纯诊断/总览/附录/优先级建议章节
    if (/总体诊断|实施优先级|修复优先级|统计总览|附/.test(section.title)) continue;

    // 确定 section 优先级
    let sectionPriority = PRIORITIES[PRIORITIES.length - 1]; // 默认最低
    for (const [keyword, pri] of Object.entries(priorityMap)) {
        if (section.title.includes(keyword) || section.body.substring(0, 200).includes(keyword)) {
            if (PRIORITIES.indexOf(pri) < PRIORITIES.indexOf(sectionPriority)) {
                sectionPriority = pri;
            }
        }
    }

    // === 模式 A: ### ID Title 格式（如 ### C-01 标题） ===
    // 按 ### 拆分子章节
    const subSectionRegex = /^### ([A-Z])-(\d+)\s+(.+)$/gm;
    let subMatch;
    const subSections = [];
    while ((subMatch = subSectionRegex.exec(section.body)) !== null) {
        subSections.push({
            prefix: subMatch[1],
            num: subMatch[2],
            title: subMatch[3].trim(),
            startIdx: subMatch.index + subMatch[0].length
        });
    }
    // 获取每个子章节的 body
    for (let i = 0; i < subSections.length; i++) {
        const start = subSections[i].startIdx;
        const end = i + 1 < subSections.length
            ? section.body.indexOf(`### ${subSections[i + 1].prefix}-${subSections[i + 1].num}`, start)
            : section.body.length;
        subSections[i].body = section.body.substring(start, end);
    }

    for (const sub of subSections) {
        const id = `${sub.prefix}-${sub.num}`.toLowerCase();
        const priority = ID_PREFIX_PRIORITY[sub.prefix] || sectionPriority;

        // 提取 bullet 字段
        const fields = {};
        const bulletRegex = /^- \*\*(.+?)\*\*[：:]\s*(.+)/gm;
        let bMatch;
        while ((bMatch = bulletRegex.exec(sub.body)) !== null) {
            fields[bMatch[1].trim()] = bMatch[2].trim();
        }

        const description = fields['描述'] || sub.title;
        const relatedFiles = fields['文件']
            ? fields['文件'].split(/[,，]/).map(f => f.replace(/`/g, '').trim()).filter(Boolean)
            : [];
        const impact = fields['影响'] || '';

        // 根据文件路径推断场景
        const scene = guessScene(relatedFiles);

        tasks.push({
            id,
            title: sub.title,
            priority,
            section: section.title,
            description: impact ? `${description}（影响: ${impact}）` : description,
            acceptance: `${id.toUpperCase()} ${sub.title}修复完成，验证通过`,
            scene,
            related_files: relatedFiles,
            status: 'pending',
            retry_count: 0,
            order: taskOrder++,
            created_at: new Date().toISOString()
        });
    }

    // === 模式 B: 编号列表 "1. **标题**: 描述" ===
    const itemRegex = /^\d+\.\s+\*\*(.+?)\*\*[：:]\s*(.+)/gm;
    let itemMatch;
    while ((itemMatch = itemRegex.exec(section.body)) !== null) {
        const title = itemMatch[1].trim();
        const description = itemMatch[2].trim();

        // 生成 ID: section关键词-title关键词
        const sectionKey = section.title
            .replace(/[一二三四五六七八九十]+、/, '')
            .replace(/[（(].+?[）)]/, '')
            .trim()
            .substring(0, 10);
        const titleKey = title
            .replace(/[^\w\u4e00-\u9fff]/g, '-')
            .substring(0, 20);
        const id = `${toSlug(sectionKey)}-${toSlug(titleKey)}`.toLowerCase();

        // 避免与模式 A 重复
        if (tasks.some(t => t.id === id)) continue;

        tasks.push({
            id,
            title,
            priority: sectionPriority,
            section: section.title,
            description,
            acceptance: `${title}功能实现完成，截图可验证`,
            scene: 'default',
            related_files: [],
            status: 'pending',
            retry_count: 0,
            order: taskOrder++,
            created_at: new Date().toISOString()
        });
    }

    // === 模式 C: 表格行作为任务 ===
    const tableRowRegex = /^\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*(.+?)\s*\|$/gm;
    let tableMatch;
    let isFirstRow = true;
    while ((tableMatch = tableRowRegex.exec(section.body)) !== null) {
        const col1 = tableMatch[1].replace(/\*\*/g, '').trim();
        const col3 = tableMatch[3].replace(/\*\*/g, '').trim();

        // 跳过表头和分隔行
        if (col1.includes('---') || col1 === '问题' || col1 === '系统' ||
            col1 === '优先级' || col1 === '维度' || col1 === '严重程度') {
            isFirstRow = false;
            continue;
        }
        if (isFirstRow) { isFirstRow = false; continue; }

        const id = `${toSlug(section.title.substring(0, 10))}-${toSlug(col1.substring(0, 20))}`.toLowerCase();

        // 避免与其他模式重复
        if (tasks.some(t => t.id === id)) continue;

        tasks.push({
            id,
            title: col1,
            priority: sectionPriority,
            section: section.title,
            description: `${col1}: ${col3}`,
            acceptance: `${col1}优化完成`,
            scene: 'default',
            related_files: [],
            status: 'pending',
            retry_count: 0,
            order: taskOrder++,
            created_at: new Date().toISOString()
        });
    }
}

outputTasks(tasks);

// ============ 工具函数 ============

function guessScene(files) {
    const joined = files.join(' ').toLowerCase();
    if (/checkin/.test(joined)) return 'CheckIn';
    if (/collection/.test(joined)) return 'Collection';
    if (/profile|achievement|vowmanage/.test(joined)) return 'Profile';
    if (/home|manor/.test(joined)) return 'Home';
    if (/pet|feed|hatch/.test(joined)) return 'Manor';
    if (/social|rank|friend/.test(joined)) return 'Home';
    return 'default';
}

function toSlug(str) {
    return str
        .replace(/[^\w\u4e00-\u9fff-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .substring(0, 30);
}

function outputTasks(tasks) {
    // 按优先级排序
    tasks.sort((a, b) => {
        const pa = PRIORITIES.indexOf(a.priority);
        const pb = PRIORITIES.indexOf(b.priority);
        if (pa !== pb) return pa - pb;
        return (a.order || 0) - (b.order || 0);
    });

    if (dryRun) {
        console.log('=== Dry Run ===\n');
        for (const t of tasks) {
            console.log(`[${t.priority}] ${t.id}: ${t.title}`);
        }
        console.log(`\n共 ${tasks.length} 个任务`);
        return;
    }

    if (!fs.existsSync(TASKS_DIR)) {
        fs.mkdirSync(TASKS_DIR, { recursive: true });
    }

    const outPath = path.join(TASKS_DIR, 'pending.json');
    fs.writeFileSync(outPath, JSON.stringify(tasks, null, 2), 'utf8');

    const byPriority = {};
    for (const t of tasks) {
        byPriority[t.priority] = (byPriority[t.priority] || 0) + 1;
    }

    console.log(`✅ 提取了 ${tasks.length} 个任务`);
    for (const pri of PRIORITIES) {
        if (byPriority[pri]) {
            console.log(`   ${pri}: ${byPriority[pri]} 个`);
        }
    }
    console.log(`\n输出: ${outPath}`);
}
