/*
 * 虾头黑化测量核心 —— shrimp_lab.py 的浏览器移植。
 * 与 Python 原版共用同一套规则：像素中心偶奇填充、编码后 RGB 加权亮度、
 * 同图参照亮度中位数、0.55 相对阈值、0.50/0.60 敏感性对照。
 * 纯函数，无 DOM 依赖，可在 Node 中逐像素核对 results/measurements.csv。
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ShrimpMeasure = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var THRESHOLD = 0.55;
  var LABELS = { early: "接近初期外观", late: "接近后期外观", review: "需复核" };
  var GROUPS = ["Control", "LJT", "4HR"];
  var DAYS = [0, 3, 6, 9];

  function roundTo(x, digits) {
    var m = Math.pow(10, digits);
    return Math.round(x * m) / m;
  }

  /* numpy.rint：四舍六入五取偶。坐标映射必须与 Python 完全一致。 */
  function rint(x) {
    var f = Math.floor(x);
    var d = x - f;
    if (d > 0.5) return f + 1;
    if (d < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  }

  function isFiniteNumber(v) {
    return typeof v === "number" && isFinite(v);
  }

  function validateRegion(region) {
    if (!region || typeof region !== "object" || !region.head || !region.reference) {
      throw new Error("选区文件需要 head 多边形和 reference 矩形。");
    }
    var head = region.head;
    var ref = region.reference;
    if (!Array.isArray(head) || head.length < 3) {
      throw new Error("头甲壳至少需要三个顶点，参考区需要矩形的两个对角。");
    }
    if (!Array.isArray(ref) || ref.length !== 4 || !ref.every(isFiniteNumber)) {
      throw new Error("头甲壳至少需要三个顶点，参考区需要矩形的两个对角。");
    }
    for (var i = 0; i < head.length; i++) {
      if (!Array.isArray(head[i]) || head[i].length !== 2 ||
          !isFiniteNumber(head[i][0]) || !isFiniteNumber(head[i][1])) {
        throw new Error("头甲壳至少需要三个顶点，参考区需要矩形的两个对角。");
      }
      if (head[i][0] < 0 || head[i][0] > 1 || head[i][1] < 0 || head[i][1] > 1) {
        throw new Error("选区必须是 0 到 1 范围内的有限坐标。");
      }
    }
    for (var k = 0; k < 4; k++) {
      if (ref[k] < 0 || ref[k] > 1) throw new Error("选区必须是 0 到 1 范围内的有限坐标。");
    }
    if (ref[2] <= ref[0] || ref[3] <= ref[1]) throw new Error("参考矩形没有正面积。");
    return { head: head, reference: ref };
  }

  /* 归一化坐标 → 像素坐标。size = 图像宽高各减一。 */
  function positions(width, height, region) {
    validateRegion(region);
    var sw = width - 1, sh = height - 1;
    var pts = region.head.map(function (p) {
      return [rint(p[0] * sw), rint(p[1] * sh)];
    });
    var r = region.reference;
    var box = [rint(r[0] * sw), rint(r[1] * sh), rint(r[2] * sw), rint(r[3] * sh)];
    return { points: pts, box: box };
  }

  /* 偶奇规则在多边形包围盒内逐像素求值，取样点为像素中心（x+0.5, y+0.5）。 */
  function polygonMask(width, height, points) {
    var left = points[0][0], right = points[0][0], top = points[0][1], bottom = points[0][1];
    for (var i = 1; i < points.length; i++) {
      var px = points[i][0], py = points[i][1];
      if (px < left) left = px;
      if (px > right) right = px;
      if (py < top) top = py;
      if (py > bottom) bottom = py;
    }
    left = Math.max(0, left);
    top = Math.max(0, top);
    right = Math.min(width - 1, right);
    bottom = Math.min(height - 1, bottom);
    var bw = Math.max(0, right - left + 1);
    var bh = Math.max(0, bottom - top + 1);
    var mask = new Uint8Array(bw * bh);
    var edges = [];
    for (var e = 0; e < points.length; e++) {
      var a = points[e], b = points[(e + 1) % points.length];
      if (a[1] === b[1]) continue;
      edges.push([a[0], a[1], b[0], b[1]]);
    }
    var count = 0;
    for (var yy = 0; yy < bh; yy++) {
      var Y = 2 * (top + yy) + 1;
      var row = yy * bw;
      for (var xx = 0; xx < bw; xx++) {
        var X = 2 * (left + xx) + 1;
        var inside = false;
        for (var n = 0; n < edges.length; n++) {
          var xa = edges[n][0], ya = edges[n][1], xb = edges[n][2], yb = edges[n][3];
          if (ya > yb) {
            var tx = xa; xa = xb; xb = tx;
            var ty = ya; ya = yb; yb = ty;
          }
          if (2 * ya <= Y && Y < 2 * yb && (X - 2 * xa) * (yb - ya) < (Y - 2 * ya) * (xb - xa)) {
            inside = !inside;
          }
        }
        if (inside) { mask[row + xx] = 1; count++; }
      }
    }
    return { mask: mask, left: left, top: top, width: bw, height: bh, count: count };
  }

  function lumaTable(data, width, height) {
    var n = width * height;
    var out = new Uint32Array(n);
    for (var i = 0, p = 0; i < n; i++, p += 4) {
      out[i] = 2126 * data[p] + 7152 * data[p + 1] + 722 * data[p + 2];
    }
    return out;
  }

  function median(sorted) {
    var n = sorted.length;
    if (!n) return NaN;
    if (n % 2) return sorted[(n - 1) / 2];
    return (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  }

  /* numpy 默认线性插值分位数 */
  function percentile(sorted, q) {
    var n = sorted.length;
    if (!n) return NaN;
    var h = (n - 1) * q;
    var lo = Math.floor(h);
    var frac = h - lo;
    if (lo + 1 >= n) return sorted[n - 1];
    return sorted[lo] + frac * (sorted[lo + 1] - sorted[lo]);
  }

  function measure(imageData, region, threshold) {
    threshold = threshold == null ? THRESHOLD : threshold;
    var width = imageData.width, height = imageData.height, data = imageData.data;
    if (width < 24 || height < 24) throw new Error("图片太小，无法选取有效区域。");
    var geo = positions(width, height, region);
    var pm = polygonMask(width, height, geo.points);
    var box = geo.box;
    var x0 = box[0], y0 = box[1], x1 = box[2], y1 = box[3];

    if (pm.count < 40 || (x1 - x0 + 1) * (y1 - y0 + 1) < 25) {
      throw new Error("选区太小，请放大后重新圈定。");
    }
    var overlap = false;
    var oy0 = Math.max(y0, pm.top), oy1 = Math.min(y1, pm.top + pm.height - 1);
    var ox0 = Math.max(x0, pm.left), ox1 = Math.min(x1, pm.left + pm.width - 1);
    for (var oy = oy0; oy <= oy1 && !overlap; oy++) {
      for (var ox = ox0; ox <= ox1; ox++) {
        if (pm.mask[(oy - pm.top) * pm.width + (ox - pm.left)]) { overlap = true; break; }
      }
    }
    if (overlap) throw new Error("参考区不能和头甲壳重叠。");

    var luma = lumaTable(data, width, height);

    var refVals = [];
    for (var ry = y0; ry <= y1; ry++) {
      for (var rx = x0; rx <= x1; rx++) refVals.push(luma[ry * width + rx]);
    }
    refVals.sort(function (a, b) { return a - b; });
    var refYRaw = median(refVals);
    var refY = refYRaw / 10000;
    if (refY < 45) throw new Error("参照物太暗，请改选同一光照下的浅色无纹区域。");

    var insideVals = [];
    for (var my = 0; my < pm.height; my++) {
      for (var mx = 0; mx < pm.width; mx++) {
        if (pm.mask[my * pm.width + mx]) insideVals.push(luma[(pm.top + my) * width + (pm.left + mx)]);
      }
    }
    insideVals.sort(function (a, b) { return a - b; });

    var spread = (percentile(refVals, 0.9) - percentile(refVals, 0.1)) / 10000;
    var issues = [];
    if (spread > 25) issues.push("参考区明暗不均");
    if (refY > 249) issues.push("参考区可能过曝");

    var darkCount = 0;
    var t50 = 0, t60 = 0;
    var nInside = insideVals.length;
    for (var q = 0; q < nInside; q++) {
      var v = insideVals[q] / refYRaw;
      if (v < threshold) darkCount++;
      if (v < 0.50) t50++;
      if (v < 0.60) t60++;
    }

    var headMask = null;
    if (pm.count) {
      headMask = new Uint8Array(width * height);
      for (var hy = 0; hy < pm.height; hy++) {
        var srcRow = hy * pm.width;
        var dstRow = (pm.top + hy) * width + pm.left;
        for (var hx = 0; hx < pm.width; hx++) {
          if (pm.mask[srcRow + hx]) headMask[dstRow + hx] = 1;
        }
      }
    }

    var numbers = {
      roi_pixels: pm.count,
      dark_pixels: darkCount,
      dark_pct: roundTo(100 * darkCount / pm.count, 4),
      ref_luma: roundTo(refY, 3),
      median_relative_luma: roundTo(median(insideVals) / refYRaw, 4),
      pct_t050: roundTo(100 * t50 / nInside, 4),
      pct_t060: roundTo(100 * t60 / nInside, 4),
      quality: issues.length ? issues.join("；") : "OK",
    };

    return {
      numbers: numbers,
      points: geo.points,
      box: geo.box,
      mask: headMask,
      dark: headMask,
      threshold: threshold,
      luma: luma,
      refY: refY,
      width: width,
      height: height,
    };
  }

  function classify(numbers, anchors) {
    var span = anchors.late - anchors.early;
    var score = (numbers.dark_pct - anchors.early) / span;
    var stage;
    if (numbers.quality !== "OK" || (score >= 0.35 && score <= 0.65)) stage = "review";
    else if (score < 0.35) stage = "early";
    else stage = "late";
    return { stage: stage, stage_zh: LABELS[stage], relative_position: roundTo(score, 5) };
  }

  function fitAnchors(rows) {
    var out = {};
    var ends = [[0, "early"], [9, "late"]];
    for (var i = 0; i < ends.length; i++) {
      var day = ends[i][0], stage = ends[i][1];
      var vals = rows.filter(function (r) { return +r.day === day && r.quality === "OK"; })
                     .map(function (r) { return r.dark_pct; })
                     .sort(function (a, b) { return a - b; });
      if (!vals.length) throw new Error("训练记录中缺少合格的起点或终点样品。");
      out[stage] = roundTo(median(vals), 4);
    }
    if (out.late <= out.early) throw new Error("两端的中位数没有按预期分开，无法建立参照。");
    return out;
  }

  /* 在整幅图上绘制叠加层：暗像素按 40% 原色 + 60% 玫红混合。 */
  function paintOverlay(canvas, imageData, region, result) {
    var width = imageData.width, height = imageData.height;
    canvas.width = width;
    canvas.height = height;
    var ctx = canvas.getContext("2d");
    var out = new Uint8ClampedArray(imageData.data);
    var mask = result.mask;
    for (var i = 0, p = 0; i < mask.length; i++, p += 4) {
      if (!mask[i]) continue;
      var r = Math.round(0.4 * out[p] + 0.6 * 194);
      var g = Math.round(0.4 * out[p + 1] + 0.6 * 45);
      var b = Math.round(0.4 * out[p + 2] + 0.6 * 107);
      out[p] = r; out[p + 1] = g; out[p + 2] = b;
    }
    ctx.putImageData(new ImageData(out, width, height), 0, 0);

    var geo = positions(width, height, region);
    var thickness = Math.max(2, Math.round(Math.min(width, height) / 170));
    ctx.lineWidth = thickness;
    ctx.strokeStyle = "#007f83";
    ctx.lineJoin = "round";
    ctx.beginPath();
    geo.points.forEach(function (pt, idx) {
      if (idx === 0) ctx.moveTo(pt[0] + 0.5, pt[1] + 0.5);
      else ctx.lineTo(pt[0] + 0.5, pt[1] + 0.5);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.strokeStyle = "#b66b18";
    ctx.lineWidth = thickness;
    ctx.strokeRect(geo.box[0] + 0.5, geo.box[1] + 0.5, geo.box[2] - geo.box[0], geo.box[3] - geo.box[1]);
    return canvas;
  }

  return {
    THRESHOLD: THRESHOLD,
    LABELS: LABELS,
    GROUPS: GROUPS,
    DAYS: DAYS,
    rint: rint,
    validateRegion: validateRegion,
    positions: positions,
    polygonMask: polygonMask,
    measure: measure,
    classify: classify,
    fitAnchors: fitAnchors,
    paintOverlay: paintOverlay,
    roundTo: roundTo,
  };
});
