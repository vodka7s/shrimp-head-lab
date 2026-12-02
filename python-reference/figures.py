"""Redraw report figures from packaged real photographs and measurements."""
import argparse
import csv
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps
from shrimp_lab import DATA, ROOT, GROUPS, DAYS, load_image, load_json, measure, paint_overlay, positions

ink = "#22343a"
colors = ["#17686b", "#a35432", "#566586"]


def typeface(size):
    candidates = ["C:/Windows/Fonts/msyh.ttc","/System/Library/Fonts/PingFang.ttc",
                  "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc","DejaVuSans.ttf"]
    for i,p in enumerate(candidates):
        try:return ImageFont.truetype(p,size=size,index=2 if i==2 else 0)
        except OSError:continue
    return ImageFont.load_default(size=size)


def label(draw, at, msg, size=26, color=ink, anchor="la"):
    draw.text(at,msg,font=typeface(size),fill=color,anchor=anchor)


def trend(results):
    with (results/"measurements.csv").open(encoding="utf-8-sig") as f:
        points=list(csv.DictReader(f))
    with (results/"by_group_day.csv").open(encoding="utf-8-sig") as f:
        mids={(r["treatment"],int(r["day"])):float(r["median_dark_pct"]) for r in csv.DictReader(f)}
    chart=Image.new("RGB",(1380,480),"white");d=ImageDraw.Draw(chart)
    label(d,(20,10),"头部测区暗像素占比（%）",27)
    for i,(group,name) in enumerate(zip(GROUPS,["未处理组","金银花提取物组","4-己基间苯二酚组"])):
        left=69+i*448;right=left+390
        label(d,((left+right)/2,56),name,28,colors[i],"mm")
        def y(v): return 361-2.63*v
        def x(day): return left+32+day/9*(right-left-65)
        for val in [0,25,50,75,100]:
            yp=y(val);d.line((left,yp,right,yp),fill="#dce3e3",width=2)
            if i==0:label(d,(left-9,yp),str(val),19,"#546265","rm")
        d.line([(x(day),y(mids[(group,day)])) for day in DAYS],fill=colors[i],width=5)
        for day in DAYS:
            xs=x(day);mid=y(mids[(group,day)])
            d.ellipse((xs-6,mid-6,xs+6,mid+6),fill=colors[i])
            every=[float(r["dark_pct"]) for r in points if r["treatment"]==group and int(r["day"])==day]
            for j,v in enumerate(every):
                xx=xs+(j-1)*10;yy=y(v)
                d.ellipse((xx-5,yy-5,xx+5,yy+5),outline=colors[i],width=2)
            label(d,(xs,389),str(day),22,ink,"mm")
    label(d,(690,425),"储藏时间（天）",25,ink,"mm")
    label(d,(690,462),"空心点表示图中单个虾样。实线连接各时间点三张裁图的中位数。",21,"#4f6062","mm")
    chart.save(results/"trend.png")


def examples(results):
    regions=load_json(DATA/"regions.json")
    chosen=[("Control_D0_2","未处理 · 第 0 天"),("Control_D6_2","未处理 · 第 6 天"),("LJT_D9_3","金银花组 · 第 9 天")]
    panel=Image.new("RGB",(1250,530),"white");d=ImageDraw.Draw(panel)
    for i,(name,desc) in enumerate(chosen):
        x=121+i*364
        image=load_image(DATA/"photos"/(name+".png"));region=regions[name]
        n,mask=measure(image,region)
        marked=paint_overlay(image,region,mask)
        pts,_=positions(image,region);xs,ys=zip(*pts)
        cx=(min(xs)+max(xs))//2;cy=(min(ys)+max(ys))//2
        crop=marked.crop((cx-69,cy-61,cx+69,cy+61))
        image=ImageOps.contain(image,(229,206),Image.Resampling.LANCZOS)
        panel.paste(image,(x+(350-image.width)//2,52))
        panel.paste(crop.resize((231,187),Image.Resampling.LANCZOS),(x+61,277))
        label(d,(x+175,25),desc,26,ink,"mm")
        label(d,(x+175,492),f"{name}   {n['dark_pct']:.2f}%",23,ink,"mm")
    label(d,(85,153),"原图",24,ink,"mm");label(d,(85,361),"头部",24,ink,"mm");label(d,(85,394),"叠加图",21,ink,"mm")
    panel.save(results/"examples.png")


if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--results",type=Path, default=ROOT/"results")
    a=p.parse_args();trend(a.results);examples(a.results)
