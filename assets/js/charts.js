/* 轻量 SVG 图表：趋势线与阈值敏感性小图。无第三方依赖。 */
(function (global) {
  "use strict";

  var COLORS = { Control: "#b8543c", LJT: "#0f6b6e", "4HR": "#3d6fa3" };
  var GROUP_LABEL = { Control: "Control 未处理", LJT: "LJT 金银花提取物", "4HR": "4HR 4-己基间苯二酚" };

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function fmt(v, d) { return (v == null ? "—" : Number(v).toFixed(d == null ? 1 : d)); }

  function trend(container, data) {
    var W = 620, H = 344, L = 46, R = 16, T = 24, B = 44;
    var iw = W - L - R, ih = H - T - B;
    var days = data.days, groups = data.groups;
    var x = function (d) { return L + (d / 9) * iw; };
    var y = function (v) { return T + ih - (v / 100) * ih; };

    var early = data.anchors.early, late = data.anchors.late;
    var span = late - early;
    var bandLo = early + data.reviewBand[0] * span;
    var bandHi = early + data.reviewBand[1] * span;

    var parts = [];
    parts.push('<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="三组样品暗区占比中位数随冷藏天数变化">');

    // 复核过渡带
    parts.push('<rect x="' + L + '" y="' + y(bandHi).toFixed(1) + '" width="' + iw + '" height="' + (y(bandLo) - y(bandHi)).toFixed(1) +
      '" fill="rgba(201,160,106,.15)"></rect>');
    parts.push('<line class="anchor-line" x1="' + L + '" x2="' + (L + iw) + '" y1="' + y(bandLo).toFixed(1) + '" y2="' + y(bandLo).toFixed(1) + '"></line>');
    parts.push('<line class="anchor-line" x1="' + L + '" x2="' + (L + iw) + '" y1="' + y(bandHi).toFixed(1) + '" y2="' + y(bandHi).toFixed(1) + '"></line>');
    parts.push('<text class="band-label" x="' + (L + iw - 4) + '" y="' + (y(bandHi) + 13).toFixed(1) + '" text-anchor="end">复核过渡带 s 0.35–0.65</text>');

    // 网格与刻度
    for (var v = 0; v <= 100; v += 20) {
      parts.push('<line class="tick" x1="' + L + '" x2="' + (L + iw) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '"></line>');
      parts.push('<text class="axis-label" x="' + (L - 9) + '" y="' + (y(v) + 3.5).toFixed(1) + '" text-anchor="end">' + v + '</text>');
    }
    days.forEach(function (d) {
      parts.push('<text class="axis-label" x="' + x(d).toFixed(1) + '" y="' + (T + ih + 20) + '" text-anchor="middle">D' + d + '</text>');
    });
    parts.push('<line class="axis-line" x1="' + L + '" x2="' + (L + iw) + '" y1="' + (T + ih) + '" y2="' + (T + ih) + '"></line>');
    parts.push('<text class="axis-label" x="' + (L + iw / 2) + '" y="' + (H - 4) + '" text-anchor="middle">4 ℃ 冷藏天数</text>');
    parts.push('<text class="axis-label" transform="rotate(-90 12 ' + (T + ih / 2) + ')" x="12" y="' + (T + ih / 2) + '" text-anchor="middle">暗区占比 %</text>');

    groups.forEach(function (g) {
      var pts = days.map(function (d) {
        var row = data.byGroupDay.find(function (r) { return r.treatment === g && r.day === d; });
        return { d: d, v: row ? row.median_dark_pct : null };
      });
      var line = pts.filter(function (p) { return p.v != null; })
        .map(function (p) { return x(p.d).toFixed(1) + "," + y(p.v).toFixed(1); }).join(" ");
      parts.push('<g class="series" data-series="' + esc(g) + '">');
      parts.push('<polyline class="series-line" stroke="' + COLORS[g] + '" points="' + line + '"></polyline>');
      pts.forEach(function (p) {
        if (p.v == null) return;
        parts.push('<circle class="point" cx="' + x(p.d).toFixed(1) + '" cy="' + y(p.v).toFixed(1) + '" r="4.2" fill="' + COLORS[g] + '">' +
          '<title>' + esc(GROUP_LABEL[g]) + ' · D' + p.d + '：' + fmt(p.v, 2) + '%</title></circle>');
      });
      parts.push('</g>');
    });

    parts.push('<text class="anchor-label" x="' + (L + 6) + '" y="' + (y(late) - 5).toFixed(1) + '">后期参照 ' + fmt(late, 1) + '%</text>');
    parts.push('<text class="anchor-label" x="' + (L + 6) + '" y="' + (y(early) - 5).toFixed(1) + '">初期参照 ' + fmt(early, 1) + '%</text>');
    parts.push("</svg>");
    container.innerHTML = parts.join("");
  }

  function sensitivity(container, data) {
    var groups = data.groups;
    var W = 190, H = 178, L = 26, R = 8, T = 28, B = 28;
    var iw = W - L - R, ih = H - T - B;
    var x = function (d) { return L + (d / 9) * iw; };
    var y = function (v) { return T + ih - (v / 100) * ih; };

    var html = groups.map(function (g) {
      var series = [
        { key: "median_t050", color: "#9fb8a8", label: "0.50" },
        { key: "median_dark_pct", color: "#0f5f63", label: "0.55" },
        { key: "median_t060", color: "#c9a06a", label: "0.60" },
      ];
      var parts = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(g) + ' 阈值敏感性">'];
      parts.push('<text class="mini-title" x="' + L + '" y="14">' + esc(g) + "</text>");
      [0, 50, 100].forEach(function (v) {
        parts.push('<line class="tick" x1="' + L + '" x2="' + (L + iw) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '"></line>');
      });
      parts.push('<text class="axis-label" x="' + (L - 4) + '" y="' + (y(100) + 3) + '" text-anchor="end">100</text>');
      parts.push('<text class="axis-label" x="' + (L - 4) + '" y="' + (y(0) + 3) + '" text-anchor="end">0</text>');
      data.days.forEach(function (d) {
        parts.push('<text class="axis-label" x="' + x(d).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">D' + d + '</text>');
      });
      series.forEach(function (s) {
        var rows = data.days.map(function (d) {
          var row = data.byGroupDay.find(function (r) { return r.treatment === g && r.day === d; });
          return { d: d, v: row ? row[s.key] : null };
        }).filter(function (p) { return p.v != null; });
        parts.push('<polyline class="series-line" stroke="' + s.color + '" stroke-width="1.8" points="' +
          rows.map(function (p) { return x(p.d).toFixed(1) + "," + y(p.v).toFixed(1); }).join(" ") + '"></polyline>');
        rows.forEach(function (p) {
          parts.push('<circle cx="' + x(p.d).toFixed(1) + '" cy="' + y(p.v).toFixed(1) + '" r="2.6" fill="' + s.color + '">' +
            '<title>' + esc(g) + ' · D' + p.d + ' · 阈值 ' + s.label + '：' + fmt(p.v, 1) + '%</title></circle>');
        });
      });
      parts.push("</svg>");
      return parts.join("");
    }).join("");
    container.innerHTML = html;
  }

  global.ShrimpCharts = { trend: trend, sensitivity: sensitivity, COLORS: COLORS, GROUP_LABEL: GROUP_LABEL };
})(window);
