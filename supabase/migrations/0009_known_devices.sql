-- ==============================================================================
-- GlassFolio — Migration 0009 : Known devices of a cloud account (Epic E36, TGLA-313)
-- ==============================================================================
-- A device is known by SHA-256(user id ‖ random device id kept in the browser): the server never sees
-- the device id itself, an IP address or a location. The label is coarse ("Firefox · macOS").
--
-- Writes go through public.glassfolio_register_device(), run as the caller: it only touches the
-- caller's rows, validates the hash and the label, and keeps at most 50 devices per account.
-- The security-notify Edge Function calls it with the user's own session at each sign-in, and sends
-- the "new device" email when it answers is_new with known_before > 0 (never for the first device).
-- Users read and forget their own devices (RLS), with the same MFA rule as the vault.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.known_devices (
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    device_hash TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (user_id, device_hash),

    CONSTRAINT check_known_device_hash CHECK (device_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT check_known_device_label CHECK (char_length(label) <= 80)
);

ALTER TABLE public.known_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.known_devices FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.known_devices FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.known_devices TO authenticated;

DROP POLICY IF EXISTS "known_devices_select_own" ON public.known_devices;
DROP POLICY IF EXISTS "known_devices_delete_own" ON public.known_devices;
DROP POLICY IF EXISTS "known_devices_require_mfa_when_enrolled" ON public.known_devices;

CREATE POLICY "known_devices_select_own" ON public.known_devices FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "known_devices_delete_own" ON public.known_devices FOR DELETE TO authenticated
  USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "known_devices_require_mfa_when_enrolled" ON public.known_devices AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.glassfolio_mfa_satisfied())) WITH CHECK ((SELECT public.glassfolio_mfa_satisfied()));

-- Records this sign-in's device and says whether it is new for the account.
CREATE OR REPLACE FUNCTION public.glassfolio_register_device(p_device_hash TEXT, p_label TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_label TEXT := left(coalesce(regexp_replace(p_label, '[[:cntrl:]<>]', '', 'g'), ''), 80);
    v_known_before INTEGER;
    v_is_new BOOLEAN;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Access denied: sign in first.';
    END IF;
    IF p_device_hash IS NULL OR p_device_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Invalid device hash.';
    END IF;
    IF NOT public.glassfolio_mfa_satisfied() THEN
        RAISE EXCEPTION 'Complete the second factor first.';
    END IF;

    SELECT count(*) INTO v_known_before FROM public.known_devices WHERE user_id = v_uid;
    v_is_new := NOT EXISTS (SELECT 1 FROM public.known_devices WHERE user_id = v_uid AND device_hash = p_device_hash);

    INSERT INTO public.known_devices (user_id, device_hash, label)
    VALUES (v_uid, p_device_hash, v_label)
    ON CONFLICT (user_id, device_hash) DO UPDATE SET last_seen = now(), label = EXCLUDED.label;

    -- Keep the 50 most recently seen devices
    DELETE FROM public.known_devices
    WHERE user_id = v_uid
      AND device_hash IN (
          SELECT device_hash FROM public.known_devices
          WHERE user_id = v_uid
          ORDER BY last_seen DESC
          OFFSET 50
      );

    RETURN jsonb_build_object('is_new', v_is_new, 'known_before', v_known_before);
END;
$$;

REVOKE ALL ON FUNCTION public.glassfolio_register_device(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.glassfolio_register_device(TEXT, TEXT) TO authenticated;
