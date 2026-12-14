# RenRen is Everyone — 设计理念与界面设计规范

> **文档定位**：本文件是 `renren/` 全站前端的长期设计宪法与实现规范。任何后续新增页面（如全库搜索页 / `⌘K` 弹窗、专题合集、剧集或台词阅读增强）与组件修改，都必须严格遵循本规范，确保整座网站维持统一、温暖且体面的质感。

---

## 1. 设计理念（Design Philosophy）

### 1.1 站点灵魂：灯光依然亮着的社区放映室
这批字幕来源于**人人字幕组**多年来用爱发电的公益听译、时间轴、校对与压制志愿者。网站存在的目的，是在字幕组停摆、数据公开之后，把这份文化记忆好好保存并继续照亮后来者。

因此，全站始终遵循三个核心气质：
1. **温暖，但不煽情（Warm, Never Sentimental）**
   - 拒绝赛博极客风的纯黑死灰、冷蓝紫光晕与网盘表格感；
   - 也拒绝黑白沉重的「纪念碑」氛围——纪念译者最好的方式，是把他们翻译过的鲜活故事继续留在**温暖的台灯与放映机光束**下。
2. **鲜活，但不廉价（Vibrant, Never Tacky）**
   - 色彩活力来自**电影海报本身、宽幅剧照与 6 大分类暖调胶片点缀**，而不是花哨边框、霓虹阴影或满屏发光渐变；
   - 底色足够克制温润，让每张色彩饱满的海报像摆在木桌或实体画册上的明信片。
3. **克制，且零冗余（Restrained & Noise-Free）**
   - 每个卡片、标题与标签都必须回答「它是否真正帮用户找到/理解作品或字幕」。
   - 不堆砌重复路径（例如 `/animation` 下再写一遍 `/animation`）、不在卡片里贴满无意义装饰词（如 `子目录`、`INDEX`）、不写浮夸修饰前缀（用「同类作品」而非「温暖漫游 · 同类作品」）。

### 1.2 独家视觉母题：经典双语字幕黄
人人字幕组留在观众脑海里最深的印记，是屏幕下方那两行**暖琥珀黄中字 + 柔和英字**的双语字幕。我们把它提炼为全站独有的识别符号：
- **经典字幕黄**（亮色 `#C88212` / 暗色 `#F2B84B`）用于双语字幕徽标、台词引用块左侧 `3px` 竖线与中文台词高亮；
- 在首页 Hero、作品详情页及 404 页面中，用**真实双语台词引用框**替代冰冷说明文案，直接致敬译者的文字工艺。

---

## 2. 明暗双主题与色板系统（Color Tokens）

全站所有页面与组件一律使用 [`renren/src/app/globals.css`](file:///home/Maple/code/renren-is-everyone/renren/src/app/globals.css) 中定义的 `--gallery-*` CSS 变量，**严禁硬编码独立于主题之外的 `bg-slate-900`、`bg-black`、`text-white`（主按钮纯白文字除外）或冷蓝紫渐变**。

- **默认主题策略**：首次访问默认**跟随操作系统偏好**（`@media (prefers-color-scheme: dark)`），用户在顶栏点击切换后写入 `localStorage["renren-gallery-theme"]` 与 `<html data-gallery-theme="light|dark">`，由 [`layout.tsx`](file:///home/Maple/code/renren-is-everyone/renren/src/app/layout.tsx) 内的 `beforeInteractive` 脚本防止首屏闪烁（FOUC）。

### 2.1 核心表面、文字与点缀 Token

| 语义角色 | CSS 变量 | 亮色主题：午后胶片书店 (`light`) | 暗色主题：深夜台灯放映室 (`dark`) | 使用场景 |
| --- | --- | --- | --- | --- |
| 主画布背景 | `--gallery-bg-canvas` | `#faf6ee`（暖棉纸） | `#171412`（深暖胡桃炭） | 全局页面背景、渐变融底终点 |
| 次级表面 | `--gallery-bg-surface` | `#f3ece0`（温润米麻） | `#211c18`（暗橡木） | Hero 容器基底、导航胶囊底板、书封背景、弹窗代码块 |
| 卡片 / 浮层 | `--gallery-bg-card` | `#fffdf9`（暖象牙白） | `#26211c`（暖深棕灰） | 按钮、输入框、列表卡片、台词引用框、页脚 TMDB 徽章框 |
| 细分割线 | `--gallery-border` | `#e5dccb` | `#362f28` | 所有 `1px` 边框与水平分割线 |
| 主文字 | `--gallery-text-primary` | `#231e19`（深烘暖墨） | `#f3ece1`（暖象牙白） | 标题、正文、文件名、主要交互文案 |
| 次文字 | `--gallery-text-secondary` | `#6e655b`（暖灰褐） | `#b0a495`（暖沙灰） | 副标题、简介段落、副语种片名、次导航文字 |
| 弱信息文字 | `--gallery-text-muted` | `#9a8f82` | `#7d7266` | 年份、文件大小、行数、计数字母、页脚免责声明 |
| 主活色点缀 | `--gallery-accent-warm` | `#e0632b`（放映机暖橘） | `#f07b42`（柔光暖橘） | 主 CTA 按钮、激活边框、Hover 高亮、主焦点环 |
| 主活色柔底 | `--gallery-accent-warm-soft` | `rgba(224, 99, 43, 0.12)` | `rgba(240, 123, 66, 0.16)` | 激活筛选胶囊浅底 |
| 字幕纪念黄 | `--gallery-accent-subtitle` | `#c88212`（深琥珀黄） | `#f2b84b`（经典字幕黄） | 双语台词中文行、引用块左框线、`中英双语` 标签文字 |
| 字幕黄柔底 | `--gallery-accent-subtitle-soft` | `rgba(200, 130, 18, 0.14)` | `rgba(242, 184, 75, 0.16)` | `中英双语` / `Bilingual` 标签背景 |
| 氛围微光 | `--gallery-glow` | `rgba(224, 99, 43, 0.08)` | `rgba(242, 184, 75, 0.11)` | Hero 与 404 卡片背后极低透明度的径向暖晕 |
| 卡片阴影 | `--gallery-shadow-card` | 柔和暖灰多层次微投影 | 深沉近黑微投影 | 海报卡、分类书架卡、弹窗、字母索引格 |

### 2.2 六大分类暖调胶片色盘
**使用边界**：只允许用在分类小圆点、激活态分类胶囊、书架卡片右上角极淡径向微光（约 `12%–14%` 混合透明度）以及无海报活版书封兜底卡上；**禁止整块涂满列表卡片背景**。

| 分类 (`category`) | 中文标签 | 英文标签 | CSS 变量 | 亮色值 | 暗色值 |
| --- | --- | --- | --- | --- | --- |
| `movies` | 电影 | Movies | `--gallery-cat-movies` | `#d94f30` | `#ee6c4d` |
| `tv` | 剧集 | TV Series | `--gallery-cat-tv` | `#2b6cb0` | `#5b9bd5` |
| `animation` | 动画 | Animation | `--gallery-cat-animation` | `#d98a1c` | `#f2b84b` |
| `documentaries` | 纪录片 | Documentaries | `--gallery-cat-documentaries` | `#2f855a` | `#4ead7e` |
| `variety` | 综艺 | Variety | `--gallery-cat-variety` | `#c84b78` | `#e3739b` |
| `courses` | 公开课 | Open Courses | `--gallery-cat-courses` | `#6b4e9b` | `#9a7fd1` |

---

## 3. 字体、排版与文案规范（Typography & Copywriting）

### 3.1 字体体系
- **展示型衬线标题（`.font-display`）**：英文加载 Google Font `Instrument Serif`（`weight: 400`，常规与斜体），中文回退 `"Songti SC", "STSong", "Noto Serif CJK SC", "Noto Serif SC", Georgia, serif`。用于品牌名 `RenRen is Everyone`、Hero 片名、详情页标题、目录大标题、书封标题、字母索引格与 404 主标题。
- **界面与正文**：`Geist`（`--font-geist-sans`）+ `"PingFang SC", "Noto Sans SC", sans-serif`，保持清晰克制的行高（`leading-relaxed`）。
- **档案数字与技术标签**：`Geist Mono`（`--font-geist-mono`），**所有年份、评分、文件大小、行数、集数计数必须开启 `tabular-nums`**，保证列对齐质感。

### 3.2 文案与双语规范
1. **语种纯粹，避免 UI 噪音**
   - 仅影视作品本身在卡片/详情页展示「主语种片名 + 副语种片名」（例如中文页主标题 `绝命毒师`，副标题 `Breaking Bad`）；
   - **界面结构元素不做中英双语叠写**：中文页书架卡片与分类标题只显示 `动画` / `剧集`，不要在旁边再印一遍 `Animation` 或 `/animation`。
   - 目录面包屑首段必须本地化（使用 [`categoryMeta.ts`](file:///home/Maple/code/renren-is-everyone/renren/src/components/gallery/categoryMeta.ts) 中的 `getDirectoryDisplayName(segment, lang)`），例如 `/zh/file/animation` 显示 `根目录 / 动画` 与标题 `动画`。
2. **严格的英文单复数与条件拼装**
   - 一律使用 `formatSubtitleCount(count, lang, compact)` 与 `formatSeasonCount(count, lang)`，杜绝 `1 subs`、`1 Seasons`；
   - 电影（`movies`）和高校公开课（`courses`）不显示季数（不显示 `1 季`）；
   - 元数据行（年份 · 国家 · 评分 · 季数 · 字幕数）只拼接真实存在的字段，用中间分隔符 `idx > 0` 渲染 `·`，**禁止留下孤立的前导点号**（例如无年份的公开课只显示 `36 份字幕`，不能显示 `· 36 份字幕`）。
3. **标题克制**
   - 区块标题平实直接（「字幕遗产」「同类作品」「档案目录」），不加装饰性形容词前缀或 emoji。

---

## 4. 海报、书封与图片规范（Media & Imagery）

1. **海报卡（[`PosterCard.tsx`](file:///home/Maple/code/renren-is-everyone/renren/src/components/gallery/PosterCard.tsx)）**
   - 比例严格锁定 **`aspect-[2/3]`**，圆角 `rounded-[10px]`（详情页大海报 `rounded-[12px]`）；
   - **图面绝对干净**：禁止在海报四角叠放评分星标、清晰度、语言角标或字幕数量徽章；
   - 海报下方最多 3 行信息：主标题（`truncate`）→ 副语种标题（与主标题不同时才渲染）→ 一行带分类小色点的 `font-mono tabular-nums` 元数据（`年份 · 分类/季数 · 字幕数`）。
2. **无海报兜底卡（`BookplatePoster`）**
   - 当 `posterPath === null`（主要是 `courses/` 公开课与极少数未匹配条目）时，统一渲染与真实海报同比例 `2:3` 的**复古活版书封**：分类微光底色 + `inset-2` 细框线 + 顶部极简分类英文/中文标识 + 居中衬线体课名 + 底部年份与字幕数。**禁止使用灰色裂图占位块**。
3. **TMDB 图片加载与使用条款合规**
   - 一律使用 Next.js `<Image unoptimized ... />` 直连 TMDB 官方 CDN（卡片 `w342`、详情页海报 `w500`、剧照 `w1280`），不经过服务端代理转存或批量缓存原图，避免违反 TMDB API 条款并保持 Biome `noImgElement` 规则通过；
   - 全局页脚 [`Footer.tsx`](file:///home/Maple/code/renren-is-everyone/renren/src/components/Footer.tsx) 必须保留 TMDB 官方 Logo 与固定声明：*"This product uses the TMDB API but is not endorsed or certified by TMDB."*
   - TMDB 元数据本地缓存文件（`renren/data/*.json`）保持在 `.gitignore` 中，禁止提交进公开 Git 仓库。

---

## 5. 组件、图标与交互规范（Component Standards）

1. **统一内联矢量 SVG 图标（[`GalleryIcons.tsx`](file:///home/Maple/code/renren-is-everyone/renren/src/components/gallery/GalleryIcons.tsx)）**
   - 所有按钮与状态图标必须使用 `strokeWidth={1.75}`、`strokeLinecap="round"`、`strokeLinejoin="round"`、`shrink-0`、`aria-hidden="true"` 的内联 SVG 图标（如 `ArrowRightIcon`、`RefreshIcon`、`StarIcon`、`ChevronDownIcon`、`SearchIcon`、`CloseIcon`）；
   - **禁止使用系统 Unicode 符号**（如 `→`、`←`、`↗`、`↻`、`★`）作为 UI 图标，避免不同系统字体基线高低错位与字重不均；
   - 所有可交互 `<button>` 必须带 `cursor-pointer`，文字与图标容器用 `inline-flex items-center leading-none`。
2. **表单与选择控件**
   - `<select>` 必须设置 `appearance-none pr-9`，禁用浏览器贴边默认箭头，改由右侧 `pointer-events-none` 的 `ChevronDownIcon` 居中对齐；
   - `<input type="search">` 必须隐藏浏览器自带蓝色清空叉号（`[&::-webkit-search-cancel-button]:hidden`），仅在有输入内容时显示暖色 `<CloseIcon />` 清空按钮。
3. **滚动条与横向胶囊轨道**
   - 全局滚动条统一 `6px` 细暖灰圆角（见 `globals.css`），**禁止使用深黑粗滚动条**；
   - 横向可滚动的胶囊列（首页分类筛选栏、详情页 Season Tab）必须加 `.no-scrollbar`，避免桌面或移动端出现难看的横条。
4. **Hero 与详情页剧照渐变遮罩对比度规范**
   - 桌面端 Hero 采用从左向右的多段画布色遮罩（左侧文字区 `var(--gallery-bg-canvas)` 100% → 93% → 44% → 右侧逐渐透明），保证左侧标题、简介与引号卡在亮暗双主题下都有高对比度，同时右侧剧照保持鲜活不发白；
   - 移动端（`< md`）顶部信息压在剧照上方时，顶部遮罩起止浓度需足够深（顶部 ≥ `78%` → 中段 `94%` → 底部 `100%`），确保亮色模式下浅色文字依然锐利可读。
5. **克制动效**
   - 海报 Hover 仅做 `duration-500 ease-out group-hover:scale-[1.03]` 与标题暖橘变色；书架/索引卡片允许轻微 `hover:-translate-y-0.5` 与边框提亮；禁止弹跳、3D 翻转或闪烁动画。

---

## 6. 响应式布局与工程约束（Responsive & Engineering Guardrails）

### 6.1 关键断点验证基准
- **桌面宽屏（`1440×900`）**：
  - 顶栏单行左右平衡；画廊筛选条在 `xl:`（`1280px+`）下所有 7 个分类胶囊 + 搜索 + 排序处于同一行，**必须保证 `pillOverflow === 0`**（尤其是英文 `Open Courses` 不可被裁切）；低于 `1280px` 自动退回两行（分类整行 + 搜索排序行）。
  - 海报墙网格从移动端 2 列平滑扩展至 `xl:grid-cols-6`（`gap-x-5 gap-y-8`）。
- **手机竖屏（`390×844`）**：
  - 全站任意页面 `document.documentElement.scrollWidth - window.innerWidth <= 0`（零横向整页溢出）；
  - 顶栏品牌名 **`RenRen is Everyone` 在 `390px` 宽度下必须完整显示不被截断**（移动端语言按钮缩写为 `EN` / `中`、主题与指南按钮隐藏文字仅留图标以让出空间）。

### 6.2 Next.js / Turbopack 工程红线
1. **严格区分 Client 与 Server 模块**：`renren/src/lib/gallery.ts` 与 `files.ts` 使用了 `node:fs`，**绝对禁止被 `"use client"` 组件以 runtime 方式导入**；客户端组件必须导入 [`gallery-types.ts`](file:///home/Maple/code/renren-is-everyone/renren/src/lib/gallery-types.ts) 或 [`subtitle-meta.ts`](file:///home/Maple/code/renren-is-everyone/renren/src/lib/subtitle-meta.ts)。
2. **动态路径校验禁止使用 `.includes("..")`**：库中存在 **2,887 个**合法文件名包含连续点号（如 `Breaking.Bad.S03E01.720p.Bluray.DD.5.1.x....ass`）。所有文件路径读取/搜索/下载校验必须按 `/` 拆段后使用 `isUnsafePathSegment` + `path.resolve` + `fs.realpath` 根目录包含检查。
3. **静态预渲染页防 React Hydration Error #418**：`app/not-found.tsx` 会被静态构建为 `/_not-found`。任何在全局或 404 组件内读取 `usePathname()` 来区分 `/zh` 与展示路径的逻辑（如 `NotFoundView.tsx`、`Footer.tsx`），必须在 `useEffect` 设置 `mounted = true` 后再生效。
4. **代码规范**：遵照 [`renren/AGENTS.md`](file:///home/Maple/code/renren-is-everyone/renren/AGENTS.md)，仅使用 `bun` 管理依赖、禁止任何 `any`、改动后以 Biome 格式化并检查通过。

### 6.3 后续扩展指南（如全库搜索与全量画廊）
- **新增全库搜索（对接 `/api/search`）**：建议在 [`GalleryTopBar.tsx`](file:///home/Maple/code/renren-is-everyone/renren/src/components/gallery/GalleryTopBar.tsx) 右侧工具区加入一个圆形胶囊搜索触发按钮（`⌘K` 快捷键打开暖调搜索浮层，或跳转 `/search` / `/zh/search`）。搜索结果分为「作品元数据」与「台词原文匹配」两栏，**台词片段卡片直接复用左边框 `3px` `--gallery-accent-subtitle` 的经典双语字幕卡片样式**，点击可直达作品详情页或对应集数的阅读器 `/file/...`。
- **扩展至全量 5,810 部作品**：保持 `2:3` 海报与活版书封混合网格视觉不变，但务必切换为服务端分页/按需查询，避免首屏一次性序列化数千条 JSON 到客户端。

---

## 7. 反模式对照表与上线验收清单

| 应该做（Do） | 禁止做（Don't） |
| --- | --- |
| 全部颜色引用 `--gallery-*` CSS 变量，同时检验明/暗双主题 | 硬编码纯黑 `#000`、冷灰 `slate-*`、赛博霓虹发光或蓝紫渐变 |
| 保持 `2:3` 海报图面干净，信息留在下方 | 海报四角贴评分/分辨率/语言角标，或出现灰色裂图框 |
| 英文严格区分单复数，中文页分类纯中文 | 出现 `1 subs`、`1 Seasons`、孤立 `· `、或中英混杂重复副标 |
| 用 `GalleryIcons.tsx` SVG 图标并隐藏横向滚动条 | 用系统 Unicode 箭头或暴露粗黑横向滚动条 |
| 任意新页面覆盖桌面 `1440×900` 与手机 `390×844` 双主题检查 | 只在单一主题或单一桌面宽度下肉眼看一眼 |

**每次前端改动合入前必跑验收**：
```bash
cd /home/Maple/code/renren-is-everyone/renren
bun test && bun run format && bun run lint && bun run build
```
并用无头浏览器（如 Playwright）确认新增/修改路由在 `1440×900` 与 `390×844`（明/暗双主题）下无 `overflowX`、无 `pillOverflow`、无 React 水合/控制台错误、无破图。
