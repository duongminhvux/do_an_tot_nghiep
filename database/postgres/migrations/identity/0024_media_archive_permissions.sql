INSERT INTO public.permissions (code, resource, action, description) VALUES
  ('media_archive.export', 'media_archive', 'export', 'Export managed media and access own export jobs'),
  ('media_archive.import', 'media_archive', 'import', 'Validate and restore managed media from archives');

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM public.roles r CROSS JOIN public.permissions p
WHERE r.code = 'SUPER_ADMIN' AND p.resource = 'media_archive';
