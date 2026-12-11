SET LOCAL lock_timeout = '3s';
ALTER POLICY "Authenticated users can upload report images" ON storage.objects
WITH CHECK (
  bucket_id = 'sistema-reportes'
  AND (storage.foldername(name))[1] = 'reportes'
  AND (storage.foldername(name))[2] = (SELECT auth.uid()::text)
  AND owner = (SELECT auth.uid())
);