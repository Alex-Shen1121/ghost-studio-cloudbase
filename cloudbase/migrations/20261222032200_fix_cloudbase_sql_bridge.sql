CREATE OR REPLACE FUNCTION public.gs_query(statement text, args jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  p text[] := ARRAY[
    CASE WHEN jsonb_typeof(args->0) = 'array' THEN COALESCE((SELECT '{' || string_agg('"' || replace(replace(value, E'\\', E'\\\\'), '"', E'\\"') || '"', ',') || '}' FROM jsonb_array_elements_text(args->0)), '{}') ELSE args->>0 END,
    CASE WHEN jsonb_typeof(args->1) = 'array' THEN COALESCE((SELECT '{' || string_agg('"' || replace(replace(value, E'\\', E'\\\\'), '"', E'\\"') || '"', ',') || '}' FROM jsonb_array_elements_text(args->1)), '{}') ELSE args->>1 END,
    CASE WHEN jsonb_typeof(args->2) = 'array' THEN COALESCE((SELECT '{' || string_agg('"' || replace(replace(value, E'\\', E'\\\\'), '"', E'\\"') || '"', ',') || '}' FROM jsonb_array_elements_text(args->2)), '{}') ELSE args->>2 END,
    CASE WHEN jsonb_typeof(args->3) = 'array' THEN COALESCE((SELECT '{' || string_agg('"' || replace(replace(value, E'\\', E'\\\\'), '"', E'\\"') || '"', ',') || '}' FROM jsonb_array_elements_text(args->3)), '{}') ELSE args->>3 END,
    CASE WHEN jsonb_typeof(args->4) = 'array' THEN COALESCE((SELECT '{' || string_agg('"' || replace(replace(value, E'\\', E'\\\\'), '"', E'\\"') || '"', ',') || '}' FROM jsonb_array_elements_text(args->4)), '{}') ELSE args->>4 END,
    CASE WHEN jsonb_typeof(args->5) = 'array' THEN COALESCE((SELECT '{' || string_agg('"' || replace(replace(value, E'\\', E'\\\\'), '"', E'\\"') || '"', ',') || '}' FROM jsonb_array_elements_text(args->5)), '{}') ELSE args->>5 END,
    CASE WHEN jsonb_typeof(args->6) = 'array' THEN COALESCE((SELECT '{' || string_agg('"' || replace(replace(value, E'\\', E'\\\\'), '"', E'\\"') || '"', ',') || '}' FROM jsonb_array_elements_text(args->6)), '{}') ELSE args->>6 END,
    CASE WHEN jsonb_typeof(args->7) = 'array' THEN COALESCE((SELECT '{' || string_agg('"' || replace(replace(value, E'\\', E'\\\\'), '"', E'\\"') || '"', ',') || '}' FROM jsonb_array_elements_text(args->7)), '{}') ELSE args->>7 END
  ];
  result jsonb;
BEGIN
  IF statement ~* '^\s*(INSERT|UPDATE|DELETE)\b' THEN
    IF statement !~* '\bRETURNING\b' THEN
      EXECUTE statement USING p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8];
      RETURN '[]'::jsonb;
    END IF;
    EXECUTE format('WITH changed AS (%s) SELECT coalesce(jsonb_agg(to_jsonb(row)), ''[]''::jsonb) FROM changed row', statement)
      INTO result USING p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8];
    RETURN coalesce(result, '[]'::jsonb);
  END IF;
  EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(row)), ''[]''::jsonb) FROM (%s) row', statement)
    INTO result USING p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8];
  RETURN coalesce(result, '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.gs_query(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gs_query(text, jsonb) TO service_role;
