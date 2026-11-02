#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
twkan.com (台灣小說網) 小說全本爬蟲腳本
目標書籍：《我加載了武道破限面板》（Book ID: 89607）

特性：
  - Cloudflare 5s 盾自動解鎖與 Session 保持
  - 非阻塞 (load_mode=none) 極速正文抽取 (0.6s/章)
  - 繁體中文全自動轉簡體中文 (opencc / zhconv)
  - 斷點續傳 (自動跳過已下載章節)
  - 正文排版清洗 (去除廣告、首行縮進)
  - 全本自動合併為單一 TXT
"""

import os
import sys
import time
import json
import socket
import argparse
from bs4 import BeautifulSoup
from DrissionPage import ChromiumPage, ChromiumOptions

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
    
    ad_keywords = [
        'twkan.com', '台灣小說網', '台湾小说网', '最新章節', '最新章节',
        '請記住本站', '请记住本站', '轉載請註明', '转载请注明',
        '投票推薦', '投票推荐', '加入書籤', '加入书签', '本章未完', '無防盜'
    ]
    
    clean_lines = []
    for line in raw_text.split('\n'):
        text = line.strip(" \t\u3000\r\n\u2003")
        if not text:
            continue
        if any(kw in text for kw in ad_keywords):
            continue
        clean_lines.append(text)
        
    content = '\n\n'.join(clean_lines)
    return title, content

class TwkanCrawler:
    def __init__(self, book_id=89607, proxy='127.0.0.1:10808', delay=0.3, simplify=True, headless=False):
        self.book_id = str(book_id)
        self.proxy = proxy
        self.delay = delay
        self.simplify = simplify
        self.headless = headless
        self.converter = init_t2s_converter() if simplify else None
        
        self.cache_dir = os.path.abspath(f'./cache_{self.book_id}')
        os.makedirs(self.cache_dir, exist_ok=True)
        
        self.page = None

    def init_browser(self):
        port = get_free_port()
        print(f"[1/5] 初始化極速瀏覽器環境 (端口: {port})...", flush=True)
        co = ChromiumOptions()
        co.set_address(f'127.0.0.1:{port}')
        if self.proxy:
            co.set_proxy(self.proxy)
        co.set_load_mode('none')  # 非阻塞，毫秒級響應
        co.headless(self.headless)
        
        self.page = ChromiumPage(co)
        self.page.set.timeouts(page_load=15, script=10)
        
        print("  正在訪問 twkan.com 建立 Cloudflare 信任會話...", flush=True)
        self.page.get('https://twkan.com')
        self.wait_cf_challenge(timeout=35)
        print("  會話解鎖成功！", flush=True)

    def safe_html(self, retries=6, delay=1.0):
        """安全獲取當前頁面 HTML，自動處理 ContextLostError"""
        for _ in range(retries):
            try:
                h = self.page.html
                if h:
                    return h
            except Exception:
                pass
            time.sleep(delay)
        return ""

    def wait_cf_challenge(self, timeout=35):
        """等待 Cloudflare 人機驗證通過"""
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

    def fetch_book_info(self):
        """獲取書籍元數據"""
        info_file = os.path.join(self.cache_dir, 'book_info.json')
        if os.path.exists(info_file):
            try:
                with open(info_file, 'r', encoding='utf-8') as f:
                    book_info = json.load(f)
                if book_info.get('title'):
                    print(f"[2/5] 從本地緩存加載書籍信息: 《{book_info['title']}》 作者: {book_info.get('author', '吃個水蜜桃')}", flush=True)
                    return book_info
            except Exception:
                pass

        book_url = f'https://twkan.com/book/{self.book_id}.html'
        print(f"[2/5] 獲取書籍詳情: {book_url}...", flush=True)
        self.page.get(book_url)
        self.wait_cf_challenge(timeout=20)
        try:
            self.page.wait.doc_loaded()
        except Exception:
            pass
        time.sleep(1)
        
        soup = BeautifulSoup(self.safe_html(), 'html.parser')
        
        title = ""
        author = "吃個水蜜桃"
        intro = ""
        
        meta_title = soup.find('meta', property='og:title') or soup.find('meta', property='og:novel:book_name')
        if meta_title:
            title = meta_title.get('content', '')
        if not title:
            h1 = soup.find('h1')
            title = h1.get_text(strip=True) if h1 else "我加載了武道破限面板"
            
        meta_author = soup.find('meta', property='og:novel:author')
        if meta_author:
            author = meta_author.get('content', '')
            
        meta_intro = soup.find('meta', property='og:description')
        if meta_intro:
            intro = meta_intro.get('content', '')
            
        book_info = {
            'book_id': self.book_id,
            'title': title,
            'author': author,
            'intro': intro
        }
        
        with open(info_file, 'w', encoding='utf-8') as f:
            json.dump(book_info, f, ensure_ascii=False, indent=2)
            
        print(f"  書名: {title}")
        print(f"  作者: {author}")
        return book_info

    def fetch_catalog(self):
        """獲取全本章節目錄"""
        catalog_file = os.path.join(self.cache_dir, 'catalog.json')
        if os.path.exists(catalog_file):
            try:
                with open(catalog_file, 'r', encoding='utf-8') as f:
                    cached_chapters = json.load(f)
                if len(cached_chapters) >= 100:
                    print(f"[3/5] 從本地緩存加載目錄，共 {len(cached_chapters)} 個章節！", flush=True)
                    return cached_chapters
            except Exception:
                pass

        ajax_url = f'https://twkan.com/ajax_novels/chapterlist/{self.book_id}.html'
        print(f"[3/5] 獲取全本目錄: {ajax_url}...", flush=True)
        self.page.get(ajax_url)
        self.wait_cf_challenge(timeout=20)
        try:
            self.page.wait.doc_loaded()
        except Exception:
            pass
        time.sleep(1)
        
        soup = BeautifulSoup(self.safe_html(), 'html.parser')
        chapters = []
        for li in soup.find_all('li'):
            a = li.find('a')
            if a and a.get('href') and f'/txt/{self.book_id}/' in a['href']:
                data_num = int(li.get('data-num', len(chapters) + 1))
                chap_title = a.get_text(strip=True)
                chap_url = a['href']
                if not chap_url.startswith('http'):
                    chap_url = 'https://twkan.com' + (chap_url if chap_url.startswith('/') else '/' + chap_url)
                chapters.append({
                    'num': data_num,
                    'title': chap_title,
                    'url': chap_url
                })

        chapters.sort(key=lambda x: x['num'])
        with open(catalog_file, 'w', encoding='utf-8') as f:
            json.dump(chapters, f, ensure_ascii=False, indent=2)
            
        print(f"  成功獲取到 {len(chapters)} 個章節！", flush=True)
        return chapters

    def download_chapters(self, chapters, start_num=1, end_num=None):
        """極速下載章節正文"""
        if end_num is None:
            end_num = len(chapters)
            
        target_chapters = [c for c in chapters if start_num <= c['num'] <= end_num]
        print(f"\n[4/5] 開始下載章節正文 (範圍: 第 {start_num} 章 ~ 第 {end_num} 章，共 {len(target_chapters)} 章)...", flush=True)
        
        total = len(target_chapters)
        success_count = 0
        skip_count = 0
        
        for idx, chap in enumerate(target_chapters, 1):
            num = chap['num']
            title = chap['title']
            url = chap['url']
            cache_file = os.path.join(self.cache_dir, f'chapter_{num:05d}.json')
            
            # 斷點續傳檢查
            if os.path.exists(cache_file):
                try:
                    with open(cache_file, 'r', encoding='utf-8') as f:
                        data = json.load(f)
                    if data.get('content') and len(data['content']) > 100:
                        skip_count += 1
                        if skip_count % 50 == 0 or idx == total:
                            print(f"  [{idx}/{total}] 章節 {num}: 緩存有效，跳過 (已跳過 {skip_count} 章)", flush=True)
                        continue
                except Exception:
                    pass
            
            # 下載單章
            retry_count = 0
            while retry_count < 4:
                try:
                    self.page.get(url)
                    if self.delay > 0:
                        time.sleep(self.delay)
                        
                    # 智能等待正文容器渲染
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
                        chap_title, content = clean_chapter_content(self.safe_html())
                        if not chap_title:
                            chap_title = title
                            
                        if self.simplify and self.converter:
                            chap_title = self.converter(chap_title)
                            content = self.converter(content)
                            
                        chap_data = {
                            'num': num,
                            'title': chap_title,
                            'url': url,
                            'content': content
                        }
                        with open(cache_file, 'w', encoding='utf-8') as f:
                            json.dump(chap_data, f, ensure_ascii=False, indent=2)
                        success_count += 1
                        print(f"  [{idx}/{total}] 下載完成: {chap_title} ({len(content)} 字)", flush=True)
                        break
                    else:
                        retry_count += 1
                        print(f"  [風控/重試 {retry_count}/4] 章節 {num} 未檢測到內容，正在刷新會話...", flush=True)
                        self.page.get('https://twkan.com')
                        self.wait_cf_challenge(timeout=35)
                        time.sleep(1)
                except Exception as e:
                    retry_count += 1
                    print(f"  [異常 {retry_count}/4] 章節 {num} 下載異常: {e}", flush=True)
                    time.sleep(2)
                    
        print(f"\n  章節抓取完成！本次新增下載: {success_count} 章，緩存復用: {skip_count} 章\n", flush=True)

    def merge_to_txt(self, output_path=None):
        """合併所有緩存章節為單一 TXT 文件 (格式與 ws.txt 嚴格一致：無多餘空格、單行換行)"""
        import re
        print("[5/5] 正在合併全本小說到 TXT 文件...", flush=True)
        
        info_file = os.path.join(self.cache_dir, 'book_info.json')
        book_info = {}
        if os.path.exists(info_file):
            try:
                with open(info_file, 'r', encoding='utf-8') as f:
                    book_info = json.load(f)
            except Exception:
                pass
                
        title = book_info.get('title', '冒姓琅琊')
        author = book_info.get('author', '东周公子南')
        intro = book_info.get('intro', '')
        
        if self.simplify and self.converter:
            title = self.converter(title)
            author = self.converter(author)
            intro = self.converter(intro)
            
        if not output_path:
            safe_title = "".join(c for c in title if c not in r'\/:*?"<>|').strip()
            output_path = f"{safe_title}.txt"
            
        chapter_files = sorted([
            f for f in os.listdir(self.cache_dir)
            if f.startswith('chapter_') and f.endswith('.json')
        ])
        
        ad_patterns = [
            r'【写到这里我希望读者记一下我们域名.*?】',
            r'【寫到這裡我希望讀者記一下我們域名.*?】',
            r'twkan\.com',
            r'台灣小說網',
            r'台湾小说网',
            r'GOOGLE搜索TWKAN',
            r'google搜索twkan',
        ]
        
        def clean_lines(text):
            result = []
            text = text.replace('<br />', '\n').replace('<br/>', '\n').replace('&emsp;', '')
            for line in text.split('\n'):
                t = line.strip(" \t\u3000\r\n\u2003")
                if not t:
                    continue
                if any(re.search(pat, t, re.IGNORECASE) for pat in ad_patterns):
                    continue
                result.append(t)
            return result
        
        all_lines = []
        all_lines.append(f"《{title}》（全本 1 ~ {len(chapter_files)} 章）")
        all_lines.append(f"作者：{author}")
        all_lines.append(f"来源：台湾小说网 (https://twkan.com/book/{self.book_id}.html)")
        all_lines.append(f"导出时间：{time.strftime('%Y-%m-%d %H:%M:%S')}")
        all_lines.append("=" * 60)
        if intro:
            all_lines.append("【内容简介】")
            all_lines.extend(clean_lines(intro))
            all_lines.append("=" * 60)
            
        total_words = 0
        merged_count = 0
        for cf in chapter_files:
            fpath = os.path.join(self.cache_dir, cf)
            try:
                with open(fpath, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                chap_title = data.get('title', '').strip(" \t\u3000\r\n\u2003")
                raw_content = data.get('content', '')
                
                if self.simplify and self.converter:
                    chap_title = self.converter(chap_title)
                    raw_content = self.converter(raw_content)
                
                c_lines = clean_lines(raw_content)
                all_lines.append(chap_title)
                all_lines.extend(c_lines)
                
                total_words += sum(len(l) for l in c_lines)
                merged_count += 1
            except Exception as e:
                print(f"  讀取章節緩存 {cf} 失敗: {e}", flush=True)
                
        output_text = "\n".join(all_lines) + "\n"
        with open(output_path, 'w', encoding='utf-8') as out_f:
            out_f.write(output_text)
            
        file_size_mb = os.path.getsize(output_path) / (1024 * 1024)
        print(f"  ================ 小說合併完成 ================")
        print(f"  輸出文件: {os.path.abspath(output_path)}")
        print(f"  章節總數: {merged_count} 章")
        print(f"  小說字數: 約 {total_words:,} 字")
        print(f"  文件大小: {file_size_mb:.2f} MB")
        print(f"  =============================================\n")
        print(f"  文件大小: {file_size_mb:.2f} MB")
        print(f"  =============================================\n")

    def run(self, start=1, end=None, output=None):
        try:
            self.init_browser()
            self.fetch_book_info()
            chapters = self.fetch_catalog()
            self.download_chapters(chapters, start_num=start, end_num=end)
            self.merge_to_txt(output_path=output)
        finally:
            if self.page:
                try:
                    self.page.quit()
                except Exception:
                    pass

def main():
    parser = argparse.ArgumentParser(description="台灣小說網 (twkan.com) 全本小說爬取腳本 (預設自動繁轉簡)")
    parser.add_argument("--book-id", type=int, default=89607, help="小說書籍ID，預設為 89607 (我加載了武道破限面板)")
    parser.add_argument("--proxy", type=str, default="127.0.0.1:10808", help="本機代理地址，預設 127.0.0.1:10808")
    parser.add_argument("--delay", type=float, default=0.3, help="章節下載間隔時間(秒)，預設 0.3 秒")
    parser.add_argument("--start", type=int, default=1, help="起始章節序號，預設 1")
    parser.add_argument("--end", type=int, default=None, help="結束章節序號，預設全部")
    parser.add_argument("--output", type=str, default=None, help="輸出 TXT 文件路徑")
    parser.add_argument("--raw-traditional", action="store_true", help="保留原始繁體中文（預設為自動轉簡體）")
    parser.add_argument("--headless", action="store_true", help="是否以無視窗無頭模式運行")
    
    args = parser.parse_args()
    
    crawler = TwkanCrawler(
        book_id=args.book_id,
        proxy=args.proxy,
        delay=args.delay,
        simplify=not args.raw_traditional,
        headless=args.headless
    )
    crawler.run(start=args.start, end=args.end, output=args.output)

if __name__ == '__main__':
    main()
