# RenRen is Everyone — Download & Query Guide / 批量下载与检索指南

## 1. Hugging Face Dataset（Parquet + Full-Text SQLite Index）

- **Dataset Repository**: https://huggingface.co/datasets/renren-archive/renren-subtitles
- **Contents**:
  - `catalog.parquet` (~20 MiB): metadata for all 317,940 subtitles (`id`, `sha256`, `path`, `title_en`, `title_zh`, `aliases`, `season`, `episode`, `lang`, `zh_script`, shard coordinates).
  - `data/*.parquet` (61 Zstd shards, ~3.1 GiB): full subtitle payloads + `data/binary-sup.parquet` for lossless Blu-ray `.sup`.
  - `dialogue_fts.sqlite.zst`: compressed SQLite FTS5 trigram dialogue index + B-Tree indexed metadata.

### Direct SQL via DuckDB

```sql
SELECT id, path, title_zh, title_en, season, episode, lang, zh_script
FROM 'hf://datasets/renren-archive/renren-subtitles/catalog.parquet'
WHERE title_zh LIKE '%绝命毒师%'
ORDER BY season, episode;
```

## 2. CLI (`renren-sub-search`, supports `bunx` / `npx` zero-compile)

```bash
# Search titles & episodes (downloads ~20 MiB catalog.parquet on first run with confirmation)
bunx renren-sub-search --yes search "绝命毒师" --season 1 --episode 3 --lang zh-en

# Reverse-lookup a movie/TV episode by dialogue quote (caches dialogue_fts.sqlite on first run)
bunx renren-sub-search --yes quote "winter is coming"

# Fetch a single subtitle file via HTTP Range (~1-2 MiB row group only)
bunx renren-sub-search --yes fetch <id_or_path> -o subtitle.ass

# Inspect or remove local cache (~/.cache/renren-sub-search)
bunx renren-sub-search pull --status
bunx renren-sub-search --yes clean
```

## 3. Resilio Sync（全量 P2P 文件夹同步）

- **Cleaned Subtitles / 整理清洗后字幕**: `BFPXVGTDY2PK5PPYKP4HCN6CYG5JYFQGE`
- **Original Subtitles / 原始字幕备份**: `BNMCIUVQAKGNAQITZOJSERISPZHZWA2X7`
