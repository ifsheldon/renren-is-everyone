  , ranked AS (
    SELECT w.*,
           count(*) OVER (PARTITION BY w.category, w.release_key) AS matches,
           row_number() OVER (PARTITION BY w.category, w.release_key ORDER BY w.season IS NULL, w.work_id) AS episode_rank
    FROM candidates w
  ), selected AS MATERIALIZED (
    SELECT ranked.*, CASE category
      WHEN 'tv' THEN 0 WHEN 'movies' THEN 0 WHEN 'animation' THEN 1
      WHEN 'documentaries' THEN 2 WHEN 'variety' THEN 2 WHEN 'courses' THEN 3
      WHEN 'other' THEN 4 ELSE 5 END AS tier
    FROM ranked WHERE episode_rank <= 2
    ORDER BY tier, matches DESC, work_id LIMIT ?
  )
