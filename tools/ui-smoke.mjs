/*
 * 浏览器端交互冒烟测试（可选）。需要本机 Chrome。
 * 用法：先 node serve.mjs 8123，再 node tools/ui-smoke.mjs [url]
 * 检查：默认图例数值、图库、切换图例、重画选区后复算、撤销、错误提示与截图。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const url = process.argv[2] || "http://127.0.0.1:8123/";
const PORT = 9333;
const CHROME = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
].find((p) => fs.existsSync(p));

if (!CHROME) {
  console.log("SKIP 没找到 Chrome/Edge，跳过交互测试。");
  process.exit(0);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = path.join(process.env.TEMP || "/tmp", "shrimp-ui-" + Date.now());
const chrome = spawn(CHROME, [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-crash-reporter",
  "--disable-breakpad", "--hide-scrollbars", `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`, "--window-size=1440,1200", "about:blank",
], { stdio: "ignore", detached: false });

let failures = 0;
const ok = (cond, label, extra) => {
  if (cond) console.log("PASS " + label);
  else { failures++; console.error("FAIL " + label + (extra ? " :: " + extra : "")); }
};

async function getJSON(pathname, options) {
  const res = await fetch(`http://127.0.0.1:${PORT}${pathname}`, options);
  return res.json();
}

try {
  let target = null;
  for (let i = 0; i < 60 && !target; i++) {
    try {
      const list = await getJSON("/json/list");
      target = list.find((t) => t.type === "page");
    } catch (e) { /* 等待浏览器启动 */ }
    if (!target) await sleep(250);
  }
  if (!target) throw new Error("浏览器没有启动");

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const errors = [];
  ws.addEventListener("message", (evt) => {
    const msg = JSON.parse(evt.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") {
      errors.push(msg.params.exceptionDetails.text + " " + (msg.params.exceptionDetails.exception?.description || ""));
    }
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const evaluate = async (expression) => {
    const res = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result.value;
  };

  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.navigate", { url });

  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    await sleep(200);
    try {
      ready = await evaluate("document.readyState === 'complete' && document.getElementById('metricValue') && document.getElementById('metricValue').textContent !== '—'");
    } catch (e) { /* 页面还在载入 */ }
  }
  ok(ready, "页面载入并完成默认测量");

  const initial = await evaluate(`(() => ({
    metric: document.getElementById('metricValue').textContent,
    roi: document.getElementById('statRoi').textContent,
    dark: document.getElementById('statDark').textContent,
    stage: document.getElementById('stagePill').textContent,
    cards: document.querySelectorAll('.sample-card').length,
    earlyCards: document.querySelectorAll('.sample-stage[data-stage="early"]').length,
    lateCards: document.querySelectorAll('.sample-stage[data-stage="late"]').length,
    status: document.getElementById('statusText').textContent
  }))()`);
  ok(initial.metric === "98.13", "默认图例暗区占比 98.13%", JSON.stringify(initial));
  ok(initial.roi === "1,927" && initial.dark === "1,891", "测区/暗像素 1927/1891", `${initial.roi}/${initial.dark}`);
  ok(initial.stage === "接近后期外观", "默认端点提示为后期外观", initial.stage);
  ok(initial.cards === 36, "图库 36 张卡片", String(initial.cards));
  ok(initial.earlyCards > 0 && initial.lateCards > 0, "图库端点标签分组正常", `early=${initial.earlyCards} late=${initial.lateCards}`);

  // 快速示例、叠加/原图切换、报告导出
  const quickCount = await evaluate(`document.querySelectorAll('.quick-item').length`);
  ok(quickCount === 4, "快速示例条 4 项", String(quickCount));
  await evaluate(`document.querySelector('.quick-item[data-id="4HR_D9_1"]').click()`);
  let quickLoaded = false;
  for (let i = 0; i < 60 && !quickLoaded; i++) {
    await sleep(150);
    quickLoaded = await evaluate(`document.getElementById('metricValue').textContent === '96.46'`);
  }
  ok(quickLoaded, "快速示例切换到 4HR_D9_1 并复算");

  const viewShown = await evaluate(`!document.getElementById('viewToggle').hidden`);
  await evaluate(`document.querySelector('#viewToggle [data-view="original"]').click()`);
  const originalActive = await evaluate(`document.querySelector('#viewToggle [data-view="original"]').classList.contains('active')`);
  await evaluate(`document.querySelector('#viewToggle [data-view="overlay"]').click()`);
  ok(viewShown && originalActive, "叠加图 / 原图切换可用");

  const downloads = path.join(root, ".preview", "downloads");
  fs.rmSync(downloads, { recursive: true, force: true });
  fs.mkdirSync(downloads, { recursive: true });
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads, eventsEnabled: true });
  await evaluate(`document.getElementById('saveReport').click()`);
  await sleep(1200);
  const reportFile = path.join(downloads, "4HR_D9_1_report.html");
  const reportOk = fs.existsSync(reportFile) && fs.statSync(reportFile).size > 10000 &&
    fs.readFileSync(reportFile, "utf8").includes("测量报告") &&
    fs.readFileSync(reportFile, "utf8").includes("96.46");
  ok(reportOk, "导出可打印的 HTML 报告", reportFile);

  // 图库筛选
  await evaluate(`document.querySelector('[data-tab="gallery"]').click()`);
  await sleep(200);
  await evaluate(`document.querySelector('[data-filter="group"] .chip[data-value="LJT"]').click()`);
  const ljtCards = await evaluate(`document.querySelectorAll('.sample-card').length`);
  await evaluate(`document.querySelector('[data-filter="day"] .chip[data-value="9"]').click()`);
  const ljt9Cards = await evaluate(`document.querySelectorAll('.sample-card').length`);
  ok(ljtCards === 12 && ljt9Cards === 3, "图库按处理组/天数筛选", `LJT=${ljtCards} LJT+D9=${ljt9Cards}`);
  await evaluate(`document.querySelector('[data-filter="group"] .chip[data-value="all"]').click(); document.querySelector('[data-filter="day"] .chip[data-value="all"]').click()`);

  // 切到图库并打开 LJT_D9_3，复用归档选区复算。
  await evaluate(`document.querySelector('[data-tab="gallery"]').click()`);
  await sleep(200);
  await evaluate(`document.querySelector('.sample-card[data-id="LJT_D9_3"]').click()`);
  let loaded = false;
  for (let i = 0; i < 60 && !loaded; i++) {
    await sleep(200);
    loaded = await evaluate(`document.getElementById('stageTag').textContent === 'LJT_D9_3' && document.getElementById('metricValue').textContent === '52.35'`);
  }
  ok(loaded, "从图库打开 LJT_D9_3 并自动复算 52.35%");

  // 导入 Python 版 roi.json（坐标与选区格式互通）
  await send("DOM.enable");
  const regionsJson = JSON.parse(fs.readFileSync(path.join(root, "python-reference", "data", "regions.json"), "utf8"));
  const roiFile = path.join(root, ".preview", "LJT_D9_3_roi.json");
  fs.writeFileSync(roiFile, JSON.stringify(regionsJson.LJT_D9_3));
  const docRoi = await send("DOM.getDocument", { depth: -1 });
  const roiNode = await send("DOM.querySelector", { nodeId: docRoi.root.nodeId, selector: "#roiInput" });
  await send("DOM.setFileInputFiles", { nodeId: roiNode.nodeId, files: [roiFile] });
  let imported = false;
  for (let i = 0; i < 40 && !imported; i++) {
    await sleep(150);
    imported = await evaluate(`document.getElementById('metricValue').textContent === '52.35' && /已导入选区/.test(document.getElementById('statusText').textContent)`);
  }
  ok(imported, "导入 Python 导出的 roi.json 后复算一致");

  // 重新圈选：清空后按归档选区点击，验证鼠标/指针路径与复算一致。
  await evaluate(`document.getElementById('modeHead').click()`);
  const clicked = await evaluate(`(() => {
    const s = window.SHRIMP_DATA.samples.find(x => x.id === 'LJT_D9_3');
    const c = document.getElementById('stageCanvas');
    const r = c.getBoundingClientRect();
    const pad = 10, iw = s.width, ih = s.height;
    const scale = Math.min((r.width - pad * 2) / iw, (r.height - pad * 2) / ih);
    const w = iw * scale, h = ih * scale;
    const x0 = r.left + (r.width - w) / 2, y0 = r.top + (r.height - h) / 2;
    const fire = (n) => c.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 1, isPrimary: true,
      clientX: x0 + n[0] * w, clientY: y0 + n[1] * h
    }));
    s.region.head.forEach(fire);
    document.getElementById('modeRef').click();
    fire([s.region.reference[0], s.region.reference[1]]);
    fire([s.region.reference[2], s.region.reference[3]]);
    document.getElementById('calcBtn').click();
    return s.region.head.length;
  })()`);
  await sleep(400);
  const afterClicks = await evaluate(`({metric: document.getElementById('metricValue').textContent, stage: document.getElementById('stagePill').textContent})`);
  ok(clicked >= 3 && afterClicks.metric === "52.35", "指针点击重画头甲壳与参照后复算一致", JSON.stringify(afterClicks));

  // 撤销
  await evaluate(`document.getElementById('modeHead').click(); const c=document.getElementById('stageCanvas'); const r=c.getBoundingClientRect(); c.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1,clientX:r.left+r.width/2,clientY:r.top+r.height/2})); document.getElementById('undoBtn').click();`);
  const afterUndo = await evaluate(`document.getElementById('metricValue').textContent`);
  ok(afterUndo === "—", "撤销后结果回到等待状态", afterUndo);

  // 缺参照时计算给出提示
  await evaluate(`document.getElementById('calcBtn').click()`);
  const errText = await evaluate(`document.getElementById('statusText').textContent`);
  ok(/参照|顶点/.test(errText), "缺选区时拒绝计算并提示", errText);

  // 上传自己的照片（走 createImageBitmap + File 输入路径）
  await send("DOM.enable");
  const doc = await send("DOM.getDocument", { depth: -1 });
  const fileNode = await send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "#fileInput" });
  await send("DOM.setFileInputFiles", { nodeId: fileNode.nodeId, files: [path.join(root, "data", "photos", "LJT_D0_1.png")] });
  let uploaded = false;
  for (let i = 0; i < 60 && !uploaded; i++) {
    await sleep(200);
    uploaded = await evaluate(`document.getElementById('stageTag').textContent === 'LJT_D0_1.png' && document.getElementById('metricValue').textContent === '—'`);
  }
  ok(uploaded, "打开自己的照片进入待圈选状态");

  await evaluate(`(() => {
    const s = window.SHRIMP_DATA.samples.find(x => x.id === 'LJT_D0_1');
    const c = document.getElementById('stageCanvas'); const r = c.getBoundingClientRect();
    const pad=10, iw=s.width, ih=s.height; const scale=Math.min((r.width-pad*2)/iw,(r.height-pad*2)/ih);
    const w=iw*scale,h=ih*scale,x0=r.left+(r.width-w)/2,y0=r.top+(r.height-h)/2;
    const fire=(n)=>c.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1,clientX:x0+n[0]*w,clientY:y0+n[1]*h}));
    document.getElementById('modeHead').click();
    s.region.head.forEach(fire);
    document.getElementById('modeRef').click();
    fire([s.region.reference[0], s.region.reference[1]]);
    fire([s.region.reference[2], s.region.reference[3]]);
    document.getElementById('calcBtn').click();
  })()`);
  await sleep(400);
  const uploadedMetric = await evaluate(`document.getElementById('metricValue').textContent`);
  ok(uploadedMetric === "12.26", "自有照片圈选后复算 12.26%", uploadedMetric);

  // 回到内置图例，准备截图
  await evaluate(`document.getElementById('sampleSelect').value='LJT_D9_3'; document.getElementById('loadSample').click()`);
  for (let i = 0; i < 60; i++) {
    await sleep(150);
    if (await evaluate(`document.getElementById('metricValue').textContent === '52.35'`)) break;
  }

  // 截图（重算后的工作台）
  await evaluate(`document.getElementById('modeHead').click(); (() => {
    const s = window.SHRIMP_DATA.samples.find(x => x.id === 'LJT_D9_3');
    const c = document.getElementById('stageCanvas'); const r = c.getBoundingClientRect();
    const pad=10, iw=s.width, ih=s.height; const scale=Math.min((r.width-pad*2)/iw,(r.height-pad*2)/ih);
    const w=iw*scale,h=ih*scale,x0=r.left+(r.width-w)/2,y0=r.top+(r.height-h)/2;
    const fire=(n)=>c.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1,clientX:x0+n[0]*w,clientY:y0+n[1]*h}));
    s.region.head.forEach(fire);
    document.getElementById('modeRef').click();
    fire([s.region.reference[0], s.region.reference[1]]);
    fire([s.region.reference[2], s.region.reference[3]]);
    document.getElementById('calcBtn').click();
  })()`);
  await sleep(500);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  const shotPath = path.join(root, ".preview", "workbench.png");
  fs.mkdirSync(path.dirname(shotPath), { recursive: true });
  fs.writeFileSync(shotPath, Buffer.from(shot.data, "base64"));
  console.log("SHOT " + path.relative(root, shotPath));

  ok(errors.length === 0, "没有未捕获的页面异常", errors.join(" | "));
  ws.close();
} catch (err) {
  failures++;
  console.error("FAIL " + err.stack);
} finally {
  try { chrome.kill(); } catch (e) { /* ignore */ }
}

console.log(failures ? `\n${failures} 项失败` : "\nPASS  交互冒烟测试通过。");
process.exit(failures ? 1 : 0);
