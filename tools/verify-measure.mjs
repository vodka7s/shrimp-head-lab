/*
 * 逐像素核对浏览器移植版与 Python 原版归档结果。
 * 用法：node tools/verify-measure.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { decodePNG } from "./png.mjs";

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

const regions = JSON.parse(fs.readFileSync(path.join(ref, "data", "regions.json"), "utf8"));
const rows = parseCSV(fs.readFileSync(path.join(ref, "results", "measurements.csv"), "utf8"));
const archivedAnchors = JSON.parse(fs.readFileSync(path.join(ref, "results", "anchors.json"), "utf8"));
const heldCSV = parseCSV(fs.readFileSync(path.join(ref, "results", "heldout_endpoints.csv"), "utf8"));

let failures = 0;
const fail = (msg) => { failures++; console.error("FAIL " + msg); };

const computed = [];
const maxDiff = { dark_pct: 0, ref_luma: 0, median_relative_luma: 0, pct_t050: 0, pct_t060: 0 };

for (const row of rows) {
  const img = decodePNG(fs.readFileSync(path.join(root, "data", "photos", row.id + ".png")));
  const { numbers } = M.measure(img, regions[row.id]);
  computed.push({ id: row.id, treatment: row.treatment, day: +row.day, ...numbers });

  if (numbers.roi_pixels !== +row.roi_pixels) fail(`${row.id} roi_pixels ${numbers.roi_pixels} != ${row.roi_pixels}`);
  if (numbers.dark_pixels !== +row.dark_pixels) fail(`${row.id} dark_pixels ${numbers.dark_pixels} != ${row.dark_pixels}`);
  for (const key of ["dark_pct", "pct_t050", "pct_t060"]) {
    const d = Math.abs(numbers[key] - +row[key]);
    maxDiff[key] = Math.max(maxDiff[key], d);
    if (d > 0.00011) fail(`${row.id} ${key} ${numbers[key]} != ${row[key]}`);
  }
  if (numbers.quality !== row.quality) fail(`${row.id} quality "${numbers.quality}" != "${row.quality}"`);
  const refDiff = Math.abs(numbers.ref_luma - +row.ref_luma);
  const relDiff = Math.abs(numbers.median_relative_luma - +row.median_relative_luma);
  maxDiff.ref_luma = Math.max(maxDiff.ref_luma, refDiff);
  maxDiff.median_relative_luma = Math.max(maxDiff.median_relative_luma, relDiff);
  if (refDiff > 0.0006) fail(`${row.id} ref_luma ${numbers.ref_luma} != ${row.ref_luma}`);
  if (relDiff > 0.00011) fail(`${row.id} median_relative_luma ${numbers.median_relative_luma} != ${row.median_relative_luma}`);
}
console.log(`MEASURE  ${rows.length}/36 张：像素计数与归档表逐项核对完成`);

const anchors = M.fitAnchors(computed);
if (anchors.early !== archivedAnchors.early || anchors.late !== archivedAnchors.late) {
  fail(`anchors ${JSON.stringify(anchors)} != ${JSON.stringify(archivedAnchors)}`);
} else {
  console.log(`ANCHORS  early=${anchors.early}  late=${anchors.late}  与归档一致`);
}

const held = [];
const summaries = [];
for (const group of M.GROUPS) {
  const others = computed.filter((r) => r.treatment !== group);
  const fold = M.fitAnchors(others);
  for (const r of computed) {
    if (r.treatment !== group || (r.day !== 0 && r.day !== 9)) continue;
    const truth = r.day === 0 ? "early" : "late";
    const pred = M.classify(r, fold);
    const outcome = pred.stage === "review" ? "review" : pred.stage === truth ? "correct" : "wrong";
    held.push({ id: r.id, test_treatment: group, day: r.day, true_endpoint: truth, early_anchor: fold.early, late_anchor: fold.late, dark_pct: r.dark_pct, ...pred, outcome });
  }
  for (const day of M.DAYS) {
    const sample = computed.filter((r) => r.treatment === group && r.day === day);
    const median = (vals) => {
      const s = [...vals].sort((a, b) => a - b);
      const n = s.length;
      return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
    };
    summaries.push({ treatment: group, day, n_crops: sample.length, median_dark_pct: M.roundTo(median(sample.map((s) => s.dark_pct)), 4), median_t050: M.roundTo(median(sample.map((s) => s.pct_t050)), 4), median_t060: M.roundTo(median(sample.map((s) => s.pct_t060)), 4) });
  }
}

const byGroup = parseCSV(fs.readFileSync(path.join(ref, "results", "by_group_day.csv"), "utf8"));
for (const expected of byGroup) {
  const got = summaries.find((s) => s.treatment === expected.treatment && s.day === +expected.day);
  for (const key of ["median_dark_pct", "median_t050", "median_t060"]) {
    if (Math.abs(got[key] - +expected[key]) > 0.00011) fail(`by_group_day ${expected.treatment} D${expected.day} ${key} ${got[key]} != ${expected[key]}`);
  }
}
console.log("BATCH    12 个处理组×天数的中位数与 by_group_day.csv 一致");

const counts = { correct: 0, wrong: 0, review: 0 };
held.forEach((h) => counts[h.outcome]++);
if (JSON.stringify(counts) !== JSON.stringify({ correct: 15, wrong: 0, review: 3 })) fail("held-out counts " + JSON.stringify(counts));
for (const expected of heldCSV) {
  const got = held.find((h) => h.id === expected.id && h.test_treatment === expected.test_treatment);
  if (got.stage !== expected.stage) fail(`${expected.id} stage ${got.stage} != ${expected.stage}`);
  if (Math.abs(got.relative_position - +expected.relative_position) > 0.000011) fail(`${expected.id} s ${got.relative_position} != ${expected.relative_position}`);
  if (got.outcome !== expected.outcome) fail(`${expected.id} outcome ${got.outcome} != ${expected.outcome}`);
}
console.log(`HELDOUT  ${held.length} 条留组端点：${counts.correct} 一致 / ${counts.review} 复核 / ${counts.wrong} 相反`);

const worst = Object.entries(maxDiff).map(([k, v]) => `${k}≤${v.toExponential(2)}`).join("  ");
console.log("最大数值差  " + worst);
if (failures) {
  console.error(`\n${failures} 项不一致`);
  process.exit(1);
}
console.log("\nPASS  浏览器移植版与 Python 原版结果一致。");
