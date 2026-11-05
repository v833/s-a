#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
twkan_cli.py - 台灣小說網 (twkan.com) 全功能 CLI 工具

特性：
  - 站內搜索：支持按書名、作者模糊或精確搜索，自動解析 Book ID
  - 自動過盾：Cloudflare Turnstile 5s 盾自動解鎖與會話保持
  - 極速正文抓取：非阻塞 (load_mode=none) 毫秒級正文抽取
  - 繁簡轉換：默認自動將繁體轉換為簡體中文 (OpenCC / zhconv)
  - 斷點續傳：支持多章節下載中斷後自動跳過已下載章節
  - 規範排版：徹底去除廣告關鍵詞、多餘換行，去除每行多餘空格，與 ws.txt 緊湊單換行標準完全一致
  - 一鍵全流程：支持直接指定關鍵詞，自動搜索匹配並下載全本為 TXT
"""

import os
import sys
import time
import json
import socket
import argparse
import re
from urllib.parse import quote
from bs4 import BeautifulSoup
from DrissionPage import ChromiumPage, ChromiumOptions

sys.stdout.reconfigure(line_buffering=True, encoding='utf-8')

# 廣告過濾關鍵詞與正則
AD_PATTERNS = [
    r'【写到这里我希望读者记一下我们域名.*?】',
    r'【寫到這裡我希望讀者記一下我們域名.*?】',
    r'twkan\.com',
    r'台灣小說網',
    r'台湾小说网',
    r'最新章節',
    r'最新章节',
    r'請記住本站',
    r'请记住本站',
    r'轉載請註明',
    r'转载请注明',
    r'投票推薦',
    r'投票推荐',
    r'加入書籤',
    r'加入书签',
    r'本章未完',
    r'無防盜',
    r'GOOGLE搜索TWKAN',
    r'google搜索twkan',
]

def get_free_port():
    """獲取系統動態可用端口，避免端口衝突"""
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]

def init_t2s_converter():
    """初始化繁轉簡工具"""
    try:
        import zhconv
        return lambda t: zhconv.convert(t, 'zh-cn')
    except ImportError:
        pass
    try:
        import opencc
        return opencc.OpenCC('t2s').convert
    except Exception:
        pass
    return None

def clean_lines(text):
    """
    清洗正文段落，嚴格遵循 ws.txt 標準：
    1. 移除 html 標籤殘留
    2. 剔除每行前後多餘的空格（全角、半角、emsp、tab）
    3. 移除廣告行
    """
    result = []
    text = text.replace('<br />', '\n').replace('<br/>', '\n').replace('&emsp;', '')
    for line in text.split('\n'):
        t = line.strip(" \t\u3000\r\n\u2003")
        if not t:
            continue
        if any(re.search(pat, t, re.IGNORECASE) for pat in AD_PATTERNS):
            continue
        result.append(t)
    return result

def clean_chapter_content(html_content):
    """從 HTML 中提取純淨正文與標題"""
    soup = BeautifulSoup(html_content, 'html.parser')
    
    h1 = soup.find('h1')
    title = h1.get_text(strip=True) if h1 else ""
    
    content_div = (
        soup.find('div', id='txtcontent0') or 
        soup.find('div', id='content') or 
        soup.find('div', class_='txtnav') or
        soup.find('div', class_='read-content')
    )
    if not content_div:
        return title, ""
        
    for tag in content_div.find_all(['script', 'style', 'div', 'iframe', 'ins', 'button', 'a']):
        tag.decompose()
        
    for br in content_div.find_all('br'):
        br.replace_with('\n')
        
    raw_text = content_div.get_text()
    cleaned = clean_lines(raw_text)
    content = '\n'.join(cleaned)
    return title, content


class TwkanClient:
    def __init__(self, proxy='127.0.0.1:10808', headless=False, simplify=True, delay=0.3):
        self.proxy = proxy
        self.headless = headless
        self.simplify = simplify
        self.delay = delay
        self.converter = init_t2s_converter() if simplify else None
        self.page = None

    def start_browser(self):
        if self.page:
            return
        port = get_free_port()
        co = ChromiumOptions()
        co.set_address(f'127.0.0.1:{port}')
        if self.proxy:
            co.set_proxy(self.proxy)
        co.set_load_mode('none')  # 非阻塞毫秒響應
        co.headless(self.headless)
        
        self.page = ChromiumPage(co)
        self.page.set.timeouts(page_load=15, script=10)
        
        print(f"[*] 正在初始化瀏覽器會話 (端口: {port}) 並連接 twkan.com...", flush=True)
        self.page.get('https://twkan.com')
        self.wait_cf(timeout=35)
        print("[✓] Cloudflare 信任會話已建立！", flush=True)

    def close_browser(self):
        if self.page:
            try:
                self.page.quit()
            except Exception:
                pass
            self.page = None

    def safe_html(self, retries=6, delay=0.8):
        for _ in range(retries):
            try:
                h = self.page.html
                if h:
                    return h
            except Exception:
                pass
            time.sleep(delay)
        return ""

    def wait_cf(self, timeout=35):
        start = time.time()
        while time.time() - start < timeout:
            try:
                title = self.page.title or ""
            except Exception:
                title = ""
            if title and "Just a moment" not in title and "请稍候" not in title and "Attention Required" not in title:
                return True
            try:
                cf_iframe = self.page.ele('tag:iframe@src*=challenges.cloudflare.com', timeout=0.5)
                if cf_iframe:
                    box = cf_iframe.ele('tag:input@type=checkbox') or cf_iframe.ele('tag:span@class*=mark') or cf_iframe
                    if box:
                        box.click()
            except Exception:
                pass
            time.sleep(1)
        return False

    def search(self, keyword):
        """搜索小說，返回候選列表或單本書籍信息"""
        self.start_browser()
        
        # 優先嘗試在首頁或當前頁的搜索框中輸入搜索（繞過Cloudflare對直接搜索路由的阻攔）
        input_box = self.page.ele('tag:input@name=searchkey') or self.page.ele('tag:input@id=searchkey') or self.page.ele('tag:input@type=text')
        if input_box:
            print(f"[*] 正在站內輸入檢索: {keyword}", flush=True)
            input_box.input(f"{keyword}\n")
            time.sleep(3)
            self.wait_cf(timeout=15)
        else:
            search_url = f"https://twkan.com/search/{quote(keyword)}/1.html"
            print(f"[*] 正在檢索: {keyword} -> {search_url}", flush=True)
            self.page.get(search_url)
            time.sleep(3)
            self.wait_cf(timeout=15)
        
        soup = BeautifulSoup(self.safe_html(), 'html.parser')
        
        # 情況 1：直接跳轉到了單本小說詳情頁 (如 /book/76275.html)
        if '/book/' in self.page.url:
            match = re.search(r'/book/(\d+)\.html', self.page.url)
            book_id = match.group(1) if match else ""
            h1 = soup.find('h1')
            title = h1.get_text(strip=True) if h1 else keyword
            author = "未知"
            meta_author = soup.find('meta', property='og:novel:author')
            if meta_author:
                author = meta_author.get('content', '')
            if not meta_author:
                for span in soup.find_all(['span', 'div', 'p']):
                    if '作者' in span.get_text():
                        author = span.get_text(strip=True).replace('作者：', '').replace('作者:', '').strip()
                        break
            intro = ""
            meta_intro = soup.find('meta', property='og:description')
            if meta_intro:
                intro = meta_intro.get('content', '')
                
            if self.converter:
                title = self.converter(title)
                author = self.converter(author)
                intro = self.converter(intro)
                
            return {
                'direct': True,
                'items': [{
                    'book_id': book_id,
                    'title': title,
                    'author': author,
                    'url': self.page.url,
                    'intro': intro
                }]
            }
            
        # 情況 2：返回列表頁
        items = []
        seen_ids = set()
        for a in soup.find_all('a', href=True):
            href = a['href']
            match = re.search(r'/book/(\d+)\.html', href)
            if not match:
                continue
            b_id = match.group(1)
            if b_id in seen_ids:
                continue
            seen_ids.add(b_id)
            
            raw_title = a.get_text(strip=True)
            if not raw_title or raw_title in ["首頁", "排行榜", "完本小說", "点击阅读", "點擊閱讀"]:
                # 嘗試在父節點中查找書名
                parent = a.find_parent(['li', 'div', 'tr'])
                if parent:
                    h_tag = parent.find(['h3', 'h4', 'h2', 'a'])
                    if h_tag:
                        raw_title = h_tag.get_text(strip=True)
            if not raw_title:
                continue
                
            full_url = href if href.startswith('http') else f"https://twkan.com{href}"
            
            # 獲取作者信息
            author = "未知"
            parent = a.find_parent(['li', 'div', 'tr'])
            if parent:
                parent_text = parent.get_text(" ", strip=True)
                auth_match = re.search(r'作者[：:]\s*([^\s]+)', parent_text)
                if auth_match:
                    author = auth_match.group(1)
                    
            if self.converter:
                raw_title = self.converter(raw_title)
                author = self.converter(author)
                
            items.append({
                'book_id': b_id,
                'title': raw_title,
                'author': author,
                'url': full_url,
                'intro': ''
            })
            
        return {
            'direct': False,
            'items': items
        }

    def get_book_info(self, book_id):
        """獲取指定書籍的元數據與章節目錄"""
        self.start_browser()
        book_id = str(book_id)
        book_url = f"https://twkan.com/book/{book_id}.html"
        ajax_url = f"https://twkan.com/ajax_novels/chapterlist/{book_id}.html"
        
        # 讀取詳情
        self.page.get(book_url)
        time.sleep(1.5)
        self.wait_cf(timeout=10)
        soup = BeautifulSoup(self.safe_html(), 'html.parser')
        
        h1 = soup.find('h1')
        title = h1.get_text(strip=True) if h1 else f"Book_{book_id}"
        author = "未知"
        meta_author = soup.find('meta', property='og:novel:author')
        if meta_author:
            author = meta_author.get('content', '')
        intro = ""
        meta_intro = soup.find('meta', property='og:description')
        if meta_intro:
            intro = meta_intro.get('content', '')
            
        # 讀取目錄
        self.page.get(ajax_url)
        time.sleep(2)
        self.wait_cf(timeout=10)
        c_soup = BeautifulSoup(self.safe_html(), 'html.parser')
        
        chapters = []
        for li in c_soup.find_all('li'):
            a = li.find('a')
            if a and a.get('href') and f'/txt/{book_id}/' in a['href']:
                data_num = int(li.get('data-num', len(chapters) + 1))
                chap_title = a.get_text(strip=True)
                chap_url = a['href']
                if not chap_url.startswith('http'):
                    chap_url = 'https://twkan.com' + (chap_url if chap_url.startswith('/') else '/' + chap_url)
                if self.converter:
                    chap_title = self.converter(chap_title)
                chapters.append({
                    'num': data_num,
                    'title': chap_title,
                    'url': chap_url
                })
                
        chapters.sort(key=lambda x: x['num'])
        
        if self.converter:
            title = self.converter(title)
            author = self.converter(author)
            intro = self.converter(intro)
            
        return {
            'book_id': book_id,
            'title': title,
            'author': author,
            'intro': intro,
            'chapter_count': len(chapters),
            'chapters': chapters
        }

    def download_book(self, book_id, start_num=1, end_num=None, output_path=None, cache_dir=None):
        """下載全本或指定章節範圍，並按 ws.txt 規範合併排版"""
        self.start_browser()
        book_id = str(book_id)
        if not cache_dir:
            cache_dir = os.path.abspath(f'./cache_{book_id}')
        os.makedirs(cache_dir, exist_ok=True)
        
        # 1. 書籍元信息
        info_file = os.path.join(cache_dir, 'book_info.json')
        book_info = None
        if os.path.exists(info_file):
            try:
                with open(info_file, 'r', encoding='utf-8') as f:
                    book_info = json.load(f)
            except Exception:
                pass
        if not book_info:
            book_info = self.get_book_info(book_id)
            with open(info_file, 'w', encoding='utf-8') as f:
                json.dump(book_info, f, ensure_ascii=False, indent=2)
                
        title = book_info['title']
        author = book_info['author']
        intro = book_info.get('intro', '')
        
        # 2. 目錄
        chapters = book_info.get('chapters') or []
        if not chapters:
            catalog_file = os.path.join(cache_dir, 'catalog.json')
            if os.path.exists(catalog_file):
                try:
                    with open(catalog_file, 'r', encoding='utf-8') as f:
                        chapters = json.load(f)
                except Exception:
                    pass
            if not chapters:
                info_fresh = self.get_book_info(book_id)
                chapters = info_fresh['chapters']
                with open(catalog_file, 'w', encoding='utf-8') as f:
                    json.dump(chapters, f, ensure_ascii=False, indent=2)
                    
        total_chaps = len(chapters)
        if end_num is None or end_num > total_chaps:
            end_num = total_chaps
            
        target_chapters = [c for c in chapters if start_num <= c['num'] <= end_num]
        print(f"\n[*] 開始下載: 《{title}》 (ID: {book_id})", flush=True)
        print(f"[*] 範圍: 第 {start_num} 章 ~ 第 {end_num} 章，共 {len(target_chapters)} 章\n", flush=True)
        
        success_count = 0
        skip_count = 0
        total = len(target_chapters)
        
        for idx, chap in enumerate(target_chapters, 1):
            num = chap['num']
            c_title = chap['title']
            url = chap['url']
            cache_file = os.path.join(cache_dir, f'chapter_{num:05d}.json')
            
            # 斷點續傳
            if os.path.exists(cache_file):
                try:
                    with open(cache_file, 'r', encoding='utf-8') as f:
                        data = json.load(f)
                    if data.get('content') and len(data['content']) > 50:
                        skip_count += 1
                        if skip_count % 50 == 0 or idx == total:
                            print(f"  [{idx}/{total}] 章節 {num}: 緩存有效，跳過 (已復用 {skip_count} 章)", flush=True)
                        continue
                except Exception:
                    pass
                    
            retry_count = 0
            while retry_count < 4:
                try:
                    self.page.get(url)
                    if self.delay > 0:
                        time.sleep(self.delay)
                        
                    content_ele = None
                    for _ in range(25):
                        try:
                            content_ele = self.page.ele('#txtcontent0', timeout=0.8)
                            if content_ele and len(content_ele.text) > 80:
                                break
                        except Exception:
                            pass
                        time.sleep(0.4)
                        
                    if content_ele:
                        chap_title_raw, content_raw = clean_chapter_content(self.safe_html())
                        if not chap_title_raw:
                            chap_title_raw = c_title
                            
                        if self.converter:
                            chap_title_raw = self.converter(chap_title_raw)
                            content_raw = self.converter(content_raw)
                            
                        chap_data = {
                            'num': num,
                            'title': chap_title_raw,
                            'url': url,
                            'content': content_raw
                        }
                        with open(cache_file, 'w', encoding='utf-8') as f:
                            json.dump(chap_data, f, ensure_ascii=False, indent=2)
                        success_count += 1
                        print(f"  [{idx}/{total}] 下載完成: {chap_title_raw} ({len(content_raw)} 字)", flush=True)
                        break
                    else:
                        retry_count += 1
                        print(f"  [風控/重試 {retry_count}/4] 章節 {num} 未檢測到內容，正在刷新會話...", flush=True)
                        self.page.get('https://twkan.com')
                        self.wait_cf(timeout=35)
                        time.sleep(1)
                except Exception as e:
                    retry_count += 1
                    print(f"  [異常 {retry_count}/4] 章節 {num} 下載異常: {e}", flush=True)
                    time.sleep(2)
                    
        print(f"\n[✓] 章節抓取完成！新增下載: {success_count} 章，緩存復用: {skip_count} 章", flush=True)
        
        # 3. 按 ws.txt 嚴格規範合併 TXT
        if not output_path:
            safe_title = "".join(c for c in title if c not in r'\/:*?"<>|').strip()
            output_path = f"{safe_title}.txt"
            
        print(f"[*] 正在按規範合併導出: {output_path} ...", flush=True)
        
        all_lines = []
        all_lines.append(f"《{title}》（全本 1 ~ {total_chaps} 章）")
        all_lines.append(f"作者：{author}")
        all_lines.append(f"来源：台湾小说网 (https://twkan.com/book/{book_id}.html)")
        all_lines.append(f"导出时间：{time.strftime('%Y-%m-%d %H:%M:%S')}")
        all_lines.append("=" * 60)
        if intro:
            all_lines.append("【内容简介】")
            all_lines.extend(clean_lines(intro))
            all_lines.append("=" * 60)
            
        total_words = 0
        merged_count = 0
        
        chapter_files = sorted([
            f for f in os.listdir(cache_dir)
            if f.startswith('chapter_') and f.endswith('.json')
        ])
        
        # 擴展廣告與無效干擾正則
        extended_ad_patterns = [
            r'如欲知後事如何|如欲知后事如何',
            r'請登陸.*?章節更多|请登陆.*?章节更多',
            r'支持作者，支持正版|支持作者,支持正版',
        ]
        
        main_chap_counter = 1
        for idx, cf in enumerate(chapter_files, 1):
            fpath = os.path.join(cache_dir, cf)
            try:
                with open(fpath, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                c_title = data.get('title', '').strip(" \t\u3000\r\n\u2003")
                c_content = data.get('content', '')
                if self.converter:
                    c_title = self.converter(c_title)
                    c_content = self.converter(c_content)
                
                # 規範化章節標題：確保各類 VS Code 插件（如 NovelReader）與電子書閱讀器能精準識別
                clean_title = re.sub(r'^第\d+章\s*', '', c_title).strip()
                if not re.search(r'^(第[0-9一二三四五六七八九十百千]+[章節回卷篇部集]|[序楔引尾]子|序幕|尾聲|尾声|番外|後記|后记)', c_title):
                    if any(kw in c_title for kw in ['評', '评', '書評', '书评', '前言', '背景']):
                        final_title = f"番外卷 {c_title}"
                    elif any(kw in c_title for kw in ['感言', '完本', '新書', '新书', '結語', '结语']):
                        final_title = f"后记 {c_title}"
                    else:
                        final_title = f"第{main_chap_counter}章 {clean_title}"
                        main_chap_counter += 1
                else:
                    final_title = c_title

                c_lines = clean_lines(c_content)
                # 清洗開頭重複的標題行或廣告行
                filtered_lines = []
                for line_idx, cl in enumerate(c_lines):
                    if line_idx == 0 and (clean_title in cl or cl in clean_title):
                        continue
                    if any(re.search(p, cl) for p in extended_ad_patterns):
                        continue
                    filtered_lines.append(cl)

                all_lines.append(final_title)
                all_lines.extend(filtered_lines)
                all_lines.append("")
                
                total_words += sum(len(l) for l in filtered_lines)
                merged_count += 1
            except Exception as e:
                print(f"  讀取章節緩存 {cf} 失敗: {e}", flush=True)
                
        output_text = "\n".join(all_lines) + "\n"
        with open(output_path, 'w', encoding='utf-8-sig') as out_f:
            out_f.write(output_text)
            
        file_size_mb = os.path.getsize(output_path) / (1024 * 1024)
        print(f"\n=============================================")
        print(f" [✓] 小說已成功合併導出！")
        print(f" 輸出路徑: {os.path.abspath(output_path)}")
        print(f" 總章節數: {merged_count} 章")
        print(f" 全書字數: 約 {total_words:,} 字")
        print(f" 文件大小: {file_size_mb:.2f} MB")
        print(f" 排版風格: 緊湊單換行、無多餘空格 (與 ws.txt 一致)")
        print(f"=============================================\n")
        return os.path.abspath(output_path)


def main():
    parser = argparse.ArgumentParser(description="台灣小說網 (twkan.com) 全功能 CLI - 搜索、解析、極速下載與規範排版")
    subparsers = parser.add_subparsers(dest="subcommand", help="子命令: search, info, download, crawl")
    
    # 1. 搜索命令: search
    p_search = subparsers.add_parser("search", help="按書名或作者關鍵詞搜索小說")
    p_search.add_argument("keyword", type=str, help="搜索關鍵詞 (書名/作者)")
    p_search.add_argument("--proxy", type=str, default="127.0.0.1:10808", help="代理地址 (默認 127.0.0.1:10808)")
    
    # 2. 詳情命令: info
    p_info = subparsers.add_parser("info", help="查詢指定書籍 ID 的詳細信息與目錄章節")
    p_info.add_argument("book_id", type=int, help="書籍ID (例如 76275)")
    p_info.add_argument("--proxy", type=str, default="127.0.0.1:10808", help="代理地址 (默認 127.0.0.1:10808)")
    
    # 3. 下載命令: download
    p_download = subparsers.add_parser("download", help="下載指定書籍 ID 的小說並合併為 TXT")
    p_download.add_argument("book_id", type=int, help="書籍ID (例如 76275)")
    p_download.add_argument("--start", type=int, default=1, help="起始章節序號 (默認 1)")
    p_download.add_argument("--end", type=int, default=None, help="結束章節序號 (默認全部)")
    p_download.add_argument("--output", type=str, default=None, help="自定義輸出 TXT 文件名")
    p_download.add_argument("--proxy", type=str, default="127.0.0.1:10808", help="代理地址 (默認 127.0.0.1:10808)")
    p_download.add_argument("--delay", type=float, default=0.3, help="章節抓取間隔秒數 (默認 0.3)")
    p_download.add_argument("--raw-traditional", action="store_true", help="保留原始繁體中文 (默認自動轉簡體)")
    
    # 4. 一鍵爬取命令: crawl
    p_crawl = subparsers.add_parser("crawl", help="一鍵搜索書名並自動下載全本")
    p_crawl.add_argument("query", type=str, help="書名關鍵詞或直接輸入書籍 ID")
    p_crawl.add_argument("--start", type=int, default=1, help="起始章節序號 (默認 1)")
    p_crawl.add_argument("--end", type=int, default=None, help="結束章節序號 (默認全部)")
    p_crawl.add_argument("--output", type=str, default=None, help="自定義輸出 TXT 文件名")
    p_crawl.add_argument("--proxy", type=str, default="127.0.0.1:10808", help="代理地址 (默認 127.0.0.1:10808)")
    p_crawl.add_argument("--delay", type=float, default=0.3, help="章節抓取間隔秒數 (默認 0.3)")
    p_crawl.add_argument("--raw-traditional", action="store_true", help="保留原始繁體中文 (默認自動轉簡體)")

    args = parser.parse_args()
    
    if not args.subcommand:
        parser.print_help()
        sys.exit(0)
        
    client = TwkanClient(
        proxy=getattr(args, 'proxy', '127.0.0.1:10808'),
        headless=False,
        simplify=not getattr(args, 'raw_traditional', False),
        delay=getattr(args, 'delay', 0.3)
    )
    
    try:
        if args.subcommand == "search":
            res = client.search(args.keyword)
            items = res['items']
            if not items:
                print(f"[!] 未找到與「{args.keyword}」相關的小說。", flush=True)
            elif res['direct']:
                b = items[0]
                print(f"\n[✓] 精確命中單本書籍：", flush=True)
                print(f"  書名: 《{b['title']}》")
                print(f"  作者: {b['author']}")
                print(f"  書籍ID: {b['book_id']}")
                print(f"  鏈接: {b['url']}")
                if b.get('intro'):
                    print(f"  簡介: {b['intro'][:120]}...\n")
            else:
                print(f"\n[✓] 找到 {len(items)} 本相關小說：", flush=True)
                for idx, b in enumerate(items, 1):
                    print(f"  [{idx}] 《{b['title']}》 (ID: {b['book_id']}) 作者: {b['author']}")
                    print(f"      鏈接: {b['url']}")
                print()
                
        elif args.subcommand == "info":
            info = client.get_book_info(args.book_id)
            print(f"\n================ 書籍詳情 ================")
            print(f" 書名: 《{info['title']}》")
            print(f" 作者: {info['author']}")
            print(f" 書籍ID: {info['book_id']}")
            print(f" 總章節數: {info['chapter_count']} 章")
            if info.get('intro'):
                print(f" 內容簡介: {info['intro'][:160]}...")
            if info['chapters']:
                print(f" 第一章: {info['chapters'][0]['title']}")
                print(f" 最新章: {info['chapters'][-1]['title']}")
            print(f"==========================================\n")
            
        elif args.subcommand == "download":
            client.download_book(
                book_id=args.book_id,
                start_num=args.start,
                end_num=args.end,
                output_path=args.output
            )
            
        elif args.subcommand == "crawl":
            query = args.query.strip()
            book_id = None
            if query.isdigit():
                book_id = int(query)
            else:
                print(f"[*] 正在自動搜索書籍「{query}」...", flush=True)
                res = client.search(query)
                items = res['items']
                if not items:
                    print(f"[!] 未找到匹配的小說，請檢查關鍵詞。", flush=True)
                    sys.exit(1)
                best_match = items[0]
                book_id = int(best_match['book_id'])
                print(f"[✓] 自動匹配最佳書籍: 《{best_match['title']}》 (ID: {book_id}) 作者: {best_match['author']}", flush=True)
                
            client.download_book(
                book_id=book_id,
                start_num=args.start,
                end_num=args.end,
                output_path=args.output
            )
    finally:
        client.close_browser()

if __name__ == '__main__':
    main()
