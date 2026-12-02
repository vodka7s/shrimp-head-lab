# 虾头黑化与鲜度辅助识别 · 网页版

在南美白对虾的头甲壳上圈出测区、框一块同图浅色参照，即时得到 **暗区占比**、阈值敏感性，以及相对储藏端点的 **外观提示**。纯前端实现，无后端、无数据库、无第三方请求，照片不离开浏览器。

这是原 Python 桌面作品 `shrimp-head-lab` 的网页移植：算法逐像素一致，36 张内置图例的数值与归档结果完全相同。

**在线预览**：<https://vodka7s.github.io/shrimp-head-lab/>

![工作台](docs/preview.png)

## 功能

- **工作台**：打开或拖入自己的照片；沿头甲壳点选多边形（≥3 点，可拖动顶点）；框选参照矩形；一键计算；显示 0.50 / 0.55 / 0.60 三种阈值下的占比、参照亮度、相对亮度中位数与质量提示。支持叠加图 / 原图切换、快速示例、本次会话记录，以及导入 Python 版导出的 `roi.json` 复用选区。
- **端点解读**：只用 D0 与 D9 的合格样品中位数学习两端，给出 `s` 相对位置与“接近初期 / 接近后期 / 需复核”提示，并明确标注 `s` 是线性位置而非概率。
- **样本图库**：36 张论文裁图，可按处理组与储藏天数筛选；点卡片回到工作台复用归档选区复算；支持下载 `measurements.csv`。
- **趋势与验证**：三组中位数轨迹、阈值敏感性小图、留一处理组端点检验表（18 条）与分组数值表。
- **导出**：叠加图 PNG、结果 JSON、选区 JSON、可打印的 HTML 报告（含数值表、端点位置条与署名）、摘要复制。JSON 字段与 Python 原版 `result.json` 对齐。
- **离线**：所有资源本地加载；页面顶部标注“照片不上传”。

## 本地运行（必须用 HTTP 打开）

浏览器出于安全策略会阻止 `file://` 页面读取图片像素，所以**不要直接双击 `index.html`**（页面会给出提示）。

- Windows：双击 `start.bat`，会自动打开 <http://127.0.0.1:8000/>。
- macOS / Linux：`sh start.sh`
- 手动：
  ```sh
  node serve.mjs 8000 --open
  # 或
  python3 -m http.server 8000
  ```
  然后访问 <http://127.0.0.1:8000/>。

只依赖 Node.js（≥18）或 Python 3，二者任一即可；没有 npm 依赖，也不需要构建。

## 部署到 GitHub Pages

仓库里已经包含 [`.github/workflows/pages.yml`](.github/workflows/pages.yml)：推送到 `main` 后先跑一次 36 张图的像素一致性校验，通过后自动发布，无需构建步骤。

### 1. 建仓库并推送

在 GitHub 新建一个空仓库（不要勾选 README），然后在本目录执行：

```sh
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

（本目录已经初始化过 git 并完成首次提交；如果还没有，见下方“从零开始”。）

### 2. 打开 Pages

仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。  
推送后 Actions 会自动运行，完成后站点地址是：

```
https://<你的用户名>.github.io/<仓库名>/
```

若仓库名为 `<用户名>.github.io`，地址就是 `https://<用户名>.github.io/`。

### 方式 B：不装 git，网页上传

1. 新建仓库；
2. **Add file → Upload files**，把本目录的全部文件和文件夹拖进去（保留目录结构），Commit；
3. Settings → Pages → Source 选 **GitHub Actions**；
4. 等 Actions 里的 “Deploy static site” 变绿。

### 方式 C：其他静态托管

目录本身就是可部署产物，无构建命令：

| 平台 | 操作 |
| --- | --- |
| Netlify Drop | 把整个文件夹拖到 <https://app.netlify.com/drop> |
| Cloudflare Pages | 上传目录，Framework preset 选 None，Build command 留空，输出目录 `/` |
| Vercel | 导入仓库，Framework 选 Other，Build 留空 |
| 任意静态服务器 / 对象存储 | 把整个目录作为站点根目录 |

> 部署后如果希望页面右上角出现“源码”入口，把 `assets/js/app.js` 顶部的 `REPO_URL` 改成你的仓库地址。

## 与 Python 原版的一致性

`assets/js/measure.js` 是 `python-reference/shrimp_lab.py` 的逐行移植，包括：

- 归一化坐标 → 像素坐标使用 `rint`（四舍六入五取偶）；
- 像素中心偶奇填充，边界判定与 Pillow/NumPy 版本无关；
- 亮度 `(2126R + 7152G + 722B) / 10000`；
- 参照亮度中位数、0.55 阈值、0.50 / 0.60 敏感性；
- 参照过暗、明暗不均、过曝、测区过小、参照重叠等拒绝规则；
- 端点中位数与 `s` 区间判定。

本地核对命令：

```sh
node tools/verify-measure.mjs
```

输出（当前）：

```
MEASURE  36/36 张：像素计数与归档表逐项核对完成
ANCHORS  early=12.2552  late=98.7078  与归档一致
BATCH    12 个处理组×天数的中位数与 by_group_day.csv 一致
HELDOUT  18 条留组端点：15 一致 / 3 复核 / 0 相反
最大数值差  dark_pct≤0.00e+0  ref_luma≤0.00e+0 ...
PASS  浏览器移植版与 Python 原版结果一致。
```

交互层另有可选的浏览器冒烟测试（需要本机 Chrome）：

```sh
node serve.mjs 8123
node tools/ui-smoke.mjs http://127.0.0.1:8123/
```

它会检查默认图例、图库、切换图例、指针重画选区后复算、撤销、缺选区报错和页面异常。

## 目录

```
index.html                 页面结构
assets/css/app.css         样式
assets/js/measure.js       测量核心（Python 移植，可独立测试）
assets/js/data.js          由归档结果生成的数据（勿手改）
assets/js/app.js           交互、导出、图库、路由
assets/js/charts.js        SVG 趋势图与敏感性小图
data/photos/*.png          36 张内置裁图
data/figure2.png           出版商 Figure 2 原图
data/figure2_preview.jpg   方法页使用的压缩预览图
python-reference/          原 Python 源码、数据、results 归档
tools/verify-measure.mjs   像素级一致性校验
tools/build-data.mjs       从 CSV/JSON 重新生成 data.js
tools/png.mjs              校验用的极简 PNG 解码器
tools/ui-smoke.mjs         浏览器交互冒烟测试（可选）
.github/workflows/pages.yml GitHub Pages 自动发布
start.bat / start.sh       一键本地预览
serve.mjs                  零依赖静态服务器
```

修改归档结果后重新生成前端数据：

```sh
node tools/build-data.mjs
```

## 方法要点

| 项 | 取值 / 规则 |
| --- | --- |
| 亮度 | `Y = (2126R + 7152G + 722B) / 10000` |
| 参照 | 同图浅色矩形内 `Y` 的中位数 `B` |
| 暗像素 | `Y / B < 0.55` |
| 初期参照 | 12.2552%（D0 合格样品中位数） |
| 后期参照 | 98.7078%（D9 合格样品中位数） |
| 相对位置 | `s = (dark_pct − 12.2552) / (98.7078 − 12.2552)` |
| 端点提示 | `s < 0.35` 初期；`s > 0.65` 后期；其间或质量不合格为需复核 |

质量门槛：参照亮度中位数 < 45 直接拒绝；参照 P90−P10 > 25 或 B > 249 标为“需复核”；测区 < 40 像素或参照 < 25 像素拒绝；参照不得与测区重叠。

## 数据与许可

36 张实物裁图取自：

> Ouyang Zheng, Huijie Chen, Xiaoye Jia, Yamei Liu, Qinxiu Sun, Zefu Wang, Shucheng Liu (2025). *Inhibitory Effect of Honeysuckle (Lonicera japonica Thunb.) Extract on the Melanosis and Quality Deterioration of Pacific White Shrimp (Litopenaeus vannamei) During Cold Storage*. **Foods** 14(17), 2928. Figure 2.

- 论文：<https://doi.org/10.3390/foods14172928>
- 原图：<https://www.mdpi.com/foods/foods-14-02928/article_deploy/html/images/foods-14-02928-g002.png>
- 许可：[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

裁图仅做 RGB 解码导出，未添加仿造黑斑；测区、参照框、暗区百分比与端点判断为本作品新增。再发布照片、裁图或叠加图时，请保留上述署名、链接、许可与改动说明。详见 `python-reference/data/ATTRIBUTION.md`。

代码本身未附许可证；如需开源，请自行添加（例如 MIT），照片仍遵循 CC BY 4.0。

## 边界声明

- 这是一个**外观辅助**工具：量化头甲壳深色面积并与两端储藏照片比较，不直接测 TVB-N、菌落总数或感官评分。
- `s` 是线性位置，不是概率、不是鲜度分数，也不能据此判断可食用性。
- 数据来自同一幅已发表图版，缺少独立批次和逐虾理化真值；留组检验的 15/18 只说明外观端点的一致性，不构成鲜度诊断准确率。
- 光照、白平衡、反光、参照选择会明显影响占比；强反光或找不到合适参照时应重拍。
- 应与储藏记录、感官评价和理化检测一起使用。

## 常见问题

**为什么双击 `index.html` 不能测量？**  
`file://` 下 Canvas 读取本地图片会被浏览器判为跨源污染。用 `start.bat` / `serve.mjs` / `python -m http.server` 通过 HTTP 打开即可。

**手机能用吗？**  
可以，页面是响应式的；但精确圈选仍建议桌面端。手机浏览器同样需要 HTTPS 或 localhost 才能读像素（GitHub Pages 是 HTTPS，没问题）。

**自己的照片和示例结果会差一点？**  
超过 2200 像素的照片会先按浏览器高质量缩放，重采样与 Pillow LANCZOS 略有差异；内置 36 张小于 2200 像素，逐像素一致。拍摄条件比算法本身更影响结果。

**会上传照片吗？**  
不会。页面没有后端，也没有第三方脚本；可以断网使用。

## 从零开始（如果目录还没有 git 历史）

```sh
git init -b main
git add .
git commit -m "feat: shrimp head darkening web app"
git remote add origin https://github.com/<用户名>/<仓库名>.git
git push -u origin main
```
