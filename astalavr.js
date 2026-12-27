/*
 * AstalaVR (astalavr.com) — VR adult video site.
 *   Feeds: /videos/popular, /videos/trending, /videos, /categories/<slug>
 *   Search: /search/<query>?page=<n> and /suggest?q=<query>
 *   Playback: Extract <source src="..." quality="..."> MP4 streams (+ webVideo fallback)
 */
(function () {
  'use strict';

  const BASE = 'https://astalavr.com';

  function cleanText(node) {
    return String(node ? Park.html.text(node) : '').replace(/\s+/g, ' ').trim();
  }

  function validId(raw) {
    const id = String(raw || '').trim();
    if (!/^[A-Za-z0-9_-]{3,32}$/.test(id)) {
      throw Park.error('NOT_FOUND', '影片编号无效');
    }
    return id;
  }

  function validCategorySlug(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    let decoded = value;
    try {
      decoded = decodeURIComponent(value);
    } catch (_) {
      /* keep raw */
    }
    if (!decoded || decoded.includes('/') || decoded.length > 160 || /[?#\\]/.test(decoded)) {
      throw Park.error('CONFIG', '分类参数无效');
    }
    return value;
  }

  function pageNumber(value) {
    return Math.max(1, Math.floor(Number(value) || 1));
  }

  function publicUrl(value, base = BASE) {
    const raw = String(value || '').trim();
    if (!raw || raw.startsWith('data:')) return '';
    try {
      const u = new URL(raw, base);
      const parsed = Park.url.parse(u.href, base, [u.hostname]);
      return parsed ? parsed.href : '';
    } catch (_) {
      return '';
    }
  }

  function parseRating(text) {
    const m = /(\d+(?:\.\d+)?)\s*%/.exec(String(text || ''));
    if (!m) return null;
    const pct = Number(m[1]);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
    return Math.round((pct / 20) * 10) / 10;
  }

  function parseCards(doc) {
    const items = [];
    const seen = new Set();
    for (const a of doc.querySelectorAll('a.video-item[href], a[href^="/videos/"]')) {
      const href = a.getAttribute('href') || '';
      const m = /^\/videos\/([A-Za-z0-9_-]{3,32})(?:\/([^/?#]+))?/.exec(href);
      if (!m) continue;
      const id = m[1];
      if (seen.has(id)) continue;

      const titleEl = a.querySelector('h3') || a.querySelector('.title');
      const title = cleanText(titleEl);
      if (!title) continue;

      const img = a.querySelector('.tmb-as-img img') || a.querySelector('img');
      const cover = publicUrl(img && (img.getAttribute('data-src') || img.getAttribute('src')));

      const durEl = a.querySelector('.custom-lg');
      const durRaw = cleanText(durEl);
      const badgeMatch = /\b(4K|HD|8K|5K|6K)\b/i.exec(durRaw);
      const badge = badgeMatch ? badgeMatch[1].toUpperCase() : '';
      const durMatch = /(\d{1,2}:\d{2}(?::\d{2})?)/.exec(durRaw);
      const duration = durMatch ? durMatch[1] : '';

      const fullText = cleanText(a);
      const viewsMatch = /([\d.,]+\s*[KkMm]?)\s*views\b/i.exec(fullText);
      const views = viewsMatch ? Park.utils.parseCount(viewsMatch[1]) : undefined;
      const rating = parseRating(fullText);

      seen.add(id);
      items.push({
        id,
        title,
        cover,
        coverAspect: 16 / 9,
        ...(duration ? { duration } : {}),
        ...(rating !== null ? { rating } : {}),
        ...(views ? { views } : {}),
        ...(badge ? { badge } : {}),
      });
    }
    return items;
  }

  function parsePagination(doc, currentPage) {
    let totalPages = currentPage;
    for (const a of doc.querySelectorAll('.pagination a[href], ul.pagination a[href]')) {
      const href = a.getAttribute('href') || '';
      const pm = /[?&]page=(\d+)/i.exec(href);
      if (pm) {
        const p = Number(pm[1]);
        if (Number.isFinite(p) && p > totalPages) totalPages = p;
      }
      const txt = cleanText(a);
      if (/^\d+$/.test(txt)) {
        const p = Number(txt);
        if (Number.isFinite(p) && p > totalPages) totalPages = p;
      }
    }
    return { totalPages, hasNext: currentPage < totalPages };
  }

  function parseQuality(label) {
    const raw = String(label || '').trim().toUpperCase();
    if (raw === '4K') return 2160;
    const m = /(\d{3,4})P?/i.exec(raw);
    return m ? Number(m[1]) : 720;
  }

  function extractStreams(doc, rawHtml, pageUrl, preferredQuality) {
    const streams = [];
    const seen = new Set();

    const addStream = (rawSrc, rawQuality) => {
      const url = publicUrl(rawSrc, pageUrl);
      if (!url || !/\.mp4(?:\?|$)/i.test(url) || /preview\.mp4/i.test(url) || seen.has(url)) return;
      seen.add(url);
      const quality = parseQuality(rawQuality);
      const label = quality >= 2048 ? '4K' : `${quality}P`;
      streams.push({
        url,
        quality,
        label,
        headers: { Referer: pageUrl },
      });
    };

    if (doc) {
      for (const s of doc.querySelectorAll('source')) {
        addStream(s.getAttribute('src'), s.getAttribute('quality') || s.getAttribute('label'));
      }
    }
    if (!streams.length) {
      for (const m of String(rawHtml || '').matchAll(/<source\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
        const qm = /\bquality=["']([^"']+)["']/i.exec(m[0]);
        addStream(m[1], qm ? qm[1] : '');
      }
    }
    if (!streams.length) return [];
    streams.sort((a, b) => b.quality - a.quality);
    const best = streams.find((s) => s.quality <= preferredQuality) || streams[0];
    best.preferred = true;
    return streams;
  }

  Park.register({
    i18n: {
      'zh-Hant': {
        'VR 成人视频站，支持热门、趋势、最新、分类浏览、搜索与多清晰度 MP4 播放': 'VR 成人影片站，支援熱門、趨勢、最新、分類瀏覽、搜尋與多畫質 MP4 播放',
        '热门': '熱門',
        '趋势': '趨勢',
        '最新': '最新',
        '分类': '分類',
        '分类范围': '分類範圍',
        '标签': '標籤',
        '默认清晰度': '預設清晰度',
        '输入英文或日文关键词搜索 VR 视频': '輸入英文或日文關鍵詞搜尋 VR 影片',
        '影片编号无效': '影片編號無效',
        '分类参数无效': '分類參數無效',
        '筛选参数无效': '篩選參數無效',
        '未知视频列表': '未知影片列表',
        '影片不存在': '影片不存在',
        '分类列表解析失败': '分類列表解析失敗',
        '播放线路暂不可用': '播放線路暫不可用',
        '站点返回 HTTP {status}': '站點返回 HTTP {status}',
        '影片页面过大': '影片頁面過大',
      },
      ja: {
        'VR 成人视频站，支持热门、趋势、最新、分类浏览、搜索与多清晰度 MP4 播放': 'VRアダルト動画サイト。人気・トレンド・新着・カテゴリ・検索・高画質MP4再生に対応',
        '热门': '人気',
        '趋势': 'トレンド',
        '最新': '新着',
        '分类': 'カテゴリ',
        '分类范围': 'カテゴリ範囲',
        '标签': 'タグ',
        '默认清晰度': 'デフォルト画質',
        '输入英文或日文关键词搜索 VR 视频': '英語または日本語のキーワードで VR 動画を検索',
        '影片编号无效': '動画IDが無効です',
        '分类参数无效': 'カテゴリパラメータが無効です',
        '筛选参数无效': 'フィルターパラメータが無効です',
        '未知视频列表': '不明な動画リスト',
        '影片不存在': '動画が見つかりません',
        '分类列表解析失败': 'カテゴリ一覧の解析に失敗しました',
        '播放线路暂不可用': '再生ソースは現在利用できません',
        '站点返回 HTTP {status}': 'サイトが HTTP {status} を返しました',
        '影片页面过大': 'ページサイズが大きすぎます',
      },
      ko: {
        'VR 成人视频站，支持热门、趋势、最新、分类浏览、搜索与多清晰度 MP4 播放': 'VR 성인 동영상 사이트. 인기, 트렌드, 최신, 카테고리, 검색 및 다화질 MP4 재생 지원',
        '热门': '인기',
        '趋势': '트렌드',
        '最新': '최신',
        '分类': '카테고리',
        '分类范围': '카테고리 범위',
        '标签': '태그',
        '默认清晰度': '기본 화질',
        '输入英文或日文关键词搜索 VR 视频': '영어 또는 일본어 키워드로 VR 영상 검색',
        '影片编号无效': '동영상 ID가 올바르지 않습니다',
        '分类参数无效': '카테고리 매개변수가 올바르지 않습니다',
        '筛选参数无效': '필터 매개변수가 올바르지 않습니다',
        '未知视频列表': '알 수 없는 동영상 목록',
        '影片不存在': '동영상을 찾을 수 없습니다',
        '分类列表解析失败': '카테고리 목록을 파싱하지 못했습니다',
        '播放线路暂不可用': '재생 소스를 일시적으로 사용할 수 없습니다',
        '站点返回 HTTP {status}': '사이트에서 HTTP {status} 응답을 반환했습니다',
        '影片页面过大': '페이지 크기가 너무 큽니다',
      },
      en: {
        'VR 成人视频站，支持热门、趋势、最新、分类浏览、搜索与多清晰度 MP4 播放': 'VR adult video site with popular, trending, latest, categories, search and multi-quality MP4 playback',
        '热门': 'Popular',
        '趋势': 'Trending',
        '最新': 'Latest',
        '分类': 'Categories',
        '分类范围': 'Category range',
        '标签': 'Tags',
        '默认清晰度': 'Default quality',
        '输入英文或日文关键词搜索 VR 视频': 'Search VR videos in English or Japanese',
        '影片编号无效': 'Invalid video ID',
        '分类参数无效': 'Invalid category parameter',
        '筛选参数无效': 'Invalid filter parameter',
        '未知视频列表': 'Unknown video feed',
        '影片不存在': 'Video not found',
        '分类列表解析失败': 'Failed to parse categories',
        '播放线路暂不可用': 'Playback source is temporarily unavailable',
        '站点返回 HTTP {status}': 'The site returned HTTP {status}',
        '影片页面过大': 'The page is too large',
      },
      es: {
        'VR 成人视频站，支持热门、趋势、最新、分类浏览、搜索与多清晰度 MP4 播放': 'Sitio de vídeos VR para adultos con populares, tendencias, recientes, categorías, búsqueda y MP4',
        '热门': 'Populares',
        '趋势': 'Tendencias',
        '最新': 'Recientes',
        '分类': 'Categorías',
        '分类范围': 'Rango de categorías',
        '标签': 'Etiquetas',
        '默认清晰度': 'Calidad predeterminada',
        '输入英文或日文关键词搜索 VR 视频': 'Buscar vídeos VR en inglés o japonés',
        '影片编号无效': 'ID de vídeo inválido',
        '分类参数无效': 'Parámetro de categoría inválido',
        '筛选参数无效': 'Parámetro de filtro inválido',
        '未知视频列表': 'Lista de vídeos desconocida',
        '影片不存在': 'Vídeo no encontrado',
        '分类列表解析失败': 'Error al analizar categorías',
        '播放线路暂不可用': 'La fuente de reproducción no está disponible temporalmente',
        '站点返回 HTTP {status}': 'El sitio devolvió HTTP {status}',
        '影片页面过大': 'La página es demasiado grande',
      },
      ru: {
        'VR 成人视频站，支持热门、趋势、最新、分类浏览、搜索与多清晰度 MP4 播放': 'VR-видеосайт для взрослых: популярное, в тренде, новое, категории, поиск и MP4',
        '热门': 'Популярное',
        '趋势': 'В тренде',
        '最新': 'Новое',
        '分类': 'Категории',
        '分类范围': 'Диапазон категорий',
        '标签': 'Теги',
        '默认清晰度': 'Качество по умолчанию',
        '输入英文或日文关键词搜索 VR 视频': 'Поиск VR-видео на английском или японском',
        '影片编号无效': 'Неверный ID видео',
        '分类参数无效': 'Неверный параметр категории',
        '筛选参数无效': 'Неверный параметр фильтра',
        '未知视频列表': 'Неизвестный список видео',
        '影片不存在': 'Видео не найдено',
        '分类列表解析失败': 'Не удалось разобрать список категорий',
        '播放线路暂不可用': 'Источник воспроизведения временно недоступен',
        '站点返回 HTTP {status}': 'Сайт вернул HTTP {status}',
        '影片页面过大': 'Страница слишком большая',
      },
      ar: {
        'VR 成人视频站，支持热门、趋势、最新、分类浏览、搜索与多清晰度 MP4 播放': 'موقع فيديو VR للبالغين مع قوائم الشائع والرائج والأحدث والتصنيفات والبحث وتشغيل MP4 متعدد الجودات',
        '热门': 'الأكثر شعبية',
        '趋势': 'الرائج',
        '最新': 'الأحدث',
        '分类': 'التصنيفات',
        '分类范围': 'نطاق التصنيفات',
        '标签': 'الوسوم',
        '默认清晰度': 'الجودة الافتراضية',
        '输入英文或日文关键词搜索 VR 视频': 'ابحث عن فيديوهات VR بالإنجليزية أو اليابانية',
        '影片编号无效': 'معرّف الفيديو غير صالح',
        '分类参数无效': 'معامل التصنيف غير صالح',
        '筛选参数无效': 'معامل التصفية غير صالح',
        '未知视频列表': 'قائمة فيديو غير معروفة',
        '影片不存在': 'الفيديو غير موجود',
        '分类列表解析失败': 'فشل تحليل قائمة التصنيفات',
        '播放线路暂不可用': 'مصدر التشغيل غير متاح مؤقتًا',
        '站点返回 HTTP {status}': 'أعاد الموقع رمز HTTP {status}',
        '影片页面过大': 'حجم الصفحة كبير جدًا',
      },
    },

    key: 'astalavr',
    name: 'AstalaVR',
    version: '0.0.1',
    minAppVersion: '0.13.6',
    type: 'video',
    category: 'adult',
    color: '#E11D48',
    icon: 'https://astalavr.com/favicon.ico',
    description: 'VR 成人视频站，支持热门、趋势、最新、分类浏览、搜索与多清晰度 MP4 播放',
    homepage: BASE,
    domains: ['astalavr.com'],
    language: 'en',
    network: { mode: 'auto', vpnHint: true },
    media: { mode: 'native', scope: 'session', origin: BASE },
    imageNetwork: { mode: 'browser', origin: BASE, domains: ['cdn2.astalavr.com', 'astalavr.com'] },
    imageHeaders: { Referer: BASE + '/' },
    linkPatterns: ['(?:www\\.)?astalavr\\.com/(?:ja/)?videos/([A-Za-z0-9_-]{3,32})(?:/|[?#]|$)'],
    idPattern: '^[A-Za-z0-9]{4,12}$',
    idExample: '7LVkp',

    settings: [
      {
        key: 'quality',
        type: 'select',
        label: '默认清晰度',
        default: '1440',
        options: [
          { value: '2160', label: '4K' },
          { value: '1440', label: '1440P' },
          { value: '720', label: '720P' },
        ],
      },
    ],

    // 推荐 > 排行 > 热门 > 最新：站点无独立推荐/评分榜，使用热门（popular）作为默认标签。
    defaultFeed: 'popular',
    feeds: [
      { key: 'popular', label: '热门' },
      { key: 'trending', label: '趋势' },
      { key: 'latest', label: '最新' },
      {
        key: 'categories',
        label: '分类',
        options: [
          { key: 'range', label: '分类范围', type: 'select', default: '0', dynamic: true, values: [] },
          { key: 'category', label: '分类', type: 'select', default: '', dynamic: true, dependsOn: ['range'], values: [] },
        ],
      },
    ],

    searchHint: '输入英文或日文关键词搜索 VR 视频',

    async getRaw(url, opts = {}) {
      const r = await this.http.get(url, opts);
      if (r.status === 404) throw Park.error('NOT_FOUND', '影片不存在');
      if (!r.ok) {
        throw Park.error('HTTP', '站点返回 HTTP {status}', { params: { status: r.status }, status: r.status });
      }
      if (String(r.body || '').length > 4 * 1024 * 1024) {
        throw Park.error('PARSE', '影片页面过大');
      }
      return String(r.body || '');
    },

    async getDoc(url, opts = {}) {
      return Park.html.parse(await this.getRaw(url, opts));
    },

    async listing(path, req) {
      const page = pageNumber(req.page);
      const url = page > 1 ? `${BASE}${path}?page=${page}` : `${BASE}${path}`;
      const doc = await this.getDoc(url);
      const items = parseCards(doc);
      const { totalPages, hasNext } = parsePagination(doc, page);
      return { items, page, totalPages, hasNext };
    },

    async categoryDirectory() {
      if (this.categoriesCache && this.categoriesCache.expires > Date.now()) {
        return this.categoriesCache.options;
      }
      const doc = await this.getDoc(`${BASE}/categories`);
      const options = [];
      const seen = new Set();
      for (const a of doc.querySelectorAll('a[href]')) {
        const href = a.getAttribute('href') || '';
        let u;
        try {
          u = new URL(href, BASE);
        } catch (_) {
          continue;
        }
        if (u.hostname !== 'astalavr.com' && u.hostname !== 'www.astalavr.com') continue;
        const m = /^\/categories\/([^/?#]+)\/?$/.exec(u.pathname);
        if (!m) continue;
        const slug = m[1];
        const label = cleanText(a);
        if (!slug || !label || seen.has(slug)) continue;
        seen.add(slug);
        options.push({ value: slug, label: label.slice(0, 256) });
      }
      if (!options.length) throw Park.error('PARSE', '分类列表解析失败');
      this.categoriesCache = { options, expires: Date.now() + 120000 };
      return options;
    },

    async filterOptions(req) {
      if (req.scope !== 'feed' || req.feed !== 'categories' || !['range', 'category'].includes(req.filter)) {
        return [];
      }
      const options = await this.categoryDirectory();
      const size = 200;
      const groups = Array.from({ length: Math.ceil(options.length / size) }, (_, i) => ({
        value: String(i),
        label: `${i * size + 1}–${Math.min(options.length, (i + 1) * size)}`,
      }));
      if (req.filter === 'range') return groups;
      const index = groups.findIndex((g) => g.value === String(req.values && req.values.range));
      if (index < 0) throw Park.error('CONFIG', '筛选参数无效');
      return [{ value: '', label: '全部' }, ...options.slice(index * size, (index + 1) * size)];
    },

    async feed(key, req = {}) {
      if (key === 'categories') {
        const cat = validCategorySlug(req.options && req.options.category);
        return this.listing(cat ? `/categories/${cat}` : '/videos/popular', req);
      }
      if (key === 'popular') return this.listing('/videos/popular', req);
      if (key === 'trending') return this.listing('/videos/trending', req);
      if (key === 'latest') return this.listing('/videos', req);
      throw Park.error('CONFIG', '未知视频列表');
    },

    async search(req = {}) {
      const f = req.filters || {};
      if (f.category) {
        const cat = validCategorySlug(f.category);
        return this.listing(`/categories/${cat}`, req);
      }
      const keyword = String(req.keyword || '').trim();
      if (!keyword) return { items: [], page: 1, totalPages: 1, hasNext: false };
      const encoded = encodeURIComponent(keyword).replace(/%20/g, '+');
      return this.listing(`/search/${encoded}`, req);
    },

    async searchSuggestions(keyword) {
      const q = String(keyword || '').trim();
      if (!q) return [];
      const data = await this.http.json(`${BASE}/suggest`, { params: { q } });
      const items = Array.isArray(data && data.items) ? data.items : [];
      return items
        .filter((it) => it && typeof it.label === 'string' && it.label.trim())
        .slice(0, 20)
        .map((it) => ({
          keyword: it.label.trim(),
          label: it.label.trim(),
          subtitle: '',
        }));
    },

    async detail(id) {
      const videoId = validId(id);
      const url = `${BASE}/videos/${videoId}`;
      const html = await this.getRaw(url);
      const doc = Park.html.parse(html);

      let ld = null;
      for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
        try {
          const parsed = JSON.parse(cleanText(s));
          if (parsed && parsed['@type'] === 'VideoObject') {
            ld = parsed;
            break;
          }
        } catch (_) {
          /* ignore invalid json-ld */
        }
      }

      const h1List = [...doc.querySelectorAll('h1')].map(cleanText).filter((t) => t && !/^Astala\s*VR$/i.test(t));
      const title = (ld && ld.name) || h1List[0] || '';
      if (!title) throw Park.error('NOT_FOUND', '影片不存在');

      const ogImg = doc.querySelector('meta[property="og:image"]');
      const cover = publicUrl(
        (ogImg && ogImg.getAttribute('content')) || (ld && Array.isArray(ld.thumbnailUrl) ? ld.thumbnailUrl[0] : '')
      );
      const description = String((ld && ld.description) || '').trim();
      const uploaded = String((ld && ld.uploadDate) || '').slice(0, 10);

      const tags = [];
      const seenCat = new Set();
      for (const a of doc.querySelectorAll('a[href]')) {
        const href = a.getAttribute('href') || '';
        const m = /^\/categories\/([^/?#]+)\/?$/.exec(href);
        if (!m) continue;
        const slug = m[1];
        const label = cleanText(a);
        if (!label || seenCat.has(slug)) continue;
        seenCat.add(slug);
        tags.push({ name: label, keyword: '', filters: { category: slug } });
      }

      const related = parseCards(doc).filter((item) => item.id !== videoId).slice(0, 24);

      return {
        id: videoId,
        title,
        cover,
        coverAspect: 16 / 9,
        url,
        authors: [],
        description,
        ...(uploaded ? { uploaded } : {}),
        tags: tags.length ? [{ namespace: 'tag', label: '分类', tags }] : [],
        chapters: null,
        singleChapterId: '_',
        related,
      };
    },

    async videos(id) {
      const videoId = validId(id);
      const pageUrl = `${BASE}/videos/${videoId}`;
      const html = await this.getRaw(pageUrl);
      const doc = Park.html.parse(html);
      const preferredQuality = Number(this.config.quality) || 1440;
      const streams = extractStreams(doc, html, pageUrl, preferredQuality);
      if (!streams.length) throw Park.error('UNSUPPORTED', '播放线路暂不可用');
      return streams;
    },

    async webVideo(id) {
      const videoId = validId(id);
      return {
        url: `${BASE}/videos/${videoId}`,
        navigationDomains: ['astalavr.com'],
        frameDomains: [],
      };
    },
  });
})();
