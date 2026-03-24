#!/usr/bin/env node
/**
 * 通用截图评估脚本
 * 从 config.json 读取场景配置，使用 Puppeteer 截图
 *
 * 用法: node scripts/evaluate.js --task <task_id> --scene <scene_name>
 * 输出: 截图文件路径 (stdout)
 */

const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));

// 解析命令行参数
const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
    const key = process.argv[i].replace('--', '');
    args[key] = process.argv[i + 1];
}

if (!args.task || !args.scene) {
    console.error('用法: node scripts/evaluate.js --task <task_id> --scene <scene_name>');
    const scenes = Object.keys(config.evaluate?.scenes || {});
    console.error(`可用场景: ${scenes.join(', ')}`);
    process.exit(1);
}

const evalConfig = config.evaluate || {};
const GAME_URL = evalConfig.url || 'http://127.0.0.1:8080/index.html';
const VIEWPORT = evalConfig.viewport || { width: 720, height: 1280 };
const SCREENSHOT_DIR = path.resolve(ROOT, evalConfig.screenshot_dir || 'screenshots');
const SCENES = evalConfig.scenes || {};

/**
 * 执行场景导航动作序列
 * 动作类型:
 *   { "type": "wait", "ms": 5000 }
 *   { "type": "click", "x": 360, "y": 1230 }
 *   { "type": "click_grid", "x1": 200, "y1": 560, "x2": 520, "y2": 920, "step": 80, "delay": 200 }
 *   { "type": "scroll", "x": 360, "y": 640, "deltaY": 300 }
 */
async function executeActions(page, actions) {
    for (const action of actions) {
        switch (action.type) {
            case 'wait':
                await new Promise(r => setTimeout(r, action.ms || 1000));
                break;
            case 'click':
                await page.mouse.click(action.x, action.y);
                await new Promise(r => setTimeout(r, action.delay || 100));
                break;
            case 'click_grid':
                for (let y = action.y1; y <= action.y2; y += (action.step || 80)) {
                    for (let x = action.x1; x <= action.x2; x += (action.step || 80)) {
                        await page.mouse.click(x, y);
                        await new Promise(r => setTimeout(r, action.delay || 200));
                    }
                }
                break;
            case 'scroll':
                await page.mouse.wheel({ deltaY: action.deltaY || 300 });
                await new Promise(r => setTimeout(r, action.delay || 500));
                break;
            default:
                console.error(`未知动作类型: ${action.type}`);
        }
    }
}

async function evaluate() {
    const { task, scene } = args;

    const sceneConfig = SCENES[scene] || SCENES['default'];
    if (!sceneConfig) {
        console.error(`未知场景: ${scene}`);
        console.error(`可用场景: ${Object.keys(SCENES).join(', ')}`);
        process.exit(1);
    }

    if (!fs.existsSync(SCREENSHOT_DIR)) {
        fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    }

    const browser = await puppeteer.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    const page = await browser.newPage();
    await page.setViewport(VIEWPORT);

    const errors = [];
    page.on('console', msg => {
        if (msg.type() === 'error') {
            errors.push(msg.text());
        }
    });

    try {
        console.error(`加载: ${GAME_URL}`);
        await page.goto(GAME_URL, {
            waitUntil: 'networkidle0',
            timeout: 30000
        });

        // 初始等待
        const initialWait = sceneConfig.wait || 5000;
        console.error(`等待 ${initialWait}ms...`);
        await new Promise(r => setTimeout(r, initialWait));

        // 执行场景动作
        if (sceneConfig.actions && sceneConfig.actions.length > 0) {
            console.error(`执行 ${sceneConfig.actions.length} 个导航动作...`);
            await executeActions(page, sceneConfig.actions);
        }

        // 截图
        const screenshotPath = path.join(SCREENSHOT_DIR, `eval_${task}.png`);
        await page.screenshot({ path: screenshotPath });

        // stdout 输出截图路径 (供 agent 使用)
        console.log(screenshotPath);

        if (errors.length > 0) {
            console.error(`\n控制台错误 (${errors.length}):`);
            errors.slice(0, 5).forEach(e => console.error(`  - ${e}`));
        }

    } catch (err) {
        console.error(`截图失败: ${err.message}`);
        process.exit(1);
    } finally {
        await browser.close();
    }
}

evaluate();
