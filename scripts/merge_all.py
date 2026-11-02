import os
import json
import time
import re

try:
    import zhconv
    convert = lambda t: zhconv.convert(t, 'zh-cn')
except ImportError:
    try:
        import opencc
        convert = opencc.OpenCC('t2s').convert
    except Exception:
        convert = lambda t: t

cache_dir = r"C:\Users\25073\Desktop\s-a\data\knowledge\cache_96960"
out_path = r"C:\Users\25073\Desktop\s-a\我老婆是东晋第一女魔头_全本1025章.txt"
w_path = r"C:\Users\25073\Desktop\s-a\w.txt"

info_file = os.path.join(cache_dir, "book_info.json")
with open(info_file, "r", encoding="utf-8") as f:
    info = json.load(f)

title = convert(info.get("title", "我老婆是东晋第一女魔头"))
author = convert(info.get("author", "俊俏少年"))
intro = convert(info.get("intro", ""))

ad_patterns = [
    r'【写到这里我希望读者记一下我们域名.*?】',
    r'【寫到這裡我希望讀者記一下我們域名.*?】',
    r'twkan\.com',
    r'台灣小說網',
    r'台湾小说网',
]

def clean_lines(text):
    result = []
    for line in text.split('\n'):
        t = line.strip(" \t\u3000\r\n")
        if not t:
            continue
        if any(re.search(pat, t, re.IGNORECASE) for pat in ad_patterns):
            continue
        result.append(t)
    return result

total_words = 0
merged_count = 0
all_lines = []

all_lines.append(f"《{title}》（全本 1 ~ 1025 章）")
all_lines.append(f"作者：{author}")
all_lines.append(f"来源：台湾小说网 (https://twkan.com/book/96960.html)")
all_lines.append(f"导出时间：{time.strftime('%Y-%m-%d %H:%M:%S')}")
all_lines.append("=" * 60)
if intro:
    all_lines.append("【内容简介】")
    all_lines.extend(clean_lines(intro))
    all_lines.append("=" * 60)

for num in range(1, 1026):
    fpath = os.path.join(cache_dir, f"chapter_{num:05d}.json")
    if not os.path.exists(fpath):
        print(f"缺失章节: {num}")
        continue
    with open(fpath, "r", encoding="utf-8") as cf:
        data = json.load(cf)
    c_title = convert(data.get("title", f"第{num}章")).strip(" \t\u3000\r\n")
    c_content = convert(data.get("content", ""))
    
    all_lines.append(c_title)
    c_lines = clean_lines(c_content)
    all_lines.extend(c_lines)
    
    total_words += sum(len(l) for l in c_lines)
    merged_count += 1

output_text = "\n".join(all_lines) + "\n"

with open(out_path, "w", encoding="utf-8") as out:
    out.write(output_text)

# 同时更新 w.txt 为全本
with open(w_path, "w", encoding="utf-8") as out:
    out.write(output_text)

size_mb = os.path.getsize(out_path) / (1024 * 1024)
print(f"全本成功合并 {merged_count} 章，约 {total_words:,} 字，文件大小 {size_mb:.2f} MB")
print(f"全本文件: {out_path}")
print(f"已更新 w.txt: {w_path}")
