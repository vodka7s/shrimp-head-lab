/*
 * 从 Python 原版归档结果生成前端静态数据 assets/js/data.js。
 * 用法：node tools/build-data.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const ref = path.join(root, "python-reference");
const M = require("../assets/js/measure.js");

function parseCSV(text) {
  const lines = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const head = lines[0].split(",");
  return lines.slice(1).map((line) => {
    const cells = line.split(",");
    const row = {};
    head.forEach((h, i) => (row[h] = cells[i]));
    return row;
  });
}

function pngSize(file) {
  const b = fs.readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

const regions = JSON.parse(fs.readFileSync(path.join(ref, "data", "regions.json"), "utf8"));
const crops = parseCSV(fs.readFileSync(path.join(ref, "data", "crops.csv"), "utf8"));
const measurements = parseCSV(fs.readFileSync(path.join(ref, "results", "measurements.csv"), "utf8"));
const anchors = JSON.parse(fs.readFileSync(path.join(ref, "results", "anchors.json"), "utf8"));
const byGroupDay = parseCSV(fs.readFileSync(path.join(ref, "results", "by_group_day.csv"), "utf8"));
const heldout = parseCSV(fs.readFileSync(path.join(ref, "results", "heldout_endpoints.csv"), "utf8"));
const evaluation = JSON.parse(fs.readFileSync(path.join(ref, "results", "evaluation.json"), "utf8"));

const numKeys = ["roi_pixels", "dark_pixels", "dark_pct", "ref_luma", "median_relative_luma", "pct_t050", "pct_t060"];
const order = ["Control", "LJT", "4HR"];

const samples = measurements.map((m) => {
  const meta = crops.find((c) => c.id === m.id);
  const nums = {};
  numKeys.forEach((k) => (nums[k] = +m[k]));
  nums.quality = m.quality;
  const cls = M.classify(nums, anchors);
  const size = pngSize(path.join(root, "data", "photos", m.id + ".png"));
  return {
    id: m.id,
    treatment: m.treatment,
    day: +m.day,
    position: +meta.position,
    width: size.width,
    height: size.height,
    ...nums,
    quality: m.quality,
    ...cls,
    region: regions[m.id],
  };
}).sort((a, b) => order.indexOf(a.treatment) - order.indexOf(b.treatment) || a.day - b.day || a.position - b.position);

const data = {
  version: "1.0.0",
  threshold: M.THRESHOLD,
  anchors,
  reviewBand: [0.35, 0.65],
  labels: M.LABELS,
  groups: M.GROUPS,
  days: M.DAYS,
  samples,
  byGroupDay: byGroupDay.map((r) => ({
    treatment: r.treatment,
    day: +r.day,
    n_crops: +r.n_crops,
    median_dark_pct: +r.median_dark_pct,
    median_t050: +r.median_t050,
    median_t060: +r.median_t060,
  })),
  heldout: heldout.map((r) => ({
    id: r.id,
    test_treatment: r.test_treatment,
    day: +r.day,
    true_endpoint: r.true_endpoint,
    early_anchor: +r.early_anchor,
    late_anchor: +r.late_anchor,
    dark_pct: +r.dark_pct,
    stage: r.stage,
    stage_zh: r.stage_zh,
    relative_position: +r.relative_position,
    outcome: r.outcome,
  })),
  evaluation,
  attribution: {
    citation: "Ouyang Zheng, Huijie Chen, Xiaoye Jia, Yamei Liu, Qinxiu Sun, Zefu Wang, Shucheng Liu (2025). Inhibitory Effect of Honeysuckle (Lonicera japonica Thunb.) Extract on the Melanosis and Quality Deterioration of Pacific White Shrimp (Litopenaeus vannamei) During Cold Storage. Foods 14(17), 2928. Figure 2.",
    doi: "https://doi.org/10.3390/foods14172928",
    figure: "https://www.mdpi.com/foods/foods-14-02928/article_deploy/html/images/foods-14-02928-g002.png",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    note: "36 张实物裁图取自该论文图 2，仅做 RGB 解码导出；测区、参照框、暗区百分比与端点判断为本作品新增。",
  },
};

const out = path.join(root, "assets", "js", "data.js");
fs.writeFileSync(out, "/* 由 tools/build-data.mjs 生成，请勿手工编辑。 */\nwindow.SHRIMP_DATA = " + JSON.stringify(data, null, 1) + ";\n", "utf8");
console.log(`wrote ${path.relative(root, out)}  samples=${samples.length}  size=${(fs.statSync(out).size / 1024).toFixed(1)} KB`);
