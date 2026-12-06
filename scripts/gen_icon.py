from PIL import Image, ImageDraw
import os

def make(size):
    img = Image.new("RGBA", (size, size), (15, 27, 43, 255))  # dark navy bg
    d = ImageDraw.Draw(img)
    # map pin shape (circle + triangle)
    cx, cy = size//2, int(size*0.42)
    r = int(size*0.22)
    # circle
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=(15, 163, 107, 255))
    # inner hole
    d.ellipse([cx-int(r*0.45), cy-int(r*0.45), cx+int(r*0.45), cy+int(r*0.45)], fill=(15,27,43,255))
    # triangle point
    pts = [(cx-r+4, cy+int(r*0.6)), (cx+r-4, cy+int(r*0.6)), (cx, int(size*0.82))]
    d.polygon(pts, fill=(15, 163, 107, 255))
    return img

base = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + "/public"
os.makedirs(base, exist_ok=True)
img512 = make(512)
img512.save(os.path.join(base, "icon-512.png"))
img192 = make(192)
img192.save(os.path.join(base, "icon-192.png"))
# favicon multi-size
img512.save(os.path.join(base, "favicon.ico"), format="ICO", sizes=[(16,16),(32,32),(48,48),(64,64)])
print("done")