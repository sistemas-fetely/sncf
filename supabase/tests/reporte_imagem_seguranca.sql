-- Executa o predicado implantado, sem criar arquivos ou reportes.
DO $$
DECLARE predicado text; permitido boolean; uid uuid := '11111111-1111-4111-8111-111111111111'; outro uuid := '22222222-2222-4222-8222-222222222222';
BEGIN
  PERFORM set_config('request.jwt.claim.sub',uid::text,true);
  SELECT pg_get_expr(polwithcheck,polrelid) INTO predicado FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='Authenticated users can upload report images';
  IF predicado IS NULL THEN RAISE EXCEPTION 'Política ausente'; END IF;
  EXECUTE 'SELECT '||predicado||' FROM (SELECT $1::text bucket_id,$2::text name,$3::uuid owner) o'
    INTO permitido USING 'sistema-reportes','reportes/'||uid||'/teste.png',uid;
  IF permitido IS DISTINCT FROM true THEN RAISE EXCEPTION 'Autor perdeu upload na própria pasta'; END IF;
  EXECUTE 'SELECT '||predicado||' FROM (SELECT $1::text bucket_id,$2::text name,$3::uuid owner) o'
    INTO permitido USING 'sistema-reportes','reportes/'||outro||'/teste.png',uid;
  IF permitido IS DISTINCT FROM false THEN RAISE EXCEPTION 'Pasta de outro autor permitida'; END IF;
  EXECUTE 'SELECT '||predicado||' FROM (SELECT $1::text bucket_id,$2::text name,$3::uuid owner) o'
    INTO permitido USING 'sistema-reportes','reportes/'||uid||'/teste.png',outro;
  IF permitido IS DISTINCT FROM false THEN RAISE EXCEPTION 'Autoria divergente permitida'; END IF;
  EXECUTE 'SELECT '||predicado||' FROM (SELECT $1::text bucket_id,$2::text name,$3::uuid owner) o'
    INTO permitido USING 'sistema-reportes','fora/'||uid||'/teste.png',uid;
  IF permitido IS DISTINCT FROM false THEN RAISE EXCEPTION 'Pasta fora do padrão permitida'; END IF;
  EXECUTE 'SELECT '||predicado||' FROM (SELECT $1::text bucket_id,$2::text name,$3::uuid owner) o'
    INTO permitido USING 'ged','reportes/'||uid||'/teste.png',uid;
  IF permitido IS DISTINCT FROM false THEN RAISE EXCEPTION 'Outro bucket permitido'; END IF;
END $$;
