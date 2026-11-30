-- Read-only regression cases; executable against the hosted pure RPC or a local PostgreSQL.
WITH casos(nome,arquivo,esperado) AS (VALUES
 ('CNPJ real','1794244067912_26116062220454892000108000000000002426110442577296.pdf','20454892000108'),
 ('CPF com zeros à esquerda','upload_'||'26116062'||'1'||'00001234567890'||'0000000000024'||'2611'||'044257729'||'6'||'.pdf','01234567890'),
 ('Nome sem chave','nota-fiscal-24.pdf',NULL),
 ('Não ler chave na pasta','26116062220454892000108000000000002426110442577296/nota.pdf',NULL),
 ('Não recortar 51 dígitos','upload_026116062220454892000108000000000002426110442577296.pdf',NULL),
 ('Tipo de inscrição inválido','upload_'||'26116062'||'3'||'20454892000108'||'0000000000024'||'2611'||'044257729'||'6'||'.pdf',NULL),
 ('CPF sem padding válido','upload_'||'26116062'||'1'||'12301234567890'||'0000000000024'||'2611'||'044257729'||'6'||'.pdf',NULL),
 ('Duas chaves ambíguas','26116062220454892000108000000000002426110442577296_26116062220454892000108000000000002426110442577296.pdf',NULL)
)
SELECT nome,esperado,public.fn_comissao_emitente_chave(arquivo) AS obtido,
 public.fn_comissao_emitente_chave(arquivo) IS NOT DISTINCT FROM esperado AS passou
FROM casos;