UPDATE asset
SET ticker = ticker || '.SA', updated_at = NOW()
WHERE currency = 'BRL'
  AND asset_type NOT IN ('CURRENCY', 'TREASURY', 'FIXED_INCOME')
  AND (ticker ~ '^[A-Z]{4}[0-9]{1,2}F?$' OR ticker = 'IFIX')
  AND ticker NOT LIKE '%.SA'
  AND NOT EXISTS (
      SELECT 1 FROM asset a2 WHERE a2.ticker = asset.ticker || '.SA'
  );
