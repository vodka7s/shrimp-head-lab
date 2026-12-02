"""Native desktop interface. Image processing uses the same functions as the command line."""
import sys
import tempfile
from pathlib import Path

import numpy as np
from PyQt5 import QtCore, QtGui, QtWidgets as W

from shrimp_lab import DATA, classify, interpret, load_image, load_json, measure, paint_overlay

TEAL = "#176d70"
STYLE = """
QWidget {font-family: "Microsoft YaHei","Noto Sans CJK SC",sans-serif; font-size:14px; color:#202f32;}
QWidget#root {background:#f4f5f1;} QLabel#title {font-size:23px;font-weight:700;color:#183d42;}
QLabel#subtitle,QLabel#note {color:#526366;} QLabel#metric {font-size:31px;font-weight:700;color:#165d61;}
QLabel#stage {color:#284247; font-size:16px; font-weight:600;}
QFrame#panel {background:#ffffff; border:1px solid #d8dfdc;border-radius:8px;}
QPushButton {background:#ffffff;border:1px solid #acbebc;border-radius:4px;padding:6px 10px;}
QPushButton:hover {background:#e6f1ed;} QPushButton#primary {background:#176d70;color:white;border:1px solid #176d70;}
QComboBox {background:#fff;border:1px solid #afbfbd;border-radius:4px;padding:4px;}
"""


def pil_image(im):
    arr = np.ascontiguousarray(np.asarray(im.convert("RGB")))
    return QtGui.QImage(arr.data, arr.shape[1], arr.shape[0], arr.strides[0], QtGui.QImage.Format_RGB888).copy()


class PhotoCanvas(W.QWidget):
    chosen = QtCore.pyqtSignal(float, float)

    def __init__(self):
        super().__init__()
        self.photo = None
        self.vertices = []
        self.ref = []
        self.setMinimumSize(390, 375)
        self.setCursor(QtCore.Qt.CrossCursor)

    def picture_rect(self):
        if self.photo is None:
            return QtCore.QRectF()
        box = self.rect().adjusted(12, 12, -12, -12)
        scale = min(box.width() / self.photo.width(), box.height() / self.photo.height())
        w, h = self.photo.width() * scale, self.photo.height() * scale
        return QtCore.QRectF((self.width()-w)/2, (self.height()-h)/2, w, h)

    def paintEvent(self, event):
        p = QtGui.QPainter(self)
        p.fillRect(self.rect(), QtGui.QColor("#e5e9e6"))
        if self.photo is None:
            return
        rect = self.picture_rect()
        p.setRenderHint(QtGui.QPainter.SmoothPixmapTransform)
        p.drawImage(rect, self.photo)
        def pos(xy):
            return QtCore.QPointF(rect.left()+xy[0]*rect.width(), rect.top()+xy[1]*rect.height())
        p.setRenderHint(QtGui.QPainter.Antialiasing)
        p.setPen(QtGui.QPen(QtGui.QColor(TEAL), 2))
        points = [pos(xy) for xy in self.vertices]
        if len(points) >= 2:
            p.drawPolyline(QtGui.QPolygonF(points))
            if len(points) >= 3:
                p.drawLine(points[-1], points[0])
        for pt in points:
            p.drawEllipse(pt, 2.5, 2.5)
        p.setPen(QtGui.QPen(QtGui.QColor("#ac6518"), 2))
        if len(self.ref) == 1:
            p.drawEllipse(pos(self.ref[0]), 3, 3)
        if len(self.ref) == 2:
            p.drawRect(QtCore.QRectF(pos(self.ref[0]), pos(self.ref[1])).normalized())

    def mousePressEvent(self, event):
        rect = self.picture_rect()
        if event.button() == QtCore.Qt.LeftButton and rect.contains(event.localPos()):
            pt = event.localPos()
            self.chosen.emit((pt.x()-rect.left())/rect.width(), (pt.y()-rect.top())/rect.height())


class Window(W.QWidget):
    def __init__(self):
        super().__init__()
        self.setObjectName("root")
        self.setWindowTitle("虾头黑化与外观鲜度辅助识别")
        self.resize(949, 596)
        self.setStyleSheet(STYLE)
        self.regions = load_json(DATA / "regions.json")
        self.anchors = load_json(DATA / "anchors.json")
        self.image = self.result = None
        self.mode = "idle"
        self.head, self.reference = [], []
        main = W.QVBoxLayout(self); main.setContentsMargins(23, 18, 23, 16); main.setSpacing(11)
        title = W.QLabel("虾头黑化与外观鲜度辅助识别"); title.setObjectName("title"); main.addWidget(title)
        sub = W.QLabel("南美白对虾  /  头甲壳局部图像分析"); sub.setObjectName("subtitle"); main.addWidget(sub)
        row = W.QHBoxLayout()
        row.addWidget(self.button("打开自己的照片", self.open_file))
        row.addSpacing(12); row.addWidget(W.QLabel("公开图例"))
        self.samples = W.QComboBox(); self.samples.addItems(self.regions.keys()); self.samples.setCurrentText("Control_D6_2")
        row.addWidget(self.samples); row.addWidget(self.button("载入图例", self.example)); row.addStretch()
        main.addLayout(row)
        middle = W.QHBoxLayout(); middle.setSpacing(16); main.addLayout(middle,1)
        left = W.QVBoxLayout(); middle.addLayout(left, 9)
        self.canvas = PhotoCanvas(); self.canvas.chosen.connect(self.point)
        left.addWidget(self.canvas,1)
        key = W.QLabel("青色轮廓  头部测区　　 玫红  暗像素　　 棕色框  浅色参照"); key.setObjectName("note"); left.addWidget(key)
        panel = W.QFrame(); panel.setObjectName("panel"); panel.setMinimumWidth(300); middle.addWidget(panel,6)
        side = W.QVBoxLayout(panel); side.setContentsMargins(16,14,16,13); side.setSpacing(8)
        side.addWidget(W.QLabel("选区与测量"))
        horiz = W.QHBoxLayout()
        horiz.addWidget(self.button("圈选头甲壳",lambda:self.edit("head")))
        horiz.addWidget(self.button("框选参照区",lambda:self.edit("ref"))); side.addLayout(horiz)
        side.addWidget(self.button("撤销本区上一点", self.undo))
        side.addWidget(self.button("计算暗区占比", self.calculate, True))
        side.addSpacing(8); side.addWidget(W.QLabel("所圈头甲壳的暗区占比"))
        self.metric=W.QLabel("—"); self.metric.setObjectName("metric"); side.addWidget(self.metric)
        self.stage=W.QLabel("等待测量"); self.stage.setObjectName("stage"); side.addWidget(self.stage)
        self.status=W.QLabel(""); self.status.setWordWrap(True); self.status.setObjectName("note"); side.addWidget(self.status); side.addStretch()
        self.export_button=self.button("导出叠加图、选区与数值", self.save); side.addWidget(self.export_button)
        self.example()

    @staticmethod
    def button(text, action, primary=False):
        b=W.QPushButton(text); b.clicked.connect(action)
        if primary:b.setObjectName("primary")
        return b

    def set_photo(self, path, region=None):
        img=load_image(path)
        self.path, self.image = Path(path), img
        self.head = list(region["head"]) if region else []
        self.reference = [region["reference"][:2], region["reference"][2:]] if region else []
        self.mode = "idle" if region else "head"
        self.invalidate()
        if region:self.calculate()
        else:self.status.setText("沿头甲壳依次点至少三个点，避开眼、虾须和腹部，再框选旁边的浅色参照。")

    def example(self):
        name=self.samples.currentText()
        self.set_photo(DATA/"photos"/(name+".png"), self.regions[name])

    def open_file(self):
        path,_=W.QFileDialog.getOpenFileName(self,"打开生虾照片","","照片 (*.png *.jpg *.jpeg *.bmp *.tif *.tiff);;全部文件 (*)")
        if path:
            try:self.set_photo(path)
            except (OSError, ValueError) as err:W.QMessageBox.warning(self,"无法读取照片",str(err))

    def invalidate(self):
        self.result=None; self.metric.setText("—"); self.stage.setText("等待测量"); self.export_button.setEnabled(False)
        self.canvas.photo=pil_image(self.image)
        self.canvas.vertices=self.head; self.canvas.ref=self.reference; self.canvas.update()

    def edit(self, mode):
        self.mode=mode
        if mode=="head":self.head=[]
        else:self.reference=[]
        self.invalidate()
        self.status.setText("沿轮廓依次点至少三个点，避开眼和须。" if mode=="head" else "在同一光照下浅色无纹的盘面上，点击矩形两个对角。")

    def point(self, x, y):
        if self.mode=="head":
            self.head.append([x,y])
        elif self.mode=="ref" and len(self.reference)<2:
            self.reference.append([x,y])
        self.canvas.update()

    def undo(self):
        points=self.head if self.mode=="head" else self.reference if self.mode=="ref" else []
        if points:
            points.pop(); self.invalidate()

    def region(self):
        if len(self.head)<3 or len(self.reference)!=2:
            raise ValueError("需要至少三个头甲壳顶点和两个参考区对角。")
        (ax,ay),(bx,by)=self.reference
        return {"head":self.head,"reference":[min(ax,bx),min(ay,by),max(ax,bx),max(ay,by)]}

    def calculate(self):
        try:
            region=self.region()
            numbers, dark=measure(self.image,region)
            stage=classify(numbers,self.anchors)
            self.result=numbers
            self.canvas.photo=pil_image(paint_overlay(self.image,region,dark))
            self.canvas.vertices=[]; self.canvas.ref=[]; self.canvas.update()
            self.metric.setText(f"{numbers['dark_pct']:.2f}%"); self.stage.setText(stage["stage_zh"])
            remark="仅作外观参照，结合储藏记录与鲜度检测复核。" if numbers["quality"]=="OK" else numbers["quality"]+"，建议重拍。"
            self.status.setText(f"{self.path.stem}  ·  {numbers['dark_pixels']} / {numbers['roi_pixels']} 个像素。"+remark)
            self.mode="idle"; self.export_button.setEnabled(True)
        except ValueError as err:
            self.status.setText(str(err))

    def save_to(self, parent):
        if self.result is None:raise ValueError("请先完成测量。")
        out=Path(tempfile.mkdtemp(prefix=self.path.stem+"_",dir=parent))
        interpret(self.image,self.region(),self.anchors,out,self.path.stem)
        return out

    def save(self):
        folder=W.QFileDialog.getExistingDirectory(self,"选择输出目录")
        if folder:
            try:self.status.setText("结果已保存至 "+str(self.save_to(folder)))
            except (ValueError,OSError) as err:W.QMessageBox.warning(self,"保存失败",str(err))


def launch():
    app=W.QApplication.instance() or W.QApplication(sys.argv)
    window=Window(); window.show()
    app.exec_()
