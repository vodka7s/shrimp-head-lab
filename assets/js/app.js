/* 应用逻辑：选区交互、结果渲染、图库、图表与导出。 */
(function () {
  "use strict";

  var D = window.SHRIMP_DATA;
  var M = window.ShrimpMeasure;
  var C = window.ShrimpCharts;

  /* 若仓库已上线，把地址填在这里即可显示“源码”入口。 */
  var REPO_URL = "";

  function $(id) { return document.getElementById(id); }

  if (!D || !M) {
    document.body.innerHTML = '<div style="padding:48px;font-family:sans-serif">数据文件未能载入，请通过本地服务器打开本页面。</div>';
    return;
  }

  var state = {
    name: "Control_D6_2",
    sample: null,
    imageData: null,
    imageCanvas: null,
    head: [],
    ref: [],
    mode: "idle",
    result: null,
    region: null,
    overlay: null,
    drag: null,
    display: null,
    busy: false,
    view: "overlay",
    history: [],
  };

  var canvas = $("stageCanvas");
  var ctx = canvas.getContext("2d");
  var stage = $("stageWrap");
  var toastTimer = null;

  var SHORT_STAGE = { early: "早期外观", late: "后期外观", review: "需复核" };

  /* ---------------- 小工具 ---------------- */

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function fmt(v, d) { return Number(v).toFixed(d == null ? 1 : d); }
  function num(v, d) { return Number(v).toLocaleString("zh-CN", { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function toast(message, isError) {
    var el = $("toast");
    el.textContent = message;
    el.classList.toggle("error", !!isError);
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2600);
  }

  function setStatus(text, isError) {
    var el = $("statusText");
    el.textContent = text;
    el.classList.toggle("error", !!isError);
  }

  function setHint(text, isError) {
    var el = $("modeHint");
    el.textContent = text;
    el.classList.toggle("error", !!isError);
  }

  function loadHistory() {
    try {
      var saved = JSON.parse(sessionStorage.getItem("shrimpHistory") || "[]");
      state.history = Array.isArray(saved) ? saved.slice(0, 4) : [];
    } catch (e) {
      state.history = [];
    }
    renderHistory();
  }

  function addHistory() {
    if (!state.result) return;
    var entry = {
      name: baseName(),
      pct: state.result.dark_pct,
      stage: state.result.stage,
      zh: state.result.stage_zh,
      time: Date.now(),
    };
    state.history = state.history.filter(function (h) { return h.name !== entry.name; });
    state.history.unshift(entry);
    state.history = state.history.slice(0, 4);
    try { sessionStorage.setItem("shrimpHistory", JSON.stringify(state.history)); } catch (e) { /* 隐私模式忽略 */ }
    renderHistory();
  }

  function renderHistory() {
    var box = $("historyBox");
    box.hidden = !state.history.length;
    $("historyList").innerHTML = state.history.map(function (h) {
      return '<div class="history-item" aria-label="' + escapeHtml(h.name + " " + fmt(h.pct, 2) + "% " + h.zh) + '">' +
        '<i data-stage="' + h.stage + '" title="' + escapeHtml(h.zh) + '"></i>' +
        '<span class="hname">' + escapeHtml(h.name) + "</span><b>" + fmt(h.pct, 2) + "%</b></div>";
    }).join("");
  }

  function baseName() {
    return (state.name || "shrimp").replace(/\.[^./\\]+$/, "");
  }

  function deepCopyRegion(region) {
    return {
      head: region.head.map(function (p) { return [p[0], p[1]]; }),
      reference: region.reference.slice(),
    };
  }

  function refRect() {
    var a = state.ref[0], b = state.ref[1];
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  }

  function fitBox(cw, ch, iw, ih, pad) {
    var availW = Math.max(1, cw - pad * 2), availH = Math.max(1, ch - pad * 2);
    var scale = Math.min(availW / iw, availH / ih);
    var w = iw * scale, h = ih * scale;
    return { x: (cw - w) / 2, y: (ch - h) / 2, w: w, h: h };
  }

  /* ---------------- 画布渲染 ---------------- */

  function render() {
    var rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    if (!state.imageCanvas) { state.display = null; return; }

    var iw = state.imageCanvas.width, ih = state.imageCanvas.height;
    var box = fitBox(rect.width, rect.height, iw, ih, 10);
    state.display = box;

    if (state.overlay && state.result && state.view !== "original") {
      drawPhoto(box);
      ctx.drawImage(state.overlay, box.x, box.y, box.w, box.h);
      ctx.strokeStyle = "rgba(22,41,45,.14)";
      ctx.lineWidth = 1;
      ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
      return;
    }

    drawPhoto(box);
    ctx.drawImage(state.imageCanvas, box.x, box.y, box.w, box.h);
    ctx.strokeStyle = "rgba(22,41,45,.16)";
    ctx.lineWidth = 1;
    ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
    drawSelection(box, !state.result);
  }

  function drawPhoto(box) {
    ctx.save();
    ctx.shadowColor = "rgba(22,41,45,.18)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 7;
    ctx.fillStyle = "#fffefb";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.restore();
  }

  function px(p, box) {
    return { x: box.x + p[0] * box.w, y: box.y + p[1] * box.h };
  }

  function drawSelection(box, handles) {
    handles = handles !== false;
    var head = state.head;
    if (head.length) {
      ctx.beginPath();
      head.forEach(function (p, i) {
        var q = px(p, box);
        if (i === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
      });
      if (head.length >= 3) ctx.closePath();
      if (head.length >= 3) {
        ctx.fillStyle = "rgba(0,127,131,.16)";
        ctx.fill();
      }
      ctx.strokeStyle = "#007f83";
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.stroke();

      if (handles) {
        head.forEach(function (p) {
          var q = px(p, box);
          ctx.beginPath();
          ctx.arc(q.x, q.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = "#fffefb";
          ctx.fill();
          ctx.strokeStyle = "#007f83";
          ctx.lineWidth = 2;
          ctx.stroke();
        });
      }
    }

    if (state.ref.length) {
      var a = px(state.ref[0], box);
      if (state.ref.length === 1) {
        ctx.beginPath();
        ctx.arc(a.x, a.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = "#b66b18";
        ctx.fill();
      } else {
        var b = px(state.ref[1], box);
        var x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
        var w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
        ctx.fillStyle = "rgba(182,107,24,.10)";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = "#b66b18";
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(x + 0.5, y + 0.5, w, h);
        ctx.setLineDash([]);
        if (handles) {
          [a, b].forEach(function (q) {
            ctx.beginPath();
            ctx.arc(q.x, q.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = "#fffefb";
            ctx.fill();
            ctx.strokeStyle = "#b66b18";
            ctx.lineWidth = 2;
            ctx.stroke();
          });
        }
      }
    }
  }

  /* ---------------- 选区交互 ---------------- */

  function nearestHandle(norm) {
    if (!state.display) return null;
    var box = state.display;
    var best = null;
    var threshold = 11;
    state.head.forEach(function (p, i) {
      var dx = (p[0] - norm[0]) * box.w, dy = (p[1] - norm[1]) * box.h;
      var d = Math.hypot(dx, dy);
      if (d < threshold && (!best || d < best.d)) best = { kind: "head", index: i, d: d };
    });
    state.ref.forEach(function (p, i) {
      var dx = (p[0] - norm[0]) * box.w, dy = (p[1] - norm[1]) * box.h;
      var d = Math.hypot(dx, dy);
      if (d < threshold && (!best || d < best.d)) best = { kind: "ref", index: i, d: d };
    });
    return best;
  }

  function normalizedPoint(evt) {
    var rect = canvas.getBoundingClientRect();
    var box = state.display;
    if (!box) return null;
    var x = (evt.clientX - rect.left - box.x) / box.w;
    var y = (evt.clientY - rect.top - box.y) / box.h;
    return [clamp(x, 0, 1), clamp(y, 0, 1)];
  }

  function addPoint(norm) {
    if (state.mode === "head") {
      state.head.push(norm);
      setHint("已放置 " + state.head.length + " 个顶点；至少 3 个，Enter 计算。");
    } else if (state.mode === "ref") {
      if (state.ref.length >= 2) state.ref = [];
      state.ref.push(norm);
      if (state.ref.length === 2) {
        var w = Math.abs(state.ref[0][0] - state.ref[1][0]);
        var h = Math.abs(state.ref[0][1] - state.ref[1][1]);
        if (w * state.imageCanvas.width < 5 || h * state.imageCanvas.height < 5) {
          state.ref.pop();
          setHint("参照矩形太小，请在浅色衬底上点两个更远的对角。", true);
        } else {
          setHint("参照已放置。点“计算暗区占比”，或继续调整。");
        }
      } else {
        setHint("再点参照矩形的另一个对角。");
      }
    }
    render();
  }

  stage.addEventListener("pointerdown", function (evt) {
    if (!state.imageData || state.busy) return;
    if (evt.button !== 0) return;
    if (evt.target.closest("#viewToggle")) return;
    if (state.result) {
      toast("已出结果。点“圈选头甲壳”或“框选参照区”重新开始。");
      return;
    }
    var norm = normalizedPoint(evt);
    if (!norm) return;

    var handle = nearestHandle(norm);
    if (handle) {
      state.drag = handle;
      stage.classList.add("dragging");
      canvas.setPointerCapture(evt.pointerId);
      return;
    }
    if (state.mode === "head" || state.mode === "ref") {
      addPoint(norm);
    } else {
      setHint("点“圈选头甲壳”或“框选参照区”开始标注。");
    }
  });

  stage.addEventListener("pointermove", function (evt) {
    if (!state.drag) return;
    var norm = normalizedPoint(evt);
    if (!norm) return;
    if (state.drag.kind === "head") state.head[state.drag.index] = norm;
    else state.ref[state.drag.index] = norm;
    render();
  });

  function endDrag(evt) {
    if (!state.drag) return;
    state.drag = null;
    stage.classList.remove("dragging");
    if (evt && evt.pointerId != null && canvas.hasPointerCapture(evt.pointerId)) {
      canvas.releasePointerCapture(evt.pointerId);
    }
    render();
  }
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);
  stage.addEventListener("pointerleave", function () { if (state.drag) endDrag(); });

  /* ---------------- 模式与测量 ---------------- */

  function setMode(mode) {
    if (!state.imageData) { toast("请先打开照片或载入示例。", true); return; }
    state.mode = mode;
    state.result = null;
    state.region = null;
    state.overlay = null;
    if (mode === "head") {
      state.head = [];
      setHint("沿头甲壳边缘依次点选，至少 3 个点。避开复眼、虾须和腹部。");
    } else {
      state.ref = [];
      setHint("在同一光照的浅色无衬底上，点矩形两个对角。");
    }
    updateResultUI();
    updateModeUI();
    render();
  }

  function updateModeUI() {
    $("modeHead").classList.toggle("active", state.mode === "head");
    $("modeRef").classList.toggle("active", state.mode === "ref");
    $("modeHead").setAttribute("aria-pressed", state.mode === "head" ? "true" : "false");
    $("modeRef").setAttribute("aria-pressed", state.mode === "ref" ? "true" : "false");
  }

  function compute() {
    if (!state.imageData) { toast("请先打开照片或载入示例。", true); return; }
    if (state.head.length < 3) { setStatus("头甲壳至少需要三个顶点。请沿轮廓继续点选。", true); setHint("还差 " + (3 - state.head.length) + " 个顶点。", true); return; }
    if (state.ref.length !== 2) { setStatus("请先框选参照矩形的两个对角。", true); setHint("参照区还差 " + (2 - state.ref.length) + " 个点。", true); return; }

    var region = {
      head: state.head.map(function (p) { return [p[0], p[1]]; }),
      reference: refRect(),
    };

    try {
      var res = M.measure(state.imageData, region);
      var cls = M.classify(res.numbers, D.anchors);
      state.result = Object.assign({}, res.numbers, cls);
      state.region = region;
      var off = document.createElement("canvas");
      state.overlay = M.paintOverlay(off, state.imageData, region, res);
      state.mode = "idle";
      state.view = "overlay";
      updateModeUI();
      updateResultUI();
      addHistory();
      render();
      setHint("已计算。点“圈选头甲壳”可重新标注。");

      var tail = state.result.quality === "OK"
        ? "仅作外观参照，结合储藏记录与鲜度检测复核。"
        : state.result.quality + "，建议重拍。";
      setStatus(num(state.result.dark_pixels, 0) + " / " + num(state.result.roi_pixels, 0) + " 个像素，参照亮度 " +
        fmt(state.result.ref_luma, 1) + "。" + tail, state.result.quality !== "OK");
    } catch (err) {
      setStatus(err.message, true);
      setHint(err.message, true);
      toast(err.message, true);
    }
  }

  function updateResultUI() {
    var r = state.result;
    var has = !!r;
    $("metricValue").textContent = has ? fmt(r.dark_pct, 2) : "—";
    $("statRoi").textContent = has ? num(r.roi_pixels, 0) : "—";
    $("statDark").textContent = has ? num(r.dark_pixels, 0) : "—";
    $("statRef").textContent = has ? fmt(r.ref_luma, 1) : "—";
    $("statRel").textContent = has ? fmt(r.median_relative_luma, 4) : "—";
    $("statT50").textContent = has ? fmt(r.pct_t050, 2) + "%" : "—";
    $("statT60").textContent = has ? fmt(r.pct_t060, 2) + "%" : "—";

    $("regionSummary").hidden = !has;
    if (has && state.region && state.imageData) {
      var geo = M.positions(state.imageData.width, state.imageData.height, state.region);
      $("sumPoints").textContent = state.region.head.length + " 个";
      $("sumRef").textContent = (geo.box[2] - geo.box[0] + 1) + " × " + (geo.box[3] - geo.box[1] + 1) + " px";
    }

    var pill = $("stagePill");
    pill.textContent = has ? r.stage_zh : "等待测量";
    pill.setAttribute("data-stage", has ? r.stage : "idle");

    var quality = $("qualityTag");
    if (has) {
      quality.textContent = r.quality === "OK" ? "质量 OK" : r.quality;
      quality.classList.toggle("bad", r.quality !== "OK");
    } else {
      quality.textContent = "等待测量";
      quality.classList.remove("bad");
    }

    var marker = $("positionMarker");
    var fill = $("positionFill");
    if (has) {
      var pos = clamp((r.dark_pct - D.anchors.early) / (D.anchors.late - D.anchors.early), 0, 1);
      fill.style.width = (pos * 100).toFixed(1) + "%";
      marker.hidden = false;
      marker.style.left = (pos * 100).toFixed(1) + "%";
      $("positionNote").textContent = r.quality === "OK"
        ? "相对位置 s = " + fmt(r.relative_position, 3) + "，两端参照 " + fmt(D.anchors.early, 1) + "% ↔ " + fmt(D.anchors.late, 1) + "%。"
        : "参照质量不满足（s = " + fmt(r.relative_position, 3) + "），本次仅作记录，建议重拍。";

      var verdict;
      if (r.quality !== "OK") {
        verdict = "解读 · 参照质量不满足（" + r.quality + "），本次结果仅作记录，建议按拍摄建议重拍。";
      } else if (r.stage === "early") {
        verdict = "解读 · 外观更接近储藏 0 天的参照照片，暗区占比落在两端参照的低端。";
      } else if (r.stage === "late") {
        verdict = "解读 · 外观更接近储藏 9 天的参照照片，暗区占比落在两端参照的高端。";
      } else {
        verdict = "解读 · 落在外观过渡带（s 0.35–0.65），单凭这张照片不足以区分端点，建议结合储藏记录复核。";
      }
      $("verdictText").textContent = verdict;
    } else {
      fill.style.width = "0%";
      marker.hidden = true;
      $("positionNote").textContent = "相对位置 s 用于把暗区占比映射到两端参照之间。";
      $("verdictText").textContent = "载入示例或照片后，这里会给出端点外观解读。";
    }

    ["saveOverlay", "saveJson", "saveRoi", "saveReport", "copyResult"].forEach(function (id) {
      $(id).disabled = !has;
    });
    updateViewToggle();
  }

  function updateViewToggle() {
    var show = !!state.result;
    $("viewToggle").hidden = !show;
    if (!show) return;
    $("viewToggle").querySelectorAll("button[data-view]").forEach(function (btn) {
      var active = btn.getAttribute("data-view") === state.view;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  /* ---------------- 载入图像 ---------------- */

  function loadImageElement(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.decoding = "async";
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("图像载入失败：" + url)); };
      img.src = url;
    });
  }

  function prepareImage(source) {
    var w0 = source.naturalWidth || source.width;
    var h0 = source.naturalHeight || source.height;
    if (!w0 || !h0) throw new Error("无法读取图像尺寸。");
    var scale = Math.min(1, 2200 / Math.max(w0, h0));
    var w = Math.max(1, Math.round(w0 * scale));
    var h = Math.max(1, Math.round(h0 * scale));
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    var cx = c.getContext("2d", { willReadFrequently: true });
    cx.imageSmoothingQuality = "high";
    cx.drawImage(source, 0, 0, w, h);

    var data;
    try {
      data = cx.getImageData(0, 0, w, h);
    } catch (e) {
      throw new Error("浏览器阻止了像素读取。请通过本地服务器打开（Windows 双击 start.bat），或先使用内置图例。");
    }
    return { canvas: c, data: data, width: w, height: h };
  }

  function resetForImage() {
    state.result = null;
    state.region = null;
    state.overlay = null;
    state.head = [];
    state.ref = [];
    state.drag = null;
    state.mode = "idle";
    state.view = "overlay";
    updateResultUI();
    updateModeUI();
  }

  async function loadSample(id) {
    var sample = D.samples.find(function (s) { return s.id === id; });
    if (!sample) { toast("找不到示例 " + id, true); return; }
    state.busy = true;
    $("stageEmpty").hidden = false;
    $("stageEmpty").textContent = "正在读取图例…";
    try {
      var img = await loadImageElement("data/photos/" + id + ".png");
      var prepared = prepareImage(img);
      resetForImage();
      state.imageData = prepared.data;
      state.imageCanvas = prepared.canvas;
      state.name = id;
      state.sample = sample;
      state.head = sample.region.head.map(function (p) { return [p[0], p[1]]; });
      state.ref = [
        [sample.region.reference[0], sample.region.reference[1]],
        [sample.region.reference[2], sample.region.reference[3]],
      ];
      $("imageMeta").textContent = prepared.width + " × " + prepared.height + " px";
      $("stageTag").textContent = id;
      $("sampleSelect").value = id;
      $("stageEmpty").hidden = true;
      state.mode = "idle";
      compute();
      if (state.result) {
        setStatus("内置图例 " + id + " · 已套用归档选区，数值与 measurements.csv 一致。可重圈选区后重算。");
      }
    } catch (err) {
      $("stageEmpty").hidden = true;
      setStatus(err.message, true);
      toast(err.message, true);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function importRoiFile(file) {
    if (!state.imageData) { toast("请先打开照片或载入示例。", true); return; }
    try {
      var text = await file.text();
      var region = M.validateRegion(JSON.parse(text));
      state.head = region.head.map(function (p) { return [p[0], p[1]]; });
      state.ref = [
        [region.reference[0], region.reference[1]],
        [region.reference[2], region.reference[3]],
      ];
      state.mode = "idle";
      state.result = null;
      state.overlay = null;
      state.view = "overlay";
      updateModeUI();
      updateResultUI();
      compute();
      if (state.result) setStatus("已导入选区 " + file.name + " 并完成计算。");
    } catch (err) {
      setStatus("选区文件无法读取：" + err.message, true);
      toast("选区文件无法读取：" + err.message, true);
    }
  }

  async function loadFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type) && !/\.(png|jpe?g|bmp|tiff?|webp)$/i.test(file.name)) {
      toast("请选择图片文件。", true);
      return;
    }
    state.busy = true;
    $("stageEmpty").hidden = false;
    $("stageEmpty").textContent = "正在读取照片…";
    try {
      var source;
      if (window.createImageBitmap) {
        source = await createImageBitmap(file, { imageOrientation: "from-image" });
      } else {
        var url = URL.createObjectURL(file);
        source = await loadImageElement(url);
        URL.revokeObjectURL(url);
      }
      var prepared = prepareImage(source);
      resetForImage();
      state.imageData = prepared.data;
      state.imageCanvas = prepared.canvas;
      state.name = file.name;
      state.sample = null;
      state.mode = "head";
      $("imageMeta").textContent = prepared.width + " × " + prepared.height + " px";
      $("stageTag").textContent = file.name;
      $("stageEmpty").hidden = true;
      updateModeUI();
      setHint("沿头甲壳边缘依次点选，至少 3 个点。避开复眼、虾须和腹部。");
      setStatus("已载入 " + file.name + "。请先圈选头甲壳，再框选浅色参照。");
      render();
    } catch (err) {
      $("stageEmpty").hidden = true;
      setStatus(err.message, true);
      toast(err.message, true);
    } finally {
      state.busy = false;
    }
  }

  /* ---------------- 导出 ---------------- */

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
  }

  function resultPayload() {
    var r = state.result;
    return {
      sample: baseName(),
      roi_pixels: r.roi_pixels,
      dark_pixels: r.dark_pixels,
      dark_pct: r.dark_pct,
      ref_luma: r.ref_luma,
      median_relative_luma: r.median_relative_luma,
      pct_t050: r.pct_t050,
      pct_t060: r.pct_t060,
      quality: r.quality,
      stage: r.stage,
      stage_zh: r.stage_zh,
      relative_position: r.relative_position,
      threshold: M.THRESHOLD,
    };
  }

  function saveOverlay() {
    if (!state.overlay) return;
    state.overlay.toBlob(function (blob) {
      if (!blob) { toast("导出失败，请重试。", true); return; }
      downloadBlob(blob, baseName() + "_overlay.png");
      toast("已导出叠加图。");
    }, "image/png");
  }

  function saveJson() {
    if (!state.result) return;
    var text = JSON.stringify(resultPayload(), null, 2) + "\n";
    downloadBlob(new Blob([text], { type: "application/json;charset=utf-8" }), baseName() + "_result.json");
    toast("已导出结果 JSON。");
  }

  function saveRoi() {
    if (!state.region) return;
    var text = JSON.stringify(state.region, null, 2) + "\n";
    downloadBlob(new Blob([text], { type: "application/json;charset=utf-8" }), baseName() + "_roi.json");
    toast("已导出选区 JSON。");
  }

  function saveReport() {
    if (!state.result || !state.overlay) return;
    var r = state.result;
    var stageColor = { early: "#2d7c59", late: "#a8452f", review: "#98701c" }[r.stage] || "#0f5f63";
    var quality = r.quality === "OK" ? "OK" : r.quality;
    var meta = [
      ["测区像素", num(r.roi_pixels, 0)],
      ["暗像素", num(r.dark_pixels, 0)],
      ["参照亮度中位数 B", fmt(r.ref_luma, 1)],
      ["相对亮度中位数", fmt(r.median_relative_luma, 4)],
      ["阈值 0.50 暗区占比", fmt(r.pct_t050, 2) + "%"],
      ["阈值 0.60 暗区占比", fmt(r.pct_t060, 2) + "%"],
      ["质量检查", quality],
    ].map(function (row) {
      return "<tr><th>" + escapeHtml(row[0]) + "</th><td>" + escapeHtml(row[1]) + "</td></tr>";
    }).join("");

    var verdict = $("verdictText").textContent.replace(/^解读 · /, "");
    var geo = M.positions(state.imageData.width, state.imageData.height, state.region);
    var refW = geo.box[2] - geo.box[0] + 1;
    var refH = geo.box[3] - geo.box[1] + 1;
    var pos = clamp((r.dark_pct - D.anchors.early) / (D.anchors.late - D.anchors.early), 0, 1) * 100;
    var html = "<!doctype html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n" +
      "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n" +
      "<title>虾头黑化测量报告 · " + escapeHtml(baseName()) + "</title>\n<style>\n" +
      ":root{--ink:#16292d;--muted:#6a7b7d;--teal:#0f5f63;--line:#dfe4dd}\n" +
      "*{box-sizing:border-box}\n" +
      "body{margin:0;background:#f4f3ee;color:var(--ink);font-family:\"Inter\",\"Noto Sans SC\",\"Microsoft YaHei\",system-ui,sans-serif;font-size:14px;line-height:1.65}\n" +
      ".sheet{max-width:840px;margin:32px auto;background:#fffefb;border:1px solid var(--line);border-radius:16px;padding:40px 44px;box-shadow:0 20px 60px -40px rgba(20,40,45,.5)}\n" +
      ".eyebrow{font-size:10px;letter-spacing:.18em;color:var(--teal);text-transform:uppercase;margin:0 0 8px}\n" +
      "h1{font-size:28px;margin:0 0 4px;letter-spacing:-.02em}\n" +
      ".meta{color:var(--muted);font-size:12px;margin:0}\n" +
      ".hero{display:grid;grid-template-columns:1.15fr .85fr;gap:22px;margin:22px 0 24px;align-items:start}\n" +
      ".hero img{width:100%;border-radius:10px;border:1px solid var(--line);display:block}\n" +
      ".score{padding:10px 0}\n" +
      ".pct{font-family:\"Bahnschrift\",sans-serif;font-size:56px;line-height:1;color:var(--teal);letter-spacing:-.03em}\n" +
      ".pct span{font-size:20px;color:var(--muted)}\n" +
      ".label{color:var(--muted);font-size:12px;margin-top:2px}\n" +
      ".pill{display:inline-block;margin-top:14px;padding:6px 12px;border-radius:999px;border:1px solid;font-size:12px;font-weight:600}\n" +
      ".s{margin-top:10px;color:var(--muted);font-size:12px}\n" +
      ".posbar{position:relative;height:8px;border-radius:999px;background:linear-gradient(90deg,#2d7c59,#a6a13e 50%,#a8452f);margin-top:18px}\n" +
      ".posbar i{position:absolute;top:50%;width:13px;height:13px;margin:-6.5px 0 0 -6.5px;border-radius:50%;background:#fff;border:3px solid #0f5f63;box-shadow:0 1px 4px rgba(0,0,0,.25)}\n" +
      ".poslabel{display:flex;justify-content:space-between;font-size:10px;color:var(--muted);margin-top:5px}\n" +
      ".meta2{font-size:11px;color:var(--muted);margin-top:14px;padding-top:10px;border-top:1px dashed #e4e8e1}\n" +
      "table{width:100%;border-collapse:collapse;font-size:12.5px;margin:6px 0 18px}\n" +
      "th,td{padding:7px 10px;border-bottom:1px solid #eef0ea;text-align:left}\n" +
      "th{width:44%;color:var(--muted);font-weight:500}\n" +
      "td{text-align:right;font-variant-numeric:tabular-nums}\n" +
      ".verdict{padding:11px 14px;border-radius:10px;background:#eef4ef;border:1px solid #dfeae2;color:#2f5052;font-size:12.5px;margin:0 0 16px}\n" +
      ".note{color:var(--muted);font-size:11.5px;border-top:1px solid var(--line);padding-top:14px;margin-top:18px}\n" +
      ".foot{display:flex;justify-content:space-between;gap:20px;align-items:center;margin-top:22px}\n" +
      ".src{font-size:10.5px;color:var(--muted);max-width:72%}\n" +
      "button{font:inherit;font-size:12px;padding:8px 14px;border-radius:8px;border:1px solid var(--teal);background:var(--teal);color:#fff;cursor:pointer;white-space:nowrap}\n" +
      "@media print{body{background:#fff}.sheet{margin:0;border:0;box-shadow:none;max-width:none;padding:16mm 15mm}button{display:none}}\n" +
      "@media(max-width:700px){.sheet{margin:12px;padding:24px}.hero{grid-template-columns:1fr}}\n" +
      "</style>\n</head>\n<body>\n<div class=\"sheet\">\n" +
      "<p class=\"eyebrow\">虾头黑化与鲜度辅助识别 · Web</p>\n" +
      "<h1>测量报告</h1>\n" +
      "<p class=\"meta\">样品 " + escapeHtml(baseName()) + " · 生成于 " + escapeHtml(new Date().toLocaleString("zh-CN", { hour12: false })) + " · 主阈值 0.55</p>\n" +
      "<div class=\"hero\">\n<img src=\"" + state.overlay.toDataURL("image/png") + "\" alt=\"暗像素叠加图\">\n" +
      "<div class=\"score\">\n<div class=\"pct\">" + fmt(r.dark_pct, 2) + "<span>%</span></div>\n" +
      "<div class=\"label\">头甲壳暗区占比</div>\n" +
      "<div class=\"pill\" style=\"color:" + stageColor + ";border-color:" + stageColor + "33;background:" + stageColor + "14\">" + escapeHtml(r.stage_zh) + "</div>\n" +
      "<div class=\"s\">相对位置 s = " + fmt(r.relative_position, 3) + " · 端点参照 " + fmt(D.anchors.early, 1) + "% ↔ " + fmt(D.anchors.late, 1) + "%</div>\n" +
      "<div class=\"posbar\"><i style=\"left:" + pos.toFixed(1) + "%\"></i></div>\n" +
      "<div class=\"poslabel\"><span>初期 " + fmt(D.anchors.early, 1) + "%</span><span>后期 " + fmt(D.anchors.late, 1) + "%</span></div>\n" +
      "<div class=\"meta2\">头甲壳 " + state.region.head.length + " 点 · 参照框 " + refW + " × " + refH + " px · 图像 " + state.imageData.width + " × " + state.imageData.height + " px</div>\n" +
      "</div>\n</div>\n" +
      "<table>\n" + meta + "\n</table>\n" +
      "<p class=\"verdict\">" + escapeHtml(verdict) + "</p>\n" +
      "<p class=\"note\">方法：Y = (2126R + 7152G + 722B) / 10000；同图浅色参照亮度中位数 B；Y / B &lt; 0.55 记为暗像素。s 是线性位置，不是概率，也不是鲜度分数。本报告仅作外观辅助，不能据此判断可食用性。</p>\n" +
      "<div class=\"foot\">\n<div class=\"src\">图像：Ouyang Zheng et al., Foods 2025, 14(17), 2928, Figure 2. CC BY 4.0。裁图与测区标注为本作品新增。</div>\n" +
      "<button onclick=\"window.print()\">打印 / 另存为 PDF</button>\n</div>\n" +
      "</div>\n</body>\n</html>\n";

    downloadBlob(new Blob([html], { type: "text/html;charset=utf-8" }), baseName() + "_report.html");
    toast("已导出报告，打开后可打印为 PDF。");
  }

  function copyResult() {
    if (!state.result) return;
    var r = state.result;
    var text = "虾头暗区占比 " + fmt(r.dark_pct, 2) + "%（" + r.dark_pixels + "/" + r.roi_pixels +
      " 像素，参照亮度 " + fmt(r.ref_luma, 1) + "）· " + r.stage_zh +
      "（s=" + fmt(r.relative_position, 3) + "）· 仅作外观参照";
    var done = function () { toast("摘要已复制。"); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { toast("复制失败，请手动选择。", true); });
    } else {
      var ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); done(); } catch (e) { toast("复制失败。", true); }
      ta.remove();
    }
  }

  /* ---------------- CSV ---------------- */

  function pyNum(v, digits) {
    var s = Number(v).toFixed(digits);
    s = s.replace(/0+$/, "").replace(/\.$/, ".0");
    return s;
  }

  function measurementsCSV() {
    var head = "id,treatment,day,roi_pixels,dark_pixels,dark_pct,ref_luma,median_relative_luma,pct_t050,pct_t060,quality";
    var lines = D.samples.map(function (s) {
      return [s.id, s.treatment, s.day, s.roi_pixels, s.dark_pixels, pyNum(s.dark_pct, 4), pyNum(s.ref_luma, 3),
        pyNum(s.median_relative_luma, 4), pyNum(s.pct_t050, 4), pyNum(s.pct_t060, 4), s.quality].join(",");
    });
    return head + "\r\n" + lines.join("\r\n") + "\r\n";
  }

  function byGroupCSV() {
    var head = "treatment,day,n_crops,median_dark_pct,median_t050,median_t060";
    var lines = D.byGroupDay.map(function (r) {
      return [r.treatment, r.day, r.n_crops, pyNum(r.median_dark_pct, 4), pyNum(r.median_t050, 4), pyNum(r.median_t060, 4)].join(",");
    });
    return head + "\r\n" + lines.join("\r\n") + "\r\n";
  }

  function downloadCSV(text, filename) {
    downloadBlob(new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8" }), filename);
    toast("已导出 " + filename);
  }

  /* ---------------- 图库 ---------------- */

  var filters = { group: "all", day: "all" };

  function renderGallery() {
    var list = D.samples.filter(function (s) {
      return (filters.group === "all" || s.treatment === filters.group) &&
        (filters.day === "all" || String(s.day) === filters.day);
    });
    $("galleryGrid").innerHTML = list.map(function (s) {
      var pct = clamp(s.dark_pct, 0, 100);
      return '<button class="sample-card" type="button" data-id="' + s.id + '" aria-label="在工作台打开 ' + s.id + '">' +
        '<span class="sample-thumb">' +
        '<img src="data/photos/' + s.id + '.png" alt="' + s.treatment + ' 第 ' + s.day + ' 天的虾头照片" loading="lazy" width="' + s.width + '" height="' + s.height + '">' +
        '<span class="day-badge">D' + s.day + '</span>' +
        '<span class="treat-badge">' + s.treatment + '</span>' +
        '</span>' +
        '<span class="sample-body">' +
        '<span class="sample-name">' + s.id + '</span>' +
        '<span class="sample-metric"><span class="sample-pct">' + fmt(s.dark_pct, 2) + '%</span>' +
        '<span class="sample-stage" data-stage="' + s.stage + '">' + SHORT_STAGE[s.stage] + '</span></span>' +
        '<span class="sample-bar"><i style="width:' + pct.toFixed(1) + '%"></i></span>' +
        '</span></button>';
    }).join("");
    $("galleryCount").textContent = list.length + " / " + D.samples.length + " 张";
    $("galleryNote").textContent = "卡片数值来自 results/measurements.csv；外观提示由全体端点参照计算，D3/D6 仅用于观察轨迹，不构成鲜度判定。";
  }

  var QUICK_IDS = ["Control_D0_1", "Control_D6_2", "LJT_D9_3", "4HR_D9_1"];

  function renderQuick() {
    $("quickList").innerHTML = QUICK_IDS.map(function (id) {
      var s = D.samples.find(function (x) { return x.id === id; });
      if (!s) return "";
      return '<button class="quick-item" type="button" data-id="' + id + '" title="载入 ' + id + '">' +
        '<img src="data/photos/' + id + '.png" alt="" width="36" height="36" loading="lazy">' +
        '<span><b>' + id + '</b><em>' + fmt(s.dark_pct, 2) + '% · ' + SHORT_STAGE[s.stage] + '</em></span>' +
        "</button>";
    }).join("");
  }

  /* ---------------- 静态表格与图表 ---------------- */

  function renderCharts() {
    C.trend($("trendChart"), D);
    C.sensitivity($("sensitivityChart"), D);
  }

  function renderTables() {
    $("heldBody").innerHTML = D.heldout.map(function (r) {
      var outcome = { correct: "一致", review: "复核", wrong: "相反" }[r.outcome];
      return "<tr>" +
        '<td class="mono">' + r.id + "</td>" +
        "<td>" + r.test_treatment + "</td>" +
        "<td>D" + r.day + " · " + (r.true_endpoint === "early" ? "初期" : "后期") + "</td>" +
        '<td class="mono">' + fmt(r.early_anchor, 1) + " – " + fmt(r.late_anchor, 1) + "</td>" +
        '<td class="num">' + fmt(r.dark_pct, 2) + "</td>" +
        '<td class="num">' + fmt(r.relative_position, 3) + "</td>" +
        "<td>" + r.stage_zh + "</td>" +
        '<td><span class="outcome ' + r.outcome + '">' + outcome + "</span></td>" +
        "</tr>";
    }).join("");

    $("byGroupBody").innerHTML = D.byGroupDay.map(function (r) {
      return "<tr><td>" + r.treatment + "</td>" +
        '<td class="num">D' + r.day + "</td>" +
        '<td class="num">' + r.n_crops + "</td>" +
        '<td class="num">' + fmt(r.median_dark_pct, 2) + "</td>" +
        '<td class="num">' + fmt(r.median_t050, 2) + "</td>" +
        '<td class="num">' + fmt(r.median_t060, 2) + "</td></tr>";
    }).join("");
  }

  function renderAttribution() {
    var a = D.attribution;
    $("citation").textContent = a.citation;
    $("doiLink").href = a.doi;
    $("figureLink").href = a.figure;
    $("licenseLink").href = a.licenseUrl;
    $("licenseLink").textContent = a.license;
  }

  function populateSelect() {
    var sel = $("sampleSelect");
    sel.innerHTML = D.groups.map(function (g) {
      return '<optgroup label="' + g + '">' + D.samples.filter(function (s) { return s.treatment === g; }).map(function (s) {
        return '<option value="' + s.id + '">' + s.id + " · D" + s.day + "</option>";
      }).join("") + "</optgroup>";
    }).join("");
    sel.value = "Control_D6_2";
  }

  function bindLegend() {
    $("trendLegend").addEventListener("click", function (evt) {
      var btn = evt.target.closest(".legend-btn");
      if (!btn) return;
      var name = btn.getAttribute("data-series");
      btn.classList.toggle("off");
      var svg = $("trendChart").querySelector("svg");
      if (!svg) return;
      var group = svg.querySelector('.series[data-series="' + name + '"]');
      if (group) group.classList.toggle("hidden", btn.classList.contains("off"));
    });
  }

  /* ---------------- 路由 ---------------- */

  var PAGES = ["workbench", "gallery", "trends", "method"];

  function route() {
    var hash = location.hash.replace(/^#/, "");
    var page = PAGES.indexOf(hash) >= 0 ? hash : "workbench";
    PAGES.forEach(function (name) {
      var el = $(name);
      if (el) el.hidden = name !== page;
    });
    document.querySelectorAll("[data-tab]").forEach(function (a) {
      var active = a.getAttribute("data-tab") === page;
      a.classList.toggle("active", active);
      if (active) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    if (page === "workbench") requestAnimationFrame(render);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  /* ---------------- 绑定 ---------------- */

  function bind() {
    $("openFile").addEventListener("click", function () { $("fileInput").click(); });
    $("fileInput").addEventListener("change", function (evt) {
      var file = evt.target.files && evt.target.files[0];
      if (file) loadFile(file);
      evt.target.value = "";
    });
    $("importRoi").addEventListener("click", function () {
      if (!state.imageData) { toast("请先打开照片或载入示例。", true); return; }
      $("roiInput").click();
    });
    $("roiInput").addEventListener("change", function (evt) {
      var file = evt.target.files && evt.target.files[0];
      if (file) importRoiFile(file);
      evt.target.value = "";
    });
    $("loadSample").addEventListener("click", function () { loadSample($("sampleSelect").value); });
    $("sampleSelect").addEventListener("change", function () { /* 由“载入图例”确认 */ });

    $("modeHead").addEventListener("click", function () { setMode("head"); });
    $("modeRef").addEventListener("click", function () { setMode("ref"); });
    $("calcBtn").addEventListener("click", compute);
    $("viewToggle").addEventListener("click", function (evt) {
      var btn = evt.target.closest("button[data-view]");
      if (!btn || !state.result) return;
      state.view = btn.getAttribute("data-view");
      updateViewToggle();
      render();
    });
    $("quickList").addEventListener("click", function (evt) {
      var item = evt.target.closest(".quick-item");
      if (item) loadSample(item.getAttribute("data-id"));
    });
    $("undoBtn").addEventListener("click", function () {
      if (state.result) return;
      if (state.mode === "head" && state.head.length) state.head.pop();
      else if (state.mode === "ref" && state.ref.length) state.ref.pop();
      else if (!state.mode) { setHint("先选择“圈选头甲壳”或“框选参照区”。"); return; }
      render();
    });
    $("clearBtn").addEventListener("click", function () {
      state.head = [];
      state.ref = [];
      state.result = null;
      state.region = null;
      state.overlay = null;
      state.mode = "idle";
      state.view = "overlay";
      updateResultUI();
      updateModeUI();
      render();
      setHint("已清空选区。点“圈选头甲壳”重新开始。");
      setStatus("选区已清空。");
    });

    $("saveOverlay").addEventListener("click", saveOverlay);
    $("saveJson").addEventListener("click", saveJson);
    $("saveRoi").addEventListener("click", saveRoi);
    $("saveReport").addEventListener("click", saveReport);
    $("copyResult").addEventListener("click", copyResult);

    $("downloadCsv").addEventListener("click", function () { downloadCSV(measurementsCSV(), "measurements.csv"); });
    $("downloadByGroup").addEventListener("click", function () { downloadCSV(byGroupCSV(), "by_group_day.csv"); });

    $("clearHistory").addEventListener("click", function () {
      state.history = [];
      try { sessionStorage.removeItem("shrimpHistory"); } catch (e) { /* ignore */ }
      renderHistory();
      toast("会话记录已清空。");
    });

    document.querySelectorAll("[data-filter]").forEach(function (group) {
      group.addEventListener("click", function (evt) {
        var chip = evt.target.closest(".chip");
        if (!chip) return;
        group.querySelectorAll(".chip").forEach(function (c) { c.classList.remove("active"); });
        chip.classList.add("active");
        filters[group.getAttribute("data-filter")] = chip.getAttribute("data-value");
        renderGallery();
      });
    });

    $("galleryGrid").addEventListener("click", function (evt) {
      var card = evt.target.closest(".sample-card");
      if (!card) return;
      var id = card.getAttribute("data-id");
      location.hash = "workbench";
      loadSample(id);
    });

    document.querySelectorAll("[data-tab]").forEach(function (a) {
      a.addEventListener("click", function (evt) {
        evt.preventDefault();
        var page = a.getAttribute("data-tab");
        if (location.hash === "#" + page) route(); else location.hash = page;
      });
    });

    document.addEventListener("keydown", function (evt) {
      if (evt.target.matches("input, select, textarea")) return;
      if ($("workbench").hidden) return;
      if (evt.key === "Enter") { evt.preventDefault(); compute(); }
      else if (evt.key === "Backspace") { evt.preventDefault(); $("undoBtn").click(); }
      else if (evt.key === "1") setMode("head");
      else if (evt.key === "2") setMode("ref");
    });

    stage.addEventListener("dragover", function (evt) { evt.preventDefault(); stage.classList.add("drop"); });
    stage.addEventListener("dragleave", function () { stage.classList.remove("drop"); });
    stage.addEventListener("drop", function (evt) {
      evt.preventDefault();
      stage.classList.remove("drop");
      var file = evt.dataTransfer.files && evt.dataTransfer.files[0];
      if (file) loadFile(file);
    });

    window.addEventListener("hashchange", route);
    if (window.ResizeObserver) new ResizeObserver(function () { render(); }).observe(stage);
    else window.addEventListener("resize", render);
  }

  function fileProtocolWarning() {
    if (location.protocol !== "file:") return;
    var bar = document.createElement("div");
    bar.className = "file-warning";
    bar.innerHTML = "<strong>当前以文件方式打开。</strong> 浏览器会阻止读取本地图片像素，示例无法计算。请关闭本页，" +
      "在项目目录运行 <code>start.bat</code>（Windows）或 <code>python -m http.server 8000</code>，" +
      "然后访问 <code>http://localhost:8000</code>。";
    document.body.insertBefore(bar, document.body.firstChild);
  }

  /* ---------------- 启动 ---------------- */

  function init() {
    var isFile = location.protocol === "file:";
    if (isFile) fileProtocolWarning();
    if (REPO_URL) {
      var link = $("repoLink");
      link.href = REPO_URL;
      link.hidden = false;
    }
    populateSelect();
    renderGallery();
    renderQuick();
    renderCharts();
    renderTables();
    renderAttribution();
    loadHistory();
    bindLegend();
    bind();
    updateResultUI();
    updateModeUI();
    route();
    if (isFile) {
      $("stageEmpty").hidden = false;
      $("stageEmpty").textContent = "请先运行 start.bat，再用 http://127.0.0.1:8000/ 打开";
      setStatus("当前以文件方式打开，浏览器禁止读取图片像素。请按页面顶部提示启动本地服务器。", true);
    } else {
      loadSample("Control_D6_2");
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
