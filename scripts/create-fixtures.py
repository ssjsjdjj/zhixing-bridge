"""Synthetic Chinese/English fixtures. No real personal data is used."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.lib.utils import ImageReader

root = Path(__file__).resolve().parent.parent
out = root / 'tmp' / 'fixtures'
out.mkdir(parents=True, exist_ok=True)
font = ImageFont.truetype(r'C:\Windows\Fonts\msyh.ttc', 50)
image = Image.new('RGB', (1500, 1200), 'white')
draw = ImageDraw.Draw(image)
lines = ['在读证明（虚构演示）', '姓名：林知远', '学号：2027000123', '学校：示例大学', '专业：计算机技术', '联系电话：13800000001', '电子邮箱：lin.zhiyuan@example.com', '此文件仅用于知行桥识别测试。']
for index, line in enumerate(lines):
    draw.text((85, 80 + index * 125), line, fill='#101010', font=font)
image.save(out / '在读证明_图片.png')
Image.new('RGB', (1000, 700), 'white').save(out / '空白图片.png')
pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
pdf = canvas.Canvas(str(out / '报名通知_文字版.pdf'), pagesize=(600, 820))
pdf.setFont('STSong-Light', 15)
notice = ['2027校园AI应用挑战赛报名通知（虚构演示）', '报名截止日期：2027年5月30日18:00。', '必填信息：姓名、学号、联系电话、电子邮箱、学校、专业、队名。', '必须提交的材料：', '1. 报名表。', '2. 在读证明。', '3. 项目说明书。']
for index, line in enumerate(notice):
    pdf.drawString(35, 770 - index * 45, line)
pdf.showPage()
pdf.setFont('STSong-Light', 15)
pdf.drawString(35, 770, '补充说明（第二页）')
pdf.drawString(35, 725, '请核对各份材料中的姓名、学号和联系电话是否一致。')
pdf.save()
scan = canvas.Canvas(str(out / '在读证明_扫描版.pdf'), pagesize=(600, 480))
scan.drawImage(ImageReader(image), 0, 0, width=600, height=480)
scan.save()
print('Generated 2 PDF and 2 PNG synthetic fixtures.')
