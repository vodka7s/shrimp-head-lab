"""Reproduce the published outputs offline. Optionally exercise the desktop picking/export workflow."""
import argparse
import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image

from shrimp_lab import DATA, ROOT, GROUPS, batch, classify, fit_anchors, interpret, load_image, load_json, measure, records


def verify(out):
    rows, _, held, counts = batch(out)
    assert len(rows) == len({r["id"] for r in rows}) == 36
    with (DATA/"crops.csv").open(encoding="utf-8-sig") as f:
        meta = list(csv.DictReader(f))
    regions = load_json(DATA/"regions.json")
    with Image.open(DATA/"figure2_original.png") as figure:
        for r in meta:
            box = tuple(int(r[k]) for k in ("x_min","y_min","x_max_exclusive","y_max_exclusive"))
            expected = np.asarray(figure.crop(box).convert("RGB"))
            actual = np.asarray(load_image(DATA/"photos"/(r["id"]+".png")))
            assert np.array_equal(actual, expected)
    print("PASS  All 36 crops match the source photograph panel pixel for pixel.")
    assert len(held)==18 and all(r["day"] in (0,9) for r in held)
    for g in GROUPS:
        stored = next(r for r in held if r["test_treatment"] == g)
        fit = fit_anchors([r for r in rows if r["treatment"]!=g])
        assert (stored["early_anchor"],stored["late_anchor"])==(fit["early"],fit["late"])
    assert counts == {"correct":15, "wrong":0, "review":3}
    print("PASS  Three held-treatment folds use only their training endpoints (15 concordant, 3 review).")
    assert fit_anchors(rows) == load_json(DATA/"anchors.json")
    for f in ("measurements.csv","by_group_day.csv","heldout_endpoints.csv","anchors.json","evaluation.json"):
        assert (out/f).read_bytes() == (ROOT/"results"/f).read_bytes(), f
    print("PASS  All numerical tables and calibration values reproduce the archived copies.")
    r = next(r for r in rows if r["id"]=="Control_D6_2")
    image = load_image(DATA/"photos/Control_D6_2.png")
    region = regions[r["id"]]
    result,_ = interpret(image,region,fit_anchors(rows),out/"one",r["id"])
    assert (result["dark_pixels"], result["roi_pixels"]) == (1891,1927)
    assert result["dark_pct"] == r["dark_pct"]
    assert load_json(out/"one/roi.json")==region
    assert Image.open(out/"one/overlay.png").size==image.size
    print("PASS  Single-image result, overlay and normalized coordinates match the batch.")
    artificial = np.full((100,100,3),200,dtype=np.uint8)
    artificial[20:40,20:30]=30
    rect = {"head":[[.202,.202],[.404,.202],[.404,.404],[.202,.404]],"reference":[.65,.60,.85,.80]}
    n,_ = measure(Image.fromarray(artificial),rect)
    assert (n["roi_pixels"],n["dark_pixels"],n["dark_pct"])==(400,200,50)
    assert classify({**n,"dark_pct":50.0},{"early":0.0,"late":100.0})["stage"]=="review"
    clipped=Image.fromarray(np.where(artificial==200,255,artificial).astype("uint8"))
    warn,_=measure(clipped,rect)
    assert classify(warn,fit_anchors(rows))["stage"]=="review"
    print("PASS  An exact half-dark fixture, midpoint abstention and overexposed reference are handled.")
    for bad in [{"head":[[0,0]],"reference":[0,0,1,1]},
                {**rect,"reference":[.24,.24,.35,.35]},
                {**rect,"reference":[0,0,2,1]},
                {**rect,"reference":[float("nan"),.1,.5,.2]}]:
        try:measure(image,bad)
        except ValueError:pass
        else:raise AssertionError("invalid ROI accepted")
    try:measure(Image.new("RGB",(100,100)),rect)
    except ValueError:pass
    else:raise AssertionError("dark reference accepted")
    print("PASS  Invalid points, overlap, out-of-range coordinates and dark references are rejected.")


def check_gui(out):
    from PyQt5 import QtCore, QtTest, QtWidgets
    from desktop import Window
    app=QtWidgets.QApplication.instance() or QtWidgets.QApplication([])
    w=Window();w.show();app.processEvents()
    assert w.result["dark_pixels"]==1891 and w.metric.text()=="98.13%" and w.export_button.isEnabled()
    w.samples.setCurrentText("LJT_D9_3");w.example()
    assert w.result["dark_pct"]==52.3543 and w.stage.text()=="需复核"
    w.set_photo(DATA/"photos/Control_D6_2.png")
    assert not w.export_button.isEnabled()
    rect=w.canvas.picture_rect()
    def click(x,y):
        pt=QtCore.QPoint(round(rect.left()+x*rect.width()),round(rect.top()+y*rect.height()))
        QtTest.QTest.mouseClick(w.canvas,QtCore.Qt.LeftButton,pos=pt)
    for x,y in load_json(DATA/"regions.json")["Control_D6_2"]["head"]:click(x,y)
    w.edit("ref");click(.69,.57);w.undo();assert w.reference==[]
    click(.69,.57);click(.78,.66);w.calculate()
    assert w.result and w.export_button.isEnabled()
    folder=w.save_to(out)
    assert load_json(folder/"result.json")["dark_pct"]==w.result["dark_pct"]
    w.close()
    print("PASS  Desktop example, fresh import, mouse points, undo, measurement and export all work.")


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--gui",action="store_true")
    args=p.parse_args()
    with TemporaryDirectory() as tmp:
        root=Path(tmp);verify(root)
        if args.gui:check_gui(root)
