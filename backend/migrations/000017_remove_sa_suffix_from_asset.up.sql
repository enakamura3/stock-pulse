-- Remove o sufixo .SA dos tickers armazenados na tabela asset, mantendo o formato canônico limpo.
-- Caso existam ambos os registros (ex: TICKER e TICKER.SA), mescla todas as referências no ativo sem .SA
-- respeitando as constraints de unicidade antes de remover o registro duplicado.
DO $$
DECLARE
    rec RECORD;
    clean_t VARCHAR(50);
    target_id UUID;
BEGIN
    FOR rec IN
        SELECT id, ticker, sector
        FROM asset
        WHERE ticker ~ '\.SA$'
        ORDER BY ticker
    LOOP
        IF EXISTS (SELECT 1 FROM treasury_assets WHERE id = rec.id) THEN
            CONTINUE;
        END IF;

        clean_t := regexp_replace(rec.ticker, '\.SA$', '');
        IF clean_t = '' THEN
            CONTINUE;
        END IF;

        SELECT id INTO target_id FROM asset WHERE ticker = clean_t;

        IF target_id IS NOT NULL AND target_id <> rec.id THEN
            IF EXISTS (SELECT 1 FROM treasury_assets WHERE id = target_id) THEN
                CONTINUE;
            END IF;

            IF rec.sector <> '' THEN
                UPDATE asset
                SET sector = rec.sector, updated_at = NOW()
                WHERE id = target_id AND sector = '';
            END IF;

            UPDATE transaction SET asset_id = target_id WHERE asset_id = rec.id;
            UPDATE alert SET asset_id = target_id WHERE asset_id = rec.id;

            DELETE FROM watchlist_item wi
            WHERE wi.asset_id = rec.id
              AND EXISTS (
                  SELECT 1 FROM watchlist_item wi2
                  WHERE wi2.watchlist_id = wi.watchlist_id
                    AND wi2.asset_id = target_id
              );
            UPDATE watchlist_item SET asset_id = target_id WHERE asset_id = rec.id;

            DELETE FROM asset_daily_price dp
            WHERE dp.asset_id = rec.id
              AND EXISTS (
                  SELECT 1 FROM asset_daily_price dp2
                  WHERE dp2.asset_id = target_id
                    AND dp2.price_date = dp.price_date
              );
            UPDATE asset_daily_price SET asset_id = target_id WHERE asset_id = rec.id;

            DELETE FROM asset_event ev
            WHERE ev.asset_id = rec.id
              AND EXISTS (
                  SELECT 1 FROM asset_event ev2
                  WHERE ev2.asset_id = target_id
                    AND ev2.cum_date = ev.cum_date
                    AND ev2.type = ev.type
                    AND ev2.gross_amount = ev.gross_amount
              );
            UPDATE asset_event SET asset_id = target_id WHERE asset_id = rec.id;

            DELETE FROM asset WHERE id = rec.id;
        ELSE
            UPDATE asset
            SET ticker = clean_t, updated_at = NOW()
            WHERE id = rec.id;
        END IF;
    END LOOP;
END $$;
