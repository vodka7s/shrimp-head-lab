# 基于虾头黑化图像的南美白对虾鲜度辅助识别

用手机或相机拍摄带头生虾，在头甲壳上圈出可比区域、框选浅色参照，得到暗像素数、暗区占比和储藏端点外观提示。发布形式为本地 Python 桌面程序。程序内置 36 张有处理组及天数记录的实物裁图，来源与图像许可见 data/ATTRIBUTION.md。所有核心操作可离线执行。

## 安装与启动

Windows 建议使用 Python 3.11 或 3.12，在解压后含 shrimp_lab.py 的目录打开终端。首次安装依赖需要可用的软件下载环境。

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe shrimp_lab.py gui
```

macOS 或 Linux 可运行：

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python shrimp_lab.py gui
```

以下命令中的 python 指刚才创建的环境，也可替换为对应的完整解释器路径。只运行命令行时，安装 numpy 和 Pillow 即可。

## 三分钟演示

1. 桌面窗口默认显示 Control_D6_2。它的测区有 1927 个像素，其中 1891 个是暗像素，结果为 98.13%。
2. 下拉框切换到 LJT_D9_3，再点“载入图例”。暗区占比 52.35%，全量演示参照提示“需复核”。两张都可点“导出叠加图、选区与数值”；每次在所选目录建立新的子目录。
3. 选“打开自己的照片”。依次点虾眼后方、腹部第一节前方的头甲壳轮廓，至少三点。避开复眼、虾须和投影。按“框选参照区”，点同图浅色背景上均匀矩形的两个对角，再按“计算暗区占比”。青线是头部测区，玫红是阈值下的像素，棕框是参照。若圈错，可撤销上一点或重新圈选。
4. 自拍照片建议一图一尾，固定距离、光照、白平衡和浅色无纹衬底。强反光或无适当参照时重拍。拍摄记录、温度、独立样品身份及实验结果请单独保存。

## 命令行复现

```sh
python shrimp_lab.py demo --out run/demo
python shrimp_lab.py predict --sample Control_D6_2 --out run/example
python shrimp_lab.py predict --sample LJT_D9_3 --out run/review_example
python shrimp_lab.py predict --image your_shrimp.jpg --roi saved/roi.json --out run/own
python verify.py
python verify.py --gui
```

最后两条检查原图裁切、测量、跳过不确定结果和独立输出。带 --gui 需要图形环境，Linux 无显示器时可用 QT_QPA_PLATFORM=offscreen。示例和自有照片各用自己的选区；坐标基于自动纠正方向后的图像。重复运行同一个固定 --out 会更新其中同名结果。

## 实验设计与输出

- data/photos、crops.csv、regions.json 保存 36 张原论文裁图、来源位置及研究用选区。data/figure2_original.png 可直接逐张对照。data/anchors.json 是供新图演示使用的两端中位数。
- 计算同图参照亮度中位数 B。若头部像素加权亮度 Y 满足 Y/B < 0.55，则记为暗像素。亮度采用编码后 RGB 三通道加权和。像素中心按同一填充规则计数，暗像素数除以测区像素数即为暗区占比。结果同时保存 0.50 和 0.60 两种阈值的敏感性对照。
- 演示分类器仅用第 0 天与第 9 天的暗区占比学习两个类别的中位数。从初期中位数向后期中位数计算相对位置 s。s < 0.35 提示接近初期外观，s > 0.65 提示接近后期外观，两者之间含边界提示需复核。过曝或明暗不均的参照也转为复核，过暗或与虾头重叠的参照要求重选。s 是线性位置，不是概率。
- 评估每次留出一个完整处理组，仅用另外两组的端点估计参照。第 3、6 天用于观察轨迹，没有强行贴上鲜度标签。三折合计 18 张端点照片，15 张与储藏端点一致，3 张需复核。照片来自同一幅发表图版，缺少外部批次和逐虾理化真值，无法据此给出可食用结论或鲜度诊断准确率。
- demo 导出 measurements.csv（逐图）、by_group_day.csv（三张图的中位数）、heldout_endpoints.csv（逐个端点留组结果）、anchors.json（所有端点显示时使用）、evaluation.json（汇总）。predict 导出 overlay.png、roi.json、result.json。归档数值位于 results。重新绘制报告中的照片对照图和趋势图可执行 python figures.py，需要含中文字形的系统字体。
- 作品代码与说明可连同 data 和 results 上传到本人 GitHub 仓库。解压后提交文件夹中的文件及子目录，保留图片的署名和许可。打开仓库首页检查访问权限，再把实际仓库链接填入 Word 封面的“成果链接”。桌面版通过上述命令运行。

## 文件

shrimp_lab.py 负责输入检查、颜色测量、端点学习与命令行。desktop.py 实现桌面圈选和结果导出。verify.py 用半暗测试图核验计数，用实际图复现所有表格，并提供选区交互检查。figures.py 重绘图表。完整实物照片出处与处理说明在 data/ATTRIBUTION.md。
